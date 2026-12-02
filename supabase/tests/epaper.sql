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

  -- Kritérium 1: dva úkoly → dva řádky v pořadí přidání; hotový zmizí.
  insert into public.tasks (household_id, title, display_at) values (v_hh, 'Zalít kytky', now() - interval '1 minute');
  insert into public.tasks (household_id, title, display_at) values (v_hh, 'Nákup', now());
  insert into public.tasks (household_id, title) values (v_hh, 'Není na displeji');
  -- Včerejší (nesplněný) se nepřenáší.
  insert into public.tasks (household_id, title, display_at) values (v_hh, 'Včerejší', now() - interval '2 days');
  v_t := public.display_preview(v_hh) ->> 'todo_dnes';
  if v_t <> E'• Zalít kytky\n• Nákup' then raise exception 'FAIL: dva úkoly = %', v_t; end if;
  update public.tasks set done_at = now() where title = 'Nákup';
  v_t := public.display_preview(v_hh) ->> 'todo_dnes';
  if v_t <> '• Zalít kytky' then raise exception 'FAIL: po odškrtnutí = %', v_t; end if;

  -- Dlouhý název se zkrátí na ~32 znaků i s odrážkou.
  update public.tasks set title = 'Zavolat do pojišťovny kvůli smlouvě na auto' where title = 'Zalít kytky';
  v_t := public.display_preview(v_hh) ->> 'todo_dnes';
  if char_length(v_t) > 32 or v_t not like '%…' then raise exception 'FAIL: zkrácení = %', v_t; end if;

  -- Víc než 8 → 7 + „+ další N“, max 8 řádků.
  for v_i in 1..10 loop
    insert into public.tasks (household_id, title, display_at) values (v_hh, 'Úkol ' || v_i, now() + v_i * interval '1 second');
  end loop;
  v_t := public.display_preview(v_hh) ->> 'todo_dnes';
  if array_length(string_to_array(v_t, E'\n'), 1) <> 8 or v_t not like E'%\n+ další 4' then
    raise exception 'FAIL: přetečení = %', v_t;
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

-- Cizí uživatel náhled nedostane.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000007c0","role":"authenticated"}', true);
do $$
begin
  perform public.display_preview(current_setting('test.hh')::uuid);
  raise exception 'FAIL: cizí vidí náhled';
exception when sqlstate '42501' then null;
end $$;

select 'OK epaper' as result;
rollback;
