-- ePaper „Přehled týden + ToDo“ (docs/SPEC-epaper.md, úkol 1): hodnota todo_dnes.
-- Úkol se na displej dává ručně („Na displej – dnes“ = display_at). Platí jen v den přidání,
-- takže o půlnoci seznam zmizí sám; nesplněné z minulých dnů aplikace jen nabídne.

alter table public.tasks add column display_at timestamptz;
create index tasks_display_idx on public.tasks (household_id, display_at) where display_at is not null;

-- Text pro rámeček „ToDo dnes“: max 8 řádků po ~32 znacích, „• úkol“, při víc než 8 → 7 + „+ další N“.
create function public._display_todo(p_household_id uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today date := public.today_prague();
  v_items text[];
  v_n     int;
begin
  select array_agg(case when char_length(t) > 30 then rtrim(left(t, 29)) || '…' else t end order by display_at)
    into v_items
    from (select regexp_replace(btrim(title), '\s+', ' ', 'g') as t, display_at
            from public.tasks
            where household_id = p_household_id and done_at is null and display_at is not null
              and (display_at at time zone 'Europe/Prague')::date = v_today) s;
  v_n := coalesce(cardinality(v_items), 0);
  if v_n = 0 then
    return 'Nic na dnes 🙂';
  end if;
  if v_n > 8 then
    return (select string_agg('• ' || x, E'\n') from unnest(v_items[1:7]) x) || E'\n+ další ' || (v_n - 7);
  end if;
  return (select string_agg('• ' || x, E'\n') from unnest(v_items) x);
end;
$$;
revoke execute on function public._display_todo(uuid) from public, anon, authenticated;

-- Hodnoty: dosavadní sada + todo_dnes (vždy, nezávisle na automatických polích).
alter function public._display_values(uuid) rename to _display_values_base;
revoke execute on function public._display_values_base(uuid) from public, anon, authenticated;

create function public._display_values(p_household_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select public._display_values_base(p_household_id)
    || jsonb_build_object('todo_dnes', public._display_todo(p_household_id));
$$;
revoke execute on function public._display_values(uuid) from public, anon, authenticated;

-- Odeslání: společné hodnoty po dávkách max. 10, pak jeden požadavek na člena.
create or replace function public._push_display(p_household_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_key    text;
  v_values jsonb;
  v_part   jsonb;
  v_slug   text;
  v_slugs  text[];
  v_ids    bigint[] := '{}';
  v_req    bigint;
  v_today  date := public.today_prague();
begin
  select import_key into v_key from public.display_config where household_id = p_household_id;
  if v_key is null or not exists (select 1 from public.settings where household_id = p_household_id and zivyobraz_enabled) then
    return false;
  end if;

  delete from public.display_pins
    where household_id = p_household_id
      and ((until_kind = 'end_of_day' and created_on < v_today) or (until_kind = 'date' and until_date < v_today));

  v_values := public._display_values(p_household_id);
  select array_agg(distinct public.display_slug(display_name)) into v_slugs
    from public.household_members where household_id = p_household_id;

  for v_part in
    select jsonb_object_agg(k, v)
      from (select k, v, (row_number() over (order by k) - 1) / 10 as chunk
              from jsonb_each(v_values) as e(k, v)
              where not exists (select 1 from unnest(coalesce(v_slugs, '{}')) s where starts_with(k, s || '_'))) c
      group by chunk order by chunk
  loop
    select net.http_get(url := 'https://in.zivyobraz.eu/', params := jsonb_build_object('import_key', v_key) || v_part,
                        timeout_milliseconds := 10000) into v_req;
    v_ids := v_ids || v_req;
  end loop;

  foreach v_slug in array coalesce(v_slugs, '{}') loop
    select coalesce(jsonb_object_agg(k, v), '{}') into v_part from jsonb_each(v_values) as e(k, v)
      where starts_with(k, v_slug || '_');
    if v_part <> '{}'::jsonb then
      select net.http_get(url := 'https://in.zivyobraz.eu/', params := jsonb_build_object('import_key', v_key) || v_part,
                          timeout_milliseconds := 10000) into v_req;
      v_ids := v_ids || v_req;
    end if;
  end loop;

  update public.display_config
    set last_push_at = now(), last_request_id = v_ids[1], last_request_ids = v_ids, dirty_at = null
    where household_id = p_household_id;
  return true;
end;
$$;

-- Cron: navíc hned po půlnoci (Praha) – ToDo dnes se vyprázdní, datum se přepne.
create or replace function public.display_cron()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_hh uuid;
begin
  for v_hh in
    select c.household_id from public.display_config c
    join public.settings s on s.household_id = c.household_id and s.zivyobraz_enabled
    where c.import_key is not null
      and (c.last_push_at is null
        or c.last_push_at <= now() - interval '10 minutes'
        or (c.last_push_at at time zone 'Europe/Prague')::date < public.today_prague()
        or (c.dirty_at is not null and c.dirty_at <= now() - interval '1 minute' and c.last_push_at <= now() - interval '1 minute'))
  loop
    perform public._push_display(v_hh);
  end loop;
end;
$$;
revoke execute on function public.display_cron() from public, anon, authenticated;
