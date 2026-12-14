// Gemeinsame Helfer für Website und Inhaber-Bereich
(function () {
  const C = window.CONFIG;
  const TZ = C.TIMEZONE;
  const pad = n => String(n).padStart(2, '0');

  const partsIn = d => {
    const o = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).forEach(p => { o[p.type] = p.value; });
    return o;
  };

  // Social-Links: auf dem Handy zuerst die App öffnen, sonst die Webseite
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[data-app]');
    if (!a || !/iPhone|iPad|iPod|Android/i.test(navigator.userAgent)) return;
    e.preventDefault();
    const web = a.href;
    let left = false;
    const onHide = () => { left = true; };
    document.addEventListener('visibilitychange', onHide, { once: true });
    location.href = a.dataset.app;
    setTimeout(() => { document.removeEventListener('visibilitychange', onHide); if (!left && !document.hidden) location.href = web; }, 1500);
  });

  window.U = {
    pad,
    $: id => document.getElementById(id),
    esc: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    // "YYYY-MM-DD" eines Zeitpunkts in der Zeitzone des Ladens
    dayKey: d => { const p = partsIn(d); return `${p.year}-${p.month}-${p.day}`; },
    // "HH:MM" in der Zeitzone des Ladens
    timeStr: d => { const p = partsIn(d); return `${p.hour}:${p.minute}`; },
    // Datum + Uhrzeit (Ortszeit des Ladens) -> Date
    toInstant(day, time) {
      const [y, m, d] = day.split('-').map(Number), [h, mi] = time.split(':').map(Number);
      const guess = Date.UTC(y, m - 1, d, h, mi);
      const p = partsIn(new Date(guess));
      const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
      const off = shown - guess;
      let t = guess - off;
      const p2 = partsIn(new Date(t));
      const off2 = Date.UTC(+p2.year, +p2.month - 1, +p2.day, +p2.hour, +p2.minute) - t;
      if (off2 !== off) t = guess - off2;
      return new Date(t);
    },
    // Tage ab heute (Ortszeit des Ladens)
    nextDays(n) {
      const today = this.dayKey(new Date());
      const [y, m, d] = today.split('-').map(Number);
      const out = [];
      for (let i = 0; i < n; i++) { const x = new Date(Date.UTC(y, m - 1, d + i)); out.push(`${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`); }
      return out;
    },
    dayLabel(key, opts) {
      const [y, m, d] = key.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('de-DE', { timeZone: 'UTC', ...opts });
    },
    show(el, ok, text) { el.className = 'msg ' + (ok ? 'ok' : 'err'); el.textContent = text; },
    configured: () => !/HIER_/.test(C.SUPABASE_URL + C.SUPABASE_ANON_KEY),
    client: () => window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY)
  };
})();
