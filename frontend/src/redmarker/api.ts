// RedMarker backend client: /api/config (mount-time config) + /api/grade.
import type { ConfigResponse, GradingMark, RedMarkerSettings } from './types';

export const FALLBACK_CONFIG: ConfigResponse = {
  providers: { gemini: true, kilo: true },
  models: {
    gemini: 'gemini-helium',
    kilo: 'nvidia/nemotron-3.5-super-vl:free',
  },
  defaultModel: 'gemini',
};

/** Fetch /api/config on mount; silently swallow errors and use defaults. */
export async function fetchRedMarkerConfig(): Promise<ConfigResponse> {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) return FALLBACK_CONFIG;
    const data = (await res.json().catch(() => null)) as ConfigResponse | null;
    if (!data || typeof data !== 'object') return FALLBACK_CONFIG;
    // The backend list is authoritative: never re-add a provider it dropped.
    const providers = data.providers && Object.keys(data.providers).length
      ? data.providers
      : FALLBACK_CONFIG.providers;
    return {
      providers,
      models: { ...FALLBACK_CONFIG.models, ...(data.models || {}) },
      defaultModel: data.defaultModel || 'gemini',
    };
  } catch {
    return FALLBACK_CONFIG; // errors swallowed per spec
  }
}

export interface GradeRequestQuestion {
  id: string;
  maxPoints: number;
}

/** Deterministic local marks — mirrors the server's key-free demo behaviour. */
export function localGradingMarks(
  questions: GradeRequestQuestion[],
  settings: RedMarkerSettings,
): GradingMark[] {
  let seed = 42;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  return questions
    .filter(q => q.maxPoints > 0)
    .map((q, i) => {
      const factor = settings.strictMode || settings.markingMode === 'strict' ? 0.4 : 0.25;
      const deducted = Math.round(rand() * q.maxPoints * factor * 10) / 10;
      return {
        questionId: q.id,
        maxPoints: q.maxPoints,
        pointsDeducted: deducted,
        reason: `Checked ${q.id}: ${settings.strictMode ? 'strict' : 'standard'} review found partial gaps.`,
        aiSuggested: true,
        userOverride: false,
        accepted: true,
        location: { x: 120 + (i % 3) * 40, y: 140 + i * 26 },
      };
    });
}

export interface GradingResult {
  marks: GradingMark[];
  /** 'ai' when the gateway marked the sheet; 'demo' for placeholder marks. */
  source: 'ai' | 'demo';
  warning?: string;
}

function normaliseMarks(raw: unknown): GradingMark[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((m: Partial<GradingMark>) => ({
    questionId: String(m.questionId),
    maxPoints: Number(m.maxPoints) || 0,
    pointsDeducted: Number(m.pointsDeducted) || 0,
    reason: String(m.reason || ''),
    aiSuggested: m.aiSuggested !== false,
    userOverride: !!m.userOverride,
    accepted: m.accepted !== false,
    location: m.location && Number.isFinite(m.location.x) && Number.isFinite(m.location.y)
      ? { x: Number(m.location.x), y: Number(m.location.y) }
      : undefined,
  }));
}

/**
 * Ask the RedMarker backend to mark the sheet. The sheet image is sent so the
 * AI can read it. The result says whether the marks came from AI or are demo
 * placeholders, so the UI never presents demo numbers as AI marks.
 */
export async function fetchGradingMarks(
  questions: GradeRequestQuestion[],
  settings: RedMarkerSettings,
  provider: string,
  sheetImage?: string,
): Promise<GradingResult> {
  const demo = (warning: string): GradingResult => ({
    marks: localGradingMarks(questions, settings),
    source: 'demo',
    warning,
  });
  try {
    const res = await fetch('/api/grade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questions, settings, provider, model: provider, image: sheetImage || '' }),
    });
    const data = (await res.json().catch(() => null)) as
      | { marks?: GradingMark[]; source?: string; warning?: string | null; error?: string }
      | null;
    if (!res.ok || !data || !Array.isArray(data.marks)) {
      return demo(data?.error || `Grading service returned HTTP ${res.status}.`);
    }
    return {
      marks: normaliseMarks(data.marks),
      source: data.source === 'ai' ? 'ai' : 'demo',
      warning: data.warning || undefined,
    };
  } catch {
    return demo('Could not reach the grading service, so demo marks are shown.');
  }
}
