-- 78 cuts: Datenbank für Termine und Buchungen
-- Einmal komplett im Supabase SQL Editor ausführen.

-- Wer den Inhaber-Bereich nutzen darf (E-Mail des Supabase-Logins)
create table if not exists public.admins (
  email text primary key
);

-- Freie Zeiten, die der Inhaber anlegt
create table if not exists public.slots (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null unique,
  booked boolean not null default false
);

-- Buchungen mit Kundendaten (nur für Admins lesbar)
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  slot_id uuid not null unique references public.slots(id) on delete cascade,
  service text not null,
  name text not null,
  phone text not null,
  note text,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

alter table public.admins   enable row level security;
alter table public.slots    enable row level security;
alter table public.bookings enable row level security;

-- Alle dürfen Zeiten sehen (ohne Kundendaten)
drop policy if exists "slots lesen" on public.slots;
create policy "slots lesen" on public.slots for select using (true);

drop policy if exists "slots verwalten" on public.slots;
create policy "slots verwalten" on public.slots for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "buchungen verwalten" on public.bookings;
create policy "buchungen verwalten" on public.bookings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admins lesen" on public.admins;
create policy "admins lesen" on public.admins for select to authenticated
  using (public.is_admin());

-- Kunden buchen nur über diese Funktion: prüft und bucht in einem Schritt,
-- damit eine Uhrzeit nie doppelt vergeben wird.
create or replace function public.book_slot(
  p_slot uuid, p_service text, p_name text, p_phone text, p_note text default ''
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(p_name, ''))) < 2 or length(trim(coalesce(p_phone, ''))) < 5 then
    raise exception 'invalid';
  end if;
  update slots set booked = true
    where id = p_slot and not booked and starts_at > now();
  if not found then
    raise exception 'taken';
  end if;
  insert into bookings (slot_id, service, name, phone, note)
    values (p_slot, left(trim(p_service), 80), left(trim(p_name), 80),
            left(trim(p_phone), 40), left(trim(coalesce(p_note, '')), 300));
end;
$$;

revoke all on function public.book_slot(uuid, text, text, text, text) from public;
grant execute on function public.book_slot(uuid, text, text, text, text) to anon, authenticated;

-- Danach deine eigene E-Mail als Inhaber eintragen (anpassen!):
-- insert into public.admins (email) values ('deine@email.de');
