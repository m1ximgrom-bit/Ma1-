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

-- ============ Kundenkonten und Stempelkarte ============

alter table public.bookings add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.bookings add column if not exists done boolean not null default false;

-- Kundenprofil (Name, Telefon), gehört dem Kunden selbst
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text,
  phone text
);

-- Ein Stempel pro erledigter Buchung
create table if not exists public.stamps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  booking_id uuid unique references public.bookings(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Eingelöste Prämien
create table if not exists public.rewards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.stamps   enable row level security;
alter table public.rewards  enable row level security;

drop policy if exists "eigenes profil" on public.profiles;
create policy "eigenes profil" on public.profiles for all to authenticated
  using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid());

drop policy if exists "eigene stempel lesen" on public.stamps;
create policy "eigene stempel lesen" on public.stamps for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists "stempel vergeben" on public.stamps;
create policy "stempel vergeben" on public.stamps for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "eigene praemien lesen" on public.rewards;
create policy "eigene praemien lesen" on public.rewards for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists "praemien einloesen" on public.rewards;
create policy "praemien einloesen" on public.rewards for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Kunden sehen ihre eigenen Buchungen
drop policy if exists "eigene buchungen" on public.bookings;
create policy "eigene buchungen" on public.bookings for select to authenticated
  using (user_id = auth.uid());

-- Buchen merkt sich jetzt auch das Kundenkonto, falls eingeloggt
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
  insert into bookings (slot_id, service, name, phone, note, user_id)
    values (p_slot, left(trim(p_service), 80), left(trim(p_name), 80),
            left(trim(p_phone), 40), left(trim(coalesce(p_note, '')), 300), auth.uid());
end;
$$;

-- ============ Handy-Benachrichtigung bei neuer Buchung (ntfy) ============
-- Schickt bei jeder neuen Buchung eine Push-Nachricht an die ntfy-App.

create extension if not exists pg_net with schema extensions;

-- Privater Speicher für das ntfy-Thema (keine Policies = niemand außer der Datenbank liest es)
create table if not exists public.notify_config (
  id int primary key default 1 check (id = 1),
  ntfy_topic text not null
);
alter table public.notify_config enable row level security;

create or replace function public.notify_new_booking() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_topic text;
  v_at timestamptz;
begin
  select ntfy_topic into v_topic from notify_config where id = 1;
  if v_topic is null then return new; end if;
  select starts_at into v_at from slots where id = new.slot_id;
  perform net.http_post(
    url := 'https://ntfy.sh/',
    body := jsonb_build_object(
      'topic', v_topic,
      'title', 'Neuer Termin: ' || to_char(v_at at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') || ' Uhr',
      'message', new.service || ' · ' || new.name || ' · ' || new.phone || coalesce(nullif(' · ' || new.note, ' · '), ''),
      'tags', jsonb_build_array('scissors'),
      'priority', 4
    ),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  return new;
exception when others then
  return new; -- eine fehlgeschlagene Nachricht darf nie die Buchung verhindern
end;
$$;

drop trigger if exists on_new_booking on public.bookings;
create trigger on_new_booking after insert on public.bookings
  for each row execute function public.notify_new_booking();

-- Dein geheimes ntfy-Thema eintragen (anpassen!):
-- insert into public.notify_config (ntfy_topic) values ('DEIN-GEHEIMES-THEMA')
--   on conflict (id) do update set ntfy_topic = excluded.ntfy_topic;

-- Zugriffsrechte für die Website (Zeilen-Regeln oben schützen die Daten weiterhin)
grant usage on schema public to anon, authenticated;
grant select on public.slots to anon, authenticated;
grant insert, update, delete on public.slots to authenticated;
grant select, insert, update, delete on public.bookings, public.profiles, public.stamps, public.rewards to authenticated;
grant select on public.admins to authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- Inhaber, der den Inhaber-Bereich nutzen darf
insert into public.admins (email) values ('m1ximgrom@gmail.com') on conflict do nothing;

-- ============ Gruppenbuchung (mehrere Personen hintereinander) ============
alter table public.bookings add column if not exists group_size int not null default 1;
alter table public.bookings add column if not exists group_pos int not null default 1;

create or replace function public.book_slots(
  p_slots uuid[], p_service text, p_name text, p_phone text, p_note text default ''
) returns void
language plpgsql security definer set search_path = public as $$
declare
  n int := coalesce(array_length(p_slots, 1), 0);
  i int;
  v_at timestamptz;
  v_prev timestamptz;
begin
  if n < 1 or n > 3 or (select count(distinct x) from unnest(p_slots) x) <> n then
    raise exception 'invalid';
  end if;
  if length(trim(coalesce(p_name, ''))) < 2 or length(trim(coalesce(p_phone, ''))) < 5 then
    raise exception 'invalid';
  end if;
  for i in 1..n loop
    update slots set booked = true
      where id = p_slots[i] and not booked and starts_at > now()
      returning starts_at into v_at;
    if not found then raise exception 'taken'; end if;
    if i > 1 and (v_at <= v_prev or v_at > v_prev + interval '60 minutes') then
      raise exception 'invalid';
    end if;
    v_prev := v_at;
    insert into bookings (slot_id, service, name, phone, note, user_id, group_size, group_pos)
      values (p_slots[i], left(trim(p_service), 80), left(trim(p_name), 80),
              left(trim(p_phone), 40), left(trim(coalesce(p_note, '')), 300),
              case when i = 1 then auth.uid() end, n, i);
  end loop;
end;
$$;
revoke all on function public.book_slots(uuid[], text, text, text, text) from public;
grant execute on function public.book_slots(uuid[], text, text, text, text) to anon, authenticated;
-- notify_new_booking (siehe oben) überspringt group_pos > 1 und nennt die Personenzahl im Titel:
--   if new.group_pos > 1 then return new; end if;
--   'title', ... || case when new.group_size > 1 then ' · ' || new.group_size || ' Personen' else '' end

-- ============ Private Kunden-Notizen und Termine verschieben ============
create table if not exists public.customer_notes (
  phone_key text primary key,
  note text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.customer_notes enable row level security;
drop policy if exists "notizen inhaber" on public.customer_notes;
create policy "notizen inhaber" on public.customer_notes for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.customer_notes to authenticated;

alter table public.bookings add column if not exists moved_from timestamptz;
alter table public.bookings add column if not exists moved_from_slot uuid;

create or replace function public.move_booking(p_booking uuid, p_new_slot uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_old uuid;
  v_old_at timestamptz;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select b.slot_id, s.starts_at into v_old, v_old_at
    from bookings b join slots s on s.id = b.slot_id where b.id = p_booking;
  if not found then raise exception 'notfound'; end if;
  update slots set booked = true where id = p_new_slot and not booked and starts_at > now();
  if not found then raise exception 'taken'; end if;
  update bookings set slot_id = p_new_slot, moved_from = v_old_at, moved_from_slot = v_old where id = p_booking;
  update slots set booked = false where id = v_old;
end;
$$;
revoke all on function public.move_booking(uuid, uuid) from public;
grant execute on function public.move_booking(uuid, uuid) to authenticated;

-- Gäste ohne Konto: neue Zeit eines verschobenen Termins (nur Zeiten, keine Kundendaten)
create or replace function public.moved_bookings(p_slots uuid[])
returns table (old_slot uuid, new_slot uuid, starts_at timestamptz)
language sql stable security definer set search_path = public as $$
  select b.moved_from_slot, b.slot_id, s.starts_at
  from bookings b join slots s on s.id = b.slot_id
  where b.moved_from_slot = any(p_slots[1:10]);
$$;
revoke all on function public.moved_bookings(uuid[]) from public;
grant execute on function public.moved_bookings(uuid[]) to anon, authenticated;

-- ============ Preis pro Buchung (leer = normaler Preis der Leistung) ============
alter table public.bookings add column if not exists price numeric(6,2) check (price is null or (price >= 0 and price < 1000));

-- ============ Automatisch Termine anlegen (jede Nacht den Tag in 14 Tagen) ============
-- Öffnungszeiten hier und in config.js gleich halten!
create extension if not exists pg_cron;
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
-- select cron.schedule('termine-anlegen', '15 2 * * *', 'select public.ensure_slots()');

-- ============ Kunden stornieren selbst (Push an Inhaber) ============
create or replace function public.cancel_my_booking(p_booking uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare
  b bookings%rowtype;
  v_at timestamptz;
  v_topic text;
  v_slots uuid[];
begin
  select * into b from bookings where id = p_booking and user_id = auth.uid() and not done;
  if not found or auth.uid() is null then raise exception 'notfound'; end if;
  select starts_at into v_at from slots where id = b.slot_id;
  if v_at <= now() then raise exception 'past'; end if;
  select array_agg(slot_id) into v_slots from bookings
    where id = b.id or (b.group_size > 1 and phone = b.phone and created_at = b.created_at and group_size = b.group_size);
  delete from bookings where slot_id = any(v_slots);
  update slots set booked = false where id = any(v_slots);
  select ntfy_topic into v_topic from notify_config where id = 1;
  if v_topic is not null then
    begin
      perform net.http_post(
        url := 'https://ntfy.sh/',
        body := jsonb_build_object(
          'topic', v_topic,
          'title', 'Storniert: ' || to_char(v_at at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') || ' Uhr'
                   || case when b.group_size > 1 then ' · ' || b.group_size || ' Personen' else '' end,
          'message', b.service || ' · ' || b.name || ' · ' || b.phone || ' · Zeit ist wieder frei',
          'tags', jsonb_build_array('x'),
          'priority', 4
        ),
        headers := '{"Content-Type": "application/json"}'::jsonb
      );
    exception when others then null;
    end;
  end if;
end;
$$;
revoke all on function public.cancel_my_booking(uuid) from public, anon;
grant execute on function public.cancel_my_booking(uuid) to authenticated;

-- ============ Kundenliste für den Inhaber ============
create or replace function public.admin_customers()
returns table (user_id uuid, email text, name text, phone text, member_since timestamptz, last_login timestamptz,
               stamps bigint, rewards bigint, visits bigint, next_booking timestamptz)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return query
  select u.id, u.email::text, p.name, p.phone, u.created_at, u.last_sign_in_at,
    (select count(*) from public.stamps s where s.user_id = u.id),
    (select count(*) from public.rewards r where r.user_id = u.id),
    (select count(*) from public.bookings b where b.user_id = u.id and b.done),
    (select min(sl.starts_at) from public.bookings b join public.slots sl on sl.id = b.slot_id where b.user_id = u.id and sl.starts_at > now())
  from auth.users u
  left join public.profiles p on p.user_id = u.id
  where lower(u.email) not in (select lower(a.email) from public.admins a)
  order by u.created_at desc;
end;
$$;
revoke all on function public.admin_customers() from public, anon;
grant execute on function public.admin_customers() to authenticated;

-- ============ Ohne Konto gebuchte Termine dem Konto zuordnen (per Telefonnummer) ============
create or replace function public.phone_key(p text) returns text
language sql immutable as $$
  select case
    when d like '0049%' then '0' || substr(d, 5)
    when d like '49%' and length(d) > 10 then '0' || substr(d, 3)
    else d end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x;
$$;
create or replace function public.claim_my_bookings() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_key text;
  v_n int;
begin
  if auth.uid() is null then return 0; end if;
  select public.phone_key(phone) into v_key from profiles where user_id = auth.uid();
  if v_key is null or length(v_key) < 6 then return 0; end if;
  update bookings set user_id = auth.uid()
    where user_id is null and group_pos = 1 and public.phone_key(phone) = v_key;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.claim_my_bookings() from public, anon;
grant execute on function public.claim_my_bookings() to authenticated;

-- ============ Verspätung pro Tag (Anzeige für Inhaber und Kunden) ============
create table if not exists public.day_delay (
  day date primary key,
  minutes int not null default 0 check (minutes between 0 and 240),
  from_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.day_delay enable row level security;
drop policy if exists "verspaetung lesen" on public.day_delay;
create policy "verspaetung lesen" on public.day_delay for select using (true);
drop policy if exists "verspaetung inhaber" on public.day_delay;
create policy "verspaetung inhaber" on public.day_delay for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.day_delay to anon, authenticated;
grant insert, update, delete on public.day_delay to authenticated;

-- ============ Mein Tag (Fertig-Zeitpunkt) und TikTok-Plan ============
alter table public.bookings add column if not exists done_at timestamptz;
-- „Kunde ist da – Start“ im Tagesplan
alter table public.bookings add column if not exists started_at timestamptz;
alter table public.bookings add column if not exists film boolean not null default false;
alter table public.bookings add column if not exists film_ok boolean not null default false;
alter table public.bookings add column if not exists film_status text check (film_status in ('geplant', 'gefilmt', 'gepostet'));
alter table public.bookings add column if not exists film_idea text;

-- ============ Push an Kunden bei Verspätung (Web Push) ============
-- Kunden erlauben auf der Website Benachrichtigungen. Ändert der Inhaber die Verspätung,
-- ruft ein Trigger die Edge Function "verspaetung-push" auf, die die Nachrichten verschickt.
-- VAPID-Schlüssel liegen privat in notify_config (nur Datenbank/Edge Function lesen sie).
alter table public.notify_config alter column ntfy_topic drop not null;
alter table public.notify_config add column if not exists vapid_keys jsonb;

create table if not exists public.push_subs (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  user_id uuid references auth.users on delete cascade,
  slot_ids uuid[] not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.push_subs enable row level security; -- keine Policies: nur über die Funktionen unten

-- Was jedes Gerät pro Tag zuletzt bekommen hat (gegen doppelte Nachrichten)
create table if not exists public.push_log (
  endpoint text not null references public.push_subs on delete cascade,
  day date not null,
  minutes int not null,
  sent_at timestamptz not null default now(),
  primary key (endpoint, day)
);
alter table public.push_log enable row level security;

create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_slots uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 or length(p_p256dh) > 200 or length(p_auth) > 100
     or coalesce(array_length(p_slots, 1), 0) > 30 then
    raise exception 'invalid';
  end if;
  insert into push_subs (endpoint, p256dh, auth, user_id, slot_ids, updated_at)
  values (p_endpoint, p_p256dh, p_auth, auth.uid(), coalesce(p_slots, '{}'), now())
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth,
    user_id = coalesce(auth.uid(), push_subs.user_id), slot_ids = excluded.slot_ids, updated_at = now();
end;
$$;
create or replace function public.push_unsubscribe(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from push_subs where endpoint = p_endpoint;
$$;
revoke all on function public.push_subscribe(text, text, text, uuid[]) from public;
revoke all on function public.push_unsubscribe(text) from public;
grant execute on function public.push_subscribe(text, text, text, uuid[]) to anon, authenticated;
grant execute on function public.push_unsubscribe(text) to anon, authenticated;

create or replace function public.notify_delay() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if tg_op = 'UPDATE' and new.minutes = old.minutes and new.from_at is not distinct from old.from_at then
    return new;
  end if;
  perform net.http_post(
    url := 'https://agyqdeclaoqpzzucjmje.supabase.co/functions/v1/verspaetung-push',
    body := jsonb_build_object('day', new.day),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  return new;
exception when others then
  return new; -- Push-Fehler dürfen das Speichern nie verhindern
end;
$$;
drop trigger if exists on_delay_change on public.day_delay;
create trigger on_delay_change after insert or update on public.day_delay
  for each row execute function public.notify_delay();
-- Rechte für die Edge Function (service_role)
grant usage on schema public to service_role;
grant select on public.bookings, public.slots, public.day_delay, public.notify_config to service_role;
grant select, insert, update, delete on public.push_subs, public.push_log to service_role;
-- VAPID-Schlüssel (einmalig, privat!): update public.notify_config set vapid_keys = '<JSON aus generate-vapid-keys>' where id = 1;

-- ============ Laufkunden (ohne Online-Termin, vom Inhaber eingetragen) ============
alter table public.bookings add column if not exists walk_in boolean not null default false;
alter table public.bookings add column if not exists freed_slots timestamptz[]; -- für den Laufkunden gesperrte Online-Zeiten
alter table public.slots add column if not exists walk_in boolean not null default false; -- Zeit nur für einen Laufkunden angelegt
-- notify_new_booking überspringt Laufkunden (keine ntfy-Nachricht an dich selbst):
--   if new.group_pos > 1 or new.walk_in then return new; end if;

-- Sparplan (nur Inhaber): Sparquote, Sparziele und Ein-/Auszahlungen im Spartopf
create table if not exists public.savings_settings (
  id int primary key default 1 check (id = 1),
  rate int not null default 20 check (rate between 0 and 100),
  updated_at timestamptz not null default now()
);
create table if not exists public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  target numeric(10,2) not null check (target > 0),
  due date,
  pos int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists public.savings_moves (
  id uuid primary key default gen_random_uuid(),
  day date not null default current_date,
  month text check (month ~ '^\d{4}-\d{2}$'),
  amount numeric(10,2) not null check (amount <> 0),
  note text check (length(note) <= 200),
  created_at timestamptz not null default now()
);
alter table public.savings_settings enable row level security;
alter table public.savings_goals enable row level security;
alter table public.savings_moves enable row level security;
drop policy if exists "sparen inhaber" on public.savings_settings;
create policy "sparen inhaber" on public.savings_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "sparen inhaber" on public.savings_goals;
create policy "sparen inhaber" on public.savings_goals for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "sparen inhaber" on public.savings_moves;
create policy "sparen inhaber" on public.savings_moves for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.savings_settings, public.savings_goals, public.savings_moves to authenticated;
insert into public.savings_settings (id) values (1) on conflict do nothing;

-- ============ Verschieben auf jede beliebige Uhrzeit (2026-12-16) ============
-- Alle früheren Zeiten eines Termins, damit Gäste ihn auch nach mehrmaligem Verschieben wiederfinden
alter table public.bookings add column if not exists moved_slots uuid[];

create or replace function public.move_booking_at(p_booking uuid, p_at timestamptz) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_old uuid;
  v_old_at timestamptz;
  v_old_walk boolean;
  v_new uuid;
  v_new_booked boolean;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_at < now() - interval '30 minutes' then raise exception 'past'; end if;
  select b.slot_id, s.starts_at, s.walk_in into v_old, v_old_at, v_old_walk
    from bookings b join slots s on s.id = b.slot_id where b.id = p_booking for update of b;
  if not found then raise exception 'notfound'; end if;
  if v_old_at = p_at then return v_old; end if;

  select id, booked into v_new, v_new_booked from slots where starts_at = p_at for update;
  if found then
    if v_new_booked then raise exception 'taken'; end if;
    update slots set booked = true where id = v_new;
  elsif v_old_walk then
    -- Eigene Extra-Zeit: einfach mitnehmen
    v_new := v_old;
    update slots set starts_at = p_at where id = v_old;
  else
    insert into slots (starts_at, booked, walk_in) values (p_at, true, true) returning id into v_new;
  end if;

  update bookings set slot_id = v_new,
    moved_from = coalesce(moved_from, v_old_at),
    moved_from_slot = coalesce(moved_from_slot, v_old),
    moved_slots = array_append(coalesce(moved_slots, case when moved_from_slot is null then array[]::uuid[] else array[moved_from_slot] end), v_old)
  where id = p_booking;

  if v_new <> v_old then
    if v_old_walk then
      delete from slots where id = v_old;   -- krumme Extra-Zeit nicht online freigeben
    else
      update slots set booked = false where id = v_old;
    end if;
  end if;
  return v_new;
end;
$$;
revoke all on function public.move_booking_at(uuid, timestamptz) from public, anon;
grant execute on function public.move_booking_at(uuid, timestamptz) to authenticated;

-- Gäste: auch über frühere Zeiten finden
create or replace function public.moved_bookings(p_slots uuid[])
returns table (old_slot uuid, new_slot uuid, starts_at timestamptz)
language sql stable security definer set search_path = public as $$
  select o.old, b.slot_id, s.starts_at
  from bookings b join slots s on s.id = b.slot_id
  cross join lateral unnest(coalesce(b.moved_slots, array[b.moved_from_slot])) o(old)
  where o.old = any(p_slots[1:10]) and o.old <> b.slot_id;
$$;
revoke all on function public.moved_bookings(uuid[]) from public;
grant execute on function public.moved_bookings(uuid[]) to anon, authenticated;
