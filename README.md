# 78 cuts Website

Website für den Barbershop 78 cuts mit Online-Terminbuchung.

- `index.html` ist die öffentliche Seite mit Leistungen, Preisen, Öffnungszeiten, Kontakt und Buchung.
- `admin.html` ist der Inhaber-Bereich mit Login. Dort legst du freie Zeiten an und siehst die Buchungen.
- `config.js` enthält Leistungen, Preise, Öffnungszeiten und die Supabase-Verbindung.
- `supabase/schema.sql` legt die Datenbank an.
- `impressum.html` und `datenschutz.html` sind Vorlagen und müssen vor dem Livegang ausgefüllt werden.

Kein Build-Schritt nötig: Es sind reine HTML-, CSS- und JS-Dateien. Schriftarten und die Supabase-Bibliothek liegen im Projekt, damit keine Daten an Google oder fremde CDNs gehen.

## Einrichtung

1. **Supabase-Projekt** auf supabase.com anlegen (Region: Frankfurt).
2. Im **SQL Editor** den Inhalt von `supabase/schema.sql` ausführen.
3. Unter **Authentication > Users** „Add user“ wählen, deine E-Mail und ein starkes Passwort anlegen („Auto confirm“ anhaken).
4. Im SQL Editor dich als Inhaber eintragen:
   `insert into public.admins (email) values ('deine@email.de');`
5. Unter **Authentication > Sign In / Providers** „Allow new users to sign up“ ausschalten.
6. Unter **Project Settings > API** die *Project URL* und den *anon public key* in `config.js` eintragen.
7. Auf **vercel.com** mit GitHub anmelden, „Add New > Project“, dieses Repository importieren, ohne Einstellungen „Deploy“ drücken.

## Inhalte ändern

Leistungen, Preise und Öffnungszeiten stehen oben in `config.js`. Adresse und Telefon stehen im Abschnitt `#kontakt` in `index.html`.
