# 78 cuts Website

Website für den Barbershop 78 cuts mit Online-Terminbuchung.

- `index.html` ist die öffentliche Seite mit Leistungen, Preisen, Öffnungszeiten, Kontakt und Buchung.
- `konto.html` ist das Kundenkonto mit Stempelkarte (Anmeldung per E-Mail-Link, ohne Passwort).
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
5. Unter **Authentication > Sign In / Providers** „Allow new users to sign up“ **eingeschaltet** lassen und „Email“ aktivieren, damit Kunden ein Konto für die Stempelkarte anlegen können. Den Inhaber-Bereich schützt die Tabelle `admins`, nicht die Anmeldung.
6. Unter **Project Settings > API** die *Project URL* und den *anon public key* in `config.js` eintragen.
7. Nach dem ersten Deploy unter **Authentication > URL Configuration** die Vercel-Adresse als *Site URL* eintragen und `https://DEINE-ADRESSE/konto` bei *Redirect URLs* hinzufügen.
8. Auf **vercel.com** mit GitHub anmelden, „Add New > Project“, dieses Repository importieren, ohne Einstellungen „Deploy“ drücken.

## Inhalte ändern

Leistungen, Preise und Öffnungszeiten stehen oben in `config.js`. Adresse und Telefon stehen im Abschnitt `#kontakt` in `index.html`.

## Stempelkarte

Kunden melden sich unter /konto mit ihrer E-Mail an. Buchen sie danach, gehört die Buchung zu ihrem Konto. Im Inhaber-Bereich drückst du nach dem Termin auf **Erledigt + Stempel**. Nach 9 Stempeln erscheint **Gratis-Schnitt einlösen**. Die Anzahl stellst du in `config.js` bei `STAMPS_NEEDED` ein.

Hinweis: Supabase verschickt ohne eigenen E-Mail-Dienst nur wenige Anmelde-Mails pro Stunde. Für mehr Kunden später unter *Authentication > SMTP* einen Dienst wie Brevo (kostenlos) eintragen.
