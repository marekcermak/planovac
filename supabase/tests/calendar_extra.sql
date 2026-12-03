-- Kalendář displeje: události z calendar_extra (DOD školek). Spouští se: npm run db:test (transakce s ROLLBACK).

begin;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000008a0', 'test8-a@example.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000008c0', 'test8-c@example.invalid', 'authenticated', 'authenticated');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000008a0","role":"authenticated"}', true);
select set_config('test.hh', public.create_household('Kalendář test', 'Marek', '#2563eb')::text, true);
select set_config('test.tok', public.display_ics_token(current_setting('test.hh')::uuid), true);
reset role;

do $$
declare v_hh uuid := current_setting('test.hh')::uuid; v_d date := public.today_prague(); v_t text; v_n int;
begin
  insert into public.calendar_extra (household_id, source, day, start_time, title, notes, group_title) values
    (v_hh, 'skolky_dod', v_d + 3, '15:30', 'Bělohorská', 'MŠ Bělohorská 15:30–17', 'DOD školky'),
    (v_hh, 'skolky_dod', v_d + 3, '09:00', 'Motýlek', 'MŠ Motýlek 9–10', 'DOD školky'),
    (v_hh, 'skolky_dod', v_d + 40, '10:00', 'Daleko', null, 'DOD školky'),   -- mimo měsíc → nejde do feedu
    (v_hh, 'skolky_dod', v_d + 5, null, 'Zápis do MŠ', null, null);

  select count(*) into v_n from public.calendar_ics_events(current_setting('test.tok'));
  if v_n <> 2 then raise exception 'FAIL: čekány 2 události (sloučený den + zápis), je %', v_n; end if;

  select title into v_t from public.calendar_ics_events(current_setting('test.tok')) where due_date = v_d + 3;
  if v_t <> 'DOD školky: Motýlek 9, Bělohorská 15:30' then raise exception 'FAIL: sloučení = %', v_t; end if;

  if (select count(*) from public.calendar_ics_events(current_setting('test.tok')) where title = 'Zápis do MŠ') <> 1 then
    raise exception 'FAIL: samostatná událost';
  end if;
end $$;

-- RLS: cizí uživatel nevidí, člen vidí.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000008c0","role":"authenticated"}', true);
do $$ begin
  if exists (select 1 from public.calendar_extra) then raise exception 'FAIL: cizí vidí calendar_extra'; end if;
end $$;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000008a0","role":"authenticated"}', true);
do $$ begin
  if (select count(*) from public.calendar_extra where household_id = current_setting('test.hh')::uuid) <> 4 then
    raise exception 'FAIL: člen nevidí calendar_extra';
  end if;
end $$;

select 'calendar_extra OK' as result;
rollback;
