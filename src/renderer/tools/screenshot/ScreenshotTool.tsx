import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Monitor, RotateCw, ScrollText } from 'lucide-react';
import { browser, invoke } from '../../bridge';
import { Modal, Spinner, toast } from '../../components';
import { useToolEvents } from '../tools';
import { Editor, type Shot } from './Editor';
import './screenshot.css';

/**
 * Screenshot & annotate. Opened with window.japeTools.open('screenshot', { mode: 'visible' | 'full' });
 * without a mode it asks which. The capture opens in a full-window editor.
 */

type Mode = 'visible' | 'full';
type State =
  | { phase: 'closed' }
  | { phase: 'choose' }
  | { phase: 'capturing'; mode: Mode }
  | { phase: 'error'; mode: Mode; message: string }
  | { phase: 'editing'; shot: Shot; image: HTMLImageElement };

const message = (err: unknown) => {
  const text = err instanceof Error ? err.message : String(err || '');
  // Errors thrown in main arrive as "Error invoking remote method 'tools:…': Error: …".
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || 'Something went wrong.';
};

async function capture(mode: Mode): Promise<Shot> {
  if (mode === 'visible') {
    const r = await browser().captureActivePage();
    return { dataUrl: r.dataUrl, width: r.width, height: r.height, url: r.url, title: r.title, pixelRatio: window.devicePixelRatio || 1, cut: false };
  }
  const tab = browser().activeTab();
  if (!tab || !tab.wcId || !/^https?:/i.test(tab.url)) throw new Error('Open a web page first.');
  const r = await invoke<{ dataUrl: string; width: number; height: number; cut: boolean; pixelRatio: number }>('tools:captureFullPage', tab.wcId);
  if (!r?.dataUrl) throw new Error('The capture came back empty.');
  return { dataUrl: r.dataUrl, width: r.width, height: r.height, url: tab.url, title: tab.title, pixelRatio: r.pixelRatio || 1, cut: r.cut };
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = dataUrl;
  return img.decode().then(
    () => img,
    () => {
      throw new Error('Couldn’t read the captured image.');
    },
  );
}

export function ScreenshotTool() {
  const [state, setState] = useState<State>({ phase: 'closed' });
  const run = useRef(0);
  const current = useRef<State>(state);
  current.current = state;
  const editing = useRef(false);
  editing.current = state.phase === 'editing';

  const close = useCallback(() => {
    run.current++;
    const s = current.current;
    if (s.phase === 'editing') s.image.src = ''; // let the (possibly huge) bitmap go
    setState({ phase: 'closed' });
  }, []);

  const start = useCallback(async (mode: Mode) => {
    const mine = ++run.current;
    setState({ phase: 'capturing', mode });
    try {
      const shot = await capture(mode);
      const image = await loadImage(shot.dataUrl);
      if (mine !== run.current) return;
      setState({ phase: 'editing', shot, image });
      if (shot.cut) toast(`This page is very long — the capture stops at ${image.naturalHeight.toLocaleString()} pixels.`);
    } catch (err) {
      if (mine === run.current) setState({ phase: 'error', mode, message: message(err) });
    }
  }, []);

  const open = useCallback(
    (args: Record<string, unknown>) => {
      if (editing.current) {
        toast('Close the screenshot you’re editing first');
        return;
      }
      if (args.mode === 'visible' || args.mode === 'full') void start(args.mode);
      else {
        run.current++;
        setState({ phase: 'choose' });
      }
    },
    [start],
  );
  useToolEvents('screenshot', open);

  // Esc cancels a capture in progress (the result is dropped).
  useEffect(() => {
    if (state.phase !== 'capturing') return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [state.phase, close]);

  switch (state.phase) {
    case 'closed':
      return null;
    case 'choose':
      return (
        <div className="ss-layer">
        <Modal title="Take a screenshot" onClose={close} footer={<button className="wk-btn" onClick={close}>Cancel</button>}>
          <div className="ss-choices">
            <button className="ss-choice" onClick={() => start('visible')} autoFocus>
              <span className="ss-choice-icon">
                <Monitor size={18} strokeWidth={1.8} />
              </span>
              <strong>Visible area</strong>
              <span>What’s on screen right now</span>
            </button>
            <button className="ss-choice" onClick={() => start('full')}>
              <span className="ss-choice-icon">
                <ScrollText size={18} strokeWidth={1.8} />
              </span>
              <strong>Full page</strong>
              <span>The whole page, top to bottom</span>
            </button>
          </div>
        </Modal>
        </div>
      );
    case 'capturing':
      return (
        <div className="ss-capturing" role="status">
          <div className="ss-capturing-card">
            <Spinner label={state.mode === 'full' ? 'Capturing the full page…' : 'Capturing…'} />
            <button className="wk-btn small ghost" onClick={close}>
              Cancel
            </button>
          </div>
        </div>
      );
    case 'error':
      return (
        <div className="ss-layer">
        <Modal
          title="Couldn’t take the screenshot"
          onClose={close}
          footer={
            <>
              <button className="wk-btn" onClick={close}>
                Close
              </button>
              {state.mode === 'full' && (
                <button className="wk-btn" onClick={() => start('visible')}>
                  <Camera size={14} />
                  Visible area instead
                </button>
              )}
              <button className="wk-btn primary" onClick={() => start(state.mode)} autoFocus>
                <RotateCw size={14} />
                Try again
              </button>
            </>
          }
        >
          <p className="wk-error ss-error">{state.message}</p>
        </Modal>
        </div>
      );
    case 'editing':
      return <Editor shot={state.shot} image={state.image} onClose={close} />;
  }
}
