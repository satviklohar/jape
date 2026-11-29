import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { copyText } from '../components';
import { childPath } from './lib/json-diff';

// Collapsible JSON tree. Children render only when a node is open and in pages of 200, so large
// responses stay responsive. Clicking a key copies its path ($.items[0].id).

const PAGE = 200;
const isContainer = (v: unknown): v is Record<string, unknown> | unknown[] => v !== null && typeof v === 'object';

function Primitive({ value }: { value: unknown }) {
  if (value === null) return <span className="dev-j-null">null</span>;
  if (typeof value === 'string') return <span className="dev-j-str">{JSON.stringify(value)}</span>;
  if (typeof value === 'number') return <span className="dev-j-num">{String(value)}</span>;
  if (typeof value === 'boolean') return <span className="dev-j-bool">{String(value)}</span>;
  return <span>{String(value)}</span>;
}

function Node({ name, path, value, depth, openDepth }: { name: string | number | null; path: string; value: unknown; depth: number; openDepth: number }) {
  const [open, setOpen] = useState(depth < openDepth);
  const [shown, setShown] = useState(PAGE);
  const label =
    name === null ? null : (
      <button className="dev-j-key" title="Copy path" onClick={() => copyText(path, `Copied ${path}`)}>
        {typeof name === 'number' ? name : JSON.stringify(name)}
        <span className="wk-muted">:</span>
      </button>
    );

  if (!isContainer(value)) {
    return (
      <li>
        <span className="dev-j-toggle-space" />
        {label} <Primitive value={value} />
      </li>
    );
  }
  const array = Array.isArray(value);
  const entries: [string | number, unknown][] = array ? value.map((v, i) => [i, v]) : Object.entries(value);
  const summary = array ? `[${entries.length}]` : `{${entries.length}}`;
  return (
    <li>
      {entries.length > 0 ? (
        <button className="dev-j-toggle" aria-expanded={open} aria-label={open ? 'Collapse' : 'Expand'} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
      ) : (
        <span className="dev-j-toggle-space" />
      )}
      {label}{' '}
      <span className="dev-j-summary" onClick={() => entries.length && setOpen(!open)}>
        {array ? 'array' : 'object'} {summary}
      </span>
      {open && entries.length > 0 && (
        <ul>
          {entries.slice(0, shown).map(([k, v]) => (
            <Node key={k} name={k} path={childPath(path, k)} value={v} depth={depth + 1} openDepth={openDepth} />
          ))}
          {entries.length > shown && (
            <li>
              <button className="wk-btn small" onClick={() => setShown(shown + PAGE)}>
                Show {Math.min(PAGE, entries.length - shown)} more of {entries.length - shown}
              </button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

export function JsonTree({ value, initialDepth = 2 }: { value: unknown; initialDepth?: number }) {
  // Changing `generation` remounts the nodes so "Expand all" / "Collapse all" apply everywhere.
  const [view, setView] = useState({ depth: initialDepth, generation: 0 });
  return (
    <div className="dev-tree-wrap">
      <div className="wk-row dev-tree-tools">
        <button className="wk-btn small ghost" onClick={() => setView((v) => ({ depth: 64, generation: v.generation + 1 }))}>
          Expand all
        </button>
        <button className="wk-btn small ghost" onClick={() => setView((v) => ({ depth: 1, generation: v.generation + 1 }))}>
          Collapse all
        </button>
        <span className="wk-muted wk-small">Click a key to copy its path</span>
      </div>
      <ul className="dev-tree" key={view.generation}>
        <Node name={null} path="$" value={value} depth={0} openDepth={view.depth} />
      </ul>
    </div>
  );
}
