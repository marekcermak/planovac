-- ePaper (docs/SPEC-epaper.md, úkol 2): úkoly do kalendáře na displeji přes vlastní iCal feed (varianta B).
-- Edge Function calendar-ics (bez JWT) vrací .ics podle tajného tokenu domácnosti; Živý obraz si ho načítá sám
-- (nejvýš 1× za hodinu). Do feedu jdou jen SPOLEČNÉ nesplněné úkoly s volbou „do kalendáře“ a termínem.
-- UID = id úkolu → přesun / smazání / odškrtnutí se v kalendáři projeví při dalším načtení.

alter table public.tasks
  add column in_calendar boolean not null default false,
  add column due_time    time;   -- volitelný čas začátku (bez času = celodenní událost)

alter table public.display_config add column ics_token text unique;

-- Další výskyt opakovaného úkolu zdědí i kalendář a čas.
create or replace function public.set_task_done(p_task_id uuid, p_done boolean)
returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  v_task  public.tasks;
  v_next  uuid;
  v_today date := public.today_prague();
  v_due   date;
begin
  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then
    raise exception 'Úkol neexistuje.' using errcode = 'P0002';
  end if;

  if p_done then
    if v_task.done_at is not null then return null; end if;
    update public.tasks set done_at = now(), done_by = auth.uid(), top3_on = null where id = v_task.id;
    if v_task.recurrence is not null then
      v_due := public.next_due(coalesce(v_task.due_date, v_today), v_task.recurrence);
      while v_due < v_today loop
        v_due := public.next_due(v_due, v_task.recurrence);
      end loop;
      insert into public.tasks (household_id, title, notes, visibility, assignee_id, due_date, priority, recurrence,
                                prev_task_id, horizon, is_work, in_calendar, due_time)
        values (v_task.household_id, v_task.title, v_task.notes, v_task.visibility, v_task.assignee_id,
                v_due, v_task.priority, v_task.recurrence, v_task.id,
                case when v_task.horizon = 'long' then 'long' when v_due <= v_today then 'today' else 'week' end,
                v_task.is_work, v_task.in_calendar, v_task.due_time)
        returning id into v_next;
    end if;
    return v_next;
  else
    if v_task.done_at is null then return null; end if;
    update public.tasks set done_at = null, done_by = null where id = v_task.id;
    delete from public.tasks where prev_task_id = v_task.id and done_at is null;
    return null;
  end if;
end;
$$;

-- Token feedu (každý člen ho vidí; nový vygeneruje jen správce – stará adresa přestane fungovat).
create function public.display_ics_token(p_household_id uuid, p_reset boolean default false)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_token text;
begin
  if not public.is_household_member(p_household_id) then
    raise exception 'Nejsi členem domácnosti.' using errcode = '42501';
  end if;
  if p_reset and not public.is_household_admin(p_household_id) then
    raise exception 'Novou adresu může vytvořit jen správce domácnosti.' using errcode = '42501';
  end if;
  select ics_token into v_token from public.display_config where household_id = p_household_id;
  if v_token is null or p_reset then
    v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into public.display_config (household_id, ics_token) values (p_household_id, v_token)
      on conflict (household_id) do update set ics_token = excluded.ics_token;
  end if;
  return v_token;
end;
$$;
revoke execute on function public.display_ics_token(uuid, boolean) from public, anon;
grant execute on function public.display_ics_token(uuid, boolean) to authenticated;

-- Události pro feed (volá jen Edge Function se service role). Od včerejška na 120 dní dopředu.
create function public.calendar_ics_events(p_token text)
returns table (id uuid, title text, notes text, due_date date, start_at timestamptz, updated_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select t.id, t.title, t.notes, t.due_date,
         case when t.due_time is not null then (t.due_date + t.due_time) at time zone 'Europe/Prague' end,
         t.updated_at
    from public.display_config c
    join public.tasks t on t.household_id = c.household_id
    where c.ics_token = p_token
      and char_length(p_token) >= 32
      and t.in_calendar and t.visibility = 'shared' and t.done_at is null
      and t.due_date between public.today_prague() - 1 and public.today_prague() + 120
    order by t.due_date, t.due_time nulls first, t.created_at
    limit 500;
$$;
revoke execute on function public.calendar_ics_events(text) from public, anon, authenticated;
grant execute on function public.calendar_ics_events(text) to service_role;
