// SheetViewer: WebGPU canvas (Layers 0–1) + MarkOverlay (Layer 2) + Toolbar
// + MarginsPanel. Falls back to Canvas 2D when WebGPU is unavailable.
import { useCallback, useEffect, useRef, useState } from 'react';
import { drawStrokes2D, RedMarkerRenderer } from '../webgpu/renderer';
import type { Snapshot } from '../hooks/useRedMarkerHistory';
import {
  PEN_COLORS,
  type DisplayPrefs,
  type GradingMark,
  type ManualMark,
  type MarkKind,
  type Paper,
  type Stroke,
  type StrokePoint,
  type Tool,
} from '../types';

type ActiveTool = Tool | 'select' | MarkKind;

const TOOL_DEFS: { id: ActiveTool; label: string; cursor: string; icon: string }[] = [
  { id: 'select', label: 'Select', cursor: 'cursor-cell', icon: 'M4 3l7 17 2.5-7.5L21 10z' },
  { id: 'pen', label: 'Pen', cursor: 'cursor-crosshair', icon: 'M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z' },
  { id: 'highlighter', label: 'Highlight', cursor: 'cursor-crosshair', icon: 'M9 11l-6 6v3h9l3-3 M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4' },
  { id: 'eraser', label: 'Eraser', cursor: 'cursor-cell', icon: 'm7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21 M22 21H7 M5 11l4 4' },
  { id: 'callout', label: 'Callout', cursor: 'cursor-crosshair', icon: 'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8z' },
  { id: 'underline', label: 'Underline', cursor: 'cursor-crosshair', icon: 'M6 3v7a6 6 0 0 0 12 0V3 M4 21h16' },
  { id: 'strike', label: 'Strike', cursor: 'cursor-crosshair', icon: 'M4 12h16 M6 3v7a6 6 0 0 0 12 0V3 M4 21h16' },
  { id: 'circle', label: 'Circle', cursor: 'cursor-crosshair', icon: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z' },
];

let uidCounter = 0;
const uid = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${(++uidCounter).toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

interface SheetViewerProps {
  paper: Paper;
  snapshot: Snapshot;
  display: DisplayPrefs;
  onDisplayChange: (next: DisplayPrefs) => void;
  commit: (label: string, next: Snapshot) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onGrade: () => void;
  gradingBusy: boolean;
  providerLabel: string;
  onExportDownload: () => void;
  onExportOpen: () => void;
  exporting: boolean;
}

export default function SheetViewer(props: SheetViewerProps) {
  const { paper, snapshot, display, commit } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<RedMarkerRenderer | null>(null);
  const [useFallback, setUseFallback] = useState(false);
  const [tool, setTool] = useState<ActiveTool>('pen');
  const [penColor, setPenColor] = useState(display.inkColor || '#b91c1c');
  const [penWidth, setPenWidth] = useState(3.5);
  const [calloutText, setCalloutText] = useState('Good working — justify the second step.');
  const [draftStroke, setDraftStroke] = useState<Stroke | null>(null);
  const [erasePreview, setErasePreview] = useState<Stroke[] | null>(null);
  const [glReady, setGlReady] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const drawingRef = useRef<Stroke | null>(null);
  const eraseRemovedRef = useRef<Set<string>>(new Set());
  const eraseBaseRef = useRef<Stroke[]>([]);

  const visibleStrokes = erasePreview ?? (draftStroke ? [...snapshot.strokes, draftStroke] : snapshot.strokes);
  const visibleRef = useRef(visibleStrokes);
  visibleRef.current = visibleStrokes;

  // ---- WebGPU init (with Canvas 2D fallback) -------------------------------
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    RedMarkerRenderer.create(canvas).then(renderer => {
      if (cancelled) { renderer?.destroy(); return; }
      if (renderer) {
        rendererRef.current = renderer;
        setUseFallback(false);
        setGlReady(true);
      } else {
        rendererRef.current = null;
        setUseFallback(true);
        setGlReady(true);
      }
    });
    return () => {
      cancelled = true;
      rendererRef.current?.destroy();
      rendererRef.current = null;
    };
  }, []);

  // ---- Background texture upload -------------------------------------------
  useEffect(() => {
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      imgRef.current = img;
      const renderer = rendererRef.current;
      if (renderer) void renderer.setBackgroundImage(img);
    };
    img.src = paper.src;
    return () => { cancelled = true; };
  }, [paper.src, glReady]);

  // ---- Sizing + render loop -------------------------------------------------
  const renderFrame = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const rect = wrap.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const bw = Math.round(rect.width * dpr);
    const bh = Math.round(rect.height * dpr);
    const renderer = rendererRef.current;
    if (renderer && !useFallback) {
      renderer.resize(bw, bh);
      renderer.render(visibleRef.current, paper.width, paper.height);
      return;
    }
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, bw, bh);
    if (imgRef.current) ctx.drawImage(imgRef.current, 0, 0, bw, bh);
    drawStrokes2D(ctx, visibleRef.current, bw / paper.width);
  }, [paper.width, paper.height, useFallback]);

  useEffect(() => { renderFrame(); }, [renderFrame, visibleStrokes, snapshot]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => renderFrame());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [renderFrame]);

  // ---- Pointer drawing ------------------------------------------------------
  const toSheet = (e: React.PointerEvent): StrokePoint => {
    const el = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return {
      x: ((e.clientX - el.left) / Math.max(1, el.width)) * paper.width,
      y: ((e.clientY - el.top) / Math.max(1, el.height)) * paper.height,
      pressure: typeof e.pressure === 'number' && e.pressure > 0 ? e.pressure : 0.75,
      timestamp: Date.now(),
    };
  };

  const commitSnapshot = (label: string, next: Partial<Snapshot>) =>
    commit(label, {
      strokes: next.strokes ?? snapshot.strokes,
      manualMarks: next.manualMarks ?? snapshot.manualMarks,
      gradingMarks: next.gradingMarks ?? snapshot.gradingMarks,
    });

  const eraseAt = (p: StrokePoint) => {
    const R = 26;
    eraseBaseRef.current = eraseBaseRef.current.filter(st => {
      if (eraseRemovedRef.current.has(st.id)) return false;
      const hit = st.points.some(pt => Math.hypot(pt.x - p.x, pt.y - p.y) <= R);
      if (hit) eraseRemovedRef.current.add(st.id);
      return !hit;
    });
    setErasePreview([...eraseBaseRef.current]);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const p = toSheet(e);
    if (tool === 'pen' || tool === 'highlighter') {
      const stroke: Stroke = {
        id: uid('stroke'),
        color: tool === 'highlighter' ? penColor : penColor,
        width: tool === 'highlighter' ? penWidth * 3.2 : penWidth,
        points: [p],
        tool,
      };
      drawingRef.current = stroke;
      setDraftStroke(stroke);
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    } else if (tool === 'eraser') {
      eraseBaseRef.current = snapshot.strokes;
      eraseRemovedRef.current = new Set();
      eraseAt(p);
    } else if (tool === 'callout' || tool === 'underline' || tool === 'strike' || tool === 'circle') {
      const mark: ManualMark = {
        id: uid('mark'),
        questionId: 'Q1',
        type: tool,
        position: { x: p.x, y: p.y },
        content: tool === 'callout' ? calloutText.trim() : '',
        color: penColor,
      };
      commitSnapshot('Add callout', { manualMarks: [...snapshot.manualMarks, mark] });
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const p = toSheet(e);
    if (drawingRef.current) {
      const last = drawingRef.current.points[drawingRef.current.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 1.5) return;
      const next = { ...drawingRef.current, points: [...drawingRef.current.points, p] };
      drawingRef.current = next;
      setDraftStroke(next);
    } else if (tool === 'eraser' && erasePreview) {
      eraseAt(p);
    }
  };

  const onPointerUp = () => {
    if (drawingRef.current) {
      const finished = drawingRef.current;
      drawingRef.current = null;
      setDraftStroke(null);
      commitSnapshot(finished.tool === 'highlighter' ? 'Highlight stroke' : 'Pen stroke', {
        strokes: [...snapshot.strokes, finished],
      });
    }
    if (erasePreview) {
      const removed = eraseRemovedRef.current.size;
      const next = erasePreview;
      setErasePreview(null);
      if (removed > 0) commitSnapshot('Erase strokes', { strokes: next });
    }
  };

  const updateGradingMark = (idx: number, patch: Partial<GradingMark>) => {
    const next = snapshot.gradingMarks.map((m, i) => (i === idx ? { ...m, ...patch } : m));
    commitSnapshot(patch.userOverride ? 'Override AI mark' : 'Toggle AI mark', { gradingMarks: next });
  };

  const removeManualMark = (id: string) =>
    commitSnapshot('Delete mark', { manualMarks: snapshot.manualMarks.filter(m => m.id !== id) });

  const duplicateManualMark = (mark: ManualMark) => {
    const copy: ManualMark = {
      ...mark,
      id: uid('mark'),
      position: { x: mark.position.x + 18, y: mark.position.y + 18 },
    };
    commitSnapshot('Duplicate mark', { manualMarks: [...snapshot.manualMarks, copy] });
  };

  const accepted = snapshot.gradingMarks.filter(m => m.accepted);
  const awarded = snapshot.gradingMarks.reduce(
    (s, m) => s + (m.accepted ? m.maxPoints - m.pointsDeducted : m.maxPoints), 0);
  const maxTotal = snapshot.gradingMarks.reduce((s, m) => s + m.maxPoints, 0);
  const toolDef = TOOL_DEFS.find(t => t.id === tool);
  const pct = (v: number, total: number) => `${(v / Math.max(1, total)) * 100}%`;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_330px]">
      {/* ---- Sheet + toolbar column ---- */}
      <div className="min-w-0">
        <div className="rm-card mb-3 flex flex-wrap items-center gap-1.5 p-2 sm:gap-2 sm:p-2.5" role="toolbar" aria-label="Annotation tools">
          {TOOL_DEFS.map(t => (
            <button key={t.id} type="button" onClick={() => setTool(t.id)} title={t.label}
              aria-pressed={tool === t.id}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold sm:text-[13px] ${t.cursor} ${
                tool === t.id ? 'rm-btn-active border' : 'rm-btn'}`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={t.icon} /></svg>
              <span className="hidden sm:inline">{t.label}</span>
            </button>
          ))}
          <span className="mx-1 hidden h-6 w-px sm:block" style={{ background: 'var(--border-hairline)' }} aria-hidden="true" />
          <div className="flex items-center gap-1.5" aria-label="Ink colour">
            {PEN_COLORS.map(c => (
              <button key={c.id} type="button" title={c.label} aria-label={`${c.label} ink`}
                onClick={() => { setPenColor(c.value); props.onDisplayChange({ ...display, inkColor: c.value }); }}
                className="h-7 w-7 cursor-pointer rounded-full border-2 transition"
                style={{
                  background: c.value,
                  borderColor: penColor === c.value ? 'var(--ink-primary)' : 'transparent',
                  transform: penColor === c.value ? 'scale(1.12)' : 'scale(1)',
                }} />
            ))}
          </div>
          <label className="ml-1 flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--ink-secondary)' }}>
            Width
            <input type="range" min={1.5} max={9} step={0.5} value={penWidth}
              onChange={e => setPenWidth(Number(e.target.value))} className="w-20 accent-[#b91c1c]" />
            <span className="rm-mono w-7">{penWidth.toFixed(1)}</span>
          </label>
          <span className="mx-1 hidden h-6 w-px sm:block" style={{ background: 'var(--border-hairline)' }} aria-hidden="true" />
          <button type="button" onClick={props.onUndo} disabled={!props.canUndo} title="Undo (Cmd/Ctrl+Z)"
            className="rm-btn cursor-pointer rounded-lg px-2.5 py-2 text-xs font-semibold disabled:cursor-default">↶ Undo</button>
          <button type="button" onClick={props.onRedo} disabled={!props.canRedo} title="Redo (Cmd/Ctrl+Shift+Z)"
            className="rm-btn cursor-pointer rounded-lg px-2.5 py-2 text-xs font-semibold disabled:cursor-default">↷ Redo</button>
        </div>

        {tool === 'callout' && (
          <div className="rm-card mb-3 flex flex-wrap items-center gap-2 p-2.5">
            <label htmlFor="rm-callout-text" className="rm-label">Callout text — then click the sheet to place it</label>
            <input id="rm-callout-text" type="text" value={calloutText}
              onChange={e => setCalloutText(e.target.value)}
              className="rm-input min-w-[220px] flex-1 px-3 py-2 text-sm" />
          </div>
        )}

        {/* Sheet surface: Layer 0 bg + Layer 1 strokes (canvas), Layer 2 overlay, Layer 3 selection */}
        <div ref={wrapRef} className="relative w-full overflow-hidden rounded-xl border shadow-sm"
          style={{ borderColor: 'var(--border-strong)', aspectRatio: `${paper.width} / ${paper.height}`, background: '#fff' }}>
          <canvas ref={canvasRef} className={`rm-gl absolute inset-0 h-full w-full ${toolDef?.cursor || 'cursor-default'}`}
            aria-label={useFallback ? 'Annotation canvas (Canvas 2D fallback)' : 'Annotation canvas (WebGPU)'} />
          {/* interaction surface */}
          <div className={`absolute inset-0 ${toolDef?.cursor || 'cursor-default'}`}
            style={{ touchAction: 'none' }}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove}
            onPointerUp={onPointerUp} onPointerLeave={onPointerUp}
            role="application" aria-label="Draw annotations on the exam sheet" />
          {/* Layer 2: AI marks + manual callouts */}
          <div className="pointer-events-none absolute inset-0">
            {snapshot.manualMarks.map(mark => {
              if (mark.type === 'callout') {
                if (!display.showCallouts) return null;
                return (
                  <div key={mark.id} className="rm-callout pointer-events-auto absolute max-w-[46%] cursor-pointer rounded-xl rounded-bl-sm border-[1.5px] bg-white px-3 py-1.5 shadow-sm"
                    style={{
                      left: pct(mark.position.x, paper.width), top: pct(mark.position.y, paper.height),
                      borderColor: 'var(--pen-red)', color: 'var(--pen-red)',
                    }}
                    onPointerDown={e => e.stopPropagation()}>
                    <span className="rm-hand block text-[17px] leading-tight font-semibold sm:text-xl">{mark.content || 'Note'}</span>
                    <span className="absolute -top-2 -right-2 flex gap-1">
                      <button type="button" title="Duplicate mark" aria-label="Duplicate mark"
                        onClick={() => duplicateManualMark(mark)}
                        className="grid h-5 w-5 cursor-copy place-items-center rounded-full border bg-white text-[10px] font-bold"
                        style={{ borderColor: 'var(--border-strong)', color: 'var(--ink-primary)' }}>⧉</button>
                      <button type="button" title="Delete mark" aria-label="Delete mark"
                        onClick={() => removeManualMark(mark.id)}
                        className="grid h-5 w-5 cursor-pointer place-items-center rounded-full border bg-white text-[11px] font-bold"
                        style={{ borderColor: 'var(--border-strong)', color: 'var(--pen-red)' }}>×</button>
                    </span>
                  </div>
                );
              }
              if (mark.type === 'underline') {
                return <div key={mark.id} aria-hidden="true" className="absolute h-[5px] w-[13%] rounded-full"
                  style={{ left: pct(mark.position.x, paper.width), top: pct(mark.position.y, paper.height), background: mark.color }} />;
              }
              if (mark.type === 'strike') {
                return <div key={mark.id} aria-hidden="true" className="absolute h-[4px] w-[13%] -rotate-3 rounded-full"
                  style={{ left: pct(mark.position.x, paper.width), top: pct(mark.position.y, paper.height), background: mark.color }} />;
              }
              return <div key={mark.id} aria-hidden="true" className="absolute rounded-[50%] border-[3px]"
                style={{
                  left: `calc(${pct(mark.position.x, paper.width)} - 26px)`, top: `calc(${pct(mark.position.y, paper.height)} - 16px)`,
                  width: 76, height: 42, borderColor: mark.color,
                }} />;
            })}
            {/* AI margin scores + locations */}
            {display.showAiMarks && display.showMarginScores && accepted.map((m, i) => m.location && (
              <span key={`margin-${m.questionId}-${i}`} className="rm-mono absolute rounded-md px-1.5 py-0.5 text-[11px] font-bold sm:text-xs"
                style={{
                  right: '2%', top: pct(m.location.y, paper.height),
                  background: 'var(--pen-red-tint)', color: 'var(--pen-red)',
                  border: '1px solid var(--pen-red)',
                }}>
                −{m.pointsDeducted}
              </span>
            ))}
            {display.showAiMarks && display.showCallouts && accepted.map((m, i) => m.location && (
              <span key={`aimark-${m.questionId}-${i}`} className="rm-hand absolute text-lg font-bold sm:text-2xl"
                style={{ left: pct(m.location.x, paper.width), top: pct(m.location.y, paper.height), color: 'var(--pen-red)' }}>
                {m.questionId} −{m.pointsDeducted}
              </span>
            ))}
            {display.showTotalStamp && maxTotal > 0 && (
              <div className="rm-stamp absolute right-[5%] bottom-[4%] rounded-lg px-4 py-2 text-center">
                <span className="rm-hand block text-2xl leading-none font-bold sm:text-3xl">
                  {Math.round(awarded * 10) / 10} / {maxTotal}
                </span>
              </div>
            )}
          </div>
        </div>
        <p className="rm-mono mt-2 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
          {useFallback
            ? 'WebGPU unavailable in this browser — Canvas 2D fallback active (same stroke data).'
            : 'WebGPU live stroke pipeline · vs_main / fs_main · Layer 0 sheet → Layer 1 ink → Layer 2 marks'}
          {' · '}Cmd/Ctrl+Z undo · Cmd/Ctrl+Shift+Z redo
        </p>
      </div>

      {/* ---- MarginsPanel + display + export ---- */}
      <aside className="flex min-w-0 flex-col gap-3">
        <section aria-label="AI grading marks" className="rm-card p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="rm-serif text-base font-semibold">AI marks</h3>
            <span className="rm-mono rounded-full px-2 py-0.5 text-[11px] font-bold"
              style={{ background: 'var(--pen-green-tint)', color: 'var(--pen-green)' }}>
              {Math.round(awarded * 10) / 10} / {maxTotal}
            </span>
          </div>
          <button type="button" onClick={props.onGrade} disabled={props.gradingBusy}
            className="rm-btn rm-btn-primary mt-3 w-full cursor-pointer px-3 py-2.5 text-sm font-bold disabled:cursor-wait">
            {props.gradingBusy ? 'Marking…' : `Run AI grading (${props.providerLabel})`}
          </button>
          {snapshot.gradingMarks.length === 0 ? (
            <p className="mt-3 text-sm" style={{ color: 'var(--ink-muted)' }}>
              No AI marks yet — run grading or ink your own strokes and callouts.
            </p>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {snapshot.gradingMarks.map((m, i) => (
                <li key={`${m.questionId}-${i}`} className="rounded-xl border p-3"
                  style={{ borderColor: m.accepted ? 'var(--pen-red)' : 'var(--border-hairline)', background: m.accepted ? 'var(--pen-red-tint)' : '#fff' }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rm-mono text-sm font-bold">{m.questionId}</span>
                    <span className="rm-mono text-sm font-bold" style={{ color: 'var(--pen-red)' }}>
                      −{m.pointsDeducted}<span style={{ color: 'var(--ink-muted)' }}> / {m.maxPoints}</span>
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-snug" style={{ color: 'var(--ink-secondary)' }}>{m.reason}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <button type="button" aria-pressed={m.accepted}
                      onClick={() => updateGradingMark(i, { accepted: !m.accepted })}
                      className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-bold ${m.accepted ? 'rm-btn-active' : 'rm-btn'}`}>
                      {m.accepted ? '✓ Accepted' : 'Accept'}
                    </button>
                    <button type="button" aria-pressed={m.userOverride}
                      onClick={() => updateGradingMark(i, { userOverride: !m.userOverride, accepted: !m.userOverride ? m.accepted : false })}
                      className="rm-btn cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-bold">
                      {m.userOverride ? 'Overridden' : 'Override'}
                    </button>
                    {m.aiSuggested && <span className="rm-mono text-[10px]" style={{ color: 'var(--ink-muted)' }}>AI suggested</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-label="Display preferences" className="rm-card p-4">
          <h3 className="rm-serif text-base font-semibold">Display</h3>
          <div className="mt-3 space-y-2.5 text-sm">
            {([
              ['showAiMarks', 'Show AI marks'],
              ['showCallouts', 'Show callouts'],
              ['showMarginScores', 'Show margin scores'],
              ['showTotalStamp', 'Show total stamp'],
            ] as [keyof DisplayPrefs, string][]).map(([key, label]) => (
              <label key={key} className="flex cursor-pointer items-center justify-between gap-3">
                <span>{label}</span>
                <input type="checkbox" className="h-4.5 w-4.5 accent-[#b91c1c]"
                  checked={!!display[key]}
                  onChange={e => props.onDisplayChange({ ...display, [key]: e.target.checked })} />
              </label>
            ))}
            <label className="flex items-center justify-between gap-3">
              <span>Ink colour</span>
              <input type="color" value={display.inkColor}
                onChange={e => { props.onDisplayChange({ ...display, inkColor: e.target.value }); setPenColor(e.target.value); }}
                className="h-8 w-12 cursor-pointer rounded border" style={{ borderColor: 'var(--border-strong)' }} />
            </label>
          </div>
        </section>

        <section aria-label="Export checked PDF" className="rm-card p-4">
          <h3 className="rm-serif text-base font-semibold">Checked PDF</h3>
          <p className="mt-1 text-xs" style={{ color: 'var(--ink-muted)' }}>
            Strokes and marks are baked into the PDF with jsPDF.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={props.onExportDownload} disabled={props.exporting}
              className="rm-btn rm-btn-primary cursor-pointer px-3 py-2.5 text-sm font-bold disabled:cursor-wait">
              {props.exporting ? 'Building…' : 'Download PDF'}
            </button>
            <button type="button" onClick={props.onExportOpen} disabled={props.exporting}
              className="rm-btn cursor-pointer px-3 py-2.5 text-sm font-bold disabled:cursor-wait">
              Open in window
            </button>
          </div>
        </section>
      </aside>
    </div>
  );
}
