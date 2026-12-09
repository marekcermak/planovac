-- ePaper úkol 1: hodnota todo_dnes. Spouští se: npm run db:test (transakce s ROLLBACK).

begin;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000007a0', 'test7-a@example.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000007c0', 'test7-c@example.invalid', 'authenticated', 'authenticated');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000007a0","role":"authenticated"}', true);

do $$
declare v_hh uuid; v_t text; v_i int;
begin
  v_hh := public.create_household('ToDo test', 'Marek', '#2563eb');
  perform set_config('test.hh', v_hh::text, true);

  if public.display_preview(v_hh) ->> 'todo_dnes' <> 'Nic na dnes 🙂' then raise exception 'FAIL: prázdný seznam'; end if;

  -- Kritérium 1: dva úkoly → dva řádky „☐ …“ v pořadí přidání; hotový zůstane jako „☑ …“.
  insert into public.tasks (household_id, title, display_at) values (v_hh, 'Zalít kytky', now() - interval '1 minute');
  insert into public.tasks (household_id, title, display_at) values (v_hh, 'Nákup', now());
  insert into public.tasks (household_id, title) values (v_hh, 'Není na displeji');
  -- Včerejší (nesplněný) se nepřenáší.
  insert into public.tasks (household_id, title, display_at) values (v_hh, 'Včerejší', now() - interval '2 days');
  v_t := public.display_preview(v_hh) ->> 'todo_dnes';
  if v_t <> E'☐ Zalít kytky\n☐ Nákup' then raise exception 'FAIL: dva úkoly = %', v_t; end if;
  update public.tasks set done_at = now() where title = 'Nákup';
  v_t := public.display_preview(v_hh) ->> 'todo_dnes';
  if v_t <> E'☐ Zalít kytky\n☑ Nákup' then
    raise exception 'FAIL: po odškrtnutí = %', v_t;
  end if;
  -- Vrácení odškrtnutí → zase prázdný čtvereček.
  update public.tasks set done_at = null where title = 'Nákup';
  if public.display_preview(v_hh) ->> 'todo_dnes' <> E'☐ Zalít kytky\n☐ Nákup' then raise exception 'FAIL: vrácení'; end if;
  update public.tasks set done_at = now() where title = 'Nákup';

  -- Dlouhý název se zkrátí na ~32 znaků i se čtverečkem.
  update public.tasks set title = 'Zavolat do pojišťovny kvůli smlouvě na auto' where title = 'Zalít kytky';
  v_t := split_part(public.display_preview(v_hh) ->> 'todo_dnes', E'\n', 1);
  if char_length(v_t) > 32 or v_t not like '☐ %…' then raise exception 'FAIL: zkrácení = %', v_t; end if;

  -- Výchozí limit 4 řádky (SPEC-navyky 3.2): víc → 3 + „+ další N“; nesplněné mají přednost před hotovými.
  for v_i in 1..10 loop
    insert into public.tasks (household_id, title, display_at) values (v_hh, 'Úkol ' || v_i, now() + v_i * interval '1 second');
  end loop;
  v_t := public.display_preview(v_hh) ->> 'todo_dnes';
  if array_length(string_to_array(v_t, E'\n'), 1) <> 4 or v_t not like E'%\n+ další 9' or v_t like '%☑%' then
    raise exception 'FAIL: přetečení = %', v_t;
  end if;
  -- Nastavitelný limit: 8 řádků = dřívější chování (7 + „+ další 5“).
  update public.settings set display_todo_lines = 8 where household_id = v_hh;
  v_t := public.display_preview(v_hh) ->> 'todo_dnes';
  if array_length(string_to_array(v_t, E'\n'), 1) <> 8 or v_t not like E'%\n+ další 5' or v_t like '%☑%' then
    raise exception 'FAIL: přetečení při 8 řádcích = %', v_t;
  end if;
  if exists (select 1 from unnest(string_to_array(v_t, E'\n')) l where char_length(l) > 32) then
    raise exception 'FAIL: řádek delší než 32: %', v_t;
  end if;
end $$;

-- Feedy z webu (vanocni_flotila…): uživatel je jen čte, zapisuje Edge Function; jdou do hodnot displeje.
do $$
begin
  begin
    insert into public.display_feeds (key, value) values ('podvrh', 'x');
    raise exception 'FAIL: uživatel zapsal feed';
  exception when insufficient_privilege then null;
  end;
  if exists (select 1 from public.display_feeds where key = 'vanocni_flotila')
     and (public.display_preview(current_setting('test.hh')::uuid) ->> 'vanocni_flotila')
         is distinct from (select value from public.display_feeds where key = 'vanocni_flotila') then
    raise exception 'FAIL: feed chybí v hodnotách displeje';
  end if;
end $$;

-- Úkol 2: kalendář (iCal). Token pro člena; události čte jen Edge Function (service role).
do $$
declare v_hh uuid := current_setting('test.hh')::uuid; v_tok text; v_tok2 text; v_next uuid;
begin
  v_tok := public.display_ics_token(v_hh);
  if v_tok !~ '^[0-9a-f]{64}$' or public.display_ics_token(v_hh) <> v_tok then raise exception 'FAIL: token = %', v_tok; end if;
  v_tok2 := public.display_ics_token(v_hh, true);
  if v_tok2 = v_tok then raise exception 'FAIL: nový token je stejný'; end if;
  perform set_config('test.tok', v_tok2, true);

  insert into public.tasks (household_id, title, visibility, due_date, in_calendar)
    values (v_hh, 'Jít k Romanovi', 'shared', public.today_prague() + 2, true);
  insert into public.tasks (household_id, title, visibility, due_date, due_time, in_calendar, recurrence)
    values (v_hh, 'Plavání', 'shared', public.today_prague() + 1, '17:30', true, 'w:1');
  insert into public.tasks (household_id, title, visibility, due_date, in_calendar)
    values (v_hh, 'Soukromé', 'private', public.today_prague() + 1, true);
  insert into public.tasks (household_id, title, visibility, due_date)
    values (v_hh, 'Bez kalendáře', 'shared', public.today_prague() + 1);

  begin
    perform public.calendar_ics_events(v_tok2);
    raise exception 'FAIL: uživatel čte události kalendáře';
  exception when insufficient_privilege then null;
  end;

  -- Opakovaný úkol: další výskyt zdědí kalendář i čas.
  v_next := public.set_task_done((select id from public.tasks where title = 'Plavání' and done_at is null), true);
  if not exists (select 1 from public.tasks where id = v_next and in_calendar and due_time = '17:30'
                   and due_date = public.today_prague() + 8) then
    raise exception 'FAIL: další výskyt bez kalendáře';
  end if;
end $$;

reset role;
do $$
declare v_titles text; v_start timestamptz;
begin
  select string_agg(title, ',' order by due_date) into v_titles from public.calendar_ics_events(current_setting('test.tok'));
  if v_titles is distinct from 'Jít k Romanovi,Plavání' then raise exception 'FAIL: události = %', v_titles; end if;
  select start_at into v_start from public.calendar_ics_events(current_setting('test.tok')) where title = 'Plavání';
  if to_char(v_start at time zone 'Europe/Prague', 'HH24:MI') <> '17:30' then raise exception 'FAIL: čas = %', v_start; end if;
  if exists (select 1 from public.calendar_ics_events(current_setting('test.tok')) where title = 'Jít k Romanovi' and start_at is not null) then
    raise exception 'FAIL: celodenní má čas';
  end if;
  if exists (select 1 from public.calendar_ics_events('0000000000000000000000000000000000000000000000000000000000000000')) then
    raise exception 'FAIL: cizí token vrací události';
  end if;
end $$;
set local role authenticated;

-- Cizí uživatel náhled ani token nedostane.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000007c0","role":"authenticated"}', true);
do $$
begin
  perform public.display_preview(current_setting('test.hh')::uuid);
  raise exception 'FAIL: cizí vidí náhled';
exception when sqlstate '42501' then null;
end $$;
do $$
begin
  perform public.display_ics_token(current_setting('test.hh')::uuid);
  raise exception 'FAIL: cizí vidí token kalendáře';
exception when sqlstate '42501' then null;
end $$;

select 'OK epaper' as result;
rollback;
