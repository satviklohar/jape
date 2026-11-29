import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, Eye, X } from 'lucide-react';
import { browser } from '../../bridge';
import { copyText } from '../../components';
import { useToolEvents } from '../tools';
import './peek.css';

// Peek: Shift-click a link (or "Peek Link" in the page menu) to preview it in a floating window
// without leaving the page you're on. It browses in the same session as the tab it came from, so
// logins carry over (and a private tab's Peek stays private).

interface PeekState {
  url: string;
  partition: string;
  isPrivate: boolean;
  key: number;
}

const isWebUrl = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\//i.test(u);
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
};

export function PeekTool() {
  const [peek, setPeek] = useState<PeekState | null>(null);
  const [current, setCurrent] = useState({ url: '', title: '' });
  const [loading, setLoading] = useState(false);
  const view = useRef<HTMLElement | null>(null);

  useToolEvents(
    'peek',
    useCallback((args) => {
      if (!isWebUrl(args.url)) return;
      const partition = typeof args.partition === 'string' ? args.partition : 'persist:jape';
      setPeek((p) => ({ url: args.url as string, partition, isPrivate: !!args.private, key: (p?.key ?? 0) + 1 }));
      setCurrent({ url: args.url as string, title: '' });
    }, []),
  );

  const close = useCallback(() => setPeek(null), []);

  useEffect(() => {
    if (!peek) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [peek, close]);

  // Follow the page as it navigates and loads.
  useEffect(() => {
    const wv = view.current;
    if (!wv || !peek) return;
    const events: [string, (e: Event & Record<string, unknown>) => void][] = [
      ['did-start-loading', () => setLoading(true)],
      ['did-stop-loading', () => setLoading(false)],
      ['page-title-updated', (e) => setCurrent((c) => ({ ...c, title: String(e.title ?? '') }))],
      ['did-navigate', (e) => isWebUrl(e.url) && setCurrent({ url: e.url, title: '' })],
      ['did-navigate-in-page', (e) => e.isMainFrame && isWebUrl(e.url) && setCurrent((c) => ({ ...c, url: e.url as string }))],
    ];
    for (const [name, fn] of events) wv.addEventListener(name, fn as EventListener);
    return () => {
      for (const [name, fn] of events) wv.removeEventListener(name, fn as EventListener);
    };
  }, [peek]);

  if (!peek) return null;

  const openAsTab = () => {
    browser().openUrl(current.url || peek.url, { newTab: true });
    close();
  };

  return (
    <div className="peek-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className={`peek ${peek.isPrivate ? 'is-private' : ''}`} role="dialog" aria-label="Peek">
        <header className="peek-head">
          <span className="peek-icon">
            <Eye size={15} />
          </span>
          <div className="peek-title">
            <strong>{current.title || host(current.url)}</strong>
            <small>{host(current.url)}{peek.isPrivate ? ' · Private' : ''}</small>
          </div>
          <button className="wk-btn small" onClick={openAsTab} title="Open this page as a tab">
            <ExternalLink size={13} /> Open as tab
          </button>
          <button className="wk-btn ghost icon" onClick={() => copyText(current.url, 'Link copied')} title="Copy link" aria-label="Copy link">
            <Copy size={14} />
          </button>
          <button className="wk-btn ghost icon" onClick={close} title="Close (Esc)" aria-label="Close">
            <X size={15} />
          </button>
          {loading && <span className="peek-progress" aria-hidden="true" />}
        </header>
        <webview key={peek.key} ref={view} className="peek-view" src={peek.url} partition={peek.partition} allowpopups />
      </div>
    </div>
  );
}
