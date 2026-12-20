-- Tage sperren: einmal im Supabase SQL Editor ausführen (Run)
-- ============ Gesperrte Tage (Inhaber: „An diesem Tag wird nicht geschnitten“) ============
create table if not exists public.closed_days (
  day date primary key,
  created_at timestamptz not null default now()
);
alter table public.closed_days enable row level security;
drop policy if exists "gesperrt lesen" on public.closed_days;
create policy "gesperrt lesen" on public.closed_days for select using (true);
drop policy if exists "gesperrt inhaber" on public.closed_days;
create policy "gesperrt inhaber" on public.closed_days for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.closed_days to anon, authenticated;
grant insert, update, delete on public.closed_days to authenticated;

create or replace function public.ensure_slots(p_day date default ((now() at time zone 'Europe/Berlin')::date + 14))
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_count int;
begin
  with ranges(dow, s, e) as (values (2, 16*60, 22*60), (3, 14*60, 17*60+10), (3, 19*60+45, 23*60)),
  cand as (
    select ((p_day + make_interval(mins => r.s + 45*n)) at time zone 'Europe/Berlin') as starts_at
    from ranges r cross join generate_series(0, 30) n
    where extract(dow from p_day) = r.dow and r.s + 45*n + 45 <= r.e
      and not exists (select 1 from closed_days c where c.day = p_day)
  ),
  ins as (
    insert into slots (starts_at) select starts_at from cand where starts_at > now()
    on conflict (starts_at) do nothing returning 1
  )
  select count(*) into v_count from ins;
  return v_count;
end;
$$;
revoke all on function public.ensure_slots(date) from public, anon, authenticated;

-- Tag sperren / wieder öffnen: freie Zeiten weg bzw. nach Öffnungszeiten neu anlegen.
-- Gebuchte Termine bleiben stehen; die Antwort sagt, wie viele es an dem Tag gibt.
create or replace function public.set_day_closed(p_day date, p_closed boolean)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_slots int := 0;
  v_booked int;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_closed then
    insert into closed_days (day) values (p_day) on conflict do nothing;
    delete from slots where not booked and (starts_at at time zone 'Europe/Berlin')::date = p_day;
    get diagnostics v_slots = row_count;
  else
    delete from closed_days where day = p_day;
    v_slots := public.ensure_slots(p_day);
  end if;
  select count(*) into v_booked from slots where booked and (starts_at at time zone 'Europe/Berlin')::date = p_day;
  return jsonb_build_object('slots', v_slots, 'booked', v_booked);
end;
$$;
revoke all on function public.set_day_closed(date, boolean) from public, anon;
grant execute on function public.set_day_closed(date, boolean) to authenticated;
