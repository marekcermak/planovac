// Vánoční flotila DPP (https://www.dpp.cz/vanoce) → text pro displej (hodnota vanocni_flotila).
// Stránka: sekce „Jízdní řády“, pro každé vozidlo <h3>název</h3> a <ul> se řádky
// „Středa 2. prosince 2026 – 15/1“, „Pracovní dny – 23/2“, „Pondělí, středa a pátek – 42/2“.
// Zajímá nás jen číslo linky (před lomítkem). PDF se neparsují.

export type Vehicle = { name: string; mode: 'tram' | 'bus' | 'trolejbus'; rules: string[] }
export type Today = { iso: string; dow: number } // dow: 1 = pondělí … 7 = neděle

const MONTHS: Record<string, number> = {
  ledna: 1, února: 2, března: 3, dubna: 4, května: 5, června: 6,
  července: 7, srpna: 8, září: 9, října: 10, listopadu: 11, prosince: 12,
}

/** Státní svátky v období flotily – jezdí se jako o víkendu. */
const HOLIDAYS = ['12-24', '12-25', '12-26', '01-01']

const DAY_STEMS: [RegExp, number][] = [
  [/pondělí|pondělky/, 1],
  [/úterý|úterky/, 2],
  [/středa|středy/, 3],
  [/čtvrtek|čtvrtky/, 4],
  [/pátek|pátky/, 5],
  [/sobota|soboty/, 6],
  [/neděle/, 7],
]

function strip(html: string): string {
  return html
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Krátký název vozidla podle nadpisu. */
export function shortName(title: string): { name: string; mode: Vehicle['mode'] } {
  const t = title.toLowerCase()
  if (t.includes('trolejbus')) return { name: 'trolejbus', mode: 'trolejbus' }
  if (/nb ?18|kloubov/.test(t)) return { name: 'kloubový bus', mode: 'bus' }
  if (t.includes('autobus')) return { name: 'bus', mode: 'bus' }
  if (t.includes('mazací')) return { name: 'mazací', mode: 'tram' }
  if (t.includes('historick')) return { name: 'historická', mode: 'tram' }
  if (/\bk2\b/.test(t)) return { name: 'K2', mode: 'tram' }
  if (t.includes('15t')) return { name: '15T', mode: 'tram' }
  if (t.includes('14t')) return { name: '14T', mode: 'tram' }
  if (/\bt3\b/.test(t)) return { name: title.includes('+') ? 'T3 dvojice' : 'T3', mode: 'tram' }
  return { name: title.split(/[ (]/)[0] || title, mode: 'tram' }
}

/** Vozidla a jejich řádky ze sekce „Jízdní řády“. */
export function parseFlotila(html: string): Vehicle[] {
  const start = html.search(/<h2[^>]*>(?:(?!<\/h2>)[\s\S])*Jízdní řády/i)
  if (start < 0) throw new Error('Na stránce chybí sekce „Jízdní řády“.')
  let section = html.slice(start)
  const end = section.slice(5).search(/<h2[\s>]/i)
  if (end >= 0) section = section.slice(0, end + 5)

  const out: Vehicle[] = []
  const parts = section.split(/<h3[^>]*>/i).slice(1)
  for (const part of parts) {
    const close = part.search(/<\/h3>/i)
    if (close < 0) continue
    const title = strip(part.slice(0, close))
    const rules = [...part.slice(close).matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => strip(m[1]))
    if (!title) continue
    // Jen vozidla: aspoň jeden řádek „… – linka/pořadí“, nebo známý vůz (mazací jezdí bez linky).
    const known = /tramvaj|autobus|trolejbus|souprava|\b(t3|k2|1[45]t)\b/i.test(title)
    if (!known && !rules.some((r) => /\d{1,3}\s*\/\s*\d+/.test(r))) continue
    out.push({ ...shortName(title), rules })
  }
  if (out.length === 0) throw new Error('Na stránce nejsou žádná vozidla.')
  return out
}

function isWorkday(t: Today): boolean {
  return t.dow <= 5 && !HOLIDAYS.includes(t.iso.slice(5))
}

/** Platí pravidlo dnes? Vrací číslo linky, nebo null. */
export function ruleLine(rule: string, today: Today): string | null {
  const m = rule.match(/[–—-]\s*(\d{1,3})\s*\/\s*\d+/)
  if (!m) return null
  const line = m[1]
  const r = rule.toLowerCase()

  // Konkrétní datum: „2. prosince 2026“ / „2. 12. 2026“ / „2. 12.“
  const d = r.match(/(\d{1,2})\.\s*(?:([a-zěščřžýáíéůú]+)|(\d{1,2})\.)\s*(\d{4})?/)
  if (d) {
    const month = d[2] ? MONTHS[d[2]] : Number(d[3])
    if (!month) return null
    const [ty, tm] = today.iso.split('-').map(Number)
    // Bez roku: listopad/prosinec patří k začátku sezóny, leden k dalšímu roku.
    const year = d[4] ? Number(d[4]) : month >= 10 ? (tm <= 2 ? ty - 1 : ty) : tm >= 10 ? ty + 1 : ty
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(Number(d[1])).padStart(2, '0')}`
    return iso === today.iso ? line : null
  }

  const holiday = HOLIDAYS.includes(today.iso.slice(5))
  if (r.includes('pracovní')) return isWorkday(today) ? line : null
  const days = DAY_STEMS.filter(([re]) => re.test(r)).map(([, n]) => n)
  if (days.length === 0) return null
  // Svátek = jako neděle.
  if (holiday) return days.includes(7) ? line : null
  return days.includes(today.dow) ? line : null
}

/** Dnešní linky po vozidlech (v pořadí ze stránky, bez vozidel bez linky). */
export function todayLines(vehicles: Vehicle[], today: Today): { name: string; mode: Vehicle['mode']; line: string }[] {
  const out: { name: string; mode: Vehicle['mode']; line: string }[] = []
  for (const v of vehicles) {
    for (const rule of v.rules) {
      const line = ruleLine(rule, today)
      if (line) {
        out.push({ name: v.name, mode: v.mode, line })
        break
      }
    }
  }
  return out
}

const MAX = 95
const PREFIX = 'Vánoční vozy dnes: '
const MODE_LABEL: Record<Vehicle['mode'], string> = { tram: 'tram', bus: 'bus', trolejbus: 'trolejbus' }

/**
 * Text pro displej (max 95 znaků). Nejdřív „T3 → 7 · 15T → 15 …“ (vozidla na stejné lince spojená);
 * když se nevejde, kratší „tram 7, 15, 24 · bus 175 · trolejbus 59“; v nejhorším zkrátit s „…“.
 */
export function formatFlotila(items: { name: string; mode: Vehicle['mode']; line: string }[]): string {
  if (items.length === 0) return ''
  const byLine = new Map<string, string[]>()
  for (const it of items) byLine.set(it.line, [...(byLine.get(it.line) ?? []), it.name])
  const full = PREFIX + [...byLine].map(([line, names]) => `${names.join(', ')} → ${line}`).join(' · ')
  if (full.length <= MAX) return full

  const byMode = new Map<Vehicle['mode'], string[]>()
  for (const it of items) {
    const list = byMode.get(it.mode) ?? []
    if (!list.includes(it.line)) list.push(it.line)
    byMode.set(it.mode, list)
  }
  const compact =
    PREFIX +
    (['tram', 'bus', 'trolejbus'] as const)
      .filter((m) => byMode.has(m))
      .map((m) => `${MODE_LABEL[m]} ${byMode.get(m)!.sort((a, b) => Number(a) - Number(b)).join(', ')}`)
      .join(' · ')
  return compact.length <= MAX ? compact : compact.slice(0, MAX - 1).replace(/[ ,·]+$/, '') + '…'
}

/** Dnešní datum a den v týdnu v Praze. */
export function pragueToday(now = new Date()): Today {
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(now)
  const d = new Date(`${iso}T12:00:00Z`).getUTCDay()
  return { iso, dow: d === 0 ? 7 : d }
}

/** Období flotily (zhruba konec listopadu – 6. 1.); mimo něj se stránka vůbec nestahuje. */
export function inSeason(today: Today): boolean {
  const md = today.iso.slice(5)
  return md >= '11-20' || md <= '01-07'
}
