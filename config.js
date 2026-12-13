// Einstellungen für die 78 cuts Website.
// Diese Werte sind öffentlich (Website-Schlüssel). Den service_role-Key NIE hier eintragen.
window.CONFIG = {
  SUPABASE_URL: 'HIER_PROJECT_URL_EINTRAGEN',
  SUPABASE_ANON_KEY: 'HIER_ANON_KEY_EINTRAGEN',
  TIMEZONE: 'Europe/Berlin',
  BOOK_DAYS_AHEAD: 21,

  // Platzhalter: durch echte Leistungen und Preise ersetzen
  SERVICES: [
    { id: 'cut',   name: 'Haarschnitt',        price: 25, min: 30, desc: 'Waschen, Schneiden, Styling' },
    { id: 'fade',  name: 'Skin Fade',          price: 28, min: 40, desc: 'Übergang bis auf die Haut, sauber ausrasiert' },
    { id: 'beard', name: 'Bart trimmen',       price: 15, min: 20, desc: 'Form, Konturen mit Rasiermesser' },
    { id: 'combo', name: 'Haarschnitt + Bart', price: 38, min: 50, desc: 'Das Komplettpaket' },
    { id: 'shave', name: 'Nassrasur',          price: 20, min: 30, desc: 'Heißes Tuch, klassische Rasur' },
    { id: 'kids',  name: 'Kinderhaarschnitt',  price: 18, min: 25, desc: 'Bis 12 Jahre' }
  ],

  // Platzhalter: Montag zuerst
  HOURS: [
    ['Montag', 'Geschlossen'], ['Dienstag', '10:00 – 19:00'], ['Mittwoch', '10:00 – 19:00'],
    ['Donnerstag', '10:00 – 20:00'], ['Freitag', '10:00 – 20:00'], ['Samstag', '09:00 – 16:00'],
    ['Sonntag', 'Geschlossen']
  ]
};
