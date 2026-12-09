-- Testy SPEC-navyky fáze 1: osobní návyk vs. rutina, výskyty, úkoly z návyků, synchronizace, noční běh.
-- Spouští se: npm run db:test (transakce s ROLLBACK).

begin;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-00000000a1a0', 'testhab-a@example.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a1b0', 'testhab-b@example.invalid', 'authenticated', 'authenticated');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a1a0","role":"authenticated"}', true);

do $$
declare v_hh uuid; v_osobni uuid; v_rutina uuid; v_today date := public.today_prague();
begin
  v_hh := public.create_household('Návyky v2', 'Marek', '#2563eb');
  perform set_config('test.hh', v_hh::text, true);
  perform set_config('test.token', public.create_invite(v_hh), true);

  insert into public.habits (household_id, name, schedule_type, every_n, min_version, identity)
    values (v_hh, 'Cvičení', 'every_n_days', 2, '5 dřepů', 'člověk, který se hýbe') returning id into v_osobni;
  insert into public.habits (household_id, name, kind) values (v_hh, 'Svačiny na zítra', 'rutina') returning id into v_rutina;
  perform set_config('test.osobni', v_osobni::text, true);
  perform set_config('test.rutina', v_rutina::text, true);

  -- AK 1: dnes výskyt + soukromý úkol, zítra ne, pozítří ano.
  if (select status from public.habit_occurrences where habit_id = v_osobni and date = v_today) <> 'planned' then
    raise exception 'FAIL: chybí dnešní výskyt osobního návyku'; end if;
  if (select visibility from public.tasks where habit_id = v_osobni and habit_date = v_today) <> 'private' then
    raise exception 'FAIL: úkol z osobního návyku není soukromý'; end if;
  if public.habit_due_on((select h from public.habits h where id = v_osobni), v_today + 1) then
    raise exception 'FAIL: obden – zítra by neměl být'; end if;
  if not public.habit_due_on((select h from public.habits h where id = v_osobni), v_today + 2) then
    raise exception 'FAIL: obden – pozítří má být'; end if;
  -- AK 2: rutina = společný úkol.
  if (select visibility from public.tasks where habit_id = v_rutina) <> 'shared' then
    raise exception 'FAIL: úkol z rutiny není společný'; end if;

  -- AK 9: úkol z návyku nejde na displej ani do kalendáře.
  begin
    update public.tasks set display_at = now() where habit_id = v_osobni;
    raise exception 'FAIL: úkol z návyku šel na displej';
  exception when check_violation then null;
  end;
  begin
    update public.tasks set in_calendar = true where habit_id = v_rutina;
    raise exception 'FAIL: úkol z návyku šel do kalendáře';
  exception when check_violation then null;
  end;

  -- AK 5: jen minimum → úkol hotový, výskyt done_min.
  perform public.habit_mark(v_osobni, v_today, 'done_min');
  if (select done_at from public.tasks where habit_id = v_osobni and habit_date = v_today) is null then
    raise exception 'FAIL: minimum neodškrtlo úkol'; end if;
  -- AK 3: vrácení úkolu → výskyt zpět planned.
  perform public.set_task_done((select id from public.tasks where habit_id = v_osobni and habit_date = v_today), false);
  if (select status from public.habit_occurrences where habit_id = v_osobni and date = v_today) <> 'planned' then
    raise exception 'FAIL: vrácení úkolu nevrátilo výskyt'; end if;
  -- Odškrtnutí úkolu → výskyt done.
  perform public.set_task_done((select id from public.tasks where habit_id = v_osobni and habit_date = v_today), true);
  if (select status from public.habit_occurrences where habit_id = v_osobni and date = v_today) <> 'done' then
    raise exception 'FAIL: odškrtnutí úkolu neodškrtlo výskyt'; end if;
  -- AK 6: přeskočit → úkol zmizí; zrušení přeskočení → úkol znovu.
  perform public.habit_mark(v_osobni, v_today, 'skipped');
  if exists (select 1 from public.tasks where habit_id = v_osobni and habit_date = v_today) then
    raise exception 'FAIL: přeskočený úkol zůstal'; end if;
  perform public.habit_mark(v_osobni, v_today, 'planned');
  if not exists (select 1 from public.tasks where habit_id = v_osobni and habit_date = v_today and done_at is null) then
    raise exception 'FAIL: po zrušení přeskočení chybí úkol'; end if;

  -- Pauza smaže dnešní výskyt i úkol, obnovení je vrátí.
  update public.habits set status = 'paused' where id = v_osobni;
  if exists (select 1 from public.habit_occurrences where habit_id = v_osobni and date = v_today) then
    raise exception 'FAIL: pauza nesmazala dnešní výskyt'; end if;
  if exists (select 1 from public.tasks where habit_id = v_osobni and done_at is null) then
    raise exception 'FAIL: pauza nesmazala úkol'; end if;
  update public.habits set status = 'active' where id = v_osobni;
  if not exists (select 1 from public.tasks where habit_id = v_osobni and done_at is null) then
    raise exception 'FAIL: obnovení nevrátilo úkol'; end if;

  -- AK 8: bez úkolů → výskyt ano, úkol ne.
  update public.habits set make_tasks = false where id = v_osobni;
  if exists (select 1 from public.tasks where habit_id = v_osobni and done_at is null) then
    raise exception 'FAIL: make_tasks = false nechal úkol'; end if;
  if not exists (select 1 from public.habit_occurrences where habit_id = v_osobni and date = v_today) then
    raise exception 'FAIL: make_tasks = false smazal výskyt'; end if;
end $$;

-- Markéta: vidí rutinu, ne osobní návyk; odškrtne úkol rutiny.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a1b0","role":"authenticated"}', true);

do $$
declare v_today date := public.today_prague(); v_n int;
begin
  perform public.accept_invite(current_setting('test.token'), 'Markéta', '#db2777');

  if (select count(*) from public.habits) <> 1 then raise exception 'FAIL: B vidí % návyků (má jen rutinu)', (select count(*) from public.habits); end if;
  if exists (select 1 from public.habit_occurrences where habit_id = current_setting('test.osobni')::uuid) then
    raise exception 'FAIL: B vidí výskyty osobního návyku A'; end if;
  if exists (select 1 from public.tasks where habit_id = current_setting('test.osobni')::uuid) then
    raise exception 'FAIL: B vidí úkol z osobního návyku A'; end if;
  update public.habits set name = 'hack' where id = current_setting('test.osobni')::uuid;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL: B změnil osobní návyk A'; end if;
  begin
    perform public.habit_mark(current_setting('test.osobni')::uuid, v_today, 'done');
    raise exception 'FAIL: B odškrtl osobní návyk A';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.habit_occurrences (habit_id, household_id, date) values (current_setting('test.rutina')::uuid, current_setting('test.hh')::uuid, v_today - 1);
    raise exception 'FAIL: klient zapsal výskyt napřímo';
  exception when insufficient_privilege then null;
  end;

  -- AK 2: B odškrtne úkol rutiny → výskyt done, completed_by = B.
  perform public.set_task_done((select id from public.tasks where habit_id = current_setting('test.rutina')::uuid), true);
  if (select completed_by from public.habit_occurrences where habit_id = current_setting('test.rutina')::uuid and date = v_today)
     <> '00000000-0000-4000-8000-00000000a1b0' then
    raise exception 'FAIL: odškrtnutí rutiny B se nepropsalo do výskytu'; end if;
end $$;

-- Noční běh (jako cron: bez JWT).
reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare v_today date := public.today_prague(); v_r uuid := current_setting('test.rutina')::uuid; v_task uuid;
begin
  -- Neodbavený výskyt z minula s úkolem → missed, úkol zmizí (AK 4).
  insert into public.tasks (household_id, owner_id, title, visibility, due_date, habit_id, habit_date)
    values (current_setting('test.hh')::uuid, '00000000-0000-4000-8000-00000000a1a0', 'Svačiny na zítra', 'shared', v_today - 5, v_r, v_today - 5)
    returning id into v_task;
  insert into public.habit_occurrences (habit_id, household_id, date, task_id) values (v_r, current_setting('test.hh')::uuid, v_today - 5, v_task);
  -- Dny, kdy úloha neběžela, se doplní jako missed (od anchor_date).
  update public.habits set anchor_date = v_today - 3, active_from = v_today - 3 where id = v_r;

  perform public.habits_roll();

  if (select status from public.habit_occurrences where habit_id = v_r and date = v_today - 5) <> 'missed' then
    raise exception 'FAIL: starý planned nepřešel na missed'; end if;
  if exists (select 1 from public.tasks where id = v_task) then
    raise exception 'FAIL: úkol propadlého výskytu se přenesl'; end if;
  if (select count(*) from public.habit_occurrences where habit_id = v_r and date between v_today - 3 and v_today - 1 and status = 'missed') <> 3 then
    raise exception 'FAIL: chybějící dny se nedoplnily jako missed'; end if;
  -- Dnešní (hotový od B) zůstal.
  if (select status from public.habit_occurrences where habit_id = v_r and date = v_today) <> 'done' then
    raise exception 'FAIL: noční běh změnil dnešní hotový výskyt'; end if;

  -- Konec pauzy s datem.
  update public.habits set status = 'paused', paused_until = v_today - 1 where id = current_setting('test.osobni')::uuid;
  perform public.habits_roll();
  if (select status from public.habits where id = current_setting('test.osobni')::uuid) <> 'active' then
    raise exception 'FAIL: pauza do včerejška neskončila'; end if;
end $$;

rollback;
