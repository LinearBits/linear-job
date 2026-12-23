import { BookOpenIcon, FileTextIcon } from 'lucide-react';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import { formatFileSize } from '@jobs/shell/resumes/data/resumeFormats';
import { filename, matchRows, type Catalog, type Entry, type Filters } from './RecordsIndex';
import type { WorkspaceProps } from './workspaceTypes';

type OpenFile = WorkspaceProps['openFile'];

function localPath(url: string) {
  try {
    return decodeURIComponent(new URL(url).pathname);
  } catch {
    return url;
  }
}

export function RecordsGuide({
  catalog,
  openFile,
  close,
}: {
  catalog: Catalog;
  openFile: OpenFile;
  close: () => void;
}) {
  return (
    <SideSheet title="Archive guide" icon={BookOpenIcon} onClose={close}>
      <div className="records-detail">
        {catalog.guide.map(([heading, text]) => (
          <section key={heading}>
            <h3>{heading}</h3>
            <p>{text}</p>
          </section>
        ))}
        {catalog.exports.map((file) => (
          <button
            tabIndex={0}
            type="button"
            key={file.id}
            className="jobs-btn-soft"
            onClick={() => openFile(file)}
          >
            {filename(file)}
          </button>
        ))}
      </div>
    </SideSheet>
  );
}

export function SourceLink({ url, label }: { url: string; label: string }) {
  const href = safeExternalUrl(url);
  return href?.startsWith('https://') ? (
    <a className="records-link" href={href} target="_blank" rel="noopener noreferrer">
      {label} ↗
    </a>
  ) : (
    <strong>{label}</strong>
  );
}

export function RecordsDetails({
  entry,
  catalog,
  filters,
  show,
  openFile,
  close,
}: {
  entry: Entry;
  catalog: Catalog | undefined;
  filters: Filters;
  show: (entry: Entry) => void;
  openFile: OpenFile;
  close: () => void;
}) {
  const { meta, file } = entry;
  const parent = meta?.parent === undefined ? undefined : catalog?.byId.get(meta.parent);
  const parts = (meta?.members ?? meta?.attached ?? []).flatMap(
    (id) => catalog?.byId.get(id) ?? [],
  );
  const matches = matchRows(filters.format === entry.fmt ? { ...filters, format: '' } : filters);
  const highlight = parts.some(matches) && !parts.every(matches);
  if (highlight) parts.sort((a, b) => Number(matches(b)) - Number(matches(a)));
  return (
    <SideSheet title="Record details" subtitle={entry.section} icon={FileTextIcon} onClose={close}>
      <div className="records-detail">
        <section>
          <h3>{entry.label}</h3>
          <p>
            {entry.date} · {entry.fmt} · {formatFileSize(file.size)}
            {meta?.pages ? ' · ' + meta.pages + (meta.pages === 1 ? ' page' : ' pages') : ''}
          </p>
          {meta?.sub && <p>{meta.sub}</p>}
          {meta?.topic && <p>{meta.topic}</p>}
          {meta?.note && <p>{meta.note}</p>}
          {meta?.check && <p>{meta.check}</p>}
        </section>
        <div className="records-actions">
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-hue"
            onClick={() => openFile(file)}
          >
            Open file
          </button>
          {parent && (
            <>
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft"
                onClick={() => show(parent)}
              >
                {parent.meta?.combined || parent.meta?.packet
                  ? 'Pages and originals'
                  : 'Matching files'}
              </button>
              {meta?.start && (
                <button
                  tabIndex={0}
                  type="button"
                  className="records-link"
                  onClick={() => openFile(parent.file, 'page=' + meta.start)}
                >
                  Open at page {meta.start}
                </button>
              )}
            </>
          )}
        </div>
        {meta?.body && (
          <section>
            <h3>{meta.subject}</h3>
            <p>
              {meta.sender} · {meta.date}
            </p>
            <pre>{meta.body}</pre>
          </section>
        )}
        {parts.length > 0 && (
          <section>
            <h3>
              {meta?.body
                ? 'Filed attachments'
                : meta?.combined || meta?.packet
                  ? 'Pages and originals'
                  : 'Matching files'}
            </h3>
            {meta?.combined && (
              <p>This is a reading copy. Use an original when sharing or submitting a file.</p>
            )}
            {meta?.packet && (
              <p>This packet contains excerpts. Open an original to see the complete file.</p>
            )}
            {!!meta?.shared && <p>Shared pages · {meta.shared}</p>}
            {parts.map((part) => (
              <div key={part.meta?.id} className="records-part">
                {highlight && matches(part) && <strong>Matches your filters</strong>}
                <p>{part.label}</p>
                <div className="records-actions">
                  <button
                    tabIndex={0}
                    type="button"
                    className="records-link"
                    onClick={() => openFile(part.file)}
                  >
                    Open {part.fmt}
                  </button>
                  {part.meta?.span?.split(/,\s*/).map((range) => {
                    const page = Number.parseInt(range, 10);
                    return (
                      page > 0 && (
                        <button
                          tabIndex={0}
                          type="button"
                          key={range}
                          className="records-link"
                          onClick={() => openFile(file, 'page=' + page)}
                        >
                          Page {range}
                        </button>
                      )
                    );
                  })}
                  <button
                    tabIndex={0}
                    type="button"
                    className="jobs-btn-soft"
                    onClick={() => show(part)}
                  >
                    Details
                  </button>
                </div>
                {!!part.meta?.repeat && <p>Repeated pages · {part.meta.repeat}</p>}
              </div>
            ))}
          </section>
        )}
        {meta && !meta.members && meta.sources.length > 0 && (
          <section>
            <h3>Sources · {meta.sources.length}</h3>
            {meta.sources.map((source, i) => (
              <div key={i} className="records-part">
                {catalog?.localSources.has(source.url) ? (
                  <button
                    tabIndex={0}
                    type="button"
                    className="records-link"
                    onClick={() => openFile(catalog.localSources.get(source.url)!)}
                  >
                    Open {source.source}
                  </button>
                ) : (
                  <SourceLink label={source.source} url={source.url} />
                )}{' '}
                · {source.date}
                {source.export && ' · PDF export'}
                {source.name && <p>{source.name}</p>}
                {source.inside && <p>Inside archive · {source.inside}</p>}
                {source.url.startsWith('file:') && <p>{localPath(source.url)}</p>}
              </div>
            ))}
          </section>
        )}
        {meta?.previousLabel && (
          <section>
            <h3>Previous title</h3>
            <p>{meta.previousLabel}</p>
          </section>
        )}
        <section>
          <h3>Saved location</h3>
          <p>{file.path}</p>
        </section>
        <section>
          <h3>SHA-256</h3>
          <code>{file.sha256}</code>
        </section>
      </div>
    </SideSheet>
  );
}
