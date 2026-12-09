-- SPEC-navyky.md, fáze 1: návyky podle Atomových návyků.
-- * habits: typ osobní / rutina (společná), plán daily / every_n_days / weekdays, pole zákonů 1–4, stav a pauza.
-- * habit_occurrences: výskyt návyku v den = jediný zdroj pravdy pro statistiku.
-- * tasks.habit_id / habit_date: úkol z návyku; odškrtnutí úkolu ⇄ výskytu řeší triggery (jedno místo).
-- * habits_roll(): uzavře včerejšek (planned → missed) a založí dnešní výskyty + úkoly. Hodinový cron, idempotentní
--   (pražský čas, přechod letního času nevadí), klient ho navíc volá při načtení pro svou domácnost.

-- ---------------------------------------------------------------------------
-- 1) habits
-- ---------------------------------------------------------------------------

alter table public.habits rename column kind to old_kind;

alter table public.habits
  add column kind          text not null default 'osobni' check (kind in ('osobni', 'rutina')),
  add column schedule_type text not null default 'daily' check (schedule_type in ('daily', 'every_n_days', 'weekdays')),
  add column every_n       smallint check (every_n between 2 and 365),
  add column weekdays      smallint[] not null default '{}' check (weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  add column anchor_date   date not null default public.today_prague(),
  -- Od kdy návyk naposledy běží (založení / obnovení z pauzy); dřív se výpadky nedopočítávají.
  add column active_from   date not null default public.today_prague(),
  add column day_part      text check (day_part in ('rano', 'den', 'vecer')),
  add column cue           text check (char_length(cue) <= 200),
  add column stack_after   text check (char_length(stack_after) <= 200),
  add column bundle        text check (char_length(bundle) <= 200),
  add column min_version   text check (char_length(min_version) <= 200),
  add column identity      text check (char_length(identity) <= 200),
  add column make_tasks    boolean not null default true,
  add column status        text not null default 'active' check (status in ('active', 'paused', 'archived')),
  add column paused_until  date,
  add constraint habits_every_n_required check (schedule_type <> 'every_n_days' or every_n is not null),
  add constraint habits_weekdays_required check (schedule_type <> 'weekdays' or cardinality(weekdays) > 0);

-- Převod stávajících: osobní, bez úkolů, plán od založení. „X× týdně kdykoli“ nový model nemá →
-- nejbližší pevný rytmus (3× týdně = obden, 5×+ = denně).
update public.habits set
  kind = 'osobni',
  make_tasks = false,
  anchor_date = created_at::date,
  active_from = public.today_prague(),
  status = case when archived then 'archived' else 'active' end,
  schedule_type = case
    when schedule = 'days' then 'weekdays'
    when schedule = 'per_week' and coalesce(per_week, 7) < 5 then 'every_n_days'
    else 'daily' end,
  weekdays = case when schedule = 'days' then days else '{}' end,
  every_n = case when schedule = 'per_week' and coalesce(per_week, 7) < 5
    then greatest(2, round(7.0 / per_week))::smallint end;

-- Staré sloupce (zápisy s druhem zůstávají v habit_logs, výskyty se z nich převedou níž).
alter table public.habits
  drop column schedule, drop column days, drop column per_week, drop column archived,
  drop column old_kind, drop column show_on_display;
alter table public.habits alter column make_tasks set default true;

create index habits_household_idx on public.habits (household_id, status);

-- Obnovení z pauzy / archivu → výpadky se počítají až od teď; mimo pauzu žádné datum pauzy.
create function public.habits_before_update()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.status = 'active' and old.status <> 'active' then
    new.active_from := public.today_prague();
  end if;
  if new.status <> 'paused' then
    new.paused_until := null;
  end if;
  return new;
end;
$$;
create trigger habits_before_update before update on public.habits
  for each row execute function public.habits_before_update();

-- RLS: osobní vidí jen vlastník, rutinu celá domácnost (vidí, odškrtává, upravuje).
drop policy habits_owner on public.habits;
create policy habits_select on public.habits for select to authenticated
  using (owner_id = (select auth.uid()) or (kind = 'rutina' and public.is_household_member(household_id)));
create policy habits_insert on public.habits for insert to authenticated
  with check (owner_id = (select auth.uid()) and public.is_household_member(household_id));
create policy habits_update on public.habits for update to authenticated
  using (owner_id = (select auth.uid()) or (kind = 'rutina' and public.is_household_member(household_id)))
  with check (owner_id = (select auth.uid()) or kind = 'rutina');
create policy habits_delete on public.habits for delete to authenticated
  using (owner_id = (select auth.uid()) or (kind = 'rutina' and public.is_household_member(household_id)));

-- Má návyk podle plánu výskyt v den d? (stav / pauzu neřeší)
create function public.habit_due_on(h public.habits, d date)
returns boolean
language sql immutable set search_path = ''
as $$
  select d >= h.anchor_date and case h.schedule_type
    when 'daily' then true
    when 'every_n_days' then (d - h.anchor_date) % h.every_n = 0
    when 'weekdays' then extract(isodow from d)::int = any (h.weekdays)
    else false end;
$$;

-- ---------------------------------------------------------------------------
-- 2) habit_occurrences
-- ---------------------------------------------------------------------------

alter table public.tasks
  add column habit_id   uuid references public.habits (id) on delete set null,
  add column habit_date date,
  -- Úkol z návyku nejde na displej (ToDo dnes), do kalendáře ani opakovat.
  add constraint tasks_habit_check check (habit_id is null or (display_at is null and not in_calendar and recurrence is null));
create index tasks_habit_idx on public.tasks (habit_id, habit_date) where habit_id is not null;

create table public.habit_occurrences (
  id            uuid primary key default gen_random_uuid(),
  habit_id      uuid not null references public.habits (id) on delete cascade,
  household_id  uuid not null references public.households (id) on delete cascade,
  date          date not null,
  status        text not null default 'planned' check (status in ('planned', 'done', 'done_min', 'skipped', 'missed')),
  completed_by  uuid references auth.users (id) on delete set null,
  completed_at  timestamptz,
  task_id       uuid references public.tasks (id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (habit_id, date)
);
create index habit_occurrences_hh_idx on public.habit_occurrences (household_id, date desc);

-- Historie odškrtnutí ze starých zápisů.
insert into public.habit_occurrences (habit_id, household_id, date, status, completed_by, completed_at)
select l.habit_id, h.household_id, l.date, 'done', l.owner_id, min(l.created_at)
from public.habit_logs l join public.habits h on h.id = l.habit_id
group by l.habit_id, h.household_id, l.date, l.owner_id
on conflict (habit_id, date) do nothing;

revoke all on public.habit_occurrences from anon, authenticated;
grant select on public.habit_occurrences to authenticated;
alter table public.habit_occurrences enable row level security;
-- Výskyt vidí ten, kdo vidí návyk (RLS návyků platí i v poddotazu). Mění se jen přes RPC habit_mark.
create policy habit_occurrences_select on public.habit_occurrences for select to authenticated
  using (exists (select 1 from public.habits h where h.id = habit_id));

alter publication supabase_realtime add table public.habit_occurrences;

-- ---------------------------------------------------------------------------
-- 3) Výskyt a úkol na dnešek pro jeden návyk (idempotentní)
-- ---------------------------------------------------------------------------

create function public._habit_ensure(p_habit_id uuid, p_today date default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, public.today_prague());
  h       public.habits;
  o       public.habit_occurrences;
  v_from  date;
  v_task  uuid;
begin
  select * into h from public.habits where id = p_habit_id;
  if not found then return; end if;

  if h.status <> 'active' then
    -- Pauza / archiv: dnešní neodbavený výskyt pryč (úkol smaže trigger).
    delete from public.habit_occurrences where habit_id = h.id and date = v_today and status = 'planned';
    return;
  end if;

  -- Dny, kdy úloha neběžela: naplánované a nic → missed (max. 14 dní zpět, ne před obnovením).
  select greatest(h.anchor_date, h.active_from, v_today - 14, coalesce(max(date) + 1, '-infinity'::date))
    into v_from from public.habit_occurrences where habit_id = h.id and date < v_today;
  while v_from < v_today loop
    if public.habit_due_on(h, v_from) then
      insert into public.habit_occurrences (habit_id, household_id, date, status)
        values (h.id, h.household_id, v_from, 'missed') on conflict (habit_id, date) do nothing;
    end if;
    v_from := v_from + 1;
  end loop;

  if not public.habit_due_on(h, v_today) then
    delete from public.habit_occurrences where habit_id = h.id and date = v_today and status = 'planned';
    return;
  end if;

  insert into public.habit_occurrences (habit_id, household_id, date)
    values (h.id, h.household_id, v_today) on conflict (habit_id, date) do nothing;
  select * into o from public.habit_occurrences where habit_id = h.id and date = v_today;

  if h.make_tasks and o.status = 'planned' then
    if o.task_id is null then
      insert into public.tasks (household_id, owner_id, title, visibility, due_date, horizon, is_work, habit_id, habit_date)
        values (h.household_id, h.owner_id, h.name, case h.kind when 'rutina' then 'shared' else 'private' end,
                v_today, 'today', false, h.id, v_today)
        returning id into v_task;
      update public.habit_occurrences set task_id = v_task where id = o.id;
    else
      -- Přejmenování / změna typu se propíše do dnešního úkolu.
      update public.tasks set title = h.name, visibility = case h.kind when 'rutina' then 'shared' else 'private' end,
                              assignee_id = case h.kind when 'rutina' then assignee_id end
        where id = o.task_id and done_at is null
          and (title <> h.name or visibility <> case h.kind when 'rutina' then 'shared' else 'private' end);
    end if;
  elsif not h.make_tasks and o.task_id is not null then
    delete from public.tasks where id = o.task_id and done_at is null;
  end if;
end;
$$;
revoke execute on function public._habit_ensure(uuid, date) from public, anon, authenticated;

-- Po založení / úpravě návyku hned dnešek (SPEC 2.1).
create function public.habits_after_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._habit_ensure(new.id);
  return null;
end;
$$;
create trigger habits_after_change after insert or update on public.habits
  for each row execute function public.habits_after_change();

-- Smazaný návyk: neodškrtnuté úkoly pryč, hotové zůstanou v historii úkolů.
create function public.habits_before_delete()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.tasks where habit_id = old.id and done_at is null;
  return old;
end;
$$;
create trigger habits_before_delete before delete on public.habits
  for each row execute function public.habits_before_delete();

-- ---------------------------------------------------------------------------
-- 4) Úkol ⇄ výskyt (jediné místo synchronizace)
-- ---------------------------------------------------------------------------

-- Odškrtnutí / vrácení úkolu → výskyt. „Jen minimum“ zůstává, když úkol už hotový je.
create function public.tasks_habit_sync()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.done_at is not null then
    update public.habit_occurrences
      set status = 'done', completed_by = coalesce(new.done_by, auth.uid()), completed_at = new.done_at
      where task_id = new.id and status not in ('done', 'done_min');
  else
    update public.habit_occurrences
      set status = case when date < public.today_prague() then 'missed' else 'planned' end,
          completed_by = null, completed_at = null
      where task_id = new.id and status in ('done', 'done_min');
  end if;
  return null;
end;
$$;
create trigger tasks_habit_sync after update of done_at on public.tasks
  for each row when (new.habit_id is not null and old.done_at is distinct from new.done_at)
  execute function public.tasks_habit_sync();

-- Změna výskytu → úkol (hotovo / vrátit; přeskočeno a propadlé úkoly zmizí z ToDo).
create function public.habit_occurrences_sync()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.task_id is null then return null; end if;
  if new.status in ('done', 'done_min') then
    update public.tasks set done_at = coalesce(new.completed_at, now()), done_by = new.completed_by, top3_on = null
      where id = new.task_id and done_at is null;
  elsif new.status = 'planned' then
    update public.tasks set done_at = null, done_by = null where id = new.task_id and done_at is not null;
  else
    delete from public.tasks where id = new.task_id and (done_at is null or new.status = 'skipped');
  end if;
  return null;
end;
$$;
create trigger habit_occurrences_sync after update of status on public.habit_occurrences
  for each row when (old.status is distinct from new.status)
  execute function public.habit_occurrences_sync();

-- Smazaný neodbavený výskyt (pauza, změna plánu) vezme s sebou svůj úkol.
create function public.habit_occurrences_delete()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.task_id is not null then
    delete from public.tasks where id = old.task_id and done_at is null;
  end if;
  return old;
end;
$$;
create trigger habit_occurrences_delete after delete on public.habit_occurrences
  for each row execute function public.habit_occurrences_delete();

-- ---------------------------------------------------------------------------
-- 5) Odškrtnutí z aplikace: Hotovo / Minimum / Přeskočit / Vrátit
-- ---------------------------------------------------------------------------

create function public.habit_mark(p_habit_id uuid, p_date date, p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_today  date := public.today_prague();
  v_status text := p_status;
  h        public.habits;
begin
  select * into h from public.habits where id = p_habit_id
    and (owner_id = auth.uid() or (kind = 'rutina' and public.is_household_member(household_id)));
  if not found then
    raise exception 'Návyk neexistuje.' using errcode = '42501';
  end if;
  if p_status not in ('planned', 'done', 'done_min', 'skipped') then
    raise exception 'Neplatný stav.' using errcode = '22023';
  end if;
  if p_date > v_today then
    raise exception 'Budoucnost nejde odškrtnout.' using errcode = '22023';
  end if;
  -- Vrácení u minulého dne = propadlo.
  if v_status = 'planned' and p_date < v_today then v_status := 'missed'; end if;

  insert into public.habit_occurrences (habit_id, household_id, date, status, completed_by, completed_at)
    values (h.id, h.household_id, p_date, v_status,
            case when v_status in ('done', 'done_min') then auth.uid() end,
            case when v_status in ('done', 'done_min') then now() end)
  on conflict (habit_id, date) do update
    set status = excluded.status, completed_by = excluded.completed_by, completed_at = excluded.completed_at;

  -- Vrácené / zrušené přeskočení dnes → úkol znovu.
  if p_date = v_today then perform public._habit_ensure(h.id, v_today); end if;
end;
$$;
revoke execute on function public.habit_mark(uuid, date, text) from public, anon;
grant execute on function public.habit_mark(uuid, date, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6) Denní běh
-- ---------------------------------------------------------------------------

-- p_household_id = null → všechny domácnosti (cron); jinak jen moje (klient při načtení).
create function public.habits_roll(p_household_id uuid default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_today date := public.today_prague();
  v_id    uuid;
begin
  if p_household_id is null then
    if auth.uid() is not null then
      raise exception 'Jen pro cron.' using errcode = '42501';
    end if;
  elsif not public.is_household_member(p_household_id) then
    raise exception 'Nejsi členem domácnosti.' using errcode = '42501';
  end if;

  -- Konec pauzy s datem.
  update public.habits set status = 'active'
    where status = 'paused' and paused_until is not null and paused_until < v_today
      and (p_household_id is null or household_id = p_household_id);

  -- Včerejší a starší neodbavené → missed (úkoly zmizí triggerem, nepřenášejí se).
  update public.habit_occurrences set status = 'missed'
    where status = 'planned' and date < v_today
      and (p_household_id is null or household_id = p_household_id);

  for v_id in
    select id from public.habits where status = 'active' and (p_household_id is null or household_id = p_household_id)
  loop
    perform public._habit_ensure(v_id, v_today);
  end loop;
end;
$$;
revoke execute on function public.habits_roll(uuid) from public, anon;
grant execute on function public.habits_roll(uuid) to authenticated;

-- Každou hodinu v :01 UTC → po půlnoci v Praze (zimní i letní čas) proběhne do minuty; běh je idempotentní.
select cron.schedule('habits-roll', '1 * * * *', 'select public.habits_roll()');

-- Top 3 ani ruční displej se k úkolům z návyků nevztahují – automatické doplnění Top 3 řeší klient.
