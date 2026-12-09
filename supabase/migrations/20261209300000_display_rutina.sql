-- SPEC-navyky fáze 2: domácí rutina na displeji pod ToDo.
-- * rutina_dnes: dnešní výskyty návyků kind = 'rutina' („☐ / ☑ / ! Název“), rutina_stav: „Rutina 1/2“ / „Rutina hotová ✓“.
-- * Osobní návyky NIKDY – filtr kind = 'rutina' tady na serveru (test supabase/tests/display_rutina.sql).
-- * Počet řádků v rámečku ToDo nastavitelný pro todo_dnes i rutina_dnes (výchozí 4 + 4; todo_dnes dřív 8).

alter table public.settings
  add column display_todo_lines   smallint not null default 4 check (display_todo_lines between 1 and 12),
  add column display_rutina_lines smallint not null default 4 check (display_rutina_lines between 1 and 12);
grant update (display_todo_lines, display_rutina_lines) on public.settings to authenticated;

-- Název na řádek: celý řádek max 32 znaků („☐ “ + 30), delší název → 29 znaků + „…“.
create function public._display_line_text(p_text text)
returns text
language sql immutable set search_path = ''
as $$
  select case when char_length(t) > 30 then rtrim(left(t, 29)) || '…' else t end
  from (select regexp_replace(btrim(p_text), '\s+', ' ', 'g') as t) s;
$$;

-- ToDo dnes: stejná logika jako dřív, jen limit řádků z nastavení (při přetečení L-1 řádků + „+ další N“).
create or replace function public._display_todo(p_household_id uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today date := public.today_prague();
  v_max   int;
  v_n     int;
  v_lines text[];
begin
  select coalesce((select display_todo_lines from public.settings where household_id = p_household_id), 4) into v_max;
  select count(*) into v_n
    from public.tasks
    where household_id = p_household_id and display_at is not null
      and (display_at at time zone 'Europe/Prague')::date = v_today;
  if v_n = 0 then
    return 'Nic na dnes 🙂';
  end if;

  -- Při přetečení mají přednost nesplněné; pořadí na displeji podle přidání.
  select array_agg(line order by display_at) into v_lines
    from (
      select display_at, case when done_at is not null then '☑ ' else '☐ ' end || public._display_line_text(title) as line,
             row_number() over (order by done_at is not null, display_at) as rn
        from public.tasks
        where household_id = p_household_id and display_at is not null
          and (display_at at time zone 'Europe/Prague')::date = v_today
    ) c
    where rn <= case when v_n > v_max then v_max - 1 else v_max end;

  if v_n > v_max then
    return array_to_string(coalesce(v_lines, '{}'), E'\n') || case when v_max > 1 then E'\n' else '' end || '+ další ' || (v_n - (v_max - 1));
  end if;
  return array_to_string(v_lines, E'\n');
end;
$$;
revoke execute on function public._display_todo(uuid) from public, anon, authenticated;

-- Dnešní řádky rutiny. Důležitý den = předchozí (ne přeskočený) výskyt propadl → „! Název“, dokud není hotovo.
create function public._display_rutina_rows(p_household_id uuid, p_today date)
returns table (line text, done boolean, part int, name text)
language sql stable security definer set search_path = ''
as $$
    select case
             when o.status in ('done', 'done_min') then '☑ '
             when (select p.status from public.habit_occurrences p
                     where p.habit_id = o.habit_id and p.date < p_today and p.status <> 'skipped'
                     order by p.date desc limit 1) = 'missed' then '! '
             else '☐ ' end || public._display_line_text(h.name),
           o.status in ('done', 'done_min'),
           case h.day_part when 'rano' then 0 when 'den' then 1 when 'vecer' then 2 else 3 end,
           h.name
      from public.habit_occurrences o
      join public.habits h on h.id = o.habit_id
      where o.household_id = p_household_id and o.date = p_today
        and h.kind = 'rutina'                          -- osobní návyky nikdy
        and o.status in ('planned', 'done', 'done_min'); -- přeskočené se neukazují
$$;
revoke execute on function public._display_rutina_rows(uuid, date) from public, anon, authenticated;

create function public._display_rutina(p_household_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today date := public.today_prague();
  v_max   int;
  v_n     int;
  v_done  int;
  v_lines text[];
begin
  select coalesce((select display_rutina_lines from public.settings where household_id = p_household_id), 4) into v_max;

  select count(*), count(*) filter (where r.done) into v_n, v_done from public._display_rutina_rows(p_household_id, v_today) r;
  if v_n = 0 then
    return jsonb_build_object('rutina_dnes', 'Dnes bez rutiny', 'rutina_stav', '');
  end if;

  select array_agg(line order by rn) into v_lines
    from (select r0.line, row_number() over (order by r0.done, r0.part, lower(r0.name)) as rn
            from public._display_rutina_rows(p_household_id, v_today) r0) r
    where rn <= case when v_n > v_max then v_max - 1 else v_max end;
  if v_n > v_max then
    v_lines := coalesce(v_lines, '{}') || ('+' || (v_n - (v_max - 1)) || ' další');
  end if;

  return jsonb_build_object(
    'rutina_dnes', array_to_string(v_lines, E'\n'),
    'rutina_stav', case when v_done = v_n then 'Rutina hotová ✓' else 'Rutina ' || v_done || '/' || v_n end);
end;
$$;
revoke execute on function public._display_rutina(uuid) from public, anon, authenticated;

-- Hodnoty displeje: + rutina_dnes, rutina_stav (vždy, jako todo_dnes).
create or replace function public._display_values(p_household_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select public._display_values_base(p_household_id)
    || jsonb_build_object('todo_dnes', public._display_todo(p_household_id))
    || public._display_rutina(p_household_id)
    || coalesce((select jsonb_object_agg(key, value) from public.display_feeds), '{}'::jsonb);
$$;
revoke execute on function public._display_values(uuid) from public, anon, authenticated;

-- Změna rutiny / jejího výskytu (i noční generování) → odeslat do ~1 min. Osobní návyky displej neruší.
create function public._display_habit_dirty()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_hh uuid;
begin
  if tg_table_name = 'habits' then
    if coalesce(new.kind, old.kind) <> 'rutina' and coalesce(old.kind, new.kind) <> 'rutina' then return null; end if;
    v_hh := coalesce(new.household_id, old.household_id);
  else
    select household_id into v_hh from public.habits
      where id = coalesce(new.habit_id, old.habit_id) and kind = 'rutina';
  end if;
  if v_hh is not null then
    update public.display_config set dirty_at = coalesce(dirty_at, now())
      where household_id = v_hh and import_key is not null;
  end if;
  return null;
end;
$$;
create trigger display_dirty after insert or update or delete on public.habits
  for each row execute function public._display_habit_dirty();
create trigger display_dirty after insert or update or delete on public.habit_occurrences
  for each row execute function public._display_habit_dirty();
-- Změna limitu řádků → přepočítat.
create trigger display_dirty_settings after update of display_todo_lines, display_rutina_lines on public.settings
  for each row execute function public._display_mark_dirty();
