import { ArrowDown, ArrowUp, Briefcase, CalendarCheck, CalendarDays, Check, House, Monitor, Repeat, Star, User, Users } from 'lucide-react'
import { useToast } from '../components/Toast'
import { Avatar } from '../components/ui'
import { useDisplay } from '../display/DisplayProvider'
import { useHousehold } from '../household/HouseholdProvider'
import { ImportantNote } from '../habits/HabitParts'
import { useHabits } from '../habits/HabitsProvider'
import { isImportant, voteText } from '../habits/schedule'
import { daysLeft, todayIso } from '../stock/expiry'
import { displayPatch, dueLabel, movePatch, onDisplayToday, taskBucket, timeLabel, type Horizon } from './dates'
import { parseRule, ruleLabel } from './recurrence'
import { useTasks, type Task } from './TasksProvider'

/** Kam úkol posunout jedním ťuknutím: Dnes ↔ Týden, Dlouhodobé → Týden. */
const MOVE: Record<Horizon, { to: Horizon; label: string; up: boolean }> = {
  today: { to: 'week', label: 'Týden', up: false },
  week: { to: 'today', label: 'Dnes', up: true },
  long: { to: 'week', label: 'Týden', up: true },
}

/** Barva termínu jako v Todoistu: dnes zelená, zítra oranžová, dál fialová. */
function DUE_TONE(due: string): string {
  const d = daysLeft(due) ?? 99
  if (d <= 0) return 'font-medium text-green-700 dark:text-green-400'
  if (d === 1) return 'font-medium text-amber-700 dark:text-amber-400'
  if (d <= 7) return 'text-violet-700 dark:text-violet-400'
  return ''
}

export const TASK_DRAG_MIME = 'application/x-task-id'

const doneFmt = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Prague' })

/** Řádek úkolu: kolečko = hotovo, text = detail, hvězda = Top 3 na dnes. */
export function TaskRow({
  task,
  onOpen,
  showStar = true,
  showMove = false,
}: {
  task: Task
  onOpen: () => void
  showStar?: boolean
  /** Tlačítko přesunu Dnes ↔ Týden (a na PC přetažení myší). */
  showMove?: boolean
}) {
  const { setDone, update, top3 } = useTasks()
  const { members } = useHousehold()
  const { habits, occOf } = useHabits()
  const habit = task.habit_id ? habits.find((h) => h.id === task.habit_id) : undefined
  const important = !!habit && !task.done_at && task.habit_date === todayIso() && isImportant(occOf(habit.id), task.habit_date)
  const display = useDisplay()
  const toast = useToast()
  const done = !!task.done_at
  const assignee = members.length > 1 && task.assignee_id ? members.find((m) => m.user_id === task.assignee_id) : undefined
  const late = !done && task.due_date ? -daysLeft(task.due_date)! : 0
  const overdue = late > 0
  const today = todayIso()
  const pinned = task.top3_on === today
  const pinnedCount = top3.filter((t) => t.top3_on === today).length

  function togglePin() {
    if (!pinned && pinnedCount >= 3) return toast('Top 3 už je plná – nejdřív jeden úkol odeber.', 'error')
    // Hvězda = dnes; úkol se zároveň přesune do „Dnes“.
    void update(task.id, pinned ? { top3_on: null } : { top3_on: today, horizon: 'today' }).catch((e: Error) =>
      toast(e.message, 'error'),
    )
  }

  const move = showMove && !done ? MOVE[taskBucket(task, today)] : null
  const onDisplay = onDisplayToday(task, today)
  // „Na displej – dnes“ v sekci Dnes (a u úkolu, který už na displeji je).
  // Úkol z návyku na displej nejde (SPEC-navyky 1.3).
  const showDisplay = display.enabled && !done && showMove && !task.habit_id && (onDisplay || taskBucket(task, today) === 'today')
  function toggleDone() {
    void setDone(task, !done)
      .then(() => {
        if (!done && habit) toast(voteText(habit))
      })
      .catch((e: Error) => toast(e.message, 'error'))
  }
  function toggleDisplay() {
    void update(task.id, displayPatch(!onDisplay)).catch((e: Error) => toast(e.message, 'error'))
  }
  function doMove() {
    if (!move) return
    void update(task.id, movePatch(task, move.to, today)).catch((e: Error) => toast(e.message, 'error'))
  }

  return (
    <li
      className={`flex min-h-14 items-center border-l-4 ${task.is_work ? 'border-l-indigo-500' : 'border-l-transparent'} ${
        overdue ? 'bg-red-50 dark:bg-red-950/40' : task.is_work ? 'bg-indigo-50/70 dark:bg-indigo-950/30' : ''
      }`}
      draggable={showMove && !done}
      onDragStart={
        showMove && !done
          ? (e) => {
              e.dataTransfer.setData(TASK_DRAG_MIME, task.id)
              e.dataTransfer.effectAllowed = 'move'
            }
          : undefined
      }
    >
      <button
        aria-label={done ? `Vrátit: ${task.title}` : `Hotovo: ${task.title}`}
        onClick={toggleDone}
        className="group flex size-13 shrink-0 items-center justify-center"
      >
        <span
          className={`flex size-6 items-center justify-center rounded-full ring-2 transition-colors ${
            done
              ? 'bg-brand-700 text-white ring-brand-700'
              : task.priority === 2
                ? 'bg-red-50 ring-red-500 dark:bg-red-950/50'
                : task.is_work
                  ? 'ring-indigo-400 dark:ring-indigo-500'
                  : 'ring-neutral-300 dark:ring-neutral-600'
          }`}
        >
          {done && <Check className="size-4" />}
        </span>
      </button>
      <button onClick={onOpen} className="min-w-0 flex-1 py-2 pr-2 text-left">
        <span className={`block font-medium ${done ? 'text-neutral-500 line-through' : ''}`}>{task.title}</span>
        <span className="flex flex-wrap items-center gap-x-2.5 text-[13px] text-neutral-500">
            {/* Jedna postava = jen můj, dvě = společný; domeček = osobní, kufřík = pracovní. */}
            <span className="inline-flex items-center gap-1">
              {task.visibility === 'shared' ? (
                <Users className="size-3.5" aria-label="Společný" />
              ) : (
                <User className="size-3.5" aria-label="Jen můj" />
              )}
              {task.is_work ? (
                <Briefcase className="size-3.5 text-indigo-600 dark:text-indigo-400" aria-label="Pracovní" />
              ) : (
                <House className="size-3.5" aria-label="Osobní" />
              )}
            </span>
            {done && task.done_at ? (
              <span>hotovo {doneFmt.format(new Date(task.done_at))}</span>
            ) : overdue ? (
              <span className="font-semibold text-red-700 dark:text-red-400">
                ⚠ měl být hotový {late === 1 ? 'včera' : `před ${late} dny`}
              </span>
            ) : (
              task.due_date && (
                <span className={`inline-flex items-center gap-1 ${DUE_TONE(task.due_date)}`}>
                  <CalendarDays className="size-3.5" />
                  {dueLabel(task.due_date)}
                  {task.due_time && ` ${timeLabel(task.due_time)}`}
                </span>
              )
            )}
            {task.in_calendar && !done && (
              <CalendarCheck className="size-3.5 text-sky-600 dark:text-sky-400" aria-label="V kalendáři na displeji" />
            )}
            {task.recurrence && (
              <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                <Repeat className="size-3.5" aria-hidden />
                {ruleLabel(parseRule(task.recurrence))}
              </span>
            )}
            {habit && (
              <span className="whitespace-nowrap" title="Úkol z návyku">
                {habit.icon} návyk
              </span>
            )}
            {task.notes && <span className="truncate">{task.notes.split('\n')[0]}</span>}
        </span>
        {important && habit && <ImportantNote habit={habit} />}
      </button>
      {assignee && (
        <span className="shrink-0 pr-1" title={assignee.display_name}>
          <Avatar name={assignee.display_name} color={assignee.color} size="sm" />
        </span>
      )}
      {move && (
        <button
          onClick={doMove}
          aria-label={`Přesunout na ${move.to === 'today' ? 'dnes' : 'tento týden'}`}
          title={`Přesunout: ${move.label}`}
          className="flex h-12 shrink-0 items-center gap-0.5 rounded-lg px-1.5 text-xs font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
        >
          {move.up ? <ArrowUp className="size-4" /> : <ArrowDown className="size-4" />}
          {move.label}
        </button>
      )}
      {showDisplay && (
        <button
          aria-label={onDisplay ? `Sundat z displeje: ${task.title}` : `Na displej – dnes: ${task.title}`}
          aria-pressed={onDisplay}
          title={onDisplay ? 'Na displeji (ToDo dnes) – ťukni pro sundání' : 'Na displej – dnes'}
          onClick={toggleDisplay}
          className="flex size-11 shrink-0 items-center justify-center"
        >
          <Monitor className={`size-5 ${onDisplay ? 'text-red-600 dark:text-red-400' : 'text-neutral-300 dark:text-neutral-600'}`} />
        </button>
      )}
      {showStar && !done && (
        <button
          aria-label={pinned ? 'Odebrat z Top 3' : 'Přidat do Top 3 na dnes'}
          aria-pressed={pinned}
          onClick={togglePin}
          className="flex size-12 shrink-0 items-center justify-center"
        >
          <Star className={`size-5 ${pinned ? 'fill-amber-400 text-amber-400' : 'text-neutral-300 dark:text-neutral-600'}`} />
        </button>
      )}
    </li>
  )
}
