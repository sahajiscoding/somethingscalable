// RedMarker entry view: ConfigLoader (/api/config on mount) + ViewRouter
// ("papers" gallery | "sheet" viewer) + SettingsPanel + HistoryPanel.
// Additive to WeHelpTeachers — mounted only for the `redmarker` nav view.
import { useCallback, useEffect, useRef, useState } from 'react';
import SheetViewer from './components/SheetViewer';
import { HistoryPanel, SettingsPanel } from './components/Panels';
import { fetchGradingMarks, fetchRedMarkerConfig, FALLBACK_CONFIG } from './api';
import { downloadPdf, openPdfInNewWindow } from './exportPdf';
import { useRedMarkerHistory, type Snapshot } from './hooks/useRedMarkerHistory';
import {
  loadDisplay,
  loadHistory,
  loadSettings,
  saveDisplay,
  saveHistory,
  saveSettings,
} from './storage';
import type { ConfigResponse, HistoryItem, Paper } from './types';
import './redmarker.css';

type Mode = 'papers' | 'sheet';

const QUESTIONS = [
  { id: 'Q1', maxPoints: 10 },
  { id: 'Q2', maxPoints: 10 },
  { id: 'Q3', maxPoints: 15 },
  { id: 'Q4', maxPoints: 15 },
];

const MAX_DIM = 1400;

function fileToPaper(file: File): Promise<Paper | null> {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => {
      const src = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, MAX_DIM / Math.max(img.naturalWidth, img.naturalHeight));
        resolve({
          id: `paper-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: file.name.replace(/\.[^.]+$/, '') || 'Exam sheet',
          src,
          width: Math.round(img.naturalWidth * scale),
          height: Math.round(img.naturalHeight * scale),
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
        });
      };
      img.onerror = () => resolve(null);
      img.src = src;
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/** Hand-drawn-look sample answer sheet so the studio works with zero uploads. */
function makeSamplePaper(): Paper {
  const W = 1240;
  const H = 1754;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  ctx.fillStyle = '#fdfdfb';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#dfe3e8';
  ctx.lineWidth = 2;
  for (let y = 150; y < H - 60; y += 64) {
    ctx.beginPath(); ctx.moveTo(70, y); ctx.lineTo(W - 70, y); ctx.stroke();
  }
  ctx.strokeStyle = '#f3c4c4';
  ctx.beginPath(); ctx.moveTo(130, 90); ctx.lineTo(130, H - 60); ctx.stroke();

  ctx.fillStyle = '#161616';
  ctx.font = '700 44px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('Science — Term Examination', W / 2, 84);
  ctx.font = '400 25px Georgia, serif';
  ctx.fillStyle = '#52524e';
  ctx.textAlign = 'left';
  ctx.fillText('Name:  Aarav Sharma', 160, 140);
  ctx.fillText('Class:  IX-B', 800, 140);

  const blocks: { q: string; a: string[] }[] = [
    {
      q: 'Q1. What is photosynthesis? (10)',
      a: ['Plants make food using sunlight, water and', 'carbon dioxide to produce glucose and oxygen.'],
    },
    {
      q: 'Q2. State Newton’s second law. (10)',
      a: ['Force equals mass × acceleration.', 'It explains motion when forces are unbalanced.'],
    },
    {
      q: 'Q3. Draw and label a simple circuit. (15)',
      a: ['Battery → switch → bulb → back to battery.', '(diagram drawn in rough book)'],
    },
    {
      q: 'Q4. Why is the sky blue? Explain. (15)',
      a: ['Air molecules scatter blue light more than', 'other colours — Rayleigh scattering.'],
    },
  ];
  let y = 250;
  for (const b of blocks) {
    ctx.fillStyle = '#161616';
    ctx.font = '700 31px Georgia, serif';
    ctx.fillText(b.q, 160, y);
    y += 52;
    ctx.fillStyle = '#232834';
    ctx.font = '600 33px "Segoe Script", "Comic Sans MS", cursive';
    for (const line of b.a) {
      ctx.fillText(line, 175, y);
      y += 58;
    }
    y += 78;
  }
  ctx.textAlign = 'left';
  return {
    id: 'paper-sample',
    name: 'Sample answer sheet — Science',
    src: c.toDataURL('image/png'),
    width: W, height: H, naturalWidth: W, naturalHeight: H,
  };
}

export default function RedMarkerView() {
  const [config, setConfig] = useState<ConfigResponse>(FALLBACK_CONFIG);
  const [provider, setProvider] = useState('gemini');
  const [mode, setMode] = useState<Mode>('papers');
  const [papers, setPapers] = useState<Paper[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [settings, setSettings] = useState(loadSettings);
  const [display, setDisplay] = useState(loadDisplay);
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>(loadHistory);
  const [showSettings, setShowSettings] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [gradingBusy, setGradingBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const seededRef = useRef(false);

  const history = useRedMarkerHistory({ strokes: [], manualMarks: [], gradingMarks: [] });
  const snapshot = history.snapshot;

  // ConfigLoader: fetch /api/config on mount (errors swallowed in api.ts).
  useEffect(() => {
    let cancelled = false;
    fetchRedMarkerConfig().then(cfg => {
      if (cancelled) return;
      setConfig(cfg);
      const def = cfg.defaultModel || 'gemini';
      if (cfg.providers[def]) setProvider(def);
    });
    return () => { cancelled = true; };
  }, []);

  // Seed one sample sheet so the studio is immediately usable.
  useEffect(() => {
    if (seededRef.current) return;
    seededRef.current = true;
    const sample = makeSamplePaper();
    setPapers([sample]);
    setSelectedId(sample.id);
  }, []);

  const commit = useCallback((label: string, next: Snapshot) => {
    history.commit(next);
    setHistoryItems(prev => {
      const item: HistoryItem = {
        id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        label,
        timestamp: Date.now(),
        strokes: next.strokes,
        manualMarks: next.manualMarks,
        gradingMarks: next.gradingMarks,
      };
      const arr = [...prev, item].slice(-12);
      saveHistory(arr);
      return arr;
    });
    // history.commit identity changes each render; keep eslint quiet via ref-free deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history.commit]);

  const restoreHistory = useCallback((item: HistoryItem) => {
    history.commit({
      strokes: item.strokes,
      manualMarks: item.manualMarks,
      gradingMarks: item.gradingMarks,
    });
    setNotice(`Restored “${item.label}”.`);
  }, [history.commit]);

  const handleSettings = (next: typeof settings) => {
    setSettings(next);
    saveSettings(next);
  };

  const handleDisplay = (next: typeof display) => {
    setDisplay(next);
    saveDisplay(next);
  };

  const addFiles = async (files: FileList | File[]) => {
    const images = Array.from(files).filter(f => f.type.startsWith('image/'));
    if (!images.length) {
      setNotice('Please choose image files (PNG or JPG) of exam sheets.');
      return;
    }
    const loaded = (await Promise.all(images.map(fileToPaper))).filter((p): p is Paper => !!p);
    if (loaded.length) {
      setPapers(prev => [...loaded, ...prev]);
      setSelectedId(loaded[0].id);
      setNotice(`Loaded ${loaded.length} sheet${loaded.length > 1 ? 's' : ''} — open one to start marking.`);
    }
  };

  const removePaper = (id: string) => {
    setPapers(prev => {
      const next = prev.filter(p => p.id !== id);
      if (selectedId === id) setSelectedId(next[0]?.id ?? null);
      return next;
    });
  };

  const selected = papers.find(p => p.id === selectedId) || papers[0] || null;

  const runGrading = async () => {
    if (!selected) {
      setNotice('Load an exam sheet first, then run AI grading.');
      return;
    }
    setGradingBusy(true);
    setNotice(null);
    try {
      const result = await fetchGradingMarks(QUESTIONS, settings, provider, selected.src);
      commit('AI grading marks', { ...snapshot, gradingMarks: result.marks });
      const count = result.marks.length;
      if (result.source === 'ai') {
        setNotice(`AI grading (${config.models[provider] || provider}) suggested ${count} marks — accept or override each one in the margin panel.`);
      } else {
        setNotice(`Demo marks (not AI) for ${count} questions. ${result.warning ?? ''}`.trim());
      }
    } finally {
      setGradingBusy(false);
    }
  };

  const exportData = () => selected && ({
    paper: selected, strokes: snapshot.strokes, manualMarks: snapshot.manualMarks,
    gradingMarks: snapshot.gradingMarks, display,
  });

  const onDownload = async () => {
    const data = exportData();
    if (!data) return;
    setExporting(true);
    try { await downloadPdf(data); setNotice('Checked PDF downloading (data URI via jsPDF).'); }
    catch { setNotice('PDF export failed in this browser — try “Open in window”.'); }
    finally { setExporting(false); }
  };

  const onOpen = async () => {
    const data = exportData();
    if (!data) return;
    setExporting(true);
    try { await openPdfInNewWindow(data); }
    catch { setNotice('Could not open the PDF window — pop-ups may be blocked.'); }
    finally { setExporting(false); }
  };

  const enabledProviders = Object.entries(config.providers).filter(([, on]) => on).map(([k]) => k);
  const providerModel = config.models[provider] || provider;

  return (
    <div className="rm-root rounded-3xl border p-3 shadow-[0_18px_50px_rgba(0,0,0,.35)] sm:p-5 lg:p-6"
      style={{ borderColor: 'var(--border-strong)' }}>
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="rm-mono text-[11px] font-bold tracking-[0.18em] uppercase" style={{ color: 'var(--pen-red)' }}>
            RedMarker · live grading studio
          </p>
          <h2 className="rm-serif mt-1 text-2xl font-semibold sm:text-3xl">Mark sheets in red ink, live on the GPU</h2>
          <p className="mt-1 max-w-2xl text-sm" style={{ color: 'var(--ink-secondary)' }}>
            Ink strokes render through a WebGPU pipeline over the scanned sheet; AI marks, callouts and the total
            stamp bake into a checked PDF. Everything below is new — the rest of WeHelpTeachers is untouched.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="block">
            <span className="sr-only">AI grading model</span>
            <select value={provider} onChange={e => setProvider(e.target.value)}
              className="rm-select cursor-pointer px-2.5 py-2 text-sm font-semibold" aria-label="AI grading model">
              {(enabledProviders.length ? enabledProviders : ['gemini']).map(p => (
                <option key={p} value={p}>{p} · {config.models[p] || p}</option>
              ))}
            </select>
          </label>
          <button type="button" aria-pressed={showSettings} onClick={() => setShowSettings(v => !v)}
            className={`rm-btn cursor-pointer px-3 py-2 text-sm font-semibold ${showSettings ? 'rm-btn-active' : ''}`}>⚙ Marking rules</button>
          <button type="button" aria-pressed={showHistory} onClick={() => setShowHistory(v => !v)}
            className={`rm-btn cursor-pointer px-3 py-2 text-sm font-semibold ${showHistory ? 'rm-btn-active' : ''}`}>🕘 History</button>
        </div>
      </header>
      <p className="rm-mono mt-2 truncate text-[11px]" style={{ color: 'var(--ink-muted)' }} title={providerModel}>
        /api/config · default model <b>gemini</b> · active {providerModel}
      </p>

      {notice && (
        <div role="status" className="mt-3 flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm"
          style={{ borderColor: 'var(--border-strong)', background: 'var(--surface)' }}>
          <span>{notice}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)} className="cursor-pointer font-bold" style={{ color: 'var(--pen-red)' }}>×</button>
        </div>
      )}

      {showSettings && <div className="mt-4"><SettingsPanel settings={settings} onChange={handleSettings} /></div>}
      {showHistory && (
        <div className="mt-4">
          <HistoryPanel items={historyItems} undoDepth={history.undoDepth} onRestore={restoreHistory} />
        </div>
      )}

      {/* ViewRouter: papers | sheet */}
      {mode === 'papers' ? (
        <section aria-label="Exam sheet gallery" className="mt-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rm-card flex min-h-[220px] flex-col items-center justify-center gap-3 border-dashed p-5 text-center"
              style={{ borderStyle: 'dashed', borderColor: 'var(--border-strong)' }}
              onDragOver={e => e.preventDefault()}
              onDrop={e => { e.preventDefault(); void addFiles(e.dataTransfer.files); }}>
              <span className="rm-hand text-3xl font-bold" style={{ color: 'var(--pen-red)' }}>New sheet</span>
              <p className="text-sm" style={{ color: 'var(--ink-secondary)' }}>
                Drop scanned answer-sheet images here, or browse. PNG/JPG, kept on-device via data URLs.
              </p>
              <button type="button" onClick={() => fileInputRef.current?.click()}
                className="rm-btn rm-btn-primary cursor-pointer px-4 py-2 text-sm font-bold">
                Upload sheets
              </button>
              <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden"
                aria-label="Upload exam sheet images"
                onChange={e => { void addFiles(e.target.files || []); e.target.value = ''; }} />
            </div>
            {papers.map(paper => (
              <article key={paper.id} className="rm-card overflow-hidden">
                <img src={paper.src} alt={`Exam sheet: ${paper.name}`}
                  className="h-44 w-full cursor-pointer object-cover object-top transition hover:opacity-90"
                  role="button" tabIndex={0}
                  onClick={() => { setSelectedId(paper.id); setMode('sheet'); }}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedId(paper.id); setMode('sheet'); } }} />
                <div className="flex items-center gap-2 p-3.5">
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-bold">{paper.name}</h3>
                    <p className="rm-mono text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                      {paper.naturalWidth}×{paper.naturalHeight}px
                    </p>
                  </div>
                  <button type="button"
                    onClick={() => { setSelectedId(paper.id); setMode('sheet'); }}
                    className="rm-btn rm-btn-primary shrink-0 cursor-pointer px-3 py-1.5 text-xs font-bold">
                    Open &amp; mark
                  </button>
                  <button type="button" aria-label={`Remove ${paper.name}`} onClick={() => removePaper(paper.id)}
                    className="rm-btn shrink-0 cursor-pointer px-2.5 py-1.5 text-xs font-bold" style={{ color: 'var(--pen-red)' }}>✕</button>
                </div>
              </article>
            ))}
          </div>
          {papers.length === 0 && (
            <p className="mt-4 text-center text-sm" style={{ color: 'var(--ink-muted)' }}>
              No sheets yet — upload an image above to begin.
            </p>
          )}
        </section>
      ) : selected ? (
        <section aria-label="Sheet viewer" className="mt-5">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setMode('papers')}
              className="rm-btn cursor-pointer px-3 py-2 text-sm font-semibold">← All sheets</button>
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-base font-bold">{selected.name}</h3>
              <p className="rm-mono text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                {selected.width}×{selected.height} working · {selected.naturalWidth}×{selected.naturalHeight} original
              </p>
            </div>
          </div>
          <SheetViewer
            paper={selected}
            snapshot={snapshot}
            display={display}
            onDisplayChange={handleDisplay}
            commit={commit}
            canUndo={history.canUndo}
            canRedo={history.canRedo}
            onUndo={history.undo}
            onRedo={history.redo}
            onGrade={() => void runGrading()}
            gradingBusy={gradingBusy}
            providerLabel={providerModel}
            onExportDownload={() => void onDownload()}
            onExportOpen={() => void onOpen()}
            exporting={exporting}
          />
        </section>
      ) : (
        <p className="mt-5 text-sm" style={{ color: 'var(--ink-muted)' }}>No sheet selected.</p>
      )}
    </div>
  );
}
