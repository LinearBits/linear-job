/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PrivateWorkspace from './PrivateWorkspace';
import { WorkspaceLink } from './WorkspaceAccess';
import { WorkspacePreview } from './WorkspacePreview';
import { downloadUrl, readFile, sealTracker, openTracker } from './workspaceApi';

const auth = vi.hoisted(() => ({
  configured: true,
  identityEpoch: 1,
  userId: 'one',
  isAnonymous: false,
  impersonating: false,
  profile: { id: 'one', email_verified_at: '2026-01-01', admin_role: 'owner', is_admin: true },
}));

vi.mock('@/platform/session/authContext', () => ({
  useAuthOptional: () => auth,
  useAuth: () => auth,
}));
vi.mock('@jobs/shell/layout/JobsSectionFrame', () => ({
  JobsScrollFrame: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const html = '<main><article>Test overview</article></main>';
const text = '<b>Synthetic profile</b>';
const home = {
  role: 'home',
  id: 'a'.repeat(32),
  size: html.length,
  path: 'Folder/Home.html',
  modified: '',
  sha256: '',
};
const notes = { ...home, role: 'notes', id: 'b'.repeat(32), size: text.length, path: 'Notes.md' };
const request = vi.fn<typeof fetch>();
const renderPage = () => (
  <MemoryRouter>
    <PrivateWorkspace />
  </MemoryRouter>
);

beforeEach(() => {
  Object.assign(auth, {
    userId: 'one',
    isAnonymous: false,
    impersonating: false,
    identityEpoch: 1,
  });
  Object.assign(auth.profile, { id: 'one', admin_role: 'owner', email_verified_at: '2026-01-01' });
  request.mockReset();
  vi.stubGlobal('fetch', request);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('private workspace access', () => {
  it('never requests data or links for impersonation, guests, unverified accounts or support', () => {
    for (const patch of [
      { impersonating: true },
      { isAnonymous: true },
      { profile: { ...auth.profile, admin_role: 'support' } },
      { profile: { ...auth.profile, email_verified_at: '' } },
      { profile: { ...auth.profile, id: 'mismatched' } },
    ]) {
      const previous = { ...auth };
      Object.assign(auth, patch);
      render(
        <MemoryRouter>
          <WorkspaceLink close={vi.fn()} />
          <PrivateWorkspace />
        </MemoryRouter>,
      );
      expect(screen.queryByText('Private workspace')).toBeNull();
      expect(screen.getByText(/page is unavailable/i)).toBeTruthy();
      cleanup();
      Object.assign(auth, previous);
    }
    expect(request).not.toHaveBeenCalled();
  });

  it('shows the menu link only when the server confirms this session', async () => {
    request
      .mockResolvedValueOnce(Response.json({ available: false }))
      .mockResolvedValueOnce(Response.json({ available: true }));
    const link = () => (
      <MemoryRouter>
        <WorkspaceLink close={vi.fn()} />
      </MemoryRouter>
    );
    const mounted = render(link());
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Private workspace')).toBeNull();
    auth.identityEpoch++;
    mounted.rerender(link());
    expect(
      (await screen.findByRole('link', { name: 'Private workspace' })).getAttribute('href'),
    ).toBe('/jobs/private-workspace');
    auth.impersonating = true;
    mounted.rerender(link());
    expect(screen.queryByText('Private workspace')).toBeNull();
  });

  it('loads originals by opaque id and clears content on an account switch', async () => {
    request
      .mockResolvedValueOnce(Response.json({ version: 1, files: [home, notes] }))
      .mockResolvedValueOnce(new Response(html))
      .mockResolvedValueOnce(new Response(text))
      .mockResolvedValueOnce(new Response('', { status: 404 }));
    const mounted = render(renderPage());
    const overview = await screen.findByText('Test overview');
    expect(overview.closest('[data-analytics-sensitive="true"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Skip to workspace content' }));
    expect(document.activeElement?.contains(overview)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Profile notes' }));
    expect((await screen.findByText(text)).tagName).toBe('PRE');
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringMatching(/\/api\/jobs\/private-workspace$/),
      downloadUrl(home),
      downloadUrl(notes),
    ]);
    for (const [, options] of request.mock.calls)
      expect(options).toMatchObject({
        cache: 'no-store',
        credentials: 'include',
        redirect: 'error',
      });
    auth.userId = auth.profile.id = 'two';
    mounted.rerender(renderPage());
    expect(screen.queryByText(text)).toBeNull();
    expect(screen.queryByText('Test overview')).toBeNull();
    expect(await screen.findByText(/page is unavailable/i)).toBeTruthy();
  });

  it('reopens the view named in the address by its opaque id, never by its name', async () => {
    const page = '<main><article>Second overview</article></main>';
    const guide = {
      ...home,
      role: 'guide',
      id: 'c'.repeat(32),
      size: page.length,
      path: 'Folder/Secret plan.html',
    };
    request.mockImplementation(async (url) => {
      if (String(url) === downloadUrl(home)) return new Response(html);
      if (String(url) === downloadUrl(guide)) return new Response(page);
      return Response.json({ version: 1, files: [home, guide] });
    });
    let address = '';
    const Address = () => {
      const { pathname, search } = useLocation();
      address = pathname + search;
      return null;
    };
    render(
      <MemoryRouter initialEntries={['/jobs/private-workspace?view=' + guide.id]}>
        <PrivateWorkspace />
        <Address />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Second overview')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start here' }));
    expect(await screen.findByText('Test overview')).toBeTruthy();
    expect(address).toBe('/jobs/private-workspace');
    fireEvent.change(screen.getByRole('combobox', { name: 'Open a guide' }), {
      target: { value: guide.id },
    });
    expect(await screen.findByText('Second overview')).toBeTruthy();
    expect(address).toBe('/jobs/private-workspace?view=' + guide.id);
  });

  it('rejects paths and truncated downloads', async () => {
    expect(() => downloadUrl({ ...notes, id: '../etc' })).toThrow();
    request.mockResolvedValueOnce(new Response('x'));
    await expect(readFile(notes, new AbortController().signal)).rejects.toThrow(/incomplete/i);
  });

  it('reads Word text locally, leaves markup inert and never submits it to résumé intake', async () => {
    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      '<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    );
    zip.file(
      'word/document.xml',
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Example &lt;img src="unsafe"&gt;</w:t></w:r></w:p></w:body></w:document>',
    );
    const bytes = await zip.generateAsync({ type: 'arraybuffer' });
    const file = { ...notes, path: 'Documents/Personal.DOCX', size: bytes.byteLength };
    request.mockResolvedValueOnce(new Response(bytes));
    render(<WorkspacePreview file={file} close={vi.fn()} />);
    expect((await screen.findByText(/Example <img/, {}, { timeout: 3000 })).tagName).toBe('PRE');
    expect(document.querySelector('img')).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toBe(downloadUrl(file));
  });

  it('keeps the original available when a browser cannot decode HEIC', async () => {
    const file = { ...notes, path: 'Image.heic' };
    request.mockResolvedValueOnce(new Response(text));
    render(<WorkspacePreview file={file} close={vi.fn()} />);
    fireEvent.error(await screen.findByRole('img'));
    expect(screen.getByRole('alert').textContent).toContain('download');
    expect(screen.getByRole('link', { name: 'Download original' }).getAttribute('href')).toBe(
      downloadUrl(file),
    );
  });

  it('hides a returning tab until reauthorized and drops its data on revocation', async () => {
    request
      .mockResolvedValueOnce(Response.json({ version: 1, files: [home] }))
      .mockResolvedValueOnce(new Response(html))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ available: true }))
      .mockResolvedValueOnce(Response.json({ available: false }));
    render(renderPage());
    const overview = await screen.findByText('Test overview');
    fireEvent(document, new Event('visibilitychange'));
    expect(overview.closest('[hidden]')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /retry/i }));
    await waitFor(() => expect(overview.closest('[hidden]')).toBeNull());
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByText(/page is unavailable/i)).toBeTruthy();
    expect(screen.queryByText('Test overview')).toBeNull();
    expect(
      request.mock.calls
        .slice(2)
        .every(([url]) => String(url).endsWith('/private-workspace/access')),
    ).toBe(true);
  });

  it('binds sealing and opening to the tracker ID and never puts edits in URLs', async () => {
    const changes = [[0, 6, 'B', 'Private example']];
    const sealed = 'A'.repeat(48);
    const signal = new AbortController().signal;
    request
      .mockResolvedValueOnce(Response.json({ sealed }))
      .mockResolvedValueOnce(Response.json({ changes }))
      .mockResolvedValueOnce(Response.json({ sealed: 'invalid data' }));
    expect(await sealTracker(home, changes, signal)).toBe(sealed);
    expect(await openTracker(home, sealed, signal)).toEqual(changes);
    await expect(sealTracker(home, changes, signal)).rejects.toThrow();
    for (const [i, op] of ['seal', 'open'].entries()) {
      const [url, options] = request.mock.calls[i]!;
      expect(
        String(url).endsWith('/api/jobs/private-workspace/tracker/' + home.id + '/' + op),
      ).toBe(true);
      expect(options).toMatchObject({
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        redirect: 'error',
        body: JSON.stringify(i ? { sealed } : { changes }),
      });
    }
  });

  it('retries a transient failure without revealing the service response', async () => {
    request
      .mockResolvedValueOnce(Response.json({ error: 'sensitive text' }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ version: 1, files: [] }));
    render(renderPage());
    fireEvent.click(await screen.findByRole('button', { name: /retry/i }));
    expect(await screen.findByText(/No files have been imported/)).toBeTruthy();
    expect(screen.queryByText('sensitive text')).toBeNull();
  });
});
