// localStorage persistence for RedMarker rules, display prefs and history.
import {
  DEFAULT_DISPLAY,
  DEFAULT_SETTINGS,
  HISTORY_PERSIST,
  STORAGE_KEYS,
  type DisplayPrefs,
  type HistoryItem,
  type RedMarkerSettings,
} from './types';

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage may be unavailable (private mode); keep the session usable. */
  }
}

export function loadSettings(): RedMarkerSettings {
  const raw = safeGet(STORAGE_KEYS.rules);
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(raw) as Partial<RedMarkerSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: RedMarkerSettings): void {
  safeSet(STORAGE_KEYS.rules, JSON.stringify(settings));
}

export function loadDisplay(): DisplayPrefs {
  const raw = safeGet(STORAGE_KEYS.display);
  if (!raw) return { ...DEFAULT_DISPLAY };
  try {
    const parsed = JSON.parse(raw) as Partial<DisplayPrefs>;
    return { ...DEFAULT_DISPLAY, ...parsed };
  } catch {
    return { ...DEFAULT_DISPLAY };
  }
}

export function saveDisplay(display: DisplayPrefs): void {
  safeSet(STORAGE_KEYS.display, JSON.stringify(display));
}

export function loadHistory(): HistoryItem[] {
  const raw = safeGet(STORAGE_KEYS.history);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as HistoryItem[];
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(-HISTORY_PERSIST);
  } catch {
    return [];
  }
}

/** Persist the most recent items only (spec: last 12). */
export function saveHistory(history: HistoryItem[]): void {
  const slice = history.slice(-HISTORY_PERSIST);
  safeSet(STORAGE_KEYS.history, JSON.stringify(slice));
}
