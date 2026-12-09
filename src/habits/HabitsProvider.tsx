import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useHousehold } from '../household/HouseholdProvider'
import type { Tables, TablesInsert, TablesUpdate } from '../lib/database.types'
import { errorMessage, supabase } from '../lib/supabase'
import { addDays, todayIso } from '../stock/expiry'
import type { OccStatus } from './schedule'

export type Habit = Tables<'habits'>
export type Occurrence = Tables<'habit_occurrences'>
export type DayEntry = Tables<'day_entries'>

/** Kolik dní historie výskytů držet v paměti (mřížka 8 týdnů + statistika 30 dní). */
const HISTORY_DAYS = 120

type HabitsState = {
  /** Moje osobní návyky + rutiny domácnosti (RLS). */
  habits: Habit[]
  /** Výskyty za posledních ~120 dní, nejnovější první. */
  occurrences: Occurrence[]
  /** Denní záznamy (nálada + radost), nejnovější první. */
  days: DayEntry[]
  loading: boolean
  error: string | null
  occOf: (habitId: string) => Occurrence[]
  occOn: (habitId: string, date: string) => Occurrence | undefined
  dayOf: (date: string) => DayEntry | undefined
  saveHabit: (id: string | null, patch: Omit<TablesInsert<'habits'>, 'household_id'>) => Promise<Habit>
  updateHabit: (id: string, patch: TablesUpdate<'habits'>) => Promise<void>
  removeHabit: (id: string) => Promise<void>
  /** Hotovo / jen minimum / přeskočit / vrátit (planned) pro den. Úkol se srovná v DB. */
  mark: (habitId: string, date: string, status: OccStatus) => Promise<void>
  saveDay: (date: string, patch: { mood?: number | null; joy?: string | null }) => Promise<void>
}

const HabitsContext = createContext<HabitsState | null>(null)

export class HabitError extends Error {}

type Table = 'habits' | 'habit_occurrences' | 'day_entries'

function upsert<T extends { id: string }>(list: T[], row: T): T[] {
  const i = list.findIndex((r) => r.id === row.id)
  if (i === -1) return [...list, row]
  const copy = list.slice()
  copy[i] = row
  return copy
}

/**
 * Návyky (SPEC-navyky): osobní vidí jen vlastník, rutiny celá domácnost; výskyty + realtime.
 * Při načtení se zavolá habits_roll (uzavře včerejšek, založí dnešek) – kdyby noční úloha ještě neběžela.
 */
export function HabitsProvider({ children }: { children: ReactNode }) {
  const { household, me } = useHousehold()
  const hh = household?.id ?? null
  const myId = me?.user_id ?? null
  const [habits, setHabits] = useState<Habit[]>([])
  const [occurrences, setOccurrences] = useState<Occurrence[]>([])
  const [days, setDays] = useState<DayEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!hh || !myId) return
    const since = addDays(todayIso(), -HISTORY_DAYS)
    const [h, o, d] = await Promise.all([
      supabase.from('habits').select('*').eq('household_id', hh),
      supabase.from('habit_occurrences').select('*').eq('household_id', hh).gte('date', since).limit(10000),
      supabase.from('day_entries').select('*').eq('owner_id', myId),
    ])
    const err = h.error ?? o.error ?? d.error
    if (err) setError(errorMessage(err))
    else {
      setHabits(h.data ?? [])
      setOccurrences(o.data ?? [])
      setDays(d.data ?? [])
      setError(null)
    }
    setLoading(false)
  }, [hh, myId])

  const local = useCallback((table: Table, row: Tables<Table>, del = false) => {
    const apply = <T extends { id: string }>(list: T[]) => (del ? list.filter((r) => r.id !== row.id) : upsert(list, row as unknown as T))
    if (table === 'habits') setHabits(apply)
    else if (table === 'habit_occurrences') setOccurrences(apply)
    else setDays(apply)
  }, [])

  useEffect(() => {
    if (!hh || !myId) return
    // Nejdřív dnešek (idempotentní), pak načíst.
    void supabase.rpc('habits_roll', { p_household_id: hh }).then(() => reload())
    let channel = supabase.channel(`habits:${hh}:${myId}`)
    const tables: [Table, string][] = [
      ['habits', `household_id=eq.${hh}`],
      ['habit_occurrences', `household_id=eq.${hh}`],
      ['day_entries', `owner_id=eq.${myId}`],
    ]
    for (const [table, filter] of tables) {
      const on = (p: RealtimePostgresChangesPayload<Tables<Table>>) => {
        if (p.eventType === 'DELETE') {
          if ((p.old as { id?: string }).id) local(table, p.old as Tables<Table>, true)
        } else local(table, p.new as Tables<Table>)
      }
      channel = channel
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table, filter }, on)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table, filter }, on)
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table }, on)
    }
    let first = true
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        if (!first) void reload()
        first = false
      }
    })
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      void supabase.rpc('habits_roll', { p_household_id: hh }).then(() => reload())
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      void supabase.removeChannel(channel)
    }
  }, [hh, myId, reload, local])

  const value = useMemo<HabitsState>(() => {
    const sortedOcc = occurrences.slice().sort((a, b) => b.date.localeCompare(a.date))
    const byHabit = new Map<string, Occurrence[]>()
    for (const o of sortedOcc) byHabit.set(o.habit_id, [...(byHabit.get(o.habit_id) ?? []), o])
    const sortedDays = days.slice().sort((a, b) => b.date.localeCompare(a.date))
    const byDate = new Map(sortedDays.map((d) => [d.date, d]))

    return {
      habits: habits.slice().sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at)),
      occurrences: sortedOcc,
      days: sortedDays,
      loading,
      error,
      occOf: (id) => byHabit.get(id) ?? [],
      occOn: (id, date) => byHabit.get(id)?.find((o) => o.date === date),
      dayOf: (date) => byDate.get(date),
      async saveHabit(id, patch) {
        if (!hh) throw new HabitError('Chybí domácnost.')
        const q = id
          ? supabase.from('habits').update(patch).eq('id', id)
          : supabase.from('habits').insert({ ...patch, household_id: hh, sort: habits.length })
        const { data, error } = await q.select().single()
        if (error) throw new HabitError(errorMessage(error))
        local('habits', data)
        // Trigger v DB mohl založit / smazat dnešní výskyt.
        void reload()
        return data
      },
      async updateHabit(id, patch) {
        const { data, error } = await supabase.from('habits').update(patch).eq('id', id).select().single()
        if (error) throw new HabitError(errorMessage(error))
        local('habits', data)
        void reload()
      },
      async removeHabit(id) {
        const { error } = await supabase.from('habits').delete().eq('id', id)
        if (error) throw new HabitError(errorMessage(error))
        setHabits((l) => l.filter((h) => h.id !== id))
        setOccurrences((l) => l.filter((x) => x.habit_id !== id))
      },
      async mark(habitId, date, status) {
        // Hned v UI, DB potvrdí.
        const prev = byHabit.get(habitId)?.find((o) => o.date === date)
        if (prev) local('habit_occurrences', { ...prev, status })
        const { error } = await supabase.rpc('habit_mark', { p_habit_id: habitId, p_date: date, p_status: status })
        if (error) {
          if (prev) local('habit_occurrences', prev)
          throw new HabitError(errorMessage(error))
        }
        await reload()
      },
      async saveDay(date, patch) {
        if (!hh) throw new HabitError('Chybí domácnost.')
        const existing = byDate.get(date)
        const q = existing
          ? supabase.from('day_entries').update(patch).eq('id', existing.id)
          : supabase.from('day_entries').insert({ household_id: hh, date, ...patch })
        const { data, error } = await q.select().single()
        if (error) throw new HabitError(errorMessage(error))
        local('day_entries', data)
      },
    }
  }, [habits, occurrences, days, loading, error, hh, local, reload])

  return <HabitsContext.Provider value={value}>{children}</HabitsContext.Provider>
}

export function useHabits() {
  const ctx = useContext(HabitsContext)
  if (!ctx) throw new Error('useHabits mimo HabitsProvider')
  return ctx
}

/** Je návyk vidět jako „můj“ (osobní můj, nebo rutina)? Pro jistotu i na klientu. */
export function visibleFor(h: Habit, myId: string | null | undefined) {
  return h.kind === 'rutina' || h.owner_id === myId
}
