// Undo/redo history for strokes + manual marks + grading marks.
// Stack capped at 29 entries (slice(-29)) per spec; keyboard shortcuts
// Cmd/Ctrl+Z (undo) and Cmd/Ctrl+Shift+Z (redo) are wired here.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HISTORY_CAP } from '../types';
import type { GradingMark, ManualMark, Stroke } from '../types';

export interface Snapshot {
  strokes: Stroke[];
  manualMarks: ManualMark[];
  gradingMarks: GradingMark[];
}

const clone = (s: Snapshot): Snapshot => ({
  strokes: s.strokes.map(st => ({ ...st, points: st.points.map(p => ({ ...p })) })),
  manualMarks: s.manualMarks.map(m => ({ ...m, position: { ...m.position } })),
  gradingMarks: s.gradingMarks.map(m => ({ ...m, location: m.location ? { ...m.location } : undefined })),
});

export function useRedMarkerHistory(initial: Snapshot) {
  const [present, setPresent] = useState<Snapshot>(initial);
  const pastRef = useRef<Snapshot[]>([]);
  const futureRef = useRef<Snapshot[]>([]);
  const [, force] = useState(0);
  const rerender = useCallback(() => force(n => n + 1), []);

  /** Commit a new snapshot (pushes the previous state onto the undo stack). */
  const commit = useCallback((next: Snapshot) => {
    pastRef.current = [...pastRef.current.slice(-(HISTORY_CAP - 1)), clone(presentRef.current)];
    // slice(-29) cap: keep at most 29 undo entries.
    pastRef.current = pastRef.current.slice(-HISTORY_CAP);
    futureRef.current = [];
    setPresent(clone(next));
    presentRef.current = clone(next);
    rerender();
  }, [rerender]);

  // Keep a ref of the latest present for use inside commit without stale closures.
  const presentRef = useRef<Snapshot>(initial);
  useEffect(() => { presentRef.current = present; }, [present]);

  const undo = useCallback(() => {
    const prev = pastRef.current.pop();
    if (!prev) return;
    futureRef.current = [...futureRef.current.slice(-(HISTORY_CAP - 1)), clone(presentRef.current)].slice(-HISTORY_CAP);
    setPresent(prev);
    presentRef.current = prev;
    rerender();
  }, [rerender]);

  const redo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) return;
    pastRef.current = [...pastRef.current, clone(presentRef.current)].slice(-HISTORY_CAP);
    setPresent(next);
    presentRef.current = next;
    rerender();
  }, [rerender]);

  const canUndo = pastRef.current.length > 0;
  const canRedo = futureRef.current.length > 0;
  const undoDepth = pastRef.current.length;

  // Keyboard shortcuts: Cmd/Ctrl+Z undo, Cmd/Ctrl+Shift+Z (and Ctrl+Y) redo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && e.shiftKey) { e.preventDefault(); redo(); }
      else if (key === 'z') { e.preventDefault(); undo(); }
      else if (key === 'y') { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  return useMemo(() => ({
    snapshot: present,
    commit,
    undo,
    redo,
    canUndo,
    canRedo,
    undoDepth,
  }), [present, commit, undo, redo, canUndo, canRedo, undoDepth]);
}
