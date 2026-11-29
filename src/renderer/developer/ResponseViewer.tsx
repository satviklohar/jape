import { useMemo, useState } from 'react';
import { ErrorNote } from '../components';
import { checkJson, formatJsonError } from '../../developer/json-check';
import type { SendResult } from '../../developer/model';
import { JsonTree } from './JsonTree';
import { formatBytes, formatMs, statusTone } from './lib/format';
import { CopyButton, Segmented } from './shared';

type BodyView = 'pretty' | 'tree' | 'raw';

export function ResponseViewer({ result, method }: { result: SendResult; method: string }) {
  const [tab, setTab] = useState<'body' | 'headers'>('body');
  const [view, setView] = useState<BodyView>('pretty');

  // Parse as JSON when the server says so or the body looks like JSON.
  const json = useMemo(() => {
    if (!result.ok || result.truncated || !result.body.trim()) return null;
    const declared = /[/+]json\b/i.test(result.contentType);
    if (!declared && !/^\s*[[{]/.test(result.body)) return null;
    const check = checkJson(result.body);
    return check.ok ? { ok: true as const, value: check.value, pretty: JSON.stringify(check.value, null, 2) } : declared ? { ok: false as const, error: formatJsonError(check.error) } : null;
  }, [result]);

  if (!result.ok) {
    return (
      <div className="dev-response">
        <div className="wk-row dev-response-meta">
          <span className={`wk-badge ${result.kind === 'cancelled' ? '' : 'red'}`}>{result.kind === 'cancelled' ? 'Cancelled' : result.kind === 'timeout' ? 'Timed out' : 'Failed'}</span>
          {result.elapsedMs > 0 && <span className="wk-muted wk-small">after {formatMs(result.elapsedMs)}</span>}
        </div>
        {result.kind === 'cancelled' ? <p className="wk-note">The request was cancelled before a response arrived.</p> : <ErrorNote error={result.error} />}
      </div>
    );
  }

  const body = json?.ok && view === 'pretty' ? json.pretty : result.body;
  const sizeText = result.truncated ? `${formatBytes(result.size)} shown${result.totalSize ? ` of ${formatBytes(result.totalSize)}` : ''}` : formatBytes(result.size);
  return (
    <div className="dev-response">
      <div className="wk-row dev-response-meta">
        <span className={`wk-badge ${statusTone(result.status)} dev-status`}>
          {result.status} {result.statusText}
        </span>
        <span className="wk-muted wk-small">{formatMs(result.elapsedMs)}</span>
        <span className="wk-muted wk-small">{sizeText}</span>
        {result.contentType && <span className="wk-muted wk-small dev-ellipsis">{result.contentType}</span>}
        <span className="wk-spacer" />
        <div className="dev-seg" role="tablist">
          <button role="tab" aria-selected={tab === 'body'} className={tab === 'body' ? 'on' : ''} onClick={() => setTab('body')}>
            Body
          </button>
          <button role="tab" aria-selected={tab === 'headers'} className={tab === 'headers' ? 'on' : ''} onClick={() => setTab('headers')}>
            Headers <span className="wk-count">{result.headers.length}</span>
          </button>
        </div>
      </div>
      {result.redirected && (
        <p className="wk-muted wk-small dev-ellipsis">
          Redirected to <span className="wk-mono">{result.finalUrl}</span>
        </p>
      )}
      {result.truncated && <p className="wk-note">The body is larger than 5 MB, so only the first {formatBytes(result.size)} is shown.</p>}

      {tab === 'headers' ? (
        <div className="dev-scroll">
          <table className="wk-table dev-headers">
            <thead>
              <tr>
                <th>Name</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {result.headers.map(([k, v], i) => (
                <tr key={i}>
                  <td className="wk-mono">{k}</td>
                  <td className="wk-mono dev-break">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : result.binary ? (
        <p className="wk-note">Binary response ({result.contentType || 'unknown type'}, {sizeText}) is not shown as text.</p>
      ) : !result.body ? (
        <p className="wk-note">{method === 'HEAD' ? 'HEAD responses have no body.' : 'The response has no body.'}</p>
      ) : (
        <>
          <div className="wk-row">
            {json?.ok ? (
              <Segmented
                label="Body view"
                value={view}
                onChange={setView}
                options={[
                  { id: 'pretty', label: 'Pretty' },
                  { id: 'tree', label: 'Tree' },
                  { id: 'raw', label: 'Raw' },
                ]}
              />
            ) : (
              <span className="wk-muted wk-small">Raw text</span>
            )}
            <span className="wk-spacer" />
            <CopyButton text={body} label="Copy body" what="Body copied" />
          </div>
          {json && !json.ok && <p className="wk-error">The body says it's JSON but isn't valid. {json.error}</p>}
          {json?.ok && view === 'tree' ? <JsonTree value={json.value} /> : <pre className="wk-pre dev-body">{body}</pre>}
        </>
      )}
    </div>
  );
}
