import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Copy, Crop, Download, Grid2x2, Highlighter, MousePointer2, MoveUpRight, Redo2, Square, Type, Undo2, X, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { invoke } from '../../bridge';
import { Modal, Spinner, toast } from '../../components';
import {
  clampRect,
  commit,
  fitZoom,
  hitTest,
  historyOf,
  moveShape,
  normalizeCrop,
  PALETTE,
  rectFromPoints,
  redo,
  screenshotFileName,
  shapeBounds,
  undo,
  type EditorDoc,
  type History,
  type Point,
  type Rect,
  type Shape,
  type Tool,
} from './geometry';
import { drawScene, exportPng, measureText, MosaicCache, TEXT_LINE } from './render';

export interface Shot {
  dataUrl: string;
  width: number;
  height: number;
  url: string;
  title: string;
  /** Image pixels per CSS pixel of the page (2 on a Retina screen). */
  pixelRatio: number;
  /** The page was taller than we capture. */
  cut: boolean;
}

const TOOLS: { id: Tool; label: string; icon: LucideIcon; key: string; hint: string }[] = [
  { id: 'select', label: 'Select', icon: MousePointer2, key: 'V', hint: 'Click an annotation to select it. Drag to move, Delete to remove.' },
  { id: 'rect', label: 'Rectangle', icon: Square, key: 'R', hint: 'Drag to draw a box.' },
  { id: 'arrow', label: 'Arrow', icon: MoveUpRight, key: 'A', hint: 'Drag from where the arrow starts to what it points at.' },
  { id: 'highlight', label: 'Highlight', icon: Highlighter, key: 'H', hint: 'Drag over text to mark it like a highlighter.' },
  { id: 'text', label: 'Text', icon: Type, key: 'T', hint: 'Click where the text should go. Enter to finish, Shift+Enter for a new line.' },
  { id: 'redact', label: 'Redact', icon: Grid2x2, key: 'X', hint: 'Drag over anything private — names, emails, numbers — to pixelate it before sharing.' },
  { id: 'crop', label: 'Crop', icon: Crop, key: 'C', hint: 'Drag to choose the area to keep, then press Enter or Apply.' },
];

const STAGE_PAD = 32;
let idSeq = 0;
const newId = () => `s${++idSeq}`;

type Drag =
  | { kind: 'draw'; tool: Tool; start: Point }
  | { kind: 'move'; id: string; start: Point; original: Shape; moved: EditorDoc | null }
  | { kind: 'crop'; start: Point };

interface TextEdit {
  id: string | null; // existing shape being edited, or null for a new one
  at: Point;
  value: string;
  color: string;
  size: number;
}

export function Editor({ shot, image, onClose }: { shot: Shot; image: HTMLImageElement; onClose: () => void }) {
  const pr = Math.max(1, shot.pixelRatio);
  const full: Rect = useMemo(() => ({ x: 0, y: 0, w: image.naturalWidth, h: image.naturalHeight }), [image]);
  const mosaics = useMemo(() => new MosaicCache(image, pr), [image, pr]);
  useEffect(() => () => mosaics.clear(), [mosaics]);

  const [hist, setHist] = useState<History<EditorDoc>>(() => historyOf<EditorDoc>({ shapes: [], crop: null }));
  const doc = hist.present;
  const [exported, setExported] = useState<EditorDoc>(doc);
  const [tool, setTool] = useState<Tool>('rect');
  const [color, setColor] = useState<string>(PALETTE[0].value);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Shape | null>(null);
  const [preview, setPreview] = useState<EditorDoc | null>(null); // while moving a shape
  const [pendingCrop, setPendingCrop] = useState<Rect | null>(null);
  const [textEdit, setTextEdit] = useState<TextEdit | null>(null);
  const [busy, setBusy] = useState<'copy' | 'save' | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [fit, setFit] = useState(true);
  const [zoom, setZoom] = useState(0.5);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });

  const stageRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<Drag | null>(null);

  const bounds = doc.crop ?? full;
  const dirty = doc !== exported && (doc.shapes.length > 0 || doc.crop !== null);
  const commitDoc = useCallback((fn: (d: EditorDoc) => EditorDoc) => setHist((h) => commit(h, fn(h.present))), []);

  // ---------- sizing / zoom ----------
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStageSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setStageSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const fitValue = fitZoom(bounds.w, bounds.h, stageSize.w - STAGE_PAD * 2, stageSize.h - STAGE_PAD * 2, 1 / pr);
  const z = fit ? fitValue : zoom;
  const setZoomLevel = (next: number) => {
    setFit(false);
    setZoom(Math.min(4 / pr, Math.max(0.05 / pr, next)));
  };
  const percent = Math.round(z * pr * 100);

  // ---------- drawing ----------
  const frame = useRef(0);
  const latest = useRef({ doc, preview, draft, selectedId, pendingCrop, z, textEdit });
  latest.current = { doc, preview, draft, selectedId, pendingCrop, z, textEdit };
  const draw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      const stage = stageRef.current;
      const paper = paperRef.current;
      if (!canvas || !stage || !paper) return;
      const s = latest.current;
      const dpr = window.devicePixelRatio || 1;
      const w = stage.clientWidth;
      const h = stage.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const stageBox = stage.getBoundingClientRect();
      const paperBox = paper.getBoundingClientRect();
      const shown = s.preview ?? s.doc;
      const b = shown.crop ?? full;
      drawScene(ctx, {
        image,
        doc: shown,
        mosaics,
        pixelRatio: pr,
        draft: s.draft,
        selectedId: s.selectedId,
        pendingCrop: s.pendingCrop,
        hiddenId: s.textEdit?.id ?? null,
        view: { originX: b.x - (paperBox.left - stageBox.left) / s.z, originY: b.y - (paperBox.top - stageBox.top) / s.z, scale: s.z * dpr },
      });
    });
  }, [image, mosaics, full, pr]);
  useEffect(() => {
    draw();
  });
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // ---------- pointer → image coordinates ----------
  const toImage = (e: { clientX: number; clientY: number }): Point => {
    const box = paperRef.current!.getBoundingClientRect();
    return { x: bounds.x + (e.clientX - box.left) / z, y: bounds.y + (e.clientY - box.top) / z };
  };
  const clampPoint = (p: Point): Point => ({ x: Math.min(bounds.x + bounds.w, Math.max(bounds.x, p.x)), y: Math.min(bounds.y + bounds.h, Math.max(bounds.y, p.y)) });

  const shapeFor = (t: Tool, a: Point, b: Point, id = 'draft'): Shape | null => {
    switch (t) {
      case 'rect':
        return { id, kind: 'rect', rect: rectFromPoints(a, b), color, stroke: Math.round(3 * pr) };
      case 'highlight':
        return { id, kind: 'highlight', rect: rectFromPoints(a, b), color };
      case 'redact':
        return { id, kind: 'redact', rect: rectFromPoints(a, b) };
      case 'arrow':
        return { id, kind: 'arrow', from: a, to: b, color, stroke: Math.round(4 * pr) };
      default:
        return null;
    }
  };
  const bigEnough = (s: Shape) => {
    if (s.kind === 'arrow') return Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y) >= 8 * pr;
    const r = shapeBounds(s);
    return r.w >= 3 * pr && r.h >= 3 * pr;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || busy) return;
    const p = toImage(e);
    if (tool === 'text') {
      e.preventDefault();
      if (textRef.current) {
        finishText(); // a click outside the text box finishes it
        return;
      }
      const hit = hitTest(doc.shapes.filter((s) => s.kind === 'text'), p, 2 * pr);
      const existing = hit ? doc.shapes.find((s) => s.id === hit) : null;
      if (existing && existing.kind === 'text') {
        setTextEdit({ id: existing.id, at: existing.at, value: existing.text, color: existing.color, size: existing.size });
      } else {
        const size = Math.round(20 * pr);
        setTextEdit({ id: null, at: clampPoint({ x: p.x, y: p.y - size * TEXT_LINE * 0.5 }), value: '', color, size });
      }
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === 'select') {
      const id = hitTest(doc.shapes, p, 4 * pr);
      setSelectedId(id);
      const original = id ? doc.shapes.find((s) => s.id === id) : null;
      dragRef.current = original ? { kind: 'move', id: original.id, start: p, original, moved: null } : null;
      return;
    }
    setSelectedId(null);
    if (tool === 'crop') {
      dragRef.current = { kind: 'crop', start: clampPoint(p) };
      return;
    }
    dragRef.current = { kind: 'draw', tool, start: clampPoint(p) };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const p = toImage(e);
    if (d.kind === 'draw') {
      setDraft(shapeFor(d.tool, d.start, clampPoint(p)));
    } else if (d.kind === 'crop') {
      setPendingCrop(clampRect(rectFromPoints(d.start, clampPoint(p)), bounds));
    } else {
      const dx = p.x - d.start.x;
      const dy = p.y - d.start.y;
      if (!d.moved && Math.hypot(dx, dy) < 2) return;
      const moved = moveShape(d.original, dx, dy);
      d.moved = { ...doc, shapes: doc.shapes.map((s) => (s.id === d.id ? moved : s)) };
      setPreview(d.moved);
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    const p = toImage(e);
    if (d.kind === 'draw') {
      const s = shapeFor(d.tool, d.start, clampPoint(p), newId());
      setDraft(null);
      if (s && bigEnough(s)) commitDoc((cur) => ({ ...cur, shapes: [...cur.shapes, s] }));
    } else if (d.kind === 'crop') {
      setPendingCrop(normalizeCrop(d.start, clampPoint(p), bounds, Math.round(8 * pr)));
    } else if (d.moved) {
      const next = d.moved;
      setPreview(null);
      commitDoc(() => next);
    } else {
      setPreview(null);
    }
  };

  const onPointerCancel = () => {
    dragRef.current = null;
    setDraft(null);
    setPreview(null);
  };

  // ---------- text ----------
  const textRef = useRef<TextEdit | null>(null);
  textRef.current = textEdit;
  const finishText = useCallback(() => {
    const t = textRef.current;
    textRef.current = null;
    setTextEdit(null);
    if (!t) return;
    const text = t.value.replace(/\s+$/, '');
    const { w, h } = measureText(text, t.size);
    if (t.id) {
      const id = t.id;
      commitDoc((cur) => ({
        ...cur,
        shapes: text ? cur.shapes.map((s) => (s.id === id && s.kind === 'text' ? { ...s, text, w, h } : s)) : cur.shapes.filter((s) => s.id !== id),
      }));
    } else if (text) {
      commitDoc((cur) => ({ ...cur, shapes: [...cur.shapes, { id: newId(), kind: 'text', at: t.at, text, color: t.color, size: t.size, w, h }] }));
    }
  }, [commitDoc]);
  const cancelText = useCallback(() => {
    textRef.current = null;
    setTextEdit(null);
  }, []);

  // ---------- crop ----------
  const applyCrop = useCallback(() => {
    if (!pendingCrop) return;
    const crop = normalizeCrop({ x: pendingCrop.x, y: pendingCrop.y }, { x: pendingCrop.x + pendingCrop.w, y: pendingCrop.y + pendingCrop.h }, full, 1);
    setPendingCrop(null);
    if (crop) {
      commitDoc((cur) => ({ ...cur, crop }));
      setFit(true);
      setTool('select');
    }
  }, [pendingCrop, full, commitDoc]);
  const removeCrop = () => {
    commitDoc((cur) => ({ ...cur, crop: null }));
    setFit(true);
  };

  // ---------- actions ----------
  const exportImage = async () => (doc.shapes.length === 0 && !doc.crop ? shot.dataUrl : exportPng({ image, doc, mosaics, pixelRatio: pr }));

  const copy = async () => {
    if (busy) return;
    finishText();
    setBusy('copy');
    try {
      const dataUrl = await exportImage();
      await invoke('tools:copyImage', dataUrl);
      setExported(doc);
      toast('Screenshot copied to the clipboard');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Couldn’t copy the screenshot');
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (busy) return;
    finishText();
    setBusy('save');
    try {
      const dataUrl = await exportImage();
      const result = await invoke<{ saved: boolean; path?: string }>('tools:saveImage', dataUrl, screenshotFileName(shot.url, new Date()));
      if (result?.saved) {
        setExported(doc);
        toast(`Saved ${result.path?.split(/[\\/]/).pop() ?? 'screenshot'}`);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Couldn’t save the screenshot');
    } finally {
      setBusy(null);
    }
  };

  const requestClose = useCallback(() => {
    if (dirty) setConfirmClose(true);
    else onClose();
  }, [dirty, onClose]);

  const deleteSelected = useCallback(() => {
    if (!selectedId) return;
    commitDoc((cur) => ({ ...cur, shapes: cur.shapes.filter((s) => s.id !== selectedId) }));
    setSelectedId(null);
  }, [selectedId, commitDoc]);

  const chooseTool = useCallback((t: Tool) => {
    setTool(t);
    setPendingCrop(null);
    if (t !== 'select') setSelectedId(null);
  }, []);

  // ---------- keyboard ----------
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    if (confirmClose || textEdit) return; // the dialog / text box handles its own keys
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') {
      e.preventDefault();
      setSelectedId(null);
      setPendingCrop(null);
      setHist((h) => (e.shiftKey ? redo(h) : undo(h)));
      return;
    }
    if (mod && k === 'y') {
      e.preventDefault();
      setHist(redo);
      return;
    }
    if (mod && k === 'c' && !window.getSelection()?.toString()) {
      e.preventDefault();
      void copy();
      return;
    }
    if (mod && k === 's') {
      e.preventDefault();
      void save();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (dragRef.current) onPointerCancel();
      else if (pendingCrop) setPendingCrop(null);
      else if (selectedId) setSelectedId(null);
      else requestClose();
      return;
    }
    if (e.key === 'Enter' && pendingCrop) {
      e.preventDefault();
      applyCrop();
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
      e.preventDefault();
      deleteSelected();
      return;
    }
    if (mod || e.altKey) return;
    const t = TOOLS.find((x) => x.key.toLowerCase() === k);
    if (t) {
      e.preventDefault();
      chooseTool(t.id);
      return;
    }
    const n = Number(e.key);
    if (n >= 1 && n <= PALETTE.length) setColor(PALETTE[n - 1].value);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Selection only makes sense for the select tool; drop it if the shape disappears (undo).
  useEffect(() => {
    if (selectedId && !doc.shapes.some((s) => s.id === selectedId)) setSelectedId(null);
  }, [doc, selectedId]);

  const site = (() => {
    try {
      return new URL(shot.url).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  })();
  const paperW = Math.max(1, Math.round(bounds.w * z));
  const paperH = Math.max(1, Math.round(bounds.h * z));
  const activeTool = TOOLS.find((t) => t.id === tool)!;
  const showsColor = tool !== 'redact' && tool !== 'crop';
  const selectedShape = selectedId ? doc.shapes.find((s) => s.id === selectedId) : null;

  return (
    <div className="ss-editor" role="dialog" aria-modal="true" aria-label="Screenshot editor">
      <header className="ss-bar">
        <div className="ss-title">
          <strong>Screenshot</strong>
          <span>
            {site && `${site} · `}
            {Math.round(bounds.w).toLocaleString()} × {Math.round(bounds.h).toLocaleString()}
          </span>
          {shot.cut && !doc.crop && (
            <span className="wk-badge amber" title="Very long pages are captured up to 16,000 pixels">
              Cut at {shot.height.toLocaleString()} px
            </span>
          )}
        </div>

        <div className="ss-tools" role="toolbar" aria-label="Annotation tools">
          <div className="ss-group" role="radiogroup" aria-label="Tool">
            {TOOLS.map((t) => (
              <button
                key={t.id}
                role="radio"
                aria-checked={tool === t.id}
                className={`ss-tool ${tool === t.id ? 'on' : ''} ${t.id === 'redact' ? 'ss-redact' : ''}`}
                onClick={() => chooseTool(t.id)}
                title={`${t.label} (${t.key})`}
                aria-label={t.label}
              >
                <t.icon size={16} strokeWidth={1.9} />
              </button>
            ))}
          </div>
          <div className={`ss-palette ${showsColor ? '' : 'muted'}`} role="radiogroup" aria-label="Colour">
            {PALETTE.map((c, i) => (
              <button
                key={c.value}
                role="radio"
                aria-checked={color === c.value}
                aria-label={c.name}
                title={`${c.name} (${i + 1})`}
                className={`ss-swatch ${color === c.value ? 'on' : ''}`}
                style={{ background: c.value }}
                onClick={() => setColor(c.value)}
              />
            ))}
          </div>
          <div className="ss-group plain">
            <button className="ss-tool" onClick={() => setHist(undo)} disabled={!hist.past.length} title="Undo (⌘Z)" aria-label="Undo">
              <Undo2 size={16} />
            </button>
            <button className="ss-tool" onClick={() => setHist(redo)} disabled={!hist.future.length} title="Redo (⇧⌘Z)" aria-label="Redo">
              <Redo2 size={16} />
            </button>
          </div>
          <div className="ss-group plain ss-zoom">
            <button className="ss-tool" onClick={() => setZoomLevel(z / 1.25)} title="Zoom out" aria-label="Zoom out">
              <ZoomOut size={16} />
            </button>
            <button className="ss-zoom-label" onClick={() => (fit ? setZoomLevel(1 / pr) : setFit(true))} title={fit ? 'Show at actual size' : 'Fit to window'}>
              {fit ? 'Fit' : `${percent}%`}
            </button>
            <button className="ss-tool" onClick={() => setZoomLevel(z * 1.25)} title="Zoom in" aria-label="Zoom in">
              <ZoomIn size={16} />
            </button>
          </div>
        </div>

        <div className="ss-actions">
          <button className="wk-btn" onClick={copy} disabled={!!busy} title="Copy to clipboard (⌘C)">
            {busy === 'copy' ? <Spinner /> : <Copy size={14} />}
            Copy
          </button>
          <button className="wk-btn primary" onClick={save} disabled={!!busy} title="Save as PNG (⌘S)">
            {busy === 'save' ? <Spinner /> : <Download size={14} />}
            Save
          </button>
          <button className="wk-btn ghost icon" onClick={requestClose} aria-label="Close" title="Close (Esc)">
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="ss-stage" ref={stageRef}>
        <canvas ref={canvasRef} className="ss-canvas" aria-hidden="true" />
        <div className="ss-scroller" ref={scrollerRef} onScroll={draw}>
          <div className="ss-sizer" style={{ padding: STAGE_PAD }}>
            <div
              ref={paperRef}
              className={`ss-paper tool-${tool}`}
              style={{ width: paperW, height: paperH }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onDoubleClick={(e) => {
                if (tool !== 'select') return;
                const id = hitTest(doc.shapes, toImage(e), 4 * pr);
                const s = id ? doc.shapes.find((x) => x.id === id) : null;
                if (s?.kind === 'text') {
                  setTool('text');
                  setTextEdit({ id: s.id, at: s.at, value: s.text, color: s.color, size: s.size });
                }
              }}
            >
              {textEdit && (
                <TextBox
                  key={`${textEdit.id ?? 'new'}:${textEdit.at.x}:${textEdit.at.y}`}
                  edit={textEdit}
                  left={(textEdit.at.x - bounds.x) * z}
                  top={(textEdit.at.y - bounds.y) * z}
                  scale={z}
                  onChange={(value) => setTextEdit((t) => (t ? { ...t, value } : t))}
                  onCancel={cancelText}
                  onDone={finishText}
                />
              )}
            </div>
          </div>
        </div>

        {pendingCrop && pendingCrop.w > 0 && (
          <div className="ss-float">
            <span>
              {Math.round(pendingCrop.w).toLocaleString()} × {Math.round(pendingCrop.h).toLocaleString()}
            </span>
            <button className="wk-btn small" onClick={() => setPendingCrop(null)}>
              Cancel
            </button>
            <button className="wk-btn small primary" onClick={applyCrop} disabled={!!dragRef.current}>
              Apply crop
            </button>
          </div>
        )}

        <div className="ss-hint" aria-live="polite">
          {selectedShape ? (
            <>
              <span>Drag to move · Delete to remove</span>
              <button className="wk-btn small ghost" onClick={deleteSelected}>
                Remove
              </button>
            </>
          ) : doc.crop && tool !== 'crop' ? (
            <>
              <span>Cropped to {Math.round(doc.crop.w).toLocaleString()} × {Math.round(doc.crop.h).toLocaleString()}</span>
              <button className="wk-btn small ghost" onClick={removeCrop}>
                Remove crop
              </button>
            </>
          ) : (
            <span>{activeTool.hint}</span>
          )}
        </div>
      </div>

      {confirmClose && (
        <Modal
          title="Discard this screenshot?"
          onClose={() => setConfirmClose(false)}
          footer={
            <>
              <button className="wk-btn" onClick={() => setConfirmClose(false)} autoFocus>
                Keep editing
              </button>
              <button className="wk-btn primary" onClick={onClose}>
                Discard
              </button>
            </>
          }
        >
          <p className="ss-confirm">Your annotations haven’t been copied or saved. Closing the editor throws them away.</p>
        </Modal>
      )}
    </div>
  );
}

function TextBox({
  edit,
  left,
  top,
  scale,
  onChange,
  onDone,
  onCancel,
}: {
  edit: TextEdit;
  left: number;
  top: number;
  scale: number;
  onChange: (v: string) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const fontSize = Math.max(8, edit.size * scale);
  const lines = edit.value.split('\n');
  const cols = Math.max(4, ...lines.map((l) => l.length + 1));
  return (
    <textarea
      ref={ref}
      className="ss-textbox"
      value={edit.value}
      placeholder="Type…"
      spellCheck={false}
      rows={lines.length}
      style={{ left, top, fontSize, lineHeight: TEXT_LINE, color: edit.color, width: `${cols * 0.62}em` }}
      onChange={(e) => onChange(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={onDone}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        } else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          onDone();
        }
      }}
    />
  );
}
