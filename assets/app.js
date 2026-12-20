// Öffentliche Website: Leistungen anzeigen, freie Zeiten laden, buchen
(function () {
  const C = window.CONFIG, { $, esc } = U;

  $('yr').textContent = new Date().getFullYear();
  $('svcList').innerHTML = C.SERVICES.map(s => `<div><h3>${esc(s.name)}</h3><b>${esc(s.price)} €</b><span>${esc(s.desc)} · ca. ${esc(s.min)} Min.</span></div>`).join('');
  $('svcSel').innerHTML = C.SERVICES.map((s, i) => `<label><input type="radio" name="svc" value="${esc(s.id)}" ${i ? '' : 'checked'}> ${esc(s.name)}<b>${esc(s.price)} €</b></label>`).join('');
  const wd = (new Date().getDay() + 6) % 7;
  $('hours').innerHTML = C.HOURS.map((h, i) => h[2] ? '' : `<div class="${i === wd ? 'today' : ''}"><span>${esc(h[0])}</span><span>${esc(h[1])}</span></div>`).join('');

  // Öffnungszeiten eines Tages als Zeitfenster: "14:00 – 17:10 · 19:45 – 23:00"
  const ranges = txt => [...String(txt).matchAll(/(\d\d:\d\d)\s*[–-]\s*(\d\d:\d\d)/g)].map(m => [m[1], m[2]]);

  // Jetzt geöffnet?
  (function () {
    const now = new Date(), t = U.timeStr(now);
    const idx = (new Date(U.dayKey(now) + 'T12:00:00Z').getUTCDay() + 6) % 7;
    const today = ranges(C.HOURS[idx][1]), el = $('openNow');
    const cur = today.find(r => t >= r[0] && t < r[1]);
    if (cur) { el.textContent = 'Jetzt geöffnet bis ' + cur[1] + ' Uhr'; return; }
    el.classList.add('closed');
    const later = today.find(r => t < r[0]);
    if (later) { el.textContent = 'Heute ab ' + later[0] + ' Uhr geöffnet'; return; }
    for (let i = 1; i <= 7; i++) {
      const j = (idx + i) % 7, r = ranges(C.HOURS[j][1])[0];
      if (r) { el.textContent = 'Gerade geschlossen · ' + (i === 1 ? 'morgen' : C.HOURS[j][0]) + ' ab ' + r[0] + ' Uhr'; break; }
    }
  })();

  // Eigene Termine: auf diesem Gerät gemerkt (Gäste) und aus dem Konto (eingeloggt)
  const MINE_KEY = '78cuts_termine';
  const mineStored = () => { try { return JSON.parse(localStorage.getItem(MINE_KEY)) || []; } catch (e) { return []; } };
  const mineSave = list => { try { localStorage.setItem(MINE_KEY, JSON.stringify(list)); } catch (e) {} };
  let mineAccount = [], mineDelays = {}, mineIds = '', pushSb = null;
  const mineAllIds = () => [...new Set([...mineAccount, ...mineStored()].filter(x => new Date(x.at).getTime() > Date.now() - 3600000).map(x => x.id))];
  // Verspätung des Barbers für diesen Termin (Minuten), sonst 0
  const lateFor = at => { const d = new Date(at), r = mineDelays[U.dayKey(d)]; return r && r.from_at && d.getTime() >= new Date(r.from_at).getTime() ? r.minutes : 0; };
  function renderMine(checked) {
    const now = Date.now();
    let list = mineStored().filter(x => new Date(x.at).getTime() > now - 3600000);
    if (checked) list = list.filter(x => checked.has(x.id));
    mineSave(list);
    const seen = new Set(), all = [...mineAccount, ...list]
      .filter(x => new Date(x.at).getTime() > now - 3600000 && !seen.has(x.id) && seen.add(x.id))
      .sort((a, b) => a.at.localeCompare(b.at));
    $('mine').hidden = !all.length;
    const ids = all.map(x => x.id).join();
    if (pushSb && window.Push && ids !== mineIds) { mineIds = ids; Push.sync(pushSb, all.map(x => x.id)); }
    $('mine').querySelector('.lbl').textContent = all.length > 1 ? 'Deine nächsten Termine' : 'Dein nächster Termin';
    $('mineList').innerHTML = all.map(x => { const d = new Date(x.at);
      return `<div class="it">${x.moved ? '<span class="mv">Verschoben auf</span> ' : ''}${esc(U.dayLabel(U.dayKey(d), { weekday: 'long', day: 'numeric', month: 'long' }))}, ${esc(U.timeStr(d))} Uhr<small>${esc(x.service)}${x.moved ? ' · vorher ' + esc(U.dayLabel(U.dayKey(new Date(x.moved)), { weekday: 'short', day: 'numeric', month: 'numeric' })) + ' ' + esc(U.timeStr(new Date(x.moved))) + ' Uhr' : ''}</small>${lateFor(x.at) ? `<span class="late">Verspätung: ca. ${esc(lateFor(x.at))} Min. später, also gegen ${esc(U.timeStr(new Date(new Date(x.at).getTime() + lateFor(x.at) * 60000)))} Uhr</span>` : ''}</div>`; }).join('');
  }
  function mineAdd(sl, s) {
    const list = mineStored().filter(x => x.id !== sl.id);
    list.push({ id: sl.id, at: U.toInstant(sl.day, sl.time).toISOString(), service: s.name });
    mineSave(list); renderMine();
  }
  renderMine();

  // Kalendereintrag (.ics) für die gebuchte Zeit
  let lastBooking = null;
  $('ics').addEventListener('click', () => {
    if (!lastBooking) return;
    const f = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const start = U.toInstant(lastBooking.day, lastBooking.time), end = new Date(start.getTime() + lastBooking.min * 60000);
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//78 cuts//Termin//DE', 'BEGIN:VEVENT', 'UID:' + Date.now() + '@78cuts', 'DTSTAMP:' + f(new Date()),
      'DTSTART:' + f(start), 'DTEND:' + f(end), 'SUMMARY:78 cuts: ' + lastBooking.name, 'LOCATION:78 cuts Barbershop', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    a.download = '78cuts-termin.ics'; a.click();
  });

  // Videos laufen nur, wenn sie zu sehen sind (und nicht bei "weniger Bewegung")
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const vids = document.querySelectorAll('.reels video, .showreel video');
  vids.forEach(v => v.addEventListener('click', () => { v.paused ? v.play().catch(() => {}) : v.pause(); }));
  if (!still && 'IntersectionObserver' in window) {
    const vio = new IntersectionObserver(es => es.forEach(e => { e.isIntersecting ? e.target.play().catch(() => {}) : e.target.pause(); }), { threshold: .4 });
    vids.forEach(v => vio.observe(v));
  }

  const days = U.nextDays(C.BOOK_DAYS_AHEAD).filter(d => !C.HOURS[(new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7][2]);
  let slots = [], selDay = null, selSlot = null, ppl = 1, closedDays = new Set();
  // Für mehrere Personen: direkt aufeinanderfolgende freie Zeiten am selben Tag (Abstand höchstens 60 Min.)
  function group(sl) {
    const day = slots.filter(x => x.day === sl.day).sort((a, b) => a.at - b.at);
    let i = day.indexOf(sl); if (i < 0) return null;
    const out = [sl];
    while (out.length < ppl) {
      const nx = day[++i], prev = out[out.length - 1];
      if (!nx || nx.at - prev.at > 3600000) return null;
      out.push(nx);
    }
    return out;
  }
  const startable = () => slots.filter(s => group(s));
  const service = () => C.SERVICES.find(x => x.id === document.querySelector('input[name=svc]:checked').value);

  function renderDays() {
    const ok = startable();
    if (!selDay || !ok.some(s => s.day === selDay)) selDay = days.find(d => ok.some(s => s.day === d)) || days[0];
    $('days').innerHTML = days.map(d => {
      const n = ok.filter(s => s.day === d).length;
      return `<button type="button" class="chip" data-d="${d}" aria-pressed="${d === selDay}" ${n ? '' : 'disabled'}>${U.dayLabel(d, { weekday: 'short', day: 'numeric', month: 'numeric' })}<small>${n ? n + ' frei' : closedDays.has(d) ? 'geschlossen' : '–'}</small></button>`;
    }).join('');
    renderTimes();
  }
  function renderTimes() {
    const f = startable().filter(s => s.day === selDay);
    if (selSlot && !f.some(s => s.id === selSlot)) selSlot = null;
    $('times').innerHTML = !slots.length ? '<p class="empty">Gerade sind keine Termine frei. Ruf uns gern an.</p>'
      : !f.length ? '<p class="empty">Für ' + ppl + ' Personen hintereinander ist an diesem Tag nichts mehr frei. Probier einen anderen Tag.</p>'
      : f.map(s => `<button type="button" class="chip" data-s="${esc(s.id)}" aria-pressed="${s.id === selSlot}">${esc(s.time)}</button>`).join('');
    renderSum();
  }
  function renderSum() {
    const sl = slots.find(x => x.id === selSlot), s = service(), g = sl && group(sl);
    $('form').hidden = !g;
    if (g) $('sum').textContent = ppl > 1
      ? `${s.name} für ${ppl} Personen (${ppl} × ${s.price} €) am ${U.dayLabel(sl.day, { weekday: 'long', day: 'numeric', month: 'long' })} um ${g.map(x => x.time).join(', ').replace(/, ([^,]*)$/, ' und $1')} Uhr`
      : `${s.name} (${s.price} €) am ${U.dayLabel(sl.day, { weekday: 'long', day: 'numeric', month: 'long' })} um ${sl.time} Uhr`;
  }

  $('days').addEventListener('click', e => { const b = e.target.closest('[data-d]'); if (!b) return; selDay = b.dataset.d; selSlot = null; renderDays(); });
  $('times').addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (!b) return; selSlot = b.dataset.s; $('msg').className = 'msg'; $('ics').hidden = true; renderTimes(); });
  $('svcSel').addEventListener('change', renderSum);
  $('ppl').addEventListener('click', e => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    ppl = +b.dataset.p;
    $('ppl').querySelectorAll('[data-p]').forEach(x => x.setAttribute('aria-pressed', x === b));
    $('pplHint').hidden = ppl === 1;
    renderDays();
  });

  function booked(sl, s, n) {
    const who = n > 1 ? ` für ${n} Personen` : '';
    U.show($('msg'), true, `Gebucht! ${s.name}${who} am ${U.dayLabel(sl.day, { weekday: 'long', day: 'numeric', month: 'long' })} ab ${sl.time} Uhr. Wir freuen uns auf ${n > 1 ? 'euch' : 'dich'}.`);
    lastBooking = { day: sl.day, time: sl.time, name: s.name + who, min: s.min + 45 * (n - 1) };
    $('ics').hidden = false;
    mineAdd(sl, { name: s.name + who });
    $('form').reset(); selSlot = null;
  }

  // Vorschau ohne Datenbank: Beispielzeiten, nichts wird gespeichert
  if (!U.configured()) {
    $('days').insertAdjacentHTML('beforebegin', '<span class="demo">Vorschau: Die Zeiten sind Beispiele, Buchungen werden noch nicht gespeichert.</span>');
    const nowT = Date.now();
    days.forEach((d, i) => {
      const idx = (new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7;
      const min = x => +x.slice(0, 2) * 60 + +x.slice(3);
      for (const [from, to] of ranges(C.HOURS[idx][1])) for (let t = min(from); t + 45 <= min(to); t += 45) {
        const time = U.pad(Math.floor(t / 60)) + ':' + U.pad(t % 60);
        if (U.toInstant(d, time).getTime() < nowT) continue;
        slots.push({ id: d + '_' + time, day: d, time, at: U.toInstant(d, time).getTime() });
      }
    });
    $('form').addEventListener('submit', e => {
      e.preventDefault();
      const sl = slots.find(x => x.id === selSlot), g = sl && group(sl); if (!g) return;
      slots = slots.filter(x => !g.includes(x));
      booked(sl, service(), g.length); renderDays();
    });
    renderDays();
    return;
  }
  const sb = U.client();
  pushSb = sb;
  if (window.Push) Push.mount($('minePush'), sb, mineAllIds);

  // Eingeloggte Kunden: Daten vorausfüllen, Buchung landet auf ihrer Stempelkarte
  sb.auth.getSession().then(async ({ data: { session } }) => {
    if (!session) return;
    $('navLogin').textContent = 'Mein Konto';
    await sb.rpc('claim_my_bookings');
    sb.from('bookings').select('slot_id,service,group_size,moved_from,slots(starts_at)').eq('user_id', session.user.id).then(({ data }) => {
      if (!data) return;
      mineAccount = data.filter(b => b.slots).map(b => ({ id: b.slot_id, at: new Date(b.slots.starts_at).toISOString(), service: b.service + (b.group_size > 1 ? ` für ${b.group_size} Personen` : ''), moved: b.moved_from }));
      renderMine();
    });
    $('stampHint').textContent = 'Angemeldet als ' + session.user.email + '. Für diesen Termin gibt es einen Stempel auf deiner Karte.';
    const { data } = await sb.from('profiles').select('name,phone').eq('user_id', session.user.id).maybeSingle();
    if (data) { if (!$('nm').value) $('nm').value = data.name || ''; if (!$('ph').value) $('ph').value = data.phone || ''; }
  });

  async function load() {
    const until = U.toInstant(days[days.length - 1], '23:59');
    const { data, error } = await sb.from('slots').select('id,starts_at').eq('booked', false)
      .gt('starts_at', new Date().toISOString()).lte('starts_at', until.toISOString()).order('starts_at');
    if (error) { $('times').innerHTML = '<p class="empty">Termine konnten nicht geladen werden. Bitte ruf uns an.</p><p class="note">' + esc(error.message || error.code || '') + '</p>'; console.error(error); return; }
    slots = data.map(r => { const d = new Date(r.starts_at); return { id: r.id, day: U.dayKey(d), time: U.timeStr(d), at: d.getTime() }; });
    renderDays();
  }
  // Vom Inhaber gesperrte Tage: in der Tagesauswahl als „geschlossen“, heute auch oben im Hinweis
  sb.from('closed_days').select('day').gte('day', U.dayKey(new Date())).then(({ data }) => {
    if (!data || !data.length) return;
    closedDays = new Set(data.map(r => r.day));
    if (closedDays.has(U.dayKey(new Date()))) { $('openNow').classList.add('closed'); $('openNow').textContent = 'Heute geschlossen'; }
    renderDays();
  });

  $('form').addEventListener('submit', async e => {
    e.preventDefault();
    if ($('web').value) return; // Spam-Schutz
    const sl = slots.find(x => x.id === selSlot), g = sl && group(sl); if (!g) return;
    const s = service(), btn = e.target.querySelector('button');
    btn.disabled = true;
    const args = { p_service: s.name, p_name: $('nm').value, p_phone: $('ph').value, p_note: $('nt').value };
    const { error } = g.length > 1
      ? await sb.rpc('book_slots', { p_slots: g.map(x => x.id), ...args })
      : await sb.rpc('book_slot', { p_slot: sl.id, ...args });
    btn.disabled = false;
    if (error) {
      U.show($('msg'), false, /taken/.test(error.message) ? 'Diese Uhrzeit wurde gerade vergeben. Bitte wähle eine andere.' : 'Buchen hat nicht geklappt. Bitte prüfe deine Angaben oder ruf uns an.');
    } else {
      booked(sl, s, g.length);
    }
    load();
  });

  // Aktuelle Verspätung des Barbers laden
  const loadDelays = () => sb.from('day_delay').select('day,minutes,from_at').gt('minutes', 0).gte('day', U.dayKey(new Date())).then(({ data }) => {
    mineDelays = {}; (data || []).forEach(r => { mineDelays[r.day] = r; }); renderMine();
    // Hinweis für alle Besucher auf der Startseite: heutige Verspätung
    const t = mineDelays[U.dayKey(new Date())], el = $('delayNow');
    el.hidden = !t;
    if (t) el.textContent = `Heute ca. ${t.minutes} Min. Verspätung` + (t.from_at && new Date(t.from_at).getTime() > Date.now() ? ` ab ${U.timeStr(new Date(t.from_at))} Uhr` : '') + '. Termine starten etwas später.';
  });
  loadDelays();
  setInterval(loadDelays, 60000);

  // Gemerkte Termine prüfen: vom Inhaber abgesagte (wieder freie) Zeiten verschwinden
  (async () => {
    let stored = mineStored();
    if (!stored.length) return;
    // Vom Inhaber verschoben? Dann neue Zeit übernehmen
    const mv = await sb.rpc('moved_bookings', { p_slots: stored.map(x => x.id) });
    if (!mv.error && mv.data && mv.data.length) {
      stored = stored.map(x => { const m = mv.data.find(r => r.old_slot === x.id); return m ? { ...x, id: m.new_slot, moved: x.at, at: new Date(m.starts_at).toISOString() } : x; });
      mineSave(stored);
    }
    const ids = stored.map(x => x.id);
    const { data, error } = await sb.from('slots').select('id').in('id', ids).eq('booked', true);
    if (!error && data) renderMine(new Set(data.map(r => r.id)));
  })();

  load();
  setInterval(load, 60000);
})();
