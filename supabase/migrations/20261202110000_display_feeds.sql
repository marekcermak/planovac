-- ePaper (docs/SPEC-epaper.md, úkoly 3 a 4): hodnoty ze stažených stránek (vanocni_flotila, akce_dejvice).
-- Edge Function display-feeds stáhne stránku a uloží výsledek sem; při chybě nechá poslední platnou
-- hodnotu a zapíše jen chybu. Hodnota se pak posílá na všechny displeje stávajícím mechanismem.

create table public.display_feeds (
  key         text primary key check (key ~ '^[a-z_]{1,40}$'),
  value       text not null default '',
  ok_at       timestamptz,           -- poslední úspěšné načtení
  tried_at    timestamptz,           -- poslední pokus (i neúspěšný)
  error       text,                  -- poslední chyba (null = poslední pokus OK)
  detail      jsonb                  -- co se našlo (pro náhled v Nastavení)
);

revoke all on public.display_feeds from anon, authenticated;
grant select on public.display_feeds to authenticated;
alter table public.display_feeds enable row level security;
-- Veřejná data (jízdní řády, akce) – číst může každý přihlášený, zapisuje jen Edge Function (service role).
create policy display_feeds_read on public.display_feeds for select to authenticated using (true);

-- Změna hodnoty → všechny displeje odešlou do ~1 min.
create function public._display_feeds_dirty()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.value is distinct from old.value then
    update public.display_config set dirty_at = coalesce(dirty_at, now()) where import_key is not null;
  end if;
  return null;
end;
$$;
create trigger display_feeds_dirty after insert or update on public.display_feeds
  for each row execute function public._display_feeds_dirty();

-- Hodnoty displeje: + todo_dnes (20261202100000) + načtené feedy (jen ty, které už mají řádek).
create or replace function public._display_values(p_household_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select public._display_values_base(p_household_id)
    || jsonb_build_object('todo_dnes', public._display_todo(p_household_id))
    || coalesce((select jsonb_object_agg(key, value) from public.display_feeds), '{}'::jsonb);
$$;
revoke execute on function public._display_values(uuid) from public, anon, authenticated;

-- Spuštění Edge Function (funkce je bez JWT; sama hlídá, aby stránku nestahovala častěji než po 10 min).
create function public._run_display_feed(p_job text)
returns bigint
language sql security definer set search_path = ''
as $$
  select net.http_post(
    url := 'https://xjrlpnulixnbkqbpjspz.supabase.co/functions/v1/display-feeds',
    body := jsonb_build_object('job', p_job),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 60000);
$$;
revoke execute on function public._run_display_feed(text) from public, anon, authenticated;

-- Plánovač: pg_cron běží v UTC, proto každou hodinu a čas se hlídá v pražském čase.
create function public.display_feeds_cron()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_local timestamp := now() at time zone 'Europe/Prague';
begin
  if extract(hour from v_local) = 5 then
    perform public._run_display_feed('flotila');
  end if;
end;
$$;
revoke execute on function public.display_feeds_cron() from public, anon, authenticated;

select cron.schedule('display-feeds', '0 * * * *', 'select public.display_feeds_cron()');
