-- ePaper kalendář: další události z jiných zdrojů než úkoly (zatím dny otevřených dveří školek z projektu skolky-p6).
-- Plní se importem (scripts/skolky-dod.py → SQL, service role); aplikace je jen čte.
-- Do feedu calendar-ics jdou jen na nadcházející měsíc (od včerejška +31 dní).
-- Řádky se stejným group_title a dnem se ve feedu sloučí do jedné celodenní události
-- („DOD školky: Motýlek 9:30, Vokovická 16“), ať jeden den nezahltí kalendář na displeji.

create table public.calendar_extra (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  source       text not null,                 -- odkud řádek je (např. skolky_dod), import maže a plní po zdrojích
  day          date not null,
  start_time   time,
  end_time     time,
  title        text not null check (char_length(title) between 1 and 200),
  notes        text,
  group_title  text,                          -- vyplněné = slučovat podle dne pod tímto nadpisem
  updated_at   timestamptz not null default now()
);
create index calendar_extra_day on public.calendar_extra (household_id, day);

alter table public.calendar_extra enable row level security;
create policy calendar_extra_select on public.calendar_extra for select to authenticated
  using (public.is_household_member(household_id));

-- Feed: úkoly (beze změny) + události z calendar_extra.
create or replace function public.calendar_ics_events(p_token text)
returns table (id uuid, title text, notes text, due_date date, start_at timestamptz, updated_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  with hh as (
    select c.household_id from public.display_config c
     where c.ics_token = p_token and char_length(p_token) >= 32
  ),
  x as (
    select e.* from public.calendar_extra e join hh on hh.household_id = e.household_id
     where e.day between public.today_prague() - 1 and public.today_prague() + 31
  )
  select * from (
    select t.id, t.title, t.notes, t.due_date,
           case when t.due_time is not null then (t.due_date + t.due_time) at time zone 'Europe/Prague' end as start_at,
           t.updated_at
      from hh join public.tasks t on t.household_id = hh.household_id
      where t.in_calendar and t.visibility = 'shared' and t.done_at is null
        and t.due_date between public.today_prague() - 1 and public.today_prague() + 120
    union all
    -- Samostatné události.
    select x.id, x.title, x.notes, x.day,
           case when x.start_time is not null then (x.day + x.start_time) at time zone 'Europe/Prague' end,
           x.updated_at
      from x where x.group_title is null
    union all
    -- Sloučené po dnech (celodenní). UID je stálé podle domácnosti, nadpisu a dne.
    select md5(x.household_id::text || '|' || x.group_title || '|' || x.day::text)::uuid,
           x.group_title || ': ' || string_agg(
             x.title || coalesce(' ' || case when extract(minute from x.start_time) = 0
                                             then extract(hour from x.start_time)::int::text
                                             else to_char(x.start_time, 'FMHH24:MI') end, ''),
             ', ' order by x.start_time nulls last, x.title),
           string_agg(coalesce(x.notes, x.title), E'\n' order by x.start_time nulls last, x.title),
           x.day, null::timestamptz, max(x.updated_at)
      from x where x.group_title is not null
      group by x.household_id, x.group_title, x.day
  ) ev
  order by ev.due_date, ev.start_at nulls first, ev.title
  limit 500;
$$;
revoke execute on function public.calendar_ics_events(text) from public, anon, authenticated;
grant execute on function public.calendar_ics_events(text) to service_role;
