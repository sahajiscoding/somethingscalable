import { useCallback, useEffect, useState } from 'react';
import PatternWaves from './components/PatternWaves.jsx';
import { checkBackend, DEFAULT_MODEL_ID, type BackendState } from './lib/api';
import {
  EMPTY_ANALYTICS,
  EMPTY_CRITERIA,
  EMPTY_FILES,
  recordInto,
  type AnalyticsState,
  type CriteriaState,
  type DocFiles,
} from './lib/sim';
import { VIEWS, type View } from './lib/view';
import { loadNotes, saveNotes, type Note } from './lib/notes';
import Analytics from './views/Analytics';
import Compressor from './views/Compressor';
import Generator from './views/Generator';
import Grading from './views/Grading';
import Home from './views/Home';
import Notes from './views/Notes';
import Practice from './views/Practice';
import RedMarkerView from './redmarker/RedMarkerView';
import Rubrics from './views/Rubrics';

const NAV: { key: View; label: string; icon: string }[] = [
  {
    key: 'home',
    label: 'Home',
    icon: 'm3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M9 22 V12 h6 v10',
  },
  {
    key: 'grading',
    label: 'Exam Grading',
    icon: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2 v6 h6 M16 13 H8 M16 17 H8',
  },
  {
    key: 'compressor',
    label: 'Media Compressor',
    icon: 'M4 16v1a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-1 M16 8l-4-4-4 4 M12 4v12',
  },
  {
    key: 'generator',
    label: 'Generate Exam',
    icon: 'm12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3Z',
  },
  {
    key: 'rubrics',
    label: 'Rubric Studio',
    icon: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12z M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  },
  {
    key: 'notes',
    label: 'Notes',
    icon: 'M8 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3 M16 3h5v5 M10 14 21 3 M8 8h3 M8 12h2',
  },
  {
    key: 'practice',
    label: 'Practice Questions',
    icon: 'M9 9a3 3 0 1 1 5.7 1.3c-.9 1.2-2.7 1.6-2.7 3.7 M12 18h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',
  },
  {
    key: 'analytics',
    label: 'Analytics',
    icon: 'M18 20 V10 M12 20 V4 M6 20 v-6',
  },
  {
    key: 'redmarker',
    label: 'RedMarker',
    icon: 'M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z',
  },
];

export default function App() {
  const [view, setView] = useState<View>(() => {
    const h = window.location.hash.replace('#', '');
    return (VIEWS as string[]).includes(h) ? (h as View) : 'home';
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [files, setFiles] = useState<DocFiles>(EMPTY_FILES);
  const [strict, setStrict] = useState(false);
  const [criteria, setCriteria] = useState<CriteriaState>(EMPTY_CRITERIA);
  const [modelOverride, setModelOverride] = useState('');
  const [live, setLive] = useState(true);
  const [backend, setBackend] = useState<BackendState>({ ok: false, model: DEFAULT_MODEL_ID, hasKey: false });
  const [demoRequest, setDemoRequest] = useState(0);
  const [analytics, setAnalytics] = useState<AnalyticsState>(EMPTY_ANALYTICS);
  const [notes, setNotes] = useState<Note[]>(() => {
    try {
      return loadNotes(window.localStorage);
    } catch {
      return [];
    }
  });
  const [graderNotice, setGraderNotice] = useState<{ id: number; msg: string } | null>(null);
  const [markingMode, setMarkingMode] = useState<'standard' | 'negative' | 'non_negative'>('standard');
  const [negativeMarksValue, setNegativeMarksValue] = useState(0);

  useEffect(() => {
    checkBackend().then(setBackend).catch(() => undefined);
  }, []);

  useEffect(() => {
    try {
      saveNotes(window.localStorage, notes);
    } catch {
      // Notes remain usable for this session when browser storage is unavailable.
    }
  }, [notes]);

  const navigate = useCallback((v: View) => {
    setView(v);
    setMobileMenuOpen(false);
    window.history.replaceState(null, '', `#${v}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    // Move keyboard and screen-reader focus to the new page, without scrolling.
    window.requestAnimationFrame(() => {
      document.getElementById('main')?.focus({ preventScroll: true });
    });
  }, []);

  useEffect(() => {
    const onHash = () => {
      const h = window.location.hash.replace('#', '');
      if ((VIEWS as string[]).includes(h)) {
        setView(h as View);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const toggleCriterion = useCallback((k: string) => {
    setCriteria(prev => ({ ...prev, [k]: !prev[k] }));
  }, []);

  const handleRecord = useCallback((awarded: number, total: number, impact: Record<string, number>) => {
    setAnalytics(prev => recordInto(prev, awarded, total, impact));
  }, []);

  const handleSendToGrader = useCallback((paper: File, key: File) => {
    setFiles(prev => ({ ...prev, paper, key }));
    setGraderNotice({ id: Date.now(), msg: '✓ Generated paper & key loaded into the upload bay — now add the student sheet and run evaluation.' });
    navigate('grading');
  }, [navigate]);

  const handleSendMediaToGrader = useCallback((file: File, role: 'paper' | 'key' | 'sheet') => {
    setFiles(prev => ({ ...prev, [role]: file }));
    const labels = { paper: 'Question paper', key: 'Answer key', sheet: 'Student sheet' };
    setGraderNotice({ id: Date.now(), msg: `✓ Compressed ${labels[role]} loaded into the upload bay — ready to grade.` });
    navigate('grading');
  }, [navigate]);

  return (
    <>
      {view === 'home' && (
        <div className="pointer-events-none fixed inset-0 z-0" aria-hidden="true">
          <PatternWaves
            speed={0.4}
            size={40}
            strokeWidth={1.2}
            color="rgba(129, 199, 132, 0.28)"
            style={{ width: '100%', height: '100%' }}
          />
        </div>
      )}

      <a href="#main" className="skip-link">Skip to main content</a>

      <div className="relative z-10 mx-auto max-w-[1240px] px-4 pt-3 pb-16 sm:pt-4">
        <div className="sticky top-2 z-[90] mx-auto mb-5 w-full md:hidden">
          <nav aria-label="Mobile main navigation" className="rounded-2xl border border-white/10 bg-black/60 p-2 shadow-[0_8px_24px_rgba(0,0,0,.4)] backdrop-blur-xl">
            <div className="flex items-center justify-between gap-2">
              <button type="button" onClick={() => navigate('home')} aria-label="WeHelpTeachers home" className="flex min-h-11 min-w-0 items-center gap-2 rounded-xl px-1.5 text-left text-white">
                <span aria-hidden="true" className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-gradient-to-br from-pine to-[#3b7a53] text-sm font-extrabold text-[#0f1a13]">WH</span>
                <span className="truncate text-sm font-bold tracking-tight">WeHelpTeachers</span>
              </button>
              <button
                type="button"
                aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
                aria-expanded={mobileMenuOpen}
                aria-controls="mobile-primary-menu"
                onClick={() => setMobileMenuOpen(open => !open)}
                className="flex min-h-11 flex-none items-center gap-2 rounded-xl border border-white/10 bg-white/[.06] px-3.5 text-sm font-semibold text-white/85 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="h-4 w-4"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
                <span>Menu</span>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`h-3.5 w-3.5 transition-transform ${mobileMenuOpen ? 'rotate-180' : ''}`}><path d="m6 9 6 6 6-6" /></svg>
              </button>
            </div>
            {mobileMenuOpen && (
              <div id="mobile-primary-menu" className="mt-2 border-t border-white/[.08] pt-2.5">
                <div role="tablist" aria-label="App sections" className="grid grid-cols-2 gap-1.5">
                  {NAV.map(item => (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={view === item.key}
                      onClick={() => navigate(item.key)}
                      className={`flex min-h-11 min-w-0 items-center gap-2.5 rounded-xl px-3 text-left text-[13px] font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-mint ${view === item.key ? 'border border-mint/20 bg-mint/[.11] text-mint' : 'border border-transparent text-white/75 hover:bg-white/[.06]'}`}
                    >
                      <svg className="h-4 w-4 flex-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={item.icon} /></svg>
                      <span className="truncate">{item.label}</span>
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => navigate('grading')} className="mt-2 flex min-h-11 w-full items-center justify-center rounded-xl bg-white text-sm font-bold text-black transition hover:bg-white/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint">
                  Start grading
                </button>
              </div>
            )}
          </nav>
        </div>

        <nav
          aria-label="Main Navigation"
          className="sticky top-3.5 z-[90] mx-auto mb-7 hidden w-full max-w-full items-center gap-1 rounded-full border border-white/10 bg-black/45 p-2 shadow-[0_8px_24px_rgba(0,0,0,.4)] backdrop-blur-md md:flex"
        >
          <button
            type="button"
            onClick={() => navigate('home')}
            className="flex flex-none cursor-pointer items-center gap-2.5 border-none bg-transparent py-1 pr-2 pl-1 text-left text-white"
            aria-label="WeHelpTeachers home"
          >
            <span
              aria-hidden="true"
              className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-pine to-[#3b7a53] text-sm font-extrabold text-[#0f1a13]"
            >
              WH
            </span>
            <span className="hidden text-[15px] font-bold tracking-tight whitespace-nowrap lg:block">
              WeHelpTeachers
            </span>
          </button>
          <span aria-hidden="true" className="h-6 w-px flex-none bg-white/10" />
          <div role="tablist" className="flex min-w-0 flex-1 flex-wrap items-center justify-center gap-1">
            {NAV.map(t => (
              <button
                key={t.key}
                role="tab"
                aria-selected={view === t.key}
                aria-label={t.label}
                title={t.label}
                type="button"
                onClick={() => navigate(t.key)}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-full border border-transparent px-3.5 py-2 text-[13.5px] font-semibold whitespace-nowrap transition ${
                  view === t.key
                    ? 'bg-white/10 text-white'
                    : 'bg-transparent text-white/45 hover:bg-white/5 hover:text-white'
                }`}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d={t.icon} />
                </svg>
                <span className="hidden xl:block">{t.label}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => navigate('grading')}
            className="flex-none cursor-pointer rounded-full border-none bg-white px-4 py-2 text-[13px] font-bold whitespace-nowrap text-black transition hover:brightness-90"
          >
            Start grading
          </button>
        </nav>

        <main id="main" tabIndex={-1} className="outline-none">
          {view === 'home' && (
            <Home
              onNavigate={navigate}
              onTryDemo={() => {
                navigate('grading');
                setDemoRequest(n => n + 1);
              }}
              backendModel={backend.model}
              hasKey={backend.ok ? backend.hasKey : null}
            />
          )}
          {view === 'grading' && (
            <Grading
              files={files}
              setFiles={setFiles}
              strict={strict}
              setStrict={setStrict}
              criteria={criteria}
              toggleCriterion={toggleCriterion}
              modelOverride={modelOverride}
              setModelOverride={setModelOverride}
              live={live}
              setLive={setLive}
              backend={backend}
              demoRequest={demoRequest}
              notice={graderNotice}
              onRecord={handleRecord}
              onNavigate={navigate}
              markingMode={markingMode}
              setMarkingMode={setMarkingMode}
              negativeMarksValue={negativeMarksValue}
              setNegativeMarksValue={setNegativeMarksValue}
            />
          )}
          {view === 'compressor' && (
            <Compressor onNavigate={navigate} onSendToGrader={handleSendMediaToGrader} />
          )}
          {view === 'generator' && (
            <Generator
              modelOverride={modelOverride}
              setModelOverride={setModelOverride}
              onSendToGrader={handleSendToGrader}
            />
          )}
          {view === 'rubrics' && <Rubrics />}
          {view === 'notes' && <Notes notes={notes} onChange={setNotes} model={modelOverride} />}
          {view === 'practice' && <Practice model={modelOverride} />}
          {view === 'analytics' && <Analytics a={analytics} onReset={() => setAnalytics(EMPTY_ANALYTICS)} />}
          {view === 'redmarker' && <RedMarkerView />}
        </main>

        <footer className="mt-8 border-t border-white/10 pt-4 text-center text-xs text-white/45">
          WeHelpTeachers — offline demo runs fully in your browser. With <b>live AI grading</b> on, documents are sent
          to your own deployment&apos;s <code>/api</code> (extract → grade) and on to WHT Engine&apos;s AI Gateway. API keys stay
          on the server and are never hardcoded.
        </footer>
      </div>
    </>
  );
}
