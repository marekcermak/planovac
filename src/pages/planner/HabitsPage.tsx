import { ChevronLeft, Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useToast } from '../../components/Toast'
import { Button, Card, Chip, ErrorText } from '../../components/ui'
import { useHousehold } from '../../household/HouseholdProvider'
import { Heatmap, HabitRow, RestartCard } from '../../habits/HabitParts'
import { useHabits, visibleFor, type Habit } from '../../habits/HabitsProvider'
import { HabitWizardSheet } from '../../habits/HabitWizard'
import { DAY_PARTS, habitSort, habitStats, needsRestart, pct, scheduleText } from '../../habits/schedule'
import { addDays, todayIso } from '../../stock/expiry'

const dateFmt = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', timeZone: 'UTC' })
const fmt = (iso: string) => dateFmt.format(new Date(`${iso}T12:00:00Z`))

/** Plánovač → Návyky: moje osobní + domácí rutiny, dnešní stav a X z 30; zásobník a pozastavené. */
export function HabitsPage() {
  const { habits, loading, error } = useHabits()
  const { me } = useHousehold()
  const [wizard, setWizard] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const mine = habits.filter((h) => visibleFor(h, me?.user_id))
  const active = mine.filter((h) => h.status === 'active').sort(habitSort)
  const backlog = mine.filter((h) => h.status === 'paused' && !h.paused_until)
  const paused = mine.filter((h) => h.status === 'paused' && h.paused_until)
  const archived = mine.filter((h) => h.status === 'archived')
  const personal = active.filter((h) => h.kind === 'osobni')
  const routines = active.filter((h) => h.kind === 'rutina')

  return (
    <div className="space-y-4">
      <ErrorText>{error}</ErrorText>

      {active.length === 0 && !loading ? (
        <Card>
          <p className="mb-3 text-neutral-600 dark:text-neutral-400">
            Zatím žádné návyky. Začni jedním malým – průvodce ti pomůže ho naplánovat podle Atomových návyků.
          </p>
          <Button onClick={() => setWizard(true)}>
            <Plus className="size-5" /> Nový návyk
          </Button>
        </Card>
      ) : (
        <>
          {personal.length > 0 && (
            <Card title="Moje návyky">
              <ul className="-my-1 divide-y divide-neutral-100 dark:divide-neutral-800">
                {personal.map((h) => (
                  <HabitRow key={h.id} habit={h} />
                ))}
              </ul>
            </Card>
          )}
          {routines.length > 0 && (
            <Card title="Domácí rutiny">
              <ul className="-my-1 divide-y divide-neutral-100 dark:divide-neutral-800">
                {routines.map((h) => (
                  <HabitRow key={h.id} habit={h} />
                ))}
              </ul>
            </Card>
          )}
          <p className="text-sm text-neutral-500">Osobní návyky vidíš jen ty, rutiny celá domácnost.</p>
          <Button variant="secondary" onClick={() => setWizard(true)}>
            <Plus className="size-5" /> Nový návyk
          </Button>
        </>
      )}

      <MiniList title="Chci časem" hint="Zásobník – spustíš, až rozjeté návyky drží." list={backlog} />
      <MiniList title="Pozastavené" list={paused} suffix={(h) => `do ${fmt(h.paused_until!)}`} />

      {archived.length > 0 && (
        <div>
          <Chip active={showArchived} onClick={() => setShowArchived((v) => !v)}>
            Archiv ({archived.length})
          </Chip>
          {showArchived && <MiniList list={archived} />}
        </div>
      )}

      <HabitWizardSheet open={wizard} habit={null} onClose={() => setWizard(false)} />
    </div>
  )
}

function MiniList({ title, hint, list, suffix }: { title?: string; hint?: string; list: Habit[]; suffix?: (h: Habit) => string }) {
  if (!list.length) return null
  return (
    <section>
      {title && <h3 className="mb-1 font-semibold">{title}</h3>}
      {hint && <p className="mb-1 text-sm text-neutral-500">{hint}</p>}
      <ul className="space-y-1">
        {list.map((h) => (
          <li key={h.id}>
            <Link to={`/planovac/navyky/${h.id}`} className="flex rounded-xl px-3 py-2 hover:bg-neutral-100 dark:hover:bg-neutral-800">
              <span className="flex-1">
                {h.icon} {h.name}
              </span>
              <span className="text-sm text-neutral-500">{suffix ? suffix(h) : scheduleText(h)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Detail návyku: statistika X z 7 / 30, minimum, „nevynechal dvakrát“, hlasy pro identitu, mřížka 8 týdnů. */
export function HabitDetailPage() {
  const { id } = useParams()
  const { habits, occOf, loading } = useHabits()
  const [edit, setEdit] = useState<number | null>(null)
  const habit = habits.find((h) => h.id === id)

  if (!habit) {
    return (
      <div>
        <BackLink />
        <p className="text-neutral-500">{loading ? 'Načítám…' : 'Návyk nenalezen.'}</p>
      </div>
    )
  }

  const today = todayIso()
  const occ = occOf(habit.id)
  const s = habitStats(occ, today)
  const plan = [
    habit.kind === 'rutina' ? '🏠 domácí rutina' : 'osobní',
    scheduleText(habit),
    habit.day_part ? DAY_PARTS.find(([p]) => p === habit.day_part)?.[1].toLowerCase() : null,
    habit.status === 'paused' ? (habit.paused_until ? `pozastaveno do ${fmt(habit.paused_until)}` : 'v zásobníku') : null,
    habit.status === 'archived' ? 'archivováno' : null,
  ].filter(Boolean)

  const laws: [string, string | null][] = [
    ['Kdy a kde', habit.cue],
    ['Navážu na', habit.stack_after],
    ['Zpříjemní mi to', habit.bundle],
    ['2minutová verze', habit.min_version],
    ['Kým se stávám', habit.identity],
  ]

  return (
    <div className="space-y-4">
      <BackLink />
      <div className="flex items-start gap-3">
        <h2 className="flex-1 text-xl font-bold">
          {habit.icon} {habit.name}
          <span className="block text-sm font-normal text-neutral-500">{plan.join(' · ')}</span>
        </h2>
        <button
          onClick={() => setEdit(0)}
          aria-label="Upravit návyk"
          className="flex size-11 items-center justify-center rounded-full ring-1 ring-neutral-300 dark:ring-neutral-700"
        >
          <Pencil className="size-5" />
        </button>
      </div>

      {habit.status === 'active' && needsRestart(occ, today) && <RestartCard habit={habit} onShrink={() => setEdit(4)} />}

      {habit.status === 'active' && (
        <Card>
          <ul className="-my-1">
            <HabitRow habit={habit} link={false} />
          </ul>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Stat value={`${s.x30} z ${s.y30}`} label={`za 30 dní · ${pct(s.x30, s.y30)} %`} big />
        <Stat value={`${s.x7} z ${s.y7}`} label={`za 7 dní · ${pct(s.x7, s.y7)} %`} />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Stat value={String(s.min30)} label="z toho minimum" />
        <Stat value={s.misses ? `${s.recovered}/${s.misses}` : '–'} label="nevynechal(a) dvakrát" />
        <Stat value={String(s.streak)} label="série" />
      </div>
      {habit.identity && (
        <p className="rounded-2xl bg-brand-50 p-3 text-center font-medium text-brand-800 dark:bg-brand-800/30 dark:text-brand-100">
          {s.x30} {s.x30 === 1 ? 'hlas' : s.x30 >= 2 && s.x30 <= 4 ? 'hlasy' : 'hlasů'} pro: {habit.identity}
        </p>
      )}

      <Card>
        <Heatmap habit={habit} weeks={8} />
      </Card>

      {laws.some(([, v]) => v) && (
        <Card>
          <dl className="space-y-2">
            {laws
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  <dt className="text-sm text-neutral-500">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
          </dl>
        </Card>
      )}

      <StatusActions habit={habit} />

      <HabitWizardSheet open={edit !== null} habit={habit} step={edit ?? 0} onClose={() => setEdit(null)} />
    </div>
  )
}

/** Pozastavit / zásobník / spustit / archivovat / smazat. */
function StatusActions({ habit }: { habit: Habit }) {
  const { updateHabit, removeHabit } = useHabits()
  const toast = useToast()
  const navigate = useNavigate()
  const today = todayIso()
  const [until, setUntil] = useState(addDays(today, 7))
  const [confirm, setConfirm] = useState(false)
  const act = (patch: Parameters<typeof updateHabit>[1], msg: string) =>
    void updateHabit(habit.id, patch)
      .then(() => toast(msg))
      .catch((e: Error) => toast(e.message, 'error'))

  return (
    <section className="space-y-3">
      {habit.status === 'active' ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => act({ status: 'paused', paused_until: until }, 'Pozastaveno')}>
            Pozastavit do
          </Button>
          <input
            type="date"
            aria-label="Pozastavit do"
            value={until}
            min={today}
            onChange={(e) => setUntil(e.target.value)}
            className="min-h-11 rounded-xl border border-neutral-300 bg-white px-2 dark:border-neutral-700 dark:bg-neutral-900"
          />
          <Button variant="ghost" onClick={() => act({ status: 'paused', paused_until: null }, 'Přesunuto do „Chci časem“')}>
            Do zásobníku
          </Button>
        </div>
      ) : (
        <Button onClick={() => act({ status: 'active' }, 'Návyk běží')}>{habit.status === 'paused' && !habit.paused_until ? 'Spustit' : 'Obnovit'}</Button>
      )}
      <div className="flex flex-wrap gap-2">
        {habit.status !== 'archived' && (
          <Button variant="secondary" onClick={() => act({ status: 'archived' }, 'Archivováno')}>
            Archivovat
          </Button>
        )}
        {confirm ? (
          <Button
            variant="danger"
            onClick={() =>
              void removeHabit(habit.id)
                .then(() => navigate('/planovac/navyky', { replace: true }))
                .catch((e: Error) => toast(e.message, 'error'))
            }
          >
            Smazat i s historií
          </Button>
        ) : (
          <Button variant="danger" onClick={() => setConfirm(true)}>
            Smazat
          </Button>
        )}
      </div>
      <p className="text-sm text-neutral-500">Pozastavený ani archivovaný návyk netvoří úkoly; historie zůstane.</p>
    </section>
  )
}

function Stat({ value, label, big = false }: { value: string; label: string; big?: boolean }) {
  return (
    <div className="rounded-2xl bg-white p-3 text-center ring-1 ring-neutral-200 dark:bg-neutral-900 dark:ring-neutral-800">
      <div className={`${big ? 'text-2xl' : 'text-xl'} font-bold tabular-nums`}>{value}</div>
      <div className="text-xs text-neutral-500">{label}</div>
    </div>
  )
}

function BackLink() {
  return (
    <Link to="/planovac/navyky" className="inline-flex min-h-10 items-center gap-1 text-sm font-medium text-neutral-500">
      <ChevronLeft className="size-4" /> Návyky
    </Link>
  )
}
