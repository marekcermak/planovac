import { Check, RotateCcw, SkipForward } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useToast } from '../components/Toast'
import { Button } from '../components/ui'
import { addDays, todayIso } from '../stock/expiry'
import { useHabits, type Habit, type Occurrence } from './HabitsProvider'
import { habitStats, isDone, isImportant, MOODS, scheduleText, voteText, weekStart, type OccStatus } from './schedule'

const textareaClass =
  'block w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-base outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-600/30 dark:border-neutral-700 dark:bg-neutral-900'

/** Odškrtnutí s toastem „+1 hlas pro…“. */
export function useMarkHabit() {
  const { mark } = useHabits()
  const toast = useToast()
  return async (habit: Habit, date: string, status: OccStatus) => {
    try {
      await mark(habit.id, date, status)
      if (isDone(status)) toast(voteText(habit))
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Nepodařilo se uložit.', 'error')
    }
  }
}

/** Štítek + text 2minutové verze pro důležitý den. */
export function ImportantNote({ habit }: { habit: Pick<Habit, 'min_version'> }) {
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px]">
      <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900 dark:bg-amber-900/50 dark:text-amber-100">
        Nevynechej dvakrát
      </span>
      {habit.min_version && <span className="font-medium text-amber-800 dark:text-amber-300">Dnes stačí: {habit.min_version}</span>}
    </span>
  )
}

const STATUS_TEXT: Record<string, string> = { done: 'hotovo', done_min: 'jen minimum', skipped: 'přeskočeno', missed: 'nesplněno' }

/**
 * Řádek návyku na dnešek: Hotovo (✓), Minimum, Přeskočit; hotový / přeskočený jde vrátit.
 * Bez dnešního výskytu („dnes volno“) jen informace.
 */
export function HabitRow({ habit, link = true }: { habit: Habit; link?: boolean }) {
  const { occOf } = useHabits()
  const markHabit = useMarkHabit()
  const today = todayIso()
  const occ = occOf(habit.id)
  const t = occ.find((o) => o.date === today)
  const stats = habitStats(occ, today)
  const important = isImportant(occ, today)
  const [busy, setBusy] = useState(false)
  const run = (s: OccStatus) => {
    setBusy(true)
    void markHabit(habit, today, s).finally(() => setBusy(false))
  }

  const sub = [
    habit.kind === 'rutina' ? '🏠 rutina' : null,
    scheduleText(habit),
    stats.y30 ? `${stats.x30} z ${stats.y30} za 30 dní` : null,
    !t ? 'dnes volno' : t.status !== 'planned' ? STATUS_TEXT[t.status] : null,
  ].filter(Boolean)

  const label = (
    <span className="min-w-0 flex-1">
      <span className={`block font-medium ${t && t.status === 'skipped' ? 'text-neutral-500' : ''}`}>
        <span className="mr-1.5">{habit.icon}</span>
        {habit.name}
      </span>
      <span className="block text-sm text-neutral-500">{sub.join(' · ')}</span>
      {important && <ImportantNote habit={habit} />}
    </span>
  )

  return (
    <li className="flex min-h-14 items-center gap-2 py-1.5">
      {link ? (
        <Link to={`/planovac/navyky/${habit.id}`} className="min-w-0 flex-1">
          {label}
        </Link>
      ) : (
        label
      )}
      {t && t.status === 'planned' && (
        <>
          <button
            disabled={busy}
            onClick={() => run('skipped')}
            aria-label={`Přeskočit dnes: ${habit.name}`}
            title="Přeskočit dnes"
            className="flex size-10 shrink-0 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <SkipForward className="size-5" />
          </button>
          <button
            disabled={busy}
            onClick={() => run('done_min')}
            title={habit.min_version ? `Jen minimum: ${habit.min_version}` : 'Jen minimum'}
            className="h-10 shrink-0 rounded-full px-2.5 text-sm font-medium ring-1 ring-neutral-300 dark:ring-neutral-600"
          >
            Min
          </button>
          <button
            disabled={busy}
            onClick={() => run('done')}
            aria-label={`Hotovo: ${habit.name}`}
            className={`flex size-12 shrink-0 items-center justify-center rounded-full ring-2 ${
              important ? 'text-amber-600 ring-amber-500' : 'text-neutral-400 ring-neutral-300 dark:ring-neutral-600'
            }`}
          >
            <Check className="size-6" />
          </button>
        </>
      )}
      {t && t.status !== 'planned' && t.status !== 'missed' && (
        <button
          disabled={busy}
          onClick={() => run('planned')}
          aria-label={`Vrátit: ${habit.name}`}
          title="Vrátit"
          className={`flex size-12 shrink-0 items-center justify-center rounded-full ring-2 ${
            isDone(t.status) ? 'bg-brand-700 text-white ring-brand-700' : 'text-neutral-400 ring-neutral-300 dark:ring-neutral-600'
          }`}
        >
          {isDone(t.status) ? <Check className="size-6" /> : <RotateCcw className="size-5" />}
        </button>
      )}
    </li>
  )
}

const cellFmt = new Intl.DateTimeFormat('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' })

const CELL: Record<string, string> = {
  done: 'bg-brand-600',
  done_min: 'bg-green-300 dark:bg-green-800',
  missed: 'bg-red-300 dark:bg-red-800',
  skipped: 'bg-neutral-300 dark:bg-neutral-600',
  planned: 'bg-white ring-1 ring-inset ring-brand-600 dark:bg-neutral-900',
}

/** Mřížka posledních `weeks` týdnů (sloupec = týden po–ne), barva podle stavu výskytu. */
export function Heatmap({ habit, weeks = 8 }: { habit: Habit; weeks?: number }) {
  const { occOf } = useHabits()
  const today = todayIso()
  const byDate = new Map<string, Occurrence>(occOf(habit.id).map((o) => [o.date, o]))
  const first = addDays(weekStart(today), -7 * (weeks - 1))
  const cols = Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(first, w * 7 + d)))

  return (
    <div>
      <div className="flex gap-[3px]" role="img" aria-label={`Plnění za ${weeks} týdnů: ${habit.name}`}>
        {cols.map((col) => (
          <div key={col[0]} className="flex flex-1 flex-col gap-[3px]">
            {col.map((d) => {
              const o = byDate.get(d)
              return (
                <span
                  key={d}
                  title={`${cellFmt.format(new Date(`${d}T12:00:00Z`))}${o ? ` – ${STATUS_TEXT[o.status] ?? 'čeká'}` : ''}`}
                  className={`aspect-square w-full rounded-[3px] ${o ? CELL[o.status] : d > today ? '' : 'bg-neutral-100 dark:bg-neutral-800/60'} ${
                    d === today ? 'outline-2 outline-offset-1 outline-neutral-900 dark:outline-white' : ''
                  }`}
                />
              )
            })}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500">
        {(
          [
            ['done', 'splněno'],
            ['done_min', 'minimum'],
            ['missed', 'nesplněno'],
            ['skipped', 'přeskočeno'],
          ] as const
        ).map(([s, l]) => (
          <span key={s} className="inline-flex items-center gap-1">
            <span className={`size-2.5 rounded-[2px] ${CELL[s]}`} /> {l}
          </span>
        ))}
        <span className="ml-auto">{weeks} týdnů</span>
      </div>
    </div>
  )
}

/** Restart po 3+ výpadcích v řadě – bez výčitek. */
export function RestartCard({ habit, onShrink }: { habit: Habit; onShrink: () => void }) {
  const { updateHabit } = useHabits()
  const toast = useToast()
  const today = todayIso()
  const act = (patch: Parameters<typeof updateHabit>[1], msg: string) =>
    void updateHabit(habit.id, patch)
      .then(() => toast(msg))
      .catch((e: Error) => toast(e.message, 'error'))
  return (
    <div className="space-y-2 rounded-2xl bg-sky-50 p-4 dark:bg-sky-950/40">
      <p className="font-semibold">Pauza se stane.</p>
      <p className="text-sm">Začni znovu, klidně jen 2minutovou verzí{habit.min_version ? `: ${habit.min_version}` : ''}.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => act({ anchor_date: addDays(today, 1) }, 'Začínáš znovu od zítra')}>Začít znovu od zítra</Button>
        <Button variant="secondary" onClick={onShrink}>
          Zmenšit návyk
        </Button>
        <Button variant="ghost" onClick={() => act({ status: 'paused', paused_until: addDays(today, 7) }, 'Pozastaveno na týden')}>
          Pozastavit
        </Button>
      </div>
    </div>
  )
}

/** Nálada (smajlíci 1–5) + „Co mi dnes udělalo radost“. */
export function DayEntryForm({ date, onSaved }: { date: string; onSaved?: () => void }) {
  const { dayOf, saveDay } = useHabits()
  const toast = useToast()
  const entry = dayOf(date)
  const [joy, setJoy] = useState(entry?.joy ?? '')
  const [busy, setBusy] = useState(false)
  const dirty = joy.trim() !== (entry?.joy ?? '').trim()

  async function save(patch: { mood?: number | null; joy?: string | null }, quiet = false) {
    setBusy(true)
    try {
      await saveDay(date, patch)
      if (!quiet) toast('Uloženo')
      onSaved?.()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Nepodařilo se uložit.', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-between gap-1" role="radiogroup" aria-label="Nálada">
        {MOODS.map((m) => {
          const active = entry?.mood === m.value
          return (
            <button
              key={m.value}
              role="radio"
              aria-checked={active}
              aria-label={m.label}
              title={m.label}
              disabled={busy}
              // Rozepsaný text uložit zároveň (formulář se po založení záznamu znovu načte).
              onClick={() => void save({ mood: active ? null : m.value, ...(dirty ? { joy: joy.trim() || null } : {}) }, true)}
              className={`flex size-12 items-center justify-center rounded-full text-3xl transition ${
                active ? 'scale-110 bg-brand-50 ring-2 ring-brand-600 dark:bg-brand-800/30' : entry?.mood ? 'opacity-40' : ''
              }`}
            >
              {m.emoji}
            </button>
          )
        })}
      </div>
      <textarea
        rows={3}
        maxLength={4000}
        value={joy}
        onChange={(e) => setJoy(e.target.value)}
        placeholder="Co mi dnes udělalo radost?"
        className={textareaClass}
      />
      {dirty && (
        <Button className="w-full" disabled={busy} onClick={() => void save({ joy: joy.trim() || null })}>
          Uložit
        </Button>
      )}
    </div>
  )
}
