// Edge Function calendar-ics: iCal feed pro kalendář na displeji Živý obraz (docs/SPEC-epaper.md, úkol 2).
//   GET /functions/v1/calendar-ics?t=<token>  →  text/calendar
// Nasazená bez JWT (čte ji Živý obraz); přístup hlídá tajný token domácnosti (display_config.ics_token).
// Obsah: společné nesplněné úkoly s volbou „do kalendáře“ (SQL calendar_ics_events).
import { createClient } from 'npm:@supabase/supabase-js@2'

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
})

type Ev = { id: string; title: string; notes: string | null; due_date: string; start_at: string | null; updated_at: string }

/** Escapování textu podle RFC 5545. */
function esc(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

const enc = new TextEncoder()

/** Řádky delší než 75 bajtů se zalomí (pokračování začíná mezerou), bez rozdělení znaku UTF-8. */
function fold(line: string): string {
  const out: string[] = []
  let cur = ''
  let bytes = 0
  for (const ch of line) {
    const n = enc.encode(ch).length
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur)
      cur = ''
      bytes = 0
    }
    cur += ch
    bytes += n
  }
  out.push(cur)
  return out.join('\r\n ')
}

/** 2026-12-03T14:00:00Z → 20261203T140000Z */
function utc(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}
const ymd = (d: string) => d.replace(/-/g, '')
function nextDay(d: string): string {
  const x = new Date(`${d}T12:00:00Z`)
  x.setUTCDate(x.getUTCDate() + 1)
  return x.toISOString().slice(0, 10)
}

function toIcs(events: Ev[]): string {
  const now = utc(new Date().toISOString())
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Planovac//Kalendar displeje//CS',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Plánovač',
    'X-WR-TIMEZONE:Europe/Prague',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ]
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.id}@planovac`, `DTSTAMP:${now}`, `LAST-MODIFIED:${utc(e.updated_at)}`)
    if (e.start_at) {
      const end = new Date(new Date(e.start_at).getTime() + 3_600_000).toISOString()
      lines.push(`DTSTART:${utc(e.start_at)}`, `DTEND:${utc(end)}`)
    } else {
      lines.push(`DTSTART;VALUE=DATE:${ymd(e.due_date)}`, `DTEND;VALUE=DATE:${ymd(nextDay(e.due_date))}`, 'TRANSP:TRANSPARENT')
    }
    lines.push(`SUMMARY:${esc(e.title.trim())}`)
    if (e.notes?.trim()) lines.push(`DESCRIPTION:${esc(e.notes.trim().slice(0, 1000))}`)
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

Deno.serve(async (req) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Jen GET.', { status: 405 })
  const token = new URL(req.url).searchParams.get('t') ?? ''
  if (!/^[0-9a-f]{32,128}$/.test(token)) return new Response('Neznámý kalendář.', { status: 404 })

  const { data, error } = await db.rpc('calendar_ics_events', { p_token: token })
  if (error) {
    console.error('calendar-ics:', error.message)
    return new Response('Chyba serveru.', { status: 500 })
  }
  // Neplatný token i prázdný kalendář vypadají navenek stejně (prázdný feed by neprozradil nic),
  // ale neplatný token raději odmítneme, ať je chyba v adrese hned vidět.
  if (!data?.length) {
    const { count } = await db.from('display_config').select('household_id', { count: 'exact', head: true }).eq('ics_token', token)
    if (!count) return new Response('Neznámý kalendář.', { status: 404 })
  }
  return new Response(req.method === 'HEAD' ? null : toIcs((data ?? []) as Ev[]), {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="planovac.ics"',
      'Cache-Control': 'no-cache, max-age=0',
    },
  })
})
