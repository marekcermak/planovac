import { CalendarCheck, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useToast } from '../components/Toast'
import { Button, Card, ErrorText } from '../components/ui'
import { useHousehold } from '../household/HouseholdProvider'
import { errorMessage, supabase } from '../lib/supabase'

/** iCal adresa kalendáře pro Živý obraz (Edge Function calendar-ics, tajný token domácnosti). */
export function IcsCard() {
  const { household, isAdmin } = useHousehold()
  const toast = useToast()
  const hh = household?.id
  const [token, setToken] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)

  async function load(reset = false) {
    if (!hh) return
    setError(null)
    const { data, error } = await supabase.rpc('display_ics_token', { p_household_id: hh, p_reset: reset })
    if (error) setError(errorMessage(error))
    else setToken(data)
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hh])

  const url = token ? `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/calendar-ics?t=${token}` : ''

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      toast('Adresa zkopírovaná')
    } catch {
      toast('Zkopíruj adresu ručně', 'error')
    }
  }

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <CalendarCheck className="size-5 text-sky-600" /> Kalendář na displeji (iCal)
        </span>
      }
    >
      <p className="mb-2 text-sm text-neutral-500">
        Úkoly s volbou „Do kalendáře“ (jen společné, s termínem; bez času celodenní). Adresu vlož na zivyobraz.eu u ePaperu
        jako další kalendář. Živý obraz ho načítá nejvýš 1× za hodinu – změny se ukážou do ~1 h.
      </p>
      {url ? (
        <div className="flex gap-2">
          <input
            readOnly
            value={url}
            onFocus={(e) => e.target.select()}
            className="block min-h-11 min-w-0 flex-1 rounded-xl border border-neutral-300 bg-neutral-50 px-3 font-mono text-xs dark:border-neutral-700 dark:bg-neutral-900"
          />
          <Button variant="secondary" onClick={() => void copy()} aria-label="Zkopírovat adresu">
            <Copy className="size-5" />
          </Button>
        </div>
      ) : (
        <p className="text-sm text-neutral-500">Načítám…</p>
      )}
      <p className="mt-2 text-xs text-neutral-500">Adresa je tajná – kdo ji zná, vidí společné úkoly v kalendáři.</p>
      {isAdmin && url && (
        <div className="mt-2">
          {confirmReset ? (
            <Button
              variant="danger"
              className="min-h-9 text-sm"
              onClick={() => {
                setConfirmReset(false)
                void load(true)
              }}
            >
              Opravdu – stará adresa přestane fungovat
            </Button>
          ) : (
            <Button variant="ghost" className="min-h-9 text-sm" onClick={() => setConfirmReset(true)}>
              Vytvořit novou adresu
            </Button>
          )}
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  )
}
