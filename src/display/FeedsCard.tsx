import { CircleAlert, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button, Card } from '../components/ui'
import type { Tables } from '../lib/database.types'
import { invokeFunction } from '../lib/functions'
import { errorMessage, supabase } from '../lib/supabase'

type Feed = Tables<'display_feeds'>

/** Hodnoty ze stažených stránek (docs/SPEC-epaper.md) – kdy se načítají a ruční spuštění. */
const JOBS: { job: string; key: string; label: string; when: string }[] = [
  { job: 'flotila', key: 'vanocni_flotila', label: 'Vánoční flotila DPP', when: 'denně v 5:00 (jen koncem listopadu až 6. 1.)' },
  { job: 'akce', key: 'akce_dejvice', label: 'Akce v Dejvicích', when: 'v neděli v 19:00 na příští týden (praha6.cz)' },
]

const timeFmt = new Intl.DateTimeFormat('cs-CZ', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric', timeZone: 'Europe/Prague' })

export function FeedsCard({ onChange }: { onChange?: () => void }) {
  const [feeds, setFeeds] = useState<Feed[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('display_feeds').select('*')
    if (error) setError(errorMessage(error))
    else setFeeds(data)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function run(job: string) {
    setBusy(job)
    setError(null)
    try {
      await invokeFunction('display-feeds', { job })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Nepodařilo se načíst.')
    } finally {
      setBusy(null)
      await load()
      onChange?.()
    }
  }

  return (
    <Card title="Z webu">
      <ul className="space-y-4">
        {JOBS.map((j) => {
          const f = feeds.find((x) => x.key === j.key)
          return (
            <li key={j.key}>
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{j.label}</p>
                  <p className="text-xs text-neutral-500">
                    <span className="font-mono">{j.key}</span> · {j.when}
                  </p>
                </div>
                <Button variant="secondary" className="min-h-9 text-sm" disabled={busy !== null} onClick={() => void run(j.job)}>
                  <RefreshCw className={`size-4 ${busy === j.job ? 'animate-spin' : ''}`} /> Načíst teď
                </Button>
              </div>
              <p className="mt-1.5 rounded-lg bg-neutral-50 px-2.5 py-1.5 text-sm dark:bg-neutral-800/60">
                {f?.value || <span className="text-neutral-400">(prázdné)</span>}
              </p>
              <p className="mt-1 text-xs text-neutral-500">
                {f?.ok_at ? `Naposledy načteno ${timeFmt.format(new Date(f.ok_at))}` : 'Zatím nenačteno'}
              </p>
              {j.key === 'akce_dejvice' && <AkceDetail detail={f?.detail} />}
              {f?.error && (
                <p className="mt-1 flex items-start gap-1.5 text-xs text-orange-700 dark:text-orange-400">
                  <CircleAlert className="size-3.5 shrink-0" />
                  Poslední pokus {f.tried_at ? timeFmt.format(new Date(f.tried_at)) : ''} selhal: {f.error}. Na displeji zůstává
                  poslední platná hodnota.
                </p>
              )}
            </li>
          )
        })}
      </ul>
      {error && <p className="mt-3 text-sm text-red-700 dark:text-red-400">{error}</p>}
      <p className="mt-3 text-xs text-neutral-500">Stejnou stránku načte nejvýš jednou za 10 minut.</p>
    </Card>
  )
}

type AkceCandidate = { day: string; title: string; place: string | null; score: number; why: string[]; picked: boolean }

/** Akce v Dejvicích: které kandidáty našel a proč vybral právě tyhle (body). */
function AkceDetail({ detail }: { detail: unknown }) {
  const d = detail as { week?: { from: string; to: string }; candidates?: AkceCandidate[] } | null
  if (!d?.candidates?.length) return null
  return (
    <details className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
      <summary className="cursor-pointer select-none">
        Proč tyhle ({d.candidates.length} kandidátů{d.week ? `, ${d.week.from} – ${d.week.to}` : ''})
      </summary>
      <ul className="mt-1 space-y-1">
        {d.candidates.map((c, i) => (
          <li key={i} className={c.picked ? 'font-medium text-neutral-900 dark:text-white' : ''}>
            {c.picked ? '✓ ' : ''}
            {Number(c.day.slice(8))}. {Number(c.day.slice(5, 7))}. {c.title} <span className="tabular-nums">({c.score})</span>
            <span className="block pl-3 text-neutral-500">
              {[c.place, c.why.join(', ')].filter(Boolean).join(' · ')}
            </span>
          </li>
        ))}
      </ul>
    </details>
  )
}
