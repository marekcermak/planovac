import { CalendarCheck, Monitor, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Sheet } from '../components/Sheet'
import { Button, Chip, ErrorText, Field } from '../components/ui'
import { useHousehold } from '../household/HouseholdProvider'
import { addDays, todayIso } from '../stock/expiry'
import { useDisplay } from '../display/DisplayProvider'
import { PinButton } from '../display/PinButton'
import { Link } from 'react-router'
import { ImportantNote, useMarkHabit } from '../habits/HabitParts'
import { useHabits, type Habit } from '../habits/HabitsProvider'
import { isImportant, type OccStatus } from '../habits/schedule'
import { CALENDAR_HINT, dueLabel, displayPatch, HORIZON_LABEL, timeLabel, HORIZONS, onDisplayToday, taskBucket, type Horizon } from './dates'
import { alignDue, parseRule } from './recurrence'
import { RecurrencePicker } from './RecurrencePicker'
import { useTasks, type Task } from './TasksProvider'

/** Detail úkolu – úpravy všech polí. Úkol se bere živě ze stavu (realtime). */
export function TaskSheet({ taskId, onClose }: { taskId: string | null; onClose: () => void }) {
  const { tasks } = useTasks()
  const { habits } = useHabits()
  const task = (taskId && tasks.find((t) => t.id === taskId)) || null
  const habit = task?.habit_id ? habits.find((h) => h.id === task.habit_id) : undefined
  return (
    <Sheet open={task !== null} onClose={onClose} title={habit ? 'Úkol z návyku' : 'Úkol'}>
      {task && habit && task.habit_date ? (
        <HabitTaskView key={task.id} task={task} habit={habit} date={task.habit_date} onDone={onClose} />
      ) : (
        task && <TaskForm key={task.id} task={task} onDone={onClose} />
      )}
    </Sheet>
  )
}

/**
 * Úkol z návyku: místo úprav a mazání jen Hotovo / Hotovo – jen minimum / Přeskočit dnes (SPEC-navyky 1.3).
 * Ukazuje „kdy a kde“ a 2minutovou verzi; na displej ani do kalendáře nejde.
 */
function HabitTaskView({ task, habit, date, onDone }: { task: Task; habit: Habit; date: string; onDone: () => void }) {
  const { occOf } = useHabits()
  const markHabit = useMarkHabit()
  const [busy, setBusy] = useState(false)
  const important = !task.done_at && isImportant(occOf(habit.id), date)
  const run = (s: OccStatus) => {
    setBusy(true)
    void markHabit(habit, date, s).then(() => {
      setBusy(false)
      onDone()
    })
  }
  const info: [string, string | null][] = [
    ['Kdy a kde', habit.cue],
    ['Navážu na', habit.stack_after],
    ['2minutová verze', habit.min_version],
  ]
  return (
    <div className="space-y-4">
      <div>
        <p className="text-lg font-semibold">
          {habit.icon} {task.title}
        </p>
        <p className="text-sm text-neutral-500">
          {habit.kind === 'rutina' ? 'Domácí rutina' : 'Osobní návyk'} · {dueLabel(date)}
        </p>
        {important && <ImportantNote habit={habit} />}
      </div>
      {info.some(([, v]) => v) && (
        <dl className="space-y-2 rounded-2xl bg-neutral-50 p-3 dark:bg-neutral-800/60">
          {info
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k}>
                <dt className="text-sm text-neutral-500">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
      )}
      {task.done_at ? (
        <Button variant="secondary" className="w-full" disabled={busy} onClick={() => run('planned')}>
          Vrátit (není hotovo)
        </Button>
      ) : (
        <div className="grid gap-2">
          <Button disabled={busy} onClick={() => run('done')}>
            Hotovo
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => run('done_min')}>
            Hotovo – jen minimum
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => run('skipped')}>
            Přeskočit dnes
          </Button>
        </div>
      )}
      <Link to={`/planovac/navyky/${habit.id}`} onClick={onDone} className="block text-sm font-medium text-brand-700 dark:text-brand-500">
        Návyk a statistika →
      </Link>
    </div>
  )
}

const PRIORITIES: [number, string][] = [
  [0, 'Nízká'],
  [1, 'Normální'],
  [2, 'Vysoká'],
]

function TaskForm({ task, onDone }: { task: Task; onDone: () => void }) {
  const { update, remove } = useTasks()
  const { members, me } = useHousehold()
  const display = useDisplay()
  const onDisplay = onDisplayToday(task)
  const [title, setTitle] = useState(task.title)
  const [notes, setNotes] = useState(task.notes ?? '')
  const [due, setDue] = useState(task.due_date ?? '')
  const [priority, setPriority] = useState(task.priority)
  const [visibility, setVisibility] = useState(task.visibility)
  const [assignee, setAssignee] = useState(task.assignee_id ?? '')
  const [recurrence, setRecurrence] = useState(task.recurrence ?? '')
  const [isWork, setIsWork] = useState(task.is_work)
  const [time, setTime] = useState(timeLabel(task.due_time))
  const [inCalendar, setInCalendar] = useState(task.in_calendar)
  const [horizon, setHorizon] = useState<Horizon>(() => taskBucket(task))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const isOwner = task.owner_id === me?.user_id
  const today = todayIso()

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await fn()
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Nepodařilo se uložit.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        // Opakovaný úkol potřebuje termín; „každou středu“ posune termín na nejbližší středu.
        const finalDue = alignDue(parseRule(recurrence), due || null, today)
        const finalHorizon: Horizon =
          finalDue && finalDue <= today ? 'today' : finalDue && finalDue !== due && horizon === 'today' ? 'week' : horizon
        void run(() =>
          update(task.id, {
            title: title.trim(),
            notes: notes.trim() || null,
            due_date: finalDue,
            due_time: finalDue && time ? time : null,
            // Do kalendáře jen společný úkol s termínem.
            in_calendar: inCalendar && !!finalDue && visibility === 'shared',
            priority,
            visibility,
            assignee_id: visibility === 'private' ? null : assignee || null,
            recurrence: recurrence || null,
            horizon: finalHorizon,
            is_work: isWork,
            // Mimo „Dnes“ nedává smysl hvězda Top 3.
            ...(horizon !== 'today' ? { top3_on: null } : {}),
          }),
        )
      }}
    >
      <Field label="Co" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-neutral-700 dark:text-neutral-300">Poznámka</span>
        <textarea
          rows={3}
          maxLength={4000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="block w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-base outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-600/30 dark:border-neutral-700 dark:bg-neutral-900"
        />
      </label>

      <div>
        <span className="mb-1 block text-sm font-medium text-neutral-700 dark:text-neutral-300">Kam patří</span>
        <div className="flex flex-wrap gap-2">
          {HORIZONS.map((h) => (
            <Chip
              key={h}
              active={horizon === h}
              onClick={() => {
                setHorizon(h)
                // Termín dnes / v minulosti by úkol vrátil do „Dnes“.
                if (h !== 'today' && due && due <= today) setDue('')
              }}
            >
              {HORIZON_LABEL[h]}
            </Chip>
          ))}
        </div>
      </div>

      <div>
        <span className="mb-1 block text-sm font-medium text-neutral-700 dark:text-neutral-300">Termín</span>
        <div className="flex flex-wrap items-center gap-2">
          <Chip
            active={due === today}
            onClick={() => {
              setDue(today)
              setHorizon('today')
            }}
          >
            Dnes
          </Chip>
          <Chip
            active={due === addDays(today, 1)}
            onClick={() => {
              setDue(addDays(today, 1))
              if (horizon === 'today') setHorizon('week')
            }}
          >
            Zítra
          </Chip>
          <Chip active={!due} onClick={() => setDue('')}>
            Bez termínu
          </Chip>
          <input
            type="date"
            aria-label="Datum"
            value={due}
            onChange={(e) => {
              setDue(e.target.value)
              if (e.target.value && e.target.value <= today) setHorizon('today')
            }}
            className="min-h-10 rounded-xl border border-neutral-300 bg-white px-2 dark:border-neutral-700 dark:bg-neutral-900"
          />
          {due && (
            <input
              type="time"
              aria-label="Čas (volitelně)"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="min-h-10 rounded-xl border border-neutral-300 bg-white px-2 dark:border-neutral-700 dark:bg-neutral-900"
            />
          )}
          {due && time && (
            <button type="button" onClick={() => setTime('')} className="text-sm text-neutral-500 underline">
              bez času
            </button>
          )}
        </div>
      </div>

      <div>
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            className="size-5 accent-brand-700"
            checked={inCalendar}
            disabled={!due}
            onChange={(e) => {
              setInCalendar(e.target.checked)
              // Kalendář na displeji vidí celá domácnost → úkol musí být společný.
              if (e.target.checked) setVisibility('shared')
            }}
          />
          <span className="flex items-center gap-1.5 font-medium">
            <CalendarCheck className="size-4 text-sky-600" /> Do kalendáře na displeji
          </span>
        </label>
        <p className="text-sm text-neutral-500">
          {!due ? 'Nejdřív vyber termín.' : `${time ? `Od ${time} na hodinu` : 'Celodenní'}. ${CALENDAR_HINT}`}
        </p>
      </div>

      <div>
        <span className="mb-1 block text-sm font-medium text-neutral-700 dark:text-neutral-300">Druh</span>
        <div className="flex gap-2">
          <Chip active={!isWork} onClick={() => setIsWork(false)}>
            🏠 Osobní
          </Chip>
          <Chip
            active={isWork}
            onClick={() => setIsWork(true)}
            className={isWork ? '!bg-indigo-600 !ring-indigo-600' : ''}
          >
            💼 Pracovní
          </Chip>
        </div>
      </div>

      <div>
        <span className="mb-1 block text-sm font-medium text-neutral-700 dark:text-neutral-300">Opakování</span>
        <RecurrencePicker value={recurrence} onChange={setRecurrence} />
      </div>

      <div>
        <span className="mb-1 block text-sm font-medium text-neutral-700 dark:text-neutral-300">Priorita</span>
        <div className="flex gap-2">
          {PRIORITIES.map(([p, label]) => (
            <Chip key={p} active={priority === p} onClick={() => setPriority(p)}>
              {label}
            </Chip>
          ))}
        </div>
      </div>

      {isOwner && (
        <div>
          <span className="mb-1 block text-sm font-medium text-neutral-700 dark:text-neutral-300">Kdo ho vidí</span>
          <div className="flex gap-2">
            <Chip
              active={visibility === 'private'}
              onClick={() => {
                setVisibility('private')
                setInCalendar(false)
              }}
            >
              Jen já
            </Chip>
            <Chip active={visibility === 'shared'} onClick={() => setVisibility('shared')}>
              Společný (vidíme oba)
            </Chip>
          </div>
          {visibility === 'shared' && <p className="mt-1 text-sm text-neutral-500">Společné úkoly na dnes a tento týden se ukážou i na displeji.</p>}
        </div>
      )}

      {visibility === 'shared' && members.length > 1 && (
        <div>
          <span className="mb-1 block text-sm font-medium text-neutral-700 dark:text-neutral-300">Kdo ho udělá</span>
          <div className="flex flex-wrap gap-2">
            <Chip active={!assignee} onClick={() => setAssignee('')}>
              Kdokoli
            </Chip>
            {members.map((m) => (
              <Chip key={m.user_id} active={assignee === m.user_id} onClick={() => setAssignee(m.user_id)}>
                {m.display_name}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {display.enabled && !task.done_at && (
        <Button
          type="button"
          variant="secondary"
          className={`w-full ${onDisplay ? '!text-red-700 dark:!text-red-400' : ''}`}
          onClick={() => {
            if (!onDisplay) setHorizon('today')
            void update(task.id, displayPatch(!onDisplay)).catch((e: Error) => setError(e.message))
          }}
        >
          <Monitor className="size-5" /> {onDisplay ? 'Na displeji dnes – sundat' : 'Na displej – dnes'}
        </Button>
      )}
      <PinButton kind="task" refId={task.id} text={task.title} className="w-full" />
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <Button type="submit" className="flex-1" disabled={busy || !title.trim()}>
          Uložit
        </Button>
        {confirmDelete ? (
          <Button type="button" variant="danger" disabled={busy} onClick={() => void run(() => remove(task.id))}>
            Opravdu smazat
          </Button>
        ) : (
          <Button type="button" variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
            <Trash2 className="size-5" /> Smazat
          </Button>
        )}
      </div>
    </form>
  )
}
