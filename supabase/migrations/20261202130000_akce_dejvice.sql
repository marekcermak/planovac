-- ePaper (docs/SPEC-epaper.md, úkol 3): akce_dejvice – v neděli v 19:00 (Praha) Edge Function display-feeds
-- job „akce“ najde akce na příští týden na praha6.cz. Stávající cron display-feeds běží každou hodinu.

create or replace function public.display_feeds_cron()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_local timestamp := now() at time zone 'Europe/Prague';
begin
  if extract(hour from v_local) = 5 then
    perform public._run_display_feed('flotila');
  end if;
  if extract(isodow from v_local) = 7 and extract(hour from v_local) = 19 then
    perform public._run_display_feed('akce');
  end if;
end;
$$;
revoke execute on function public.display_feeds_cron() from public, anon, authenticated;
