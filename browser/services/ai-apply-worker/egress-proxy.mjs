import { promises as dns } from 'node:dns';
import http from 'node:http';
import net from 'node:net';
import ipaddr from 'ipaddr.js';

export const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
export const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;

const FALLBACK_CONNECT_CODES = new Set([
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EADDRNOTAVAIL',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EHOSTDOWN',
  'ENETDOWN',
]);

export function isLoopbackApiBase(apiBase) {
  const apiUrl = URL.parse(apiBase);
  return Boolean(apiUrl && LOOPBACK_HOSTS.has(apiUrl.hostname.toLowerCase()));
}

const BLOCKED_IPV4_CIDRS = [
  ipaddr.parseCIDR('0.0.0.0/8'),
  ipaddr.parseCIDR('10.0.0.0/8'),
  ipaddr.parseCIDR('100.64.0.0/10'),
  ipaddr.parseCIDR('127.0.0.0/8'),
  ipaddr.parseCIDR('169.254.0.0/16'),
  ipaddr.parseCIDR('172.16.0.0/12'),
  ipaddr.parseCIDR('192.0.0.0/24'),
  ipaddr.parseCIDR('192.168.0.0/16'),
  ipaddr.parseCIDR('198.18.0.0/15'),
  ipaddr.parseCIDR('224.0.0.0/3'),
];

const BLOCKED_IPV6_CIDRS = [
  ipaddr.parseCIDR('::/128'),
  ipaddr.parseCIDR('fc00::/7'), // ULA
  ipaddr.parseCIDR('fe80::/10'), // link-local
  ipaddr.parseCIDR('fec0::/10'), // deprecated site-local
  ipaddr.parseCIDR('ff00::/8'), // multicast
  ipaddr.parseCIDR('64:ff9b::/96'), // NAT64 well-known
  ipaddr.parseCIDR('64:ff9b:1::/48'), // NAT64 local-use
  ipaddr.parseCIDR('2001::/32'), // Teredo
];

function isBlockedIPv4Addr(addr, { allowLoopback = false } = {}) {
  if (allowLoopback && addr.octets[0] === 127 && addr.octets[1] === 0 && addr.octets[2] === 0 && addr.octets[3] === 1) {
    return false;
  }
  return BLOCKED_IPV4_CIDRS.some((cidr) => addr.match(cidr));
}

export function isBlockedIpAddress(ip, { allowLoopback = false } = {}) {
  const raw = String(ip || '').trim().toLowerCase();
  if (!raw) return true;
  const unbracketed = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
  const clean = unbracketed.split('%')[0];
  if (!ipaddr.isValid(clean)) return true;

  const parsed = ipaddr.parse(clean);
  if (parsed.kind() === 'ipv4') {
    return isBlockedIPv4Addr(parsed, { allowLoopback });
  }
  // Handle ::1 loopback explicitly before CIDR matching.
  if (parsed.parts.slice(0, 7).every((p) => p === 0) && parsed.parts[7] === 1) {
    return !allowLoopback;
  }
  if (BLOCKED_IPV6_CIDRS.some((cidr) => parsed.match(cidr))) return true;
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d), IPv4-translated (::ffff:0:a.b.c.d)
  if (
    parsed.isIPv4MappedAddress() ||
    (parsed.parts.slice(0, 6).every((p) => p === 0) && (parsed.parts[6] !== 0 || parsed.parts[7] !== 0)) ||
    (parsed.parts.slice(0, 4).every((p) => p === 0) && parsed.parts[4] === 0xffff && parsed.parts[5] === 0)
  ) {
    const v4 = ipaddr.fromByteArray([
      parsed.parts[6] >> 8,
      parsed.parts[6] & 0xff,
      parsed.parts[7] >> 8,
      parsed.parts[7] & 0xff,
    ]);
    return isBlockedIPv4Addr(v4, { allowLoopback: false });
  }
  // 6to4 (2002::/16)
  if (parsed.parts[0] === 0x2002) {
    const v4 = ipaddr.fromByteArray([
      parsed.parts[1] >> 8,
      parsed.parts[1] & 0xff,
      parsed.parts[2] >> 8,
      parsed.parts[2] & 0xff,
    ]);
    return isBlockedIPv4Addr(v4, { allowLoopback: false });
  }
  return false;
}

export function isPublicWorkerTarget(rawUrl, apiBase, allowLoopback = isLoopbackApiBase(apiBase)) {
  const parsed = URL.parse(rawUrl);
  if (!parsed) return false;
  if (
    parsed.protocol === 'chrome-extension:' ||
    parsed.protocol === 'about:' ||
    parsed.protocol === 'blob:' ||
    parsed.protocol === 'data:'
  ) {
    return true;
  }
  if (parsed.origin === apiBase) return true;
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (allowLoopback && LOOPBACK_HOSTS.has(host)) return true;
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.internal')
  ) {
    return false;
  }
  if (host.includes(':') || ipaddr.isValid(host)) {
    return !isBlockedIpAddress(host, { allowLoopback });
  }
  if (!host.includes('.')) return false;
  return true;
}

function parseAuthority(authority) {
  const raw = String(authority || '').trim();
  if (!raw) return null;
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    if (end < 0) return null;
    const hostname = raw.slice(0, end + 1);
    const rest = raw.slice(end + 1);
    if (!rest.startsWith(':')) return null;
    const port = Number(rest.slice(1));
    return Number.isInteger(port) && port >= 1 && port <= 65535 ? { hostname, port } : null;
  }
  const colon = raw.lastIndexOf(':');
  if (colon <= 0) return null;
  const hostname = raw.slice(0, colon);
  const port = Number(raw.slice(colon + 1));
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? { hostname, port } : null;
}

export async function createEgressProxy({
  apiBase = '',
  allowLoopback = isLoopbackApiBase(apiBase),
  lookup = (hostname, opts) => dns.lookup(hostname, opts),
  connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
  createConnection = (opts) => net.connect(opts),
  host = '127.0.0.1',
  port = 0,
} = {}) {
  const sockets = new Set();
  let closed = false;
  const trackSocket = (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  };

  const normalizeHost = (value) => String(value || '').trim().toLowerCase().replace(/\.+$/, '');
  const apiUrl = URL.parse(apiBase);
  const apiHost = apiUrl ? normalizeHost(apiUrl.hostname).replace(/^\[|\]$/g, '') : '';
  const apiPort = apiUrl ? Number(apiUrl.port) || (apiUrl.protocol === 'https:' ? 443 : 80) : 0;

  function isAllowedConnectPort(hostname, port) {
    if (port === 443) return true;
    const host = normalizeHost(hostname).replace(/^\[|\]$/g, '');
    return Boolean(
      apiUrl &&
        (apiUrl.protocol === 'https:' || allowLoopback) &&
        apiHost &&
        host === apiHost &&
        port === apiPort,
    );
  }

  function validateRecords(records, allowTargetLoopback) {
    if (!Array.isArray(records) || records.length === 0) return null;
    const validated = [];
    const seen = new Set();
    for (const record of records) {
      const address = String(record?.address || '').trim();
      const family = record?.family || net.isIP(address);
      if (!address || !family || isBlockedIpAddress(address, { allowLoopback: allowTargetLoopback })) {
        return null;
      }
      const key = `${family}:${address}`;
      if (!seen.has(key)) {
        seen.add(key);
        validated.push({ address, family });
      }
    }
    return validated.length > 0 ? validated : null;
  }

  // Loopback is reachable only at the configured dev API's exact host:port.
  async function resolvePublicTarget(rawHostname, targetPort) {
    const cleaned = normalizeHost(rawHostname);
    if (!cleaned) return null;
    const unbracketed =
      cleaned.startsWith('[') && cleaned.endsWith(']') ? cleaned.slice(1, -1) : cleaned;
    const allowTargetLoopback =
      Boolean(allowLoopback && apiUrl) && unbracketed === apiHost && targetPort === apiPort;
    const ipVersion = net.isIP(unbracketed);
    if (ipVersion) {
      if (isBlockedIpAddress(unbracketed, { allowLoopback: allowTargetLoopback })) return null;
      return [{ address: unbracketed, family: ipVersion }];
    }
    if (allowTargetLoopback && LOOPBACK_HOSTS.has(unbracketed)) {
      const records = await lookup(unbracketed, { all: true, verbatim: true }).catch(() => []);
      if (Array.isArray(records) && records.length > 0) {
        return validateRecords(records, true);
      }
      return [{ address: '127.0.0.1', family: 4 }];
    }
    if (
      cleaned === 'localhost' ||
      cleaned.endsWith('.localhost') ||
      cleaned.endsWith('.local') ||
      cleaned.endsWith('.localdomain') ||
      cleaned.endsWith('.internal') ||
      !cleaned.includes('.')
    ) {
      return null;
    }
    const records = await lookup(unbracketed, { all: true, verbatim: true }).catch(() => []);
    // Fail closed if any resolved address for this host is private/non-public (blocks split/rebinding DNS).
    return validateRecords(records, allowTargetLoopback);
  }

  function connectSingleTarget(target, targetPort) {
    return new Promise((resolveConnect, rejectConnect) => {
      let settled = false;
      let socket;
      try {
        socket = createConnection({
          host: target.address,
          port: targetPort,
          family: target.family,
        });
      } catch (syncErr) {
        rejectConnect(syncErr);
        return;
      }
      trackSocket(socket);
      let timer = null;
      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        socket.removeListener('connect', onConnect);
        socket.removeListener('error', onError);
        socket.removeListener('close', onClose);
      };
      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        socket.on('error', () => {});
        if (!socket.destroyed) socket.destroy();
        rejectConnect(err);
      };
      const onConnect = () => {
        if (settled) return;
        settled = true;
        cleanup();
        // Keep a fallback error listener until the caller attaches its own so an
        // immediate RST across await hops never crashes the worker process.
        socket.on('error', () => {});
        resolveConnect(socket);
      };
      const onError = (err) => fail(err || new Error('Upstream connect failed'));
      const onClose = () => {
        const err = new Error('Upstream socket closed before connect');
        err.code = 'ECONNREFUSED';
        fail(err);
      };
      socket.once('connect', onConnect);
      socket.once('error', onError);
      socket.once('close', onClose);
      if (Number(connectTimeoutMs) > 0) {
        timer = setTimeout(() => {
          const err = new Error(`Upstream connect timed out after ${connectTimeoutMs}ms`);
          err.code = 'ETIMEDOUT';
          fail(err);
        }, Number(connectTimeoutMs));
        timer.unref?.();
      }
    });
  }

  async function connectFirstReachable(targets, targetPort, { isCancelled } = {}) {
    let lastError = null;
    for (let i = 0; i < targets.length; i += 1) {
      if (isCancelled?.() || closed) return null;
      try {
        const socket = await connectSingleTarget(targets[i], targetPort);
        if (isCancelled?.() || closed) {
          socket.on('error', () => {});
          if (!socket.destroyed) socket.destroy();
          return null;
        }
        return socket;
      } catch (err) {
        lastError = err;
        const code = String(err?.code || '');
        if (code && !FALLBACK_CONNECT_CODES.has(code)) {
          break;
        }
      }
    }
    throw lastError || new Error('All validated upstream targets failed');
  }

  const server = http.createServer(async (req, res) => {
    try {
      const target = URL.parse(req.url || '');
      // Plaintext HTTP egress is forbidden except for an explicitly configured loopback dev API.
      if (!target || target.protocol !== 'http:' || !allowLoopback || target.origin !== apiBase) {
        res.writeHead(403, { Connection: 'close' });
        res.end('Forbidden');
        return;
      }
      const targetPort = Number(target.port) || 80;
      const resolved = await resolvePublicTarget(target.hostname, targetPort);
      if (!resolved) {
        res.writeHead(403, { Connection: 'close' });
        res.end('Forbidden');
        return;
      }
      let upstreamSocket;
      try {
        upstreamSocket = await connectFirstReachable(resolved, targetPort, {
          isCancelled: () => req.destroyed || res.destroyed,
        });
      } catch {
        if (!res.headersSent) res.writeHead(502, { Connection: 'close' });
        res.end('Bad Gateway');
        return;
      }
      if (!upstreamSocket) {
        if (!res.destroyed && !res.headersSent) {
          res.writeHead(502, { Connection: 'close' });
          res.end('Bad Gateway');
        }
        return;
      }
      const headers = { ...req.headers, connection: 'close' };
      delete headers['proxy-connection'];
      delete headers['proxy-authorization'];
      const destroyUpstream = () => {
        if (!upstreamSocket.destroyed) upstreamSocket.destroy();
      };
      res.once('close', destroyUpstream);
      const upstream = http.request(
        {
          host: target.hostname,
          port: targetPort,
          method: req.method,
          path: `${target.pathname}${target.search}`,
          headers,
          agent: false,
          createConnection: () => upstreamSocket,
        },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode || 502, {
            ...upstreamRes.headers,
            connection: 'close',
          });
          // pipe() leaves the client waiting when the API drops the connection mid-response.
          upstreamRes.once('close', () => {
            if (!upstreamRes.complete) res.destroy();
          });
          upstreamRes.pipe(res);
        },
      );
      upstream.on('error', () => {
        destroyUpstream();
        if (!res.headersSent) res.writeHead(502, { Connection: 'close' });
        res.end('Bad Gateway');
      });
      req.pipe(upstream);
    } catch {
      if (!res.headersSent) res.writeHead(403, { Connection: 'close' });
      res.end('Forbidden');
    }
  });

  server.on('connection', trackSocket);
  server.on('connect', async (req, clientSocket, head) => {
    trackSocket(clientSocket);
    clientSocket.on('error', () => {});
    try {
      const authority = parseAuthority(req.url);
      if (!authority) {
        clientSocket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        return;
      }
      if (!isAllowedConnectPort(authority.hostname, authority.port)) {
        clientSocket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      const resolved = await resolvePublicTarget(authority.hostname, authority.port);
      if (clientSocket.destroyed || closed) return;
      if (!resolved) {
        clientSocket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      // Connect directly to validated resolved IP literals sequentially (prevents DNS rebinding TOCTOU).
      let upstream;
      try {
        upstream = await connectFirstReachable(resolved, authority.port, {
          isCancelled: () => clientSocket.destroyed,
        });
      } catch {
        if (!clientSocket.destroyed && !clientSocket.writableEnded) {
          clientSocket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
        }
        if (!clientSocket.destroyed) clientSocket.destroy();
        return;
      }
      if (!upstream || clientSocket.destroyed) {
        if (upstream && !upstream.destroyed) upstream.destroy();
        return;
      }
      const tearDown = () => {
        if (!upstream.destroyed) upstream.destroy();
        if (!clientSocket.destroyed) clientSocket.destroy();
      };
      upstream.on('error', tearDown);
      clientSocket.on('close', tearDown);
      // The employer's last bytes may still be queued for a slow reader.
      upstream.on('close', (hadError) => (hadError ? tearDown() : clientSocket.destroySoon()));
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    } catch {
      if (!clientSocket.destroyed) clientSocket.destroy();
    }
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => {
      server.removeListener('error', rejectListen);
      resolveListen();
    });
  });
  // An accept failure (for example no free file descriptors) must not end the worker process.
  server.on('error', () => {});
  server.unref();
  const addr = server.address();
  const serverUrl = `http://${host}:${addr.port}`;
  async function close() {
    if (closed) return;
    closed = true;
    for (const socket of sockets) {
      try {
        socket.destroy();
      } catch {
        // Ignore socket destroy errors.
      }
    }
    sockets.clear();
    await new Promise((resolveClose) => server.close(() => resolveClose()));
  }
  return { server, serverUrl, port: addr.port, close };
}
