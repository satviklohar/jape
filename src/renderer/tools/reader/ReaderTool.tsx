import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AArrowDown, AArrowUp, BookOpen, Globe, RotateCw, X } from 'lucide-react';
import { browser } from '../../bridge';
import { Spinner, toast } from '../../components';
import { useToolEvents } from '../tools';
import { extractArticle, NotAnArticleError, type ReaderArticle } from './extract';
import { buildReaderDoc, defaultPrefs, FONT_SIZES, formatReadingTime, normalizePrefs, READER_SANDBOX, type ReaderPrefs, type ReaderTheme } from './reader-doc';
import './reader.css';

/**
 * Reader view: the active page's article, re-typeset for reading, over the whole window.
 * The article (untrusted) is rendered only inside a fully sandboxed srcdoc frame with its own CSP.
 */

type State =
  | { phase: 'closed' }
  | { phase: 'loading' }
  | { phase: 'notArticle' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; article: ReaderArticle };

const PREFS_KEY = 'jape.reader.prefs';
const appIsDark = () => document.documentElement.dataset.theme === 'dark';

function loadPrefs(): ReaderPrefs {
  const fallback = defaultPrefs(appIsDark());
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? normalizePrefs(JSON.parse(raw), fallback) : fallback;
  } catch {
    return fallback;
  }
}

function savePrefs(prefs: ReaderPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* storage unavailable: preferences just won't stick */
  }
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err || 'Something went wrong.'));

export function ReaderTool() {
  const [state, setState] = useState<State>({ phase: 'closed' });
  const [prefs, setPrefs] = useState<ReaderPrefs>(loadPrefs);
  const run = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    run.current++;
    setState({ phase: 'closed' });
  }, []);

  const open = useCallback(async () => {
    const mine = ++run.current;
    setState({ phase: 'loading' });
    try {
      const page = await browser().getActivePageHtml();
      // Let the spinner paint before the (synchronous) parse.
      await new Promise((r) => setTimeout(r, 30));
      if (mine !== run.current) return;
      const article = extractArticle(page);
      if (mine === run.current) setState({ phase: 'ready', article });
    } catch (err) {
      if (mine !== run.current) return;
      setState(err instanceof NotAnArticleError ? { phase: 'notArticle' } : { phase: 'error', message: errorText(err) });
    }
  }, []);

  useToolEvents('reader', open);

  const update = (patch: Partial<ReaderPrefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      savePrefs(next);
      return next;
    });

  const isOpen = state.phase !== 'closed';
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };
    document.addEventListener('keydown', onKey);
    rootRef.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, close]);

  if (!isOpen) return null;

  const article = state.phase === 'ready' ? state.article : null;
  return (
    <div ref={rootRef} className={`rd-overlay rd-theme-${prefs.theme}`} role="dialog" aria-modal="true" aria-label="Reader view" tabIndex={-1}>
      <header className="rd-bar">
        <div className="rd-title">
          <span className="rd-logo">
            <BookOpen size={14} strokeWidth={2} />
          </span>
          <div className="rd-title-text">
            <strong>{article?.siteName || 'Reader view'}</strong>
            {article && <span>{formatReadingTime(article.minutes)}</span>}
          </div>
        </div>
        {article && <ReaderControls prefs={prefs} update={update} />}
        <div className="rd-actions">
          {article && (
            <button className="wk-btn ghost small rd-btn" onClick={close} title="Back to the original page">
              <Globe size={14} />
              Open original
            </button>
          )}
          <button className="wk-btn ghost icon rd-btn" onClick={close} aria-label="Close Reader view" title="Close (Esc)">
            <X size={16} />
          </button>
        </div>
      </header>
      <div className="rd-body">
        {state.phase === 'loading' && (
          <div className="rd-center">
            <Spinner label="Preparing Reader view…" />
          </div>
        )}
        {state.phase === 'notArticle' && (
          <div className="rd-center">
            <div className="rd-message">
              <span className="rd-message-icon">
                <BookOpen size={18} strokeWidth={1.8} />
              </span>
              <strong>This page doesn't look like an article</strong>
              <p>Reader view works on stories, blog posts and documentation — pages with a main block of text.</p>
              <button className="wk-btn primary" onClick={close} autoFocus>
                Close
              </button>
            </div>
          </div>
        )}
        {state.phase === 'error' && (
          <div className="rd-center">
            <div className="rd-message">
              <span className="rd-message-icon">
                <BookOpen size={18} strokeWidth={1.8} />
              </span>
              <strong>Couldn't open Reader view</strong>
              <p>{state.message}</p>
              <div className="rd-message-actions">
                <button className="wk-btn" onClick={close}>
                  Close
                </button>
                <button className="wk-btn primary" onClick={open} autoFocus>
                  <RotateCw size={14} />
                  Try again
                </button>
              </div>
            </div>
          </div>
        )}
        {article && <ArticleFrame article={article} prefs={prefs} />}
      </div>
    </div>
  );
}

function ArticleFrame({ article, prefs }: { article: ReaderArticle; prefs: ReaderPrefs }) {
  const srcDoc = useMemo(
    () =>
      buildReaderDoc({
        title: article.title,
        byline: article.byline,
        siteName: article.siteName,
        lang: article.lang,
        dir: article.dir,
        readingMinutes: article.minutes,
        contentHtml: article.contentHtml,
        prefs,
      }),
    [article, prefs],
  );
  // The frame may only ever show our srcdoc. A link click inside it would navigate the frame
  // (Jape's CSP blocks that); if any navigation happens, put the article back.
  const [frameKey, setFrameKey] = useState(0);
  const loads = useRef(0);
  useEffect(() => {
    loads.current = 0;
  }, [srcDoc, frameKey]);
  const onLoad = () => {
    loads.current++;
    if (loads.current > 1) {
      setFrameKey((k) => k + 1);
      toast('Links open from the original page — choose Open original');
    }
  };
  return (
    <iframe
      key={frameKey}
      className="rd-frame"
      title={article.title}
      sandbox={READER_SANDBOX}
      srcDoc={srcDoc}
      referrerPolicy="no-referrer"
      onLoad={onLoad}
    />
  );
}

const THEME_LABELS: Record<ReaderTheme, string> = { light: 'Light', sepia: 'Sepia', dark: 'Dark' };

function ReaderControls({ prefs, update }: { prefs: ReaderPrefs; update: (p: Partial<ReaderPrefs>) => void }) {
  return (
    <div className="rd-controls" role="toolbar" aria-label="Reader settings">
      <div className="rd-group" role="group" aria-label="Text size">
        <button className="rd-seg" onClick={() => update({ size: prefs.size - 1 })} disabled={prefs.size <= 0} aria-label="Smaller text" title="Smaller text">
          <AArrowDown size={15} />
        </button>
        <span className="rd-size" aria-live="polite">
          {FONT_SIZES[prefs.size]}
        </span>
        <button className="rd-seg" onClick={() => update({ size: prefs.size + 1 })} disabled={prefs.size >= FONT_SIZES.length - 1} aria-label="Larger text" title="Larger text">
          <AArrowUp size={15} />
        </button>
      </div>
      <div className="rd-group" role="radiogroup" aria-label="Font">
        <button role="radio" aria-checked={prefs.font === 'serif'} className={`rd-seg rd-serif ${prefs.font === 'serif' ? 'on' : ''}`} onClick={() => update({ font: 'serif' })} title="Serif">
          Serif
        </button>
        <button role="radio" aria-checked={prefs.font === 'sans'} className={`rd-seg rd-sans ${prefs.font === 'sans' ? 'on' : ''}`} onClick={() => update({ font: 'sans' })} title="Sans-serif">
          Sans
        </button>
      </div>
      <div className="rd-group" role="radiogroup" aria-label="Line width">
        <button role="radio" aria-checked={prefs.width === 'narrow'} className={`rd-seg ${prefs.width === 'narrow' ? 'on' : ''}`} onClick={() => update({ width: 'narrow' })}>
          Narrow
        </button>
        <button role="radio" aria-checked={prefs.width === 'wide'} className={`rd-seg ${prefs.width === 'wide' ? 'on' : ''}`} onClick={() => update({ width: 'wide' })}>
          Wide
        </button>
      </div>
      <div className="rd-swatches" role="radiogroup" aria-label="Theme">
        {(Object.keys(THEME_LABELS) as ReaderTheme[]).map((t) => (
          <button
            key={t}
            role="radio"
            aria-checked={prefs.theme === t}
            aria-label={`${THEME_LABELS[t]} theme`}
            title={THEME_LABELS[t]}
            className={`rd-swatch rd-swatch-${t} ${prefs.theme === t ? 'on' : ''}`}
            onClick={() => update({ theme: t })}
          />
        ))}
      </div>
    </div>
  );
}
