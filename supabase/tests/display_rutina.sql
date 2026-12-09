-- Testy SPEC-navyky fáze 2: rutina_dnes / rutina_stav na displeji, limity řádků, osobní návyk nikdy.
-- Spouští se: npm run db:test (transakce s ROLLBACK, pg_net nic neodešle).

begin;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-00000000b2a0', 'testrut-a@example.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000b2b0', 'testrut-b@example.invalid', 'authenticated', 'authenticated');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000b2a0","role":"authenticated"}', true);

do $$
declare v_hh uuid; v_v jsonb; v_dow smallint := extract(isodow from public.today_prague())::smallint;
begin
  v_hh := public.create_household('Rutina test', 'Marek', '#2563eb');
  perform set_config('test.hh', v_hh::text, true);
  perform set_config('test.token', public.create_invite(v_hh), true);
  update public.settings set zivyobraz_enabled = true where household_id = v_hh;
  perform public.set_display_key(v_hh, 'test-klic-rutina-1');

  -- Prázdný stav + výchozí limity 4 + 4.
  v_v := public.display_preview(v_hh);
  if v_v ->> 'rutina_dnes' <> 'Dnes bez rutiny' or v_v ->> 'rutina_stav' <> '' then
    raise exception 'FAIL: prázdný stav = % / %', v_v ->> 'rutina_dnes', v_v ->> 'rutina_stav'; end if;
  if (select display_todo_lines from public.settings where household_id = v_hh) <> 4 then
    raise exception 'FAIL: todo_dnes výchozí není 4 řádky'; end if;

  -- AK 1: denní rutina + rutina na dnešní den v týdnu (ve středu „st“), osobní návyk vedle.
  insert into public.habits (household_id, name, kind) values (v_hh, 'Svačiny na zítra', 'rutina');
  insert into public.habits (household_id, name, kind, schedule_type, weekdays)
    values (v_hh, 'Vynést tříděný odpad', 'rutina', 'weekdays', array[v_dow]);
  insert into public.habits (household_id, name, min_version) values (v_hh, 'Cvičení', 'Tajné minimum');
  perform set_config('test.odpad', (select id::text from public.habits where name = 'Vynést tříděný odpad'), true);

  v_v := public.display_preview(v_hh);
  if v_v ->> 'rutina_dnes' <> E'☐ Svačiny na zítra\n☐ Vynést tříděný odpad' then
    raise exception 'FAIL: rutina_dnes = %', v_v ->> 'rutina_dnes'; end if;
  if v_v ->> 'rutina_stav' <> 'Rutina 0/2' then raise exception 'FAIL: rutina_stav = %', v_v ->> 'rutina_stav'; end if;
  -- AK 3: osobní návyk v žádné hodnotě.
  if v_v::text like '%Cvičení%' or v_v::text like '%Tajné%' then raise exception 'FAIL: osobní návyk na displeji: %', v_v; end if;
end $$;

-- AK 2: Markéta odškrtne odpad → na konci se ☑, stav 1/2, displej označen k odeslání.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000b2b0","role":"authenticated"}', true);
do $$
declare v_v jsonb;
begin
  perform public.accept_invite(current_setting('test.token'), 'Markéta', '#db2777');
  perform public.habit_mark(current_setting('test.odpad')::uuid, public.today_prague(), 'done');
  v_v := public.display_preview(current_setting('test.hh')::uuid);
  if v_v ->> 'rutina_dnes' <> E'☐ Svačiny na zítra\n☑ Vynést tříděný odpad' then
    raise exception 'FAIL: po odškrtnutí rutina_dnes = %', v_v ->> 'rutina_dnes'; end if;
  if v_v ->> 'rutina_stav' <> 'Rutina 1/2' then raise exception 'FAIL: rutina_stav = %', v_v ->> 'rutina_stav'; end if;
end $$;

reset role;
do $$
declare v_hh uuid := current_setting('test.hh')::uuid; v_v jsonb; v_svac uuid; v_today date := public.today_prague();
begin
  if (select dirty_at from public.display_config where household_id = v_hh) is null then
    raise exception 'FAIL: odškrtnutí rutiny neoznačilo displej k odeslání'; end if;

  -- AK 5: včera nesplněno → dnes „! “.
  select id into v_svac from public.habits where household_id = v_hh and name = 'Svačiny na zítra';
  insert into public.habit_occurrences (habit_id, household_id, date, status) values (v_svac, v_hh, v_today - 1, 'missed');
  v_v := public._display_values(v_hh);
  if split_part(v_v ->> 'rutina_dnes', E'\n', 1) <> '! Svačiny na zítra' then
    raise exception 'FAIL: důležitý den = %', v_v ->> 'rutina_dnes'; end if;

  -- AK 6: pět rutin na dnes → 3 řádky + „+2 další“.
  insert into public.habits (household_id, owner_id, name, kind) values
    (v_hh, '00000000-0000-4000-8000-00000000b2a0', 'Večerní reset 10 min', 'rutina'),
    (v_hh, '00000000-0000-4000-8000-00000000b2a0', 'Zalít kytky', 'rutina'),
    (v_hh, '00000000-0000-4000-8000-00000000b2a0', 'Velmi dlouhý název rutiny, který se nevejde na řádek', 'rutina');
  v_v := public._display_values(v_hh);
  if array_length(string_to_array(v_v ->> 'rutina_dnes', E'\n'), 1) <> 4
     or split_part(v_v ->> 'rutina_dnes', E'\n', 4) <> '+2 další' then
    raise exception 'FAIL: přetečení = %', v_v ->> 'rutina_dnes'; end if;
  if exists (select 1 from unnest(string_to_array(v_v ->> 'rutina_dnes', E'\n')) l where char_length(l) > 32) then
    raise exception 'FAIL: řádek delší než 32 znaků: %', v_v ->> 'rutina_dnes'; end if;
  -- Nastavitelný limit.
  update public.settings set display_rutina_lines = 6 where household_id = v_hh;
  if array_length(string_to_array(public._display_values(v_hh) ->> 'rutina_dnes', E'\n'), 1) <> 5 then
    raise exception 'FAIL: limit 6 řádků nefunguje'; end if;

  -- Vše hotové → „Rutina hotová ✓“; přeskočená se nepočítá.
  update public.habit_occurrences set status = 'done' where household_id = v_hh and date = v_today
    and habit_id in (select id from public.habits where kind = 'rutina' and name <> 'Zalít kytky');
  update public.habit_occurrences set status = 'skipped' where date = v_today
    and habit_id = (select id from public.habits where household_id = v_hh and name = 'Zalít kytky');
  v_v := public._display_values(v_hh);
  if v_v ->> 'rutina_stav' <> 'Rutina hotová ✓' then raise exception 'FAIL: vše hotové = %', v_v ->> 'rutina_stav'; end if;
  if v_v ->> 'rutina_dnes' like '%Zalít%' then raise exception 'FAIL: přeskočená rutina na displeji'; end if;

  -- todo_dnes: výchozí 4 řádky → 5 úkolů = 3 + „+ další 2“.
  insert into public.tasks (household_id, owner_id, title, visibility, display_at)
    select v_hh, '00000000-0000-4000-8000-00000000b2a0', 'Úkol ' || i, 'shared', now() + i * interval '1 second'
    from generate_series(1, 5) i;
  v_v := public._display_values(v_hh);
  if v_v ->> 'todo_dnes' <> E'☐ Úkol 1\n☐ Úkol 2\n☐ Úkol 3\n+ další 2' then
    raise exception 'FAIL: todo_dnes = %', v_v ->> 'todo_dnes'; end if;
end $$;

rollback;
