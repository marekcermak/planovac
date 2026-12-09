import { addDays, todayIso } from '../stock/expiry'

/**
 * Pravidlo opakování úkolu, v DB jako text „jednotka:interval[:dny]“ (migrace 20261209100000):
 * d:2 = každý 2. den, w:1:3 = každou středu, w:2:1,4 = každý 2. týden po + čt, m:1 = měsíc, y:1 = rok.
 * Další výskyt počítá SQL `next_due` při odškrtnutí.
 */
export type Unit = 'd' | 'w' | 'm' | 'y'
export type Rule = { unit: Unit; every: number; days: number[] }

export const DAY_SHORT = ['po', 'út', 'st', 'čt', 'pá', 'so', 'ne']
const DAY_ACC = ['pondělí', 'úterý', 'středu', 'čtvrtek', 'pátek', 'sobotu', 'neděli']

export function parseRule(s: string | null | undefined): Rule | null {
  if (!s) return null
  const legacy: Record<string, string> = { daily: 'd:1', weekdays: 'w:1:1,2,3,4,5', weekly: 'w:1', monthly: 'm:1', yearly: 'y:1' }
  const [u, n, d] = (legacy[s] ?? s).split(':')
  const every = Number(n)
  if (!['d', 'w', 'm', 'y'].includes(u) || !(every >= 1)) return null
  const days = d ? [...new Set(d.split(',').map(Number).filter((x) => x >= 1 && x <= 7))].sort() : []
  return { unit: u as Unit, every: Math.min(99, Math.round(every)), days: u === 'w' ? days : [] }
}

export function formatRule(r: Rule): string {
  const n = Math.min(99, Math.max(1, Math.round(r.every)))
  return r.unit === 'w' && r.days.length ? `w:${n}:${[...r.days].sort().join(',')}` : `${r.unit}:${n}`
}

function plural(n: number, one: string, few: string, many: string) {
  return n === 1 ? one : n >= 2 && n <= 4 ? few : many
}

/** „Každou středu“, „Každý 2. den“, „Každý 2. týden v po, čt“… */
export function ruleLabel(r: Rule | null): string {
  if (!r) return 'Neopakuje se'
  const n = r.every
  if (r.unit === 'd') return n === 1 ? 'Každý den' : n === 2 ? 'Obden' : `Každých ${n} ${plural(n, 'den', 'dny', 'dní')}`
  if (r.unit === 'm') return n === 1 ? 'Každý měsíc' : `Každé ${n} ${plural(n, 'měsíc', 'měsíce', 'měsíců')}`
  if (r.unit === 'y') return n === 1 ? 'Každý rok' : `Každé ${n} ${plural(n, 'rok', 'roky', 'let')}`
  const days = r.days
  const base = n === 1 ? '' : n === 2 ? 'Každý druhý týden' : `Každý ${n}. týden`
  if (!days.length) return n === 1 ? 'Každý týden' : base
  if (n === 1 && days.join() === '1,2,3,4,5') return 'Každý pracovní den'
  if (n === 1 && days.join() === '6,7') return 'Každý víkend'
  if (n === 1 && days.length === 1) {
    const d = days[0]
    return `${d === 3 || d === 6 || d === 7 ? 'Každou' : 'Každý'} ${DAY_ACC[d - 1]}`
  }
  const list = days.map((d) => DAY_SHORT[d - 1]).join(', ')
  return n === 1 ? `Každý týden: ${list}` : `${base}: ${list}`
}

function isoDow(iso: string): number {
  const d = new Date(`${iso}T12:00:00Z`).getUTCDay()
  return d === 0 ? 7 : d
}

/** První termín od `from` (včetně), který pravidlu odpovídá – u týdnů s dny nejbližší vybraný den. */
export function firstOccurrence(r: Rule, from = todayIso()): string {
  if (r.unit !== 'w' || !r.days.length) return from
  for (let i = 0; i < 7; i++) {
    const d = addDays(from, i)
    if (r.days.includes(isoDow(d))) return d
  }
  return from
}

/** Termín pro uložení: když chybí nebo nesedí na vybrané dny, posune se na nejbližší vhodný. */
export function alignDue(r: Rule | null, due: string | null, today = todayIso()): string | null {
  if (!r) return due
  if (!due) return firstOccurrence(r, today)
  if (r.unit === 'w' && r.days.length && !r.days.includes(isoDow(due))) return firstOccurrence(r, due)
  return due
}

export const PRESETS: { label: string; rule: string }[] = [
  { label: 'Každý den', rule: 'd:1' },
  { label: 'Obden', rule: 'd:2' },
  { label: 'Pracovní dny', rule: 'w:1:1,2,3,4,5' },
  { label: 'Každý týden', rule: 'w:1' },
  { label: 'Každý měsíc', rule: 'm:1' },
]
