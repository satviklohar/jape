import { useDeferredValue, useMemo, useRef, useState, type RefObject } from 'react';
import { Card, EmptyState } from '../components';
import { checkJson, formatJsonError, type JsonCheck } from '../../developer/json-check';
import { JsonTree } from './JsonTree';
import { diffJson, preview, type DiffKind } from './lib/json-diff';
import { formatBytes } from './lib/format';
import { CopyButton, Segmented } from './shared';

type Indent = '2' | '4' | 'tab';
const INDENT: Record<Indent, string | number> = { '2': 2, '4': 4, tab: '\t' };

function describeValue(v: unknown): string {
  if (Array.isArray(v)) return `array, ${v.length} item${v.length === 1 ? '' : 's'}`;
  if (v && typeof v === 'object') {
    const n = Object.keys(v).length;
    return `object, ${n} key${n === 1 ? '' : 's'}`;
  }
  return v === null ? 'null' : typeof v;
}

/** Puts the caret on a JSON error position in a textarea. */
function jumpTo(el: HTMLTextAreaElement | null, position: number) {
  if (!el) return;
  el.focus();
  el.setSelectionRange(position, Math.min(position + 1, el.value.length));
  const line = el.value.slice(0, position).split('\n').length;
  el.scrollTop = Math.max(0, (line - 4) * 19);
}

function Status({ check, text, onJump }: { check: JsonCheck | null; text: string; onJump: () => void }) {
  if (!check) return <span className="wk-muted wk-small">Paste or type JSON.</span>;
  if (check.ok)
    return (
      <span className="wk-row wk-small">
        <span className="wk-badge green">Valid JSON</span>
        <span className="wk-muted">
          {describeValue(check.value)} · {formatBytes(new TextEncoder().encode(text).length)}
        </span>
      </span>
    );
  return (
    <div className="wk-error dev-json-error" role="alert">
      <span>{formatJsonError(check.error)}</span>
      <button className="wk-btn small" onClick={onJump}>
        Go to error
      </button>
    </div>
  );
}

function FormatCard() {
  const [text, setText] = useState('');
  const [indent, setIndent] = useState<Indent>('2');
  const [view, setView] = useState<'text' | 'tree'>('text');
  const ref = useRef<HTMLTextAreaElement>(null);
  const deferred = useDeferredValue(text);
  const check = useMemo(() => (deferred.trim() ? checkJson(deferred) : null), [deferred]);

  const rewrite = (minify: boolean) => {
    const c = checkJson(text); // the live check may lag behind typing
    if (!c.ok) return jumpTo(ref.current, c.error.position);
    setText(minify ? JSON.stringify(c.value) : JSON.stringify(c.value, null, INDENT[indent]));
  };

  return (
    <Card
      title="Format & validate"
      actions={
        <div className="wk-row">
          <select className="wk-select dev-auto" value={indent} onChange={(e) => setIndent(e.target.value as Indent)} aria-label="Indentation">
            <option value="2">2 spaces</option>
            <option value="4">4 spaces</option>
            <option value="tab">Tabs</option>
          </select>
          <button className="wk-btn small primary" onClick={() => rewrite(false)} disabled={!text.trim()}>
            Format
          </button>
          <button className="wk-btn small" onClick={() => rewrite(true)} disabled={!text.trim()}>
            Minify
          </button>
          <CopyButton text={text} />
          <button className="wk-btn small ghost" onClick={() => setText('')} disabled={!text}>
            Clear
          </button>
        </div>
      }
    >
      <div className="wk-stack">
        <textarea
          ref={ref}
          className="wk-textarea code dev-json-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder='{"paste": "JSON here"}'
          spellCheck={false}
          aria-label="JSON input"
        />
        <div className="wk-row">
          <Status check={check} text={deferred} onJump={() => check && !check.ok && jumpTo(ref.current, check.error.position)} />
          <span className="wk-spacer" />
          {check?.ok && (
            <button className="wk-btn small" aria-pressed={view === 'tree'} onClick={() => setView(view === 'tree' ? 'text' : 'tree')}>
              {view === 'tree' ? 'Hide tree view' : 'Show tree view'}
            </button>
          )}
        </div>
        {check?.ok && view === 'tree' && <JsonTree value={check.value} />}
      </div>
    </Card>
  );
}

const KIND_TONE: Record<DiffKind, string> = { added: 'green', removed: 'red', changed: 'amber' };

function CompareCard() {
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');
  const [filter, setFilter] = useState<DiffKind | 'all'>('all');
  const leftRef = useRef<HTMLTextAreaElement>(null);
  const rightRef = useRef<HTMLTextAreaElement>(null);
  const dl = useDeferredValue(left);
  const dr = useDeferredValue(right);
  const a = useMemo(() => (dl.trim() ? checkJson(dl) : null), [dl]);
  const b = useMemo(() => (dr.trim() ? checkJson(dr) : null), [dr]);
  const diff = useMemo(() => (a?.ok && b?.ok ? diffJson(a.value, b.value) : null), [a, b]);
  const counts = useMemo(() => {
    const c = { added: 0, removed: 0, changed: 0 };
    for (const d of diff ?? []) c[d.kind]++;
    return c;
  }, [diff]);
  const shown = (diff ?? []).filter((d) => filter === 'all' || d.kind === filter);

  const side = (label: string, value: string, set: (v: string) => void, check: JsonCheck | null, ref: RefObject<HTMLTextAreaElement | null>) => (
    <div className="wk-stack">
      <span className="wk-label">{label}</span>
      <textarea ref={ref} className="wk-textarea code dev-json-compare" value={value} onChange={(e) => set(e.target.value)} spellCheck={false} aria-label={label} placeholder="{}" />
      {check && !check.ok && <Status check={check} text={value} onJump={() => jumpTo(ref.current, check.error.position)} />}
    </div>
  );

  return (
    <Card
      title="Compare"
      actions={
        <div className="wk-row">
          <button
            className="wk-btn small"
            onClick={() => {
              setLeft(right);
              setRight(left);
            }}
            disabled={!left && !right}
          >
            Swap
          </button>
          <button
            className="wk-btn small ghost"
            onClick={() => {
              setLeft('');
              setRight('');
            }}
            disabled={!left && !right}
          >
            Clear
          </button>
        </div>
      }
    >
      <div className="wk-grid two">
        {side('Original', left, setLeft, a, leftRef)}
        {side('Changed', right, setRight, b, rightRef)}
      </div>
      <div className="dev-diff">
        {!diff ? (
          <p className="wk-muted wk-small">Paste valid JSON on both sides to see what was added, removed or changed.</p>
        ) : diff.length === 0 ? (
          <EmptyState title="No differences" text="Both documents have the same structure and values." />
        ) : (
          <>
            <div className="wk-row">
              <Segmented
                label="Show"
                value={filter}
                onChange={setFilter}
                options={[
                  { id: 'all', label: `All ${diff.length}` },
                  { id: 'added', label: `Added ${counts.added}` },
                  { id: 'removed', label: `Removed ${counts.removed}` },
                  { id: 'changed', label: `Changed ${counts.changed}` },
                ]}
              />
            </div>
            <div className="dev-scroll">
              <table className="wk-table">
                <thead>
                  <tr>
                    <th>Path</th>
                    <th>Change</th>
                    <th>Before</th>
                    <th>After</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.slice(0, 1000).map((d) => (
                    <tr key={d.path + d.kind}>
                      <td className="wk-mono dev-break">{d.path}</td>
                      <td>
                        <span className={`wk-badge ${KIND_TONE[d.kind]}`}>{d.kind}</span>
                      </td>
                      <td className="wk-mono dev-break">{preview(d.before)}</td>
                      <td className="wk-mono dev-break">{preview(d.after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {shown.length > 1000 && <p className="wk-muted wk-small">Showing the first 1000 of {shown.length} differences.</p>}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

export function JsonTools() {
  return (
    <div className="wk-stack">
      <FormatCard />
      <CompareCard />
    </div>
  );
}
