import { useState } from 'react'
import { Chip } from '../components/ui'
import { DAY_SHORT, formatRule, parseRule, PRESETS, ruleLabel, type Rule, type Unit } from './recurrence'

const UNITS: [Unit, string][] = [
  ['d', 'den'],
  ['w', 'týden'],
  ['m', 'měsíc'],
  ['y', 'rok'],
]

const inputCls =
  'min-h-10 rounded-xl border border-neutral-300 bg-white px-2 dark:border-neutral-700 dark:bg-neutral-900'

/**
 * Výběr opakování: rychlé volby + vlastní pravidlo „každý N. den / týden (vybrané dny) / měsíc / rok“.
 * `value` je text pravidla (d:1, w:1:3…), '' = neopakuje se.
 */
export function RecurrencePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const rule = parseRule(value)
  const isPreset = !value || PRESETS.some((p) => p.rule === value)
  const [custom, setCustom] = useState(!isPreset)
  const edit: Rule = rule ?? { unit: 'w', every: 1, days: [] }

  const set = (r: Rule) => onChange(formatRule(r))
  const toggleDay = (d: number) => {
    const days = edit.days.includes(d) ? edit.days.filter((x) => x !== d) : [...edit.days, d]
    set({ ...edit, unit: 'w', days })
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Chip
          active={!value}
          onClick={() => {
            onChange('')
            setCustom(false)
          }}
        >
          Neopakuje se
        </Chip>
        {PRESETS.map((p) => (
          <Chip
            key={p.rule}
            active={!custom && value === p.rule}
            onClick={() => {
              onChange(p.rule)
              setCustom(false)
            }}
          >
            {p.label}
          </Chip>
        ))}
        <Chip
          active={custom}
          onClick={() => {
            setCustom(true)
            if (!value) set({ unit: 'w', every: 1, days: [] })
          }}
        >
          Vlastní…
        </Chip>
      </div>

      {custom && (
        <div className="space-y-2 rounded-xl bg-neutral-50 p-3 dark:bg-neutral-800/60">
          <div className="flex flex-wrap items-center gap-2">
            <span>Každý</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={99}
              aria-label="Interval"
              value={edit.every}
              onChange={(e) => set({ ...edit, every: Math.min(99, Math.max(1, Number(e.target.value) || 1)) })}
              className={`${inputCls} w-16 text-center`}
            />
            <select
              aria-label="Jednotka"
              value={edit.unit}
              onChange={(e) => set({ ...edit, unit: e.target.value as Unit, days: e.target.value === 'w' ? edit.days : [] })}
              className={inputCls}
            >
              {UNITS.map(([u, l]) => (
                <option key={u} value={u}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          {edit.unit === 'w' && (
            <div>
              <span className="mb-1 block text-sm text-neutral-600 dark:text-neutral-400">V tyto dny (nic = podle termínu):</span>
              <div className="flex flex-wrap gap-1.5">
                {DAY_SHORT.map((l, i) => (
                  <button
                    key={l}
                    type="button"
                    aria-pressed={edit.days.includes(i + 1)}
                    onClick={() => toggleDay(i + 1)}
                    className={`flex size-10 items-center justify-center rounded-full text-sm font-medium ring-1 ${
                      edit.days.includes(i + 1)
                        ? 'bg-brand-700 text-white ring-brand-700'
                        : 'bg-white text-neutral-700 ring-neutral-300 dark:bg-neutral-900 dark:text-neutral-300 dark:ring-neutral-700'
                    }`}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {rule && (
        <p className="text-sm text-neutral-500">
          {ruleLabel(rule)}. Po odškrtnutí se založí další výskyt
          {rule.unit === 'w' && rule.days.length ? ', termín se posune na nejbližší vybraný den.' : '.'}
        </p>
      )}
    </div>
  )
}
