-- 1) Modulární opakování úkolů. Pravidlo je text „jednotka:interval[:dny]“:
--    d:2        každý 2. den
--    w:1:3      každou středu (dny ISO 1 = po … 7 = ne)
--    w:2:1,4    každý 2. týden v pondělí a čtvrtek
--    w:1        každý týden (+7 dní od termínu)
--    m:1 / y:1  každý měsíc / rok (stejný den)
-- Staré hodnoty (daily, weekdays, …) se převedou.

alter table public.tasks drop constraint if exists tasks_recurrence_check;

update public.tasks set recurrence = case recurrence
  when 'daily'    then 'd:1'
  when 'weekdays' then 'w:1:1,2,3,4,5'
  when 'weekly'   then 'w:1'
  when 'monthly'  then 'm:1'
  when 'yearly'   then 'y:1'
  else recurrence end
where recurrence in ('daily', 'weekdays', 'weekly', 'monthly', 'yearly');

alter table public.tasks add constraint tasks_recurrence_check
  check (recurrence ~ '^([dmy]:[1-9][0-9]?|w:[1-9][0-9]?(:[1-7](,[1-7]){0,6})?)$');

-- Další termín po p_from (vždy > p_from). U týdnů s dny se počítá od týdne, ve kterém je p_from
-- (každý N. týden), takže opakované volání drží stejnou „sudost“ týdnů.
create or replace function public.next_due(p_from date, p_rule text)
returns date
language plpgsql immutable set search_path = ''
as $$
declare
  v_unit  text := split_part(p_rule, ':', 1);
  v_n     int;
  v_days  int[];
  v_base  date;
  v       date;
begin
  if p_from is null or p_rule is null then return null; end if;
  v_n := nullif(split_part(p_rule, ':', 2), '')::int;
  if v_n is null or v_n < 1 then return null; end if;

  if v_unit = 'd' then return p_from + v_n;
  elsif v_unit = 'm' then return (p_from + make_interval(months => v_n))::date;
  elsif v_unit = 'y' then return (p_from + make_interval(years => v_n))::date;
  elsif v_unit = 'w' then
    if split_part(p_rule, ':', 3) = '' then return p_from + 7 * v_n; end if;
    v_days := string_to_array(split_part(p_rule, ':', 3), ',')::int[];
    v_base := p_from - (extract(isodow from p_from)::int - 1);   -- pondělí týdne p_from
    for i in 1 .. 7 * v_n + 7 loop
      v := p_from + i;
      if extract(isodow from v)::int = any (v_days)
         and ((v - (extract(isodow from v)::int - 1)) - v_base) / 7 % v_n = 0 then
        return v;
      end if;
    end loop;
  end if;
  return null;
end;
$$;

-- 2) Deník receptu: poznámky a fotky z vaření. Fotky v Storage recipe-photos
--    pod {household_id}/{recipe_id}/notes/{soubor} (stávající politiky bucketu stačí).

create table public.recipe_notes (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null,
  recipe_id     uuid not null,
  made_on       date,                                       -- kdy jsme recept dělali (volitelné)
  body          text not null default '' check (char_length(body) <= 4000),
  photo_paths   text[] not null default '{}',
  created_by    uuid references auth.users (id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  foreign key (recipe_id, household_id) references public.recipes (id, household_id) on delete cascade,
  check (char_length(btrim(body)) > 0 or cardinality(photo_paths) > 0)
);
create index recipe_notes_recipe_idx on public.recipe_notes (recipe_id, created_at desc);

revoke all on public.recipe_notes from anon, authenticated;
grant select, insert, update, delete on public.recipe_notes to authenticated;
alter table public.recipe_notes enable row level security;
create policy recipe_notes_member on public.recipe_notes for all to authenticated
  using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));
