import { useMemo, useState, type ReactNode } from 'react'
import { Sheet } from '../components/Sheet'
import { Button, Chip, ErrorText, Field } from '../components/ui'
import { useHousehold } from '../household/HouseholdProvider'
import { todayIso } from '../stock/expiry'
import { useHabits, type Habit } from './HabitsProvider'
import { DAY_NAMES, DAY_PARTS, rate, scheduleText, type DayPart } from './schedule'

const ICONS = ['✅', '🏃', '🏋️', '🧘', '🚶', '📖', '💧', '🥗', '🥪', '😴', '🧹', '🧺', '🗑️', '🍽️', '💊', '✍️']

export const WIZARD_STEPS = ['Co', 'Jak často', 'Kdy a kde', 'Co mi to zpříjemní', '2minutová verze', 'Identita', 'Úkoly'] as const

/** Průvodce návykem (SPEC-navyky 2.2). habit = null → nový; step = otevřít rovnou na kroku (Zmenšit → 4). */
export function HabitWizardSheet({
  open,
  habit,
  step = 0,
  onClose,
}: {
  open: boolean
  habit: Habit | null
  step?: number
  onClose: () => void
}) {
  return (
    <Sheet open={open} onClose={onClose} title={habit ? 'Upravit návyk' : 'Nový návyk'}>
      {open && <Wizard habit={habit} startStep={step} onDone={onClose} />}
    </Sheet>
  )
}

type Freq = 'daily' | 'every2' | 'everyN' | 'weekdays'

const inputCls =
  'block w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-base outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-600/30 dark:border-neutral-700 dark:bg-neutral-900'

function Label({ children }: { children: ReactNode }) {
  return <span className="mb-1 block text-sm font-medium text-neutral-700 dark:text-neutral-300">{children}</span>
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="text-sm text-neutral-500">{children}</p>
}

function Wizard({ habit, startStep, onDone }: { habit: Habit | null; startStep: number; onDone: () => void }) {
  const { habits, occOf, saveHabit } = useHabits()
  const { me } = useHousehold()
  const today = todayIso()
  const [step, setStep] = useState(startStep)
  const [name, setName] = useState(habit?.name ?? '')
  const [icon, setIcon] = useState(habit?.icon ?? '✅')
  const [kind, setKind] = useState<'osobni' | 'rutina'>((habit?.kind as 'osobni' | 'rutina') ?? 'osobni')
  const [freq, setFreq] = useState<Freq>(
    !habit || habit.schedule_type === 'daily' ? 'daily' : habit.schedule_type === 'weekdays' ? 'weekdays' : habit.every_n === 2 ? 'every2' : 'everyN',
  )
  const [everyN, setEveryN] = useState(habit?.every_n && habit.every_n > 2 ? habit.every_n : 3)
  const [weekdays, setWeekdays] = useState<number[]>(habit?.weekdays ?? [])
  const [anchor, setAnchor] = useState(habit?.anchor_date ?? today)
  const [dayPart, setDayPart] = useState<DayPart | null>((habit?.day_part as DayPart | null) ?? null)
  const [cue, setCue] = useState(habit?.cue ?? '')
  const [stack, setStack] = useState(habit?.stack_after ?? '')
  const [bundle, setBundle] = useState(habit?.bundle ?? '')
  const [minVersion, setMinVersion] = useState(habit?.min_version ?? '')
  const [identity, setIdentity] = useState(habit?.identity ?? '')
  const [makeTasks, setMakeTasks] = useState(habit?.make_tasks ?? true)
  // Měkký limit: null = nerozhodnuto, 'backlog' = do zásobníku, 'add' = přesto přidat.
  const [limitChoice, setLimitChoice] = useState<null | 'backlog' | 'add'>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Kolik mých aktivních osobních návyků je za 21 dní pod 80 %.
  const struggling = useMemo(
    () =>
      habits.filter((h) => {
        if (h.kind !== 'osobni' || h.owner_id !== me?.user_id || h.status !== 'active') return false
        const r = rate(occOf(h.id), today, 21)
        return r.y > 0 && r.x / r.y < 0.8
      }).length,
    [habits, occOf, me, today],
  )
  const showLimit = !habit && kind === 'osobni' && struggling >= 2 && limitChoice === null

  const schedule = {
    schedule_type: freq === 'daily' ? 'daily' : freq === 'weekdays' ? 'weekdays' : 'every_n_days',
    every_n: freq === 'every2' ? 2 : freq === 'everyN' ? everyN : null,
    weekdays: freq === 'weekdays' ? weekdays.slice().sort() : [],
  }
  const valid = name.trim() && (freq !== 'weekdays' || weekdays.length > 0) && !showLimit
  const last = WIZARD_STEPS.length - 1

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await saveHabit(habit?.id ?? null, {
        name: name.trim(),
        icon,
        kind,
        ...schedule,
        anchor_date: anchor || today,
        day_part: dayPart,
        cue: cue.trim() || null,
        stack_after: stack.trim() || null,
        bundle: bundle.trim() || null,
        min_version: minVersion.trim() || null,
        identity: identity.trim() || null,
        make_tasks: makeTasks,
        ...(!habit && limitChoice === 'backlog' ? { status: 'paused', paused_until: null } : {}),
      })
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Nepodařilo se uložit.')
    } finally {
      setBusy(false)
    }
  }

  const area = (value: string, set: (v: string) => void, placeholder: string) => (
    <textarea rows={2} maxLength={200} value={value} onChange={(e) => set(e.target.value)} placeholder={placeholder} className={inputCls} />
  )

  return (
    <div className="space-y-4">
      {/* Kroky – na ťuknutí se dá skočit kamkoli */}
      <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {WIZARD_STEPS.map((s, i) => (
          <button
            key={s}
            type="button"
            onClick={() => name.trim() && setStep(i)}
            className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${
              i === step ? 'bg-brand-700 text-white' : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'
            }`}
          >
            {i + 1}. {s}
          </button>
        ))}
      </div>

      {step === 0 && (
        <div className="space-y-4">
          <Field label="Název" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Cvičení, Svačiny na zítra…" />
          <div>
            <Label>Typ</Label>
            <div className="flex flex-wrap gap-2">
              <Chip active={kind === 'osobni'} onClick={() => setKind('osobni')}>
                🙂 Osobní návyk
              </Chip>
              <Chip active={kind === 'rutina'} onClick={() => setKind('rutina')}>
                🏠 Domácí rutina
              </Chip>
            </div>
            <Hint>
              {kind === 'osobni' ? 'Vidíš jen ty.' : 'Společná pro celou domácnost – odškrtne kdokoli, půjde i na displej.'}
            </Hint>
          </div>
          <div>
            <Label>Ikona</Label>
            <div className="flex flex-wrap gap-1">
              {ICONS.map((i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setIcon(i)}
                  aria-pressed={icon === i}
                  className={`flex size-11 items-center justify-center rounded-xl text-2xl ${icon === i ? 'bg-brand-50 ring-2 ring-brand-600 dark:bg-brand-800/30' : ''}`}
                >
                  {i}
                </button>
              ))}
            </div>
          </div>
          {showLimit && (
            <div className="space-y-2 rounded-2xl bg-amber-50 p-3 text-sm dark:bg-amber-950/50">
              <p>
                Doporučení z Atomových návyků: nejdřív upevni rozjeté návyky. Chceš tenhle dát do zásobníku „Chci časem“?
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => setLimitChoice('backlog')}>
                  Do zásobníku
                </Button>
                <Button type="button" variant="secondary" onClick={() => setLimitChoice('add')}>
                  Přesto přidat
                </Button>
              </div>
            </div>
          )}
          {limitChoice === 'backlog' && <Hint>Návyk se uloží do „Chci časem“ – spustíš ho, až budeš chtít.</Hint>}
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Chip active={freq === 'daily'} onClick={() => setFreq('daily')}>
              Denně
            </Chip>
            <Chip active={freq === 'every2'} onClick={() => setFreq('every2')}>
              Obden
            </Chip>
            <Chip active={freq === 'everyN'} onClick={() => setFreq('everyN')}>
              Každý N-tý den
            </Chip>
            <Chip active={freq === 'weekdays'} onClick={() => setFreq('weekdays')}>
              Vybrané dny
            </Chip>
          </div>
          {freq === 'everyN' && (
            <label className="flex items-center gap-2">
              Každý
              <input
                type="number"
                inputMode="numeric"
                min={2}
                max={365}
                value={everyN}
                onChange={(e) => setEveryN(Math.min(365, Math.max(2, Number(e.target.value) || 2)))}
                className="min-h-10 w-20 rounded-xl border border-neutral-300 bg-white px-2 text-center dark:border-neutral-700 dark:bg-neutral-900"
              />
              . den
            </label>
          )}
          {freq === 'weekdays' && (
            <div>
              <div className="flex gap-1">
                {DAY_NAMES.map((d, i) => (
                  <Chip
                    key={d}
                    className="px-3"
                    active={weekdays.includes(i + 1)}
                    onClick={() => setWeekdays(weekdays.includes(i + 1) ? weekdays.filter((x) => x !== i + 1) : [...weekdays, i + 1])}
                  >
                    {d}
                  </Chip>
                ))}
              </div>
              <Hint>1× týdně = vyber jeden den.</Hint>
            </div>
          )}
          <label className="block">
            <Label>Od kdy</Label>
            <input
              type="date"
              value={anchor}
              min={habit ? undefined : today}
              onChange={(e) => setAnchor(e.target.value)}
              className="min-h-11 rounded-xl border border-neutral-300 bg-white px-2 dark:border-neutral-700 dark:bg-neutral-900"
            />
          </label>
          <Hint>
            {scheduleText(schedule)}
            {freq === 'every2' || freq === 'everyN' ? ' – dny se počítají pevně od tohoto data, i když jeden vynecháš.' : ''}
            {habit ? ' Změna platí od dneška dál, historie zůstane.' : ''}
          </Hint>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div>
            <Label>Kdy</Label>
            <div className="flex flex-wrap gap-2">
              {DAY_PARTS.map(([p, l]) => (
                <Chip key={p} active={dayPart === p} onClick={() => setDayPart(dayPart === p ? null : p)}>
                  {l}
                </Chip>
              ))}
            </div>
          </div>
          <label className="block">
            <Label>Kdy a kde přesně?</Label>
            {area(cue, setCue, 'Po večeři v kuchyni')}
          </label>
          <label className="block">
            <Label>Navážu to na…</Label>
            {area(stack, setStack, 'Až dojím večeři…')}
            <Hint>„Až udělám X, udělám Y.“ Zákon 1: udělej to zřejmé.</Hint>
          </label>
        </div>
      )}

      {step === 3 && (
        <label className="block">
          <Label>Co mi to zpříjemní?</Label>
          {area(bundle, setBundle, 'Pustím si podcast')}
          <Hint>Spoj to s něčím, na co se těšíš. Zákon 2: udělej to přitažlivé.</Hint>
        </label>
      )}

      {step === 4 && (
        <label className="block">
          <Label>2minutová verze</Label>
          {area(minVersion, setMinVersion, 'Dát do krabičky aspoň ovoce')}
          <Hint>Co nejmenšího stačí, aby se to počítalo? Zákon 3: udělej to snadné.</Hint>
        </label>
      )}

      {step === 5 && (
        <label className="block">
          <Label>Kým se tím stávám?</Label>
          {area(identity, setIdentity, 'člověk, který se stará předem')}
          <Hint>„Jsem člověk, který…“ Každé splnění je hlas pro tuhle identitu. Zákon 4: udělej to uspokojivé.</Hint>
        </label>
      )}

      {step === 6 && (
        <div>
          <label className="flex min-h-12 items-center gap-3">
            <input type="checkbox" className="size-5 accent-brand-700" checked={makeTasks} onChange={(e) => setMakeTasks(e.target.checked)} />
            <span className="font-medium">Generovat úkoly do ToDo</span>
          </label>
          <Hint>
            V den, kdy návyk připadá, se objeví úkol v sekci Dnes ({kind === 'rutina' ? 'společný' : 'jen pro tebe'}).
            Odškrtnutí úkolu = odškrtnutí návyku.
          </Hint>
        </div>
      )}

      <ErrorText>{error}</ErrorText>
      <div className="flex flex-wrap gap-2">
        {step > 0 && (
          <Button type="button" variant="ghost" onClick={() => setStep(step - 1)}>
            Zpět
          </Button>
        )}
        {step < last && (
          <Button type="button" variant="secondary" className="flex-1" disabled={!name.trim() || showLimit} onClick={() => setStep(step + 1)}>
            {step === 0 ? 'Další' : 'Další / přeskočit'}
          </Button>
        )}
        {(habit || step === last) && (
          <Button type="button" className="flex-1" disabled={busy || !valid} onClick={() => void save()}>
            {habit ? 'Uložit' : limitChoice === 'backlog' ? 'Uložit do zásobníku' : 'Založit návyk'}
          </Button>
        )}
      </div>
      {freq === 'weekdays' && weekdays.length === 0 && step !== 1 && <Hint>V kroku 2 vyber aspoň jeden den.</Hint>}
    </div>
  )
}
