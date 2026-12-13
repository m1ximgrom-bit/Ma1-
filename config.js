// Einstellungen für die 78 cuts Website.
// Diese Werte sind öffentlich (Website-Schlüssel). Den service_role-Key NIE hier eintragen.
window.CONFIG = {
  SUPABASE_URL: 'https://agyqdeclaoqpzzucjmje.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_Sf8LpeT2xn_2kcvwgQYmuA_mQdHPpMf',
  TIMEZONE: 'Europe/Berlin',
  BOOK_DAYS_AHEAD: 15, // heute + 2 Wochen

  // Stempelkarte: nach 9 bezahlten Schnitten ist der 10. gratis
  STAMPS_NEEDED: 9,
  REWARD: '10. Haarschnitt gratis',

  // Leistungen und Preise
  SERVICES: [
    { id: 'cut',   name: 'Haarschnitt',        price: 10, min: 40, desc: 'Schnitt nach Wunsch, inklusive Styling' },
    { id: 'combo', name: 'Haarschnitt + Bart', price: 12, min: 50, desc: 'Haarschnitt plus Bart in Form gebracht' }
  ],

  // Öffnungszeiten (Montag zuerst)
  HOURS: [
    ['Montag', 'Geschlossen'], ['Dienstag', '16:00 – 22:00'], ['Mittwoch', '14:00 – 17:10 · 19:45 – 23:00'],
    ['Donnerstag', 'Geschlossen'], ['Freitag', 'Geschlossen'], ['Samstag', 'Geschlossen'],
    ['Sonntag', 'Geschlossen', 'ausblenden']
  ]
};
