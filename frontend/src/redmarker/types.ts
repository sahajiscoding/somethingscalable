// Core data model for the RedMarker live stroke rendering pipeline.
// Mirrors the implementation spec. Kept dependency-free so it can be shared
// across the WebGPU renderer, overlays, history and PDF export.

export type Tool = 'pen' | 'highlighter' | 'eraser';

export type MarkKind = 'callout' | 'underline' | 'strike' | 'circle';

export interface StrokePoint {
  x: number;
  y: number;
  pressure?: number;
  timestamp: number;
}

export interface Stroke {
  id: string;
  color: string;
  width: number;
  points: StrokePoint[];
  tool: Tool;
}

export interface ManualMark {
  id: string;
  questionId: string;
  type: MarkKind;
  position: { x: number; y: number };
  content: string;
  color: string;
}

export interface GradingMark {
  questionId: string;
  maxPoints: number;
  pointsDeducted: number;
  reason: string;
  aiSuggested: boolean;
  userOverride: boolean;
  accepted: boolean;
  location?: { x: number; y: number };
}

/** A single exam sheet that can be annotated. */
export interface Paper {
  id: string;
  name: string;
  /** Data URL of the uploaded image (PNG/JPEG). */
  src: string;
  /** Working (render) dimensions in sheet coordinates. */
  width: number;
  height: number;
  /** Natural image dimensions. */
  naturalWidth: number;
  naturalHeight: number;
}

export interface RedMarkerSettings {
  strictMode: boolean;
  deductHandwriting: boolean;
  handwritingMaxPenalty: number;
  deductMessyFramework: boolean;
  frameworkMaxPenalty: number;
  markingMode: 'normal' | 'strict';
  negativePenaltyType: 'fraction' | 'points';
  negativePenaltyValue: number;
  customInstructions: string;
}

export interface DisplayPrefs {
  showAiMarks: boolean;
  showCallouts: boolean;
  showMarginScores: boolean;
  showTotalStamp: boolean;
  inkColor: string;
}

export interface HistoryItem {
  id: string;
  label: string;
  timestamp: number;
  strokes: Stroke[];
  manualMarks: ManualMark[];
  gradingMarks: GradingMark[];
}

export interface ConfigResponse {
  providers: Record<string, boolean>;
  models: Record<string, string>;
  defaultModel?: string;
}

export const DEFAULT_SETTINGS: RedMarkerSettings = {
  strictMode: false,
  deductHandwriting: false,
  handwritingMaxPenalty: 2,
  deductMessyFramework: false,
  frameworkMaxPenalty: 3,
  markingMode: 'normal',
  negativePenaltyType: 'fraction',
  negativePenaltyValue: 0.25,
  customInstructions: '',
};

export const DEFAULT_DISPLAY: DisplayPrefs = {
  showAiMarks: true,
  showCallouts: true,
  showMarginScores: true,
  showTotalStamp: true,
  inkColor: '#b91c1c',
};

/** History stack cap required by the spec. */
export const HISTORY_CAP = 29;
/** Persisted slice of history. */
export const HISTORY_PERSIST = 12;

export const STORAGE_KEYS = {
  rules: 'redmark_rules_v1',
  history: 'redmark_history_v1',
  display: 'redmark_display_v1',
} as const;

export const PEN_COLORS = [
  { id: 'red', value: '#b91c1c', label: 'Red' },
  { id: 'blue', value: '#1d4ed8', label: 'Blue' },
  { id: 'green', value: '#15803d', label: 'Green' },
  { id: 'amber', value: '#b45309', label: 'Amber' },
] as const;
