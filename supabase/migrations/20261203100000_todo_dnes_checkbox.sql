-- ToDo dnes jako zaškrtávací seznam: nesplněný úkol „☐ úkol“, hotový zůstane a je přeškrtnutý
-- („☑ ú̶k̶o̶l̶“, kombinující znak U+0336 za každým znakem). Dřív hotový z displeje zmizel.
-- Při víc než 8 položkách mají přednost nesplněné; pořadí na displeji zůstává podle přidání.

create or replace function public._display_todo(p_household_id uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today date := public.today_prague();
  v_n     int;
  v_open  int;
  v_lines text[];
begin
  select count(*), count(*) filter (where done_at is null) into v_n, v_open
    from public.tasks
    where household_id = p_household_id and display_at is not null
      and (display_at at time zone 'Europe/Prague')::date = v_today;
  if v_n = 0 then
    return 'Nic na dnes 🙂';
  end if;

  select array_agg(line order by display_at) into v_lines
    from (
      select display_at,
             case when done then '☑ ' || regexp_replace(t, '(.)', E'\\1' || U&'\0336', 'g') else '☐ ' || t end as line
        from (
          select done_at is not null as done, display_at,
                 case when char_length(t0) > 30 then rtrim(left(t0, 29)) || '…' else t0 end as t,
                 row_number() over (order by done_at is not null, display_at) as rn
            from (select regexp_replace(btrim(title), '\s+', ' ', 'g') as t0, done_at, display_at
                    from public.tasks
                    where household_id = p_household_id and display_at is not null
                      and (display_at at time zone 'Europe/Prague')::date = v_today) a
        ) b
        where rn <= case when v_open > 8 then 7 else 8 end
    ) c;

  if v_open > 8 then
    return array_to_string(v_lines, E'\n') || E'\n+ další ' || (v_n - 7);
  end if;
  return array_to_string(v_lines, E'\n');
end;
$$;
revoke execute on function public._display_todo(uuid) from public, anon, authenticated;
