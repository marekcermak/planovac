// Akce v Dejvicích na příští týden (docs/SPEC-epaper.md, úkol 3) → hodnota akce_dejvice.
// Zdroj: kalendář akcí MČ Praha 6 (https://www.praha6.cz/cs/akce/akce-rozcestnik.html) – všechny akce
// na ~2 měsíce v jedné stránce (stránkuje až prohlížeč). Položka: <div class="… gos_event_thumbnail">,
// datum <p class="from">5. 12. 2026</p> (vícedenní: <p class="mid">až</p> + další datum), čas ve <span>,
// název v <h2><a href>, popis v <p>. Místo je až na stránce akce v JSON-LD schema.org/Event (location.name).
// Výběr bodováním (bez AI): rodiny s dětmi, trhy, advent, venku; přednost Dejvice a okolí.

import { decodeEntities } from './http.ts'
import type { Today } from './flotila.ts'

export const SOURCE = 'https://www.praha6.cz/cs/akce/akce-rozcestnik.html'
const BASE = 'https://www.praha6.cz'

export type Akce = {
  title: string
  desc: string
  url: string
  from: string // YYYY-MM-DD
  to: string // YYYY-MM-DD (= from u jednodenní)
  time: string // „15:00“ nebo ''
  place?: string
}

export type Scored = Akce & { day: string; score: number; why: string[] }

function text(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
}

/** „5. 12. 2026“ → „2026-12-05“ */
function isoDate(s: string): string | null {
  const m = s.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/)
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Příští týden po–ne (z neděle večer i z kteréhokoli jiného dne). */
export function nextWeek(today: Today): { from: string; to: string } {
  const from = addDays(today.iso, 8 - today.dow)
  return { from, to: addDays(from, 6) }
}

/** Položky ze stránky s přehledem akcí. */
export function parseListing(html: string): Akce[] {
  const parts = html.split(/<div[^>]+class="[^"]*\bgos_event_thumbnail\b[^"]*"[^>]*>/i).slice(1)
  if (parts.length === 0) throw new Error('Na stránce akcí Prahy 6 nejsou žádné položky (změnila se?).')
  const out: Akce[] = []
  for (const p of parts) {
    const dates = [...p.matchAll(/<p class="(?:from|to)">([^<]*)<\/p>/gi)].map((m) => isoDate(m[1])).filter(Boolean) as string[]
    const link = p.match(/<h2[^>]*>\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
    if (!dates.length || !link) continue
    const time = p.match(/<span>\s*(\d{1,2}:\d{2})\s*<\/span>/)?.[1] ?? ''
    const body = p.slice(p.indexOf('</h2>') + 5)
    const cut = body.search(/<a[^>]+class="btn\b/i)
    const desc = text(cut >= 0 ? body.slice(0, cut) : body).slice(0, 400)
    const href = decodeEntities(link[1])
    out.push({
      title: text(link[2]),
      desc,
      url: href.startsWith('http') ? href : BASE + href,
      from: dates[0],
      to: dates[dates.length - 1] < dates[0] ? dates[0] : dates[dates.length - 1],
      time,
    })
  }
  return out
}

/** Místo konání ze stránky akce (JSON-LD Event.location.name, příp. adresa). */
export function parsePlace(html: string): string | undefined {
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(m[1])
      for (const node of Array.isArray(data) ? data : [data]) {
        if (node?.['@type'] !== 'Event') continue
        const loc = node.location
        const name = typeof loc === 'string' ? loc : loc?.name
        const addr = typeof loc?.address === 'string' ? loc.address : loc?.address?.streetAddress
        const s = [name, addr].filter(Boolean).join(', ')
        if (s) return decodeEntities(String(s)).trim().slice(0, 160)
      }
    } catch {
      /* rozbitý JSON-LD – zkusí se další */
    }
  }
  return undefined
}

/** Akce, které se konají v daném týdnu (vícedenní nejvýš 3 dny – dlouhé výstavy pryč). */
export function inWeek(list: Akce[], week: { from: string; to: string }): Akce[] {
  const seen = new Set<string>()
  return list.filter((a) => {
    if (a.to < week.from || a.from > week.to) return false
    if (a.to > addDays(a.from, 2)) return false
    const key = `${a.from}|${norm(a.title)}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function norm(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
}

// [regex nad textem bez diakritiky, body, důvod]
const TOPIC: [RegExp, number, string][] = [
  [/\b(deti|detmi|detem|dite|detsk|rodin|pohad|loutk|divadelko|kamishibai|nejmensi|batol|mimin|predskol|skolak|malovan|omalovan|dilnick|tvoreni|tvorive)/, 4, 'děti'],
  [/\b(mikulas|cert|andel|jezisk)/, 3, 'Mikuláš'],
  [/\b(trh|trhy|trzi|jarmark|farmarsk|bleshak)/, 4, 'trh'],
  [/\b(advent|vanoc|rozsviceni|betlem|koled|svatec)/, 2, 'advent'],
  [/\b(venku|venkovn|park|zahrad|prochazk|stromovk|obora|sark|vylet|pruvod|lampion)/, 1, 'venku'],
  [/\b(dilna|dilny|workshop)/, 1, 'dílna'],
]
const MINUS: [RegExp, number, string][] = [
  [/\b(senior)/, -5, 'senioři'],
  [/\b(pro dospel|dospelak|18\+)/, -4, 'dospělí'],
  [/\b(vystav|vernisaz|komentovan)/, -3, 'výstava'],
  [/\b(poradn|doucovan|kurz|konferenc|zastupitel|prednask|beseda|krest|bohosluzb|mse |msi |pobozn)/, -3, 'pro dospělé'],
  [/\b(book club|klub)/, -1, 'klub'],
]
// Místo / text: Dejvice a okolí přednost, vzdálené části Prahy 6 méně.
const NEAR = /\b(dejvic|bubenec|hradcansk|vitezne nam|kulatak|stromovk|podbab|sedlec|baba\b|hanspaulk|orechovk|pisecka bran|ntk|narodni technick|cvut|technick knihovn|letna|letensk|chotkov|kralovsk obor|bubenecsk|wuchterlov|charlese de gaull|jugoslavskych partyzan|technick|evropsk|dejvick|svatovitsk|kafkov|rooseveltov|ceskoslovenske armady|verdunsk|generala piky|thakurov|zikov|studentsk|bachmacsk|sadov|prazsky hrad|hradcan)/
const MID = /\b(brevnov|stresovic|petrin|vokovic|veleslavin|liboc|hvezda|sarka|sarc|dlabacov|bila hora|markets)/
const FAR = /\b(ruzyn|repy|sestk|suchdol|lysolaj|nebusic|letist)/

export function score(a: Akce, week: { from: string }): Scored {
  const day = a.from < week.from ? week.from : a.from
  const hay = norm(`${a.title} ${a.desc}`)
  const place = norm(a.place ?? '')
  let s = 0
  const why: string[] = []
  for (const [re, pts, label] of [...TOPIC, ...MINUS]) {
    if (re.test(hay)) {
      s += pts
      why.push(`${label} ${pts > 0 ? '+' : ''}${pts}`)
    }
  }
  const where = `${place} ${hay}`
  if (NEAR.test(where)) {
    s += 3
    why.push('Dejvice +3')
  } else if (FAR.test(where)) {
    s -= 2
    why.push('daleko -2')
  } else if (MID.test(where)) {
    s += 1
    why.push('Praha 6 blízko +1')
  }
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay()
  if (dow === 0 || dow === 6) {
    s += 1
    why.push('víkend +1')
  }
  return { ...a, day, score: s, why }
}

/** 2–3 nejlepší (víc v jeden den nevadí), seřazené podle data. Pod nulou jen když nic lepšího není. */
export function pick(list: Scored[], max = 3): Scored[] {
  const sorted = list.slice().sort((a, b) => b.score - a.score || a.day.localeCompare(b.day) || a.time.localeCompare(b.time))
  const out: Scored[] = []
  for (const a of sorted) {
    if (out.length >= max) break
    if (a.score < 0 && out.length >= 2) break
    if (a.score < -2) break
    out.push(a)
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time))
}

const DOW = ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So']

function dayLabel(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`)
  return `${DOW[d.getUTCDay()]} ${d.getUTCDate()}. ${d.getUTCMonth() + 1}.`
}

/** Krátký název: bez podtitulu za „:“ / „ – “ / „|“, nejvýš max znaků. */
export function shortTitle(t: string, max: number): string {
  let s = t.replace(/\s*[|:]\s.*$/, '').replace(/\s+[–—-]\s.*$/, '').trim() || t
  if (s === s.toUpperCase() && /[A-ZÁ-Ž]{4}/.test(s)) s = s.charAt(0) + s.slice(1).toLowerCase()
  s = s.replace(/\b([A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]{4,})\b/g, (w) => w.charAt(0) + w.slice(1).toLowerCase())
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s
}

export const EMPTY_TEXT = 'Žádné akce nenalezeny'

/** Akce ve stejný den pod jedno datum: „Út 8. 12. Vánoční zvyky, Mikulášská · Čt 10. 12. …“ */
function join(items: Scored[], max: number): string {
  const parts: string[] = []
  let lastDay = ''
  for (const a of items) {
    const t = shortTitle(a.title, max)
    if (a.day === lastDay) parts[parts.length - 1] += `, ${t}`
    else parts.push(`${dayLabel(a.day)} ${t}`)
    lastDay = a.day
  }
  return parts.join(' · ')
}

/** „So 12. 12. Trhy na Kulaťáku · Ne 13. 12. …“ – max ~180 znaků (2 řádky na displeji). */
export function formatAkce(list: Scored[], limit = 180): string {
  if (list.length === 0) return EMPTY_TEXT
  for (let n = list.length; n >= 1; n--) {
    const items = list.slice(0, n)
    for (const max of [60, 50, 42, 36, 30]) {
      const s = join(items, max)
      if (s.length <= limit) return s
    }
    // při n položkách se nevejde ani zkrácené → o jednu méně (ale vybrané podle data, ne podle bodů)
    if (n > 1) list = list.slice().sort((a, b) => b.score - a.score).slice(0, n - 1).sort((a, b) => a.day.localeCompare(b.day))
  }
  return `${dayLabel(list[0].day)} ${shortTitle(list[0].title, limit - 12)}`
}
