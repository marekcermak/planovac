import { addDays } from '../stock/expiry'
import type { Habit, Occurrence } from './HabitsProvider'

export const MOODS: { value: number; emoji: string; label: string }[] = [
  { value: 1, emoji: '😞', label: 'Špatně' },
  { value: 2, emoji: '🙁', label: 'Nic moc' },
  { value: 3, emoji: '😐', label: 'Ujde to' },
  { value: 4, emoji: '🙂', label: 'Dobře' },
  { value: 5, emoji: '😄', label: 'Skvěle' },
]

export const DAY_NAMES = ['po', 'út', 'st', 'čt', 'pá', 'so', 'ne']

export type DayPart = 'rano' | 'den' | 'vecer'
export const DAY_PARTS: [DayPart, string][] = [
  ['rano', 'Ráno'],
  ['den', 'Přes den'],
  ['vecer', 'Večer'],
]
const PART_ORDER: Record<string, number> = { rano: 0, den: 1, vecer: 2 }

export type OccStatus = 'planned' | 'done' | 'done_min' | 'skipped' | 'missed'
export const isDone = (s: string | undefined) => s === 'done' || s === 'done_min'

/** ISO den v týdnu (1 = pondělí). */
export function isoDow(iso: string): number {
  const d = new Date(`${iso}T12:00:00Z`).getUTCDay()
  return d === 0 ? 7 : d
}

/** Pondělí týdne, do kterého datum patří. */
export function weekStart(iso: string): string {
  return addDays(iso, 1 - isoDow(iso))
}

function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000)
}

/** Má návyk podle plánu výskyt v den? (stejně jako SQL habit_due_on) */
export function dueOn(h: Pick<Habit, 'schedule_type' | 'every_n' | 'weekdays' | 'anchor_date'>, iso: string): boolean {
  if (iso < h.anchor_date) return false
  if (h.schedule_type === 'every_n_days') return diffDays(iso, h.anchor_date) % (h.every_n ?? 2) === 0
  if (h.schedule_type === 'weekdays') return h.weekdays.includes(isoDow(iso))
  return true
}

export function scheduleText(h: Pick<Habit, 'schedule_type' | 'every_n' | 'weekdays'>): string {
  if (h.schedule_type === 'daily') return 'denně'
  if (h.schedule_type === 'every_n_days') return h.every_n === 2 ? 'obden' : `každý ${h.every_n}. den`
  const days = h.weekdays.slice().sort((a, b) => a - b)
  if (days.length === 1) return `1× týdně (${DAY_NAMES[days[0] - 1]})`
  return days.map((d) => DAY_NAMES[d - 1]).join(', ')
}

export const habitSort = (a: Habit, b: Habit) =>
  (PART_ORDER[a.day_part ?? ''] ?? 3) - (PART_ORDER[b.day_part ?? ''] ?? 3) || a.sort - b.sort || a.name.localeCompare(b.name, 'cs')

/** Výskyty návyku (nejnovější první) → statistiky. */
export type HabitStats = {
  x7: number
  y7: number
  x30: number
  y30: number
  min30: number
  /** Kolikrát po výpadku hned následovalo splnění / kolik bylo výpadků (za načtené období). */
  recovered: number
  misses: number
  /** Série splněných plánovaných dní (přeskočené se nepočítají ani nepřerušují). */
  streak: number
}

function windowStats(occ: Occurrence[], today: string, days: number) {
  const from = addDays(today, -(days - 1))
  let x = 0
  let y = 0
  let min = 0
  for (const o of occ) {
    if (o.date < from || o.date > today || o.status === 'skipped') continue
    // Dnešek se do Y počítá až po splnění (den ještě neskončil).
    if (o.date === today && !isDone(o.status)) continue
    y++
    if (isDone(o.status)) x++
    if (o.status === 'done_min') min++
  }
  return { x, y, min }
}

export function habitStats(occ: Occurrence[], today: string): HabitStats {
  const w7 = windowStats(occ, today, 7)
  const w30 = windowStats(occ, today, 30)
  const seq = occ.filter((o) => o.status !== 'skipped' && o.date <= today).sort((a, b) => a.date.localeCompare(b.date))
  let misses = 0
  let recovered = 0
  for (let i = 0; i < seq.length; i++) {
    if (seq[i].status !== 'missed') continue
    const next = seq[i + 1]
    if (!next || (next.date === today && next.status === 'planned')) continue
    misses++
    if (isDone(next.status)) recovered++
  }
  let streak = 0
  for (let i = seq.length - 1; i >= 0; i--) {
    const o = seq[i]
    if (o.date === today && o.status === 'planned') continue
    if (!isDone(o.status)) break
    streak++
  }
  return { x7: w7.x, y7: w7.y, x30: w30.x, y30: w30.y, min30: w30.min, recovered, misses, streak }
}

export const pct = (x: number, y: number) => (y ? Math.round((100 * x) / y) : 0)

/** Předchozí plánovaný (ne přeskočený) výskyt před datem. */
function previous(occ: Occurrence[], date: string): Occurrence | undefined {
  return occ
    .filter((o) => o.date < date && o.status !== 'skipped')
    .sort((a, b) => b.date.localeCompare(a.date))[0]
}

/** „Nevynechej dvakrát“: dnešní výskyt čeká a ten předchozí propadl. */
export function isImportant(occ: Occurrence[], today: string): boolean {
  const t = occ.find((o) => o.date === today)
  return t?.status === 'planned' && previous(occ, today)?.status === 'missed'
}

/** Restart: 3+ propadlé v řadě (bez dneška). */
export function needsRestart(occ: Occurrence[], today: string): boolean {
  const past = occ.filter((o) => o.date < today && o.status !== 'skipped').sort((a, b) => b.date.localeCompare(a.date))
  return past.length >= 3 && past.slice(0, 3).every((o) => o.status === 'missed')
}

/** Úspěšnost za posledních N dní (pro měkký limit: 21 dní, 80 %). */
export function rate(occ: Occurrence[], today: string, days: number): { x: number; y: number } {
  const w = windowStats(occ, today, days)
  return { x: w.x, y: w.y }
}

/** „+1 hlas pro: …“ / „Hotovo ✓“ */
export function voteText(h: Pick<Habit, 'identity'>): string {
  return h.identity?.trim() ? `+1 hlas pro: ${h.identity.trim()}` : 'Hotovo ✓'
}
