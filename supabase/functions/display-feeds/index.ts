// Edge Function display-feeds: hodnoty pro ePaper ze stažených stránek (docs/SPEC-epaper.md).
//   job "flotila" → vanocni_flotila (https://www.dpp.cz/vanoce), cron denně 5:00 + tlačítko v Nastavení.
//   job "akce"    → akce_dejvice (kalendář akcí praha6.cz), cron v neděli 19:00 + tlačítko v Nastavení.
// Nasazená bez JWT (volá ji pg_cron); proto sama hlídá, aby stránku nestahovala častěji než po 10 min.
// Při chybě nepřepisuje poslední platnou hodnotu – zapíše jen chybu (a do logu funkce).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { CORS, json } from '../_shared/http.ts'
import { formatFlotila, inSeason, parseFlotila, pragueToday, todayLines } from '../_shared/flotila.ts'
import { formatAkce, inWeek, nextWeek, parseListing, parsePlace, pick, score, SOURCE as AKCE_SOURCE } from '../_shared/akce.ts'

const UA = 'Mozilla/5.0 (compatible; Planovac/0.1 domaci displej; +https://planovac-topaz.vercel.app)'
const MIN_INTERVAL_MS = 10 * 60_000

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
})

type FeedResult = { value: string; detail: unknown }

const JOBS: Record<string, { key: string; run: () => Promise<FeedResult> }> = {
  flotila: { key: 'vanocni_flotila', run: runFlotila },
  akce: { key: 'akce_dejvice', run: runAkce },
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function getHtml(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'cs' }, signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`${new URL(url).hostname} odpověděl ${res.status}`)
  return await res.text()
}

/** Akce na příští týden z praha6.cz: přehled → kandidáti → místo ze stránek akcí (nejvýš 15, s pauzou) → výběr. */
async function runAkce(): Promise<FeedResult> {
  const week = nextWeek(pragueToday())
  const all = parseListing(await getHtml(AKCE_SOURCE))
  const candidates = inWeek(all, week)
    .map((a) => score(a, week))
    .filter((a) => a.score >= -2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 15)
  for (const a of candidates) {
    try {
      a.place = parsePlace(await getHtml(a.url))
    } catch {
      /* bez místa – boduje se jen podle textu */
    }
    await sleep(400)
  }
  const scored = candidates.map((a) => score(a, week))
  const picked = pick(scored)
  return {
    value: formatAkce(picked),
    detail: {
      week,
      found: all.length,
      candidates: scored
        .sort((a, b) => b.score - a.score)
        .map((a) => ({ day: a.day, title: a.title, place: a.place ?? null, score: a.score, why: a.why, picked: picked.includes(a) })),
    },
  }
}

async function runFlotila(): Promise<FeedResult> {
  const today = pragueToday()
  if (!inSeason(today)) return { value: '', detail: { today: today.iso, season: false } }
  const res = await fetch('https://www.dpp.cz/vanoce', {
    headers: { 'User-Agent': UA, 'Accept-Language': 'cs' },
    signal: AbortSignal.timeout(20_000),
  })
  // Po sezóně stránka zmizí → prázdný text, není to chyba.
  if (res.status === 404) return { value: '', detail: { today: today.iso, missing: true } }
  if (!res.ok) throw new Error(`dpp.cz odpověděl ${res.status}`)
  const vehicles = parseFlotila(await res.text())
  const lines = todayLines(vehicles, today)
  return { value: formatFlotila(lines), detail: { today: today.iso, vehicles: vehicles.length, lines } }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Jen POST.' }, 405)

  let jobName = ''
  try {
    jobName = String((await req.json())?.job ?? '')
  } catch {
    /* prázdné tělo */
  }
  const job = JOBS[jobName]
  if (!job) return json({ error: 'Neznámá úloha.' }, 400)

  const { data: prev } = await db.from('display_feeds').select('*').eq('key', job.key).maybeSingle()
  if (prev?.tried_at && Date.now() - new Date(prev.tried_at).getTime() < MIN_INTERVAL_MS) {
    return json({ key: job.key, value: prev.value, error: prev.error, cached: true })
  }

  const now = new Date().toISOString()
  try {
    const { value, detail } = await job.run()
    const { error } = await db
      .from('display_feeds')
      .upsert({ key: job.key, value, detail, ok_at: now, tried_at: now, error: null })
    if (error) throw new Error(error.message)
    return json({ key: job.key, value, detail })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error(`display-feeds ${jobName}:`, msg)
    // Poslední platná hodnota zůstává.
    if (prev) await db.from('display_feeds').update({ tried_at: now, error: msg }).eq('key', job.key)
    else await db.from('display_feeds').insert({ key: job.key, value: '', tried_at: now, error: msg })
    return json({ key: job.key, value: prev?.value ?? '', error: msg }, 502)
  }
})
