// SettingsPanel (marking rules persisted to redmark_rules_v1) and
// HistoryPanel (persisted snapshots from redmark_history_v1).
import type { HistoryItem, RedMarkerSettings } from '../types';

interface SettingsPanelProps {
  settings: RedMarkerSettings;
  onChange: (next: RedMarkerSettings) => void;
}

export function SettingsPanel({ settings, onChange }: SettingsPanelProps) {
  const set = <K extends keyof RedMarkerSettings>(key: K, value: RedMarkerSettings[K]) =>
    onChange({ ...settings, [key]: value });

  return (
    <section aria-label="Marking rules" className="rm-card p-4 sm:p-5">
      <h3 className="rm-serif text-lg font-semibold">Marking rules</h3>
      <p className="mt-1 text-xs" style={{ color: 'var(--ink-muted)' }}>
        Saved automatically to <code className="rm-mono">redmark_rules_v1</code>.
      </p>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="flex cursor-pointer items-start gap-2.5">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#b91c1c]"
            checked={settings.strictMode}
            onChange={e => set('strictMode', e.target.checked)} />
          <span>
            <span className="block text-sm font-semibold">Strict mode</span>
            <span className="block text-xs" style={{ color: 'var(--ink-muted)' }}>Deduct more aggressively for gaps.</span>
          </span>
        </label>

        <label className="block">
          <span className="rm-label">Marking mode</span>
          <select className="rm-select mt-1 w-full px-2.5 py-2 text-sm"
            value={settings.markingMode}
            onChange={e => set('markingMode', e.target.value as RedMarkerSettings['markingMode'])}>
            <option value="normal">Normal</option>
            <option value="strict">Strict</option>
          </select>
        </label>

        <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border-hairline)' }}>
          <label className="flex cursor-pointer items-center gap-2.5">
            <input type="checkbox" className="h-4 w-4 accent-[#b91c1c]"
              checked={settings.deductHandwriting}
              onChange={e => set('deductHandwriting', e.target.checked)} />
            <span className="text-sm font-semibold">Penalise handwriting</span>
          </label>
          <label className="mt-3 block">
            <span className="rm-label">Max penalty (marks)</span>
            <input type="number" min={0} max={20} step={0.5} className="rm-input rm-mono mt-1 w-full px-2.5 py-2 text-sm"
              value={settings.handwritingMaxPenalty}
              disabled={!settings.deductHandwriting}
              onChange={e => set('handwritingMaxPenalty', Number(e.target.value) || 0)} />
          </label>
        </div>

        <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border-hairline)' }}>
          <label className="flex cursor-pointer items-center gap-2.5">
            <input type="checkbox" className="h-4 w-4 accent-[#b91c1c]"
              checked={settings.deductMessyFramework}
              onChange={e => set('deductMessyFramework', e.target.checked)} />
            <span className="text-sm font-semibold">Penalise messy framework</span>
          </label>
          <label className="mt-3 block">
            <span className="rm-label">Max penalty (marks)</span>
            <input type="number" min={0} max={20} step={0.5} className="rm-input rm-mono mt-1 w-full px-2.5 py-2 text-sm"
              value={settings.frameworkMaxPenalty}
              disabled={!settings.deductMessyFramework}
              onChange={e => set('frameworkMaxPenalty', Number(e.target.value) || 0)} />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:col-span-2">
          <label className="block">
            <span className="rm-label">Negative marking type</span>
            <select className="rm-select mt-1 w-full px-2.5 py-2 text-sm"
              value={settings.negativePenaltyType}
              onChange={e => set('negativePenaltyType', e.target.value as RedMarkerSettings['negativePenaltyType'])}>
              <option value="fraction">Fraction of question</option>
              <option value="points">Fixed points</option>
            </select>
          </label>
          <label className="block">
            <span className="rm-label">Penalty value</span>
            <input type="number" min={0} step={0.05} className="rm-input rm-mono mt-1 w-full px-2.5 py-2 text-sm"
              value={settings.negativePenaltyValue}
              onChange={e => set('negativePenaltyValue', Number(e.target.value) || 0)} />
          </label>
        </div>

        <label className="block sm:col-span-2">
          <span className="rm-label">Custom instructions for the AI marker</span>
          <textarea rows={3} className="rm-input mt-1 w-full resize-y px-2.5 py-2 text-sm"
            placeholder="e.g. Award full marks for correct method even if the final unit is missing…"
            value={settings.customInstructions}
            onChange={e => set('customInstructions', e.target.value)} />
        </label>
      </div>
    </section>
  );
}

interface HistoryPanelProps {
  items: HistoryItem[];
  undoDepth: number;
  onRestore: (item: HistoryItem) => void;
}

export function HistoryPanel({ items, undoDepth, onRestore }: HistoryPanelProps) {
  return (
    <section aria-label="Saved marking history" className="rm-card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="rm-serif text-lg font-semibold">History</h3>
        <span className="rm-mono text-xs" style={{ color: 'var(--ink-muted)' }}>
          undo depth {undoDepth}/29 · saved {items.length}/12
        </span>
      </div>
      {items.length === 0 ? (
        <p className="mt-3 text-sm" style={{ color: 'var(--ink-muted)' }}>
          No saved check yet. Ink a stroke, add a callout or run AI grading and a snapshot is kept in{' '}
          <code className="rm-mono">redmark_history_v1</code>.
        </p>
      ) : (
        <ul className="mt-3 divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
          {[...items].reverse().map(item => (
            <li key={item.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{item.label}</p>
                <p className="rm-mono text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                  {new Date(item.timestamp).toLocaleTimeString()} · {item.strokes.length} strokes ·{' '}
                  {item.manualMarks.length} marks · {item.gradingMarks.length} AI marks
                </p>
              </div>
              <button type="button" onClick={() => onRestore(item)}
                className="rm-btn shrink-0 cursor-pointer px-3 py-1.5 text-xs font-semibold">
                Restore
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
