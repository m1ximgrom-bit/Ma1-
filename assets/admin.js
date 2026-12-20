// Inhaber-Bereich: Login, Zeiten anlegen und entfernen, Buchungen sehen
(function () {
  const { $, esc, pad } = U;
  if (!U.configured()) { $('setup').hidden = false; return; }
  const sb = U.client();
  let showDone = false;
  let closed = new Set(), closedOk = true, delays = {}, slots = [], stampCount = {}, bookings = [], ovDay = null, notes = {}, customers = [], stamped = new Set();
  // Kundenkonto zu einer Buchung: angemeldet gebucht, sonst gleiche Telefonnummer wie im Kundenprofil
  const acctOf = x => x.user_id || ((customers || []).find(c => c.phone && pkey(c.phone) === pkey(x.phone)) || {}).user_id || '';
  // Telefonnummer als Schlüssel für Notizen: nur Ziffern, +49/0049 wie 0
  const pkey = ph => { let d = String(ph || '').replace(/\D/g, ''); if (d.startsWith('0049')) d = '0' + d.slice(4); else if (d.startsWith('49') && d.length > 10) d = '0' + d.slice(2); return d; };
  const noteHtml = ph => notes[pkey(ph)] ? `<span class="cnote">📝 ${esc(notes[pkey(ph)])}</span>` : '';
  const when = iso => { const d = new Date(iso); return U.dayLabel(U.dayKey(d), { weekday: 'short', day: 'numeric', month: 'numeric' }) + ' ' + U.timeStr(d); };

  async function start() {
    const { data: { session } } = await sb.auth.getSession();
    $('loginView').hidden = !!session;
    $('ownView').hidden = !session;
    $('logout').hidden = !session;
    if (!session) return;
    // Angemeldet, aber kein Inhaber-Konto? Dann klar sagen statt leerer Listen
    const { data: isAdmin } = await sb.rpc('is_admin');
    if (isAdmin !== true) {
      $('ownView').hidden = true; $('loginView').hidden = false;
      return U.show($('lMsg'), false, `Du bist gerade mit ${session.user.email} angemeldet. Das ist kein Inhaber-Konto. Tippe oben auf „Abmelden“ und melde dich mit deiner Inhaber-E-Mail an.`);
    }
    $('oDate').value = $('oDate').value || U.dayKey(new Date()); $('cDay').value = $('cDay').value || U.dayKey(new Date()); load();
  }

  $('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const { error } = await sb.auth.signInWithPassword({ email: $('em').value.trim(), password: $('pw').value });
    if (error) return U.show($('lMsg'), false, 'Anmeldung fehlgeschlagen. Prüfe E-Mail und Passwort.');
    start();
  });
  $('logout').addEventListener('click', async () => { await sb.auth.signOut(); start(); });

  async function load() {
    const from = U.toInstant(U.dayKey(new Date()), '00:00').toISOString();
    const [s, b, st, rw, cn, cu, dl, cl] = await Promise.all([
      sb.from('slots').select('id,starts_at,booked,walk_in').gte('starts_at', from).order('starts_at'),
      sb.from('bookings').select('id,slot_id,service,name,phone,note,user_id,done,group_size,group_pos,moved_from,price,done_at,started_at,film,film_ok,film_status,film_idea,walk_in,freed_slots,slots(starts_at)'),
      sb.from('stamps').select('user_id,booking_id'),
      sb.from('rewards').select('user_id'),
      sb.from('customer_notes').select('phone_key,note'),
      sb.rpc('admin_customers'),
      sb.from('day_delay').select('day,minutes,from_at').gte('day', U.dayKey(new Date())),
      sb.from('closed_days').select('day').gte('day', U.dayKey(new Date())).order('day')
    ]);
    closedOk = !cl.error; closed = new Set((cl.data || []).map(r => r.day));
    delays = {}; (dl.data || []).forEach(r => { delays[r.day] = r; });
    customers = cu.error ? null : cu.data || [];
    stamped = new Set((st.data || []).map(x => x.booking_id).filter(Boolean));
    notes = {}; (cn.data || []).forEach(x => { if (x.note) notes[x.phone_key] = x.note; });
    stampCount = {};
    (st.data || []).forEach(x => { stampCount[x.user_id] = (stampCount[x.user_id] || 0) + 1; });
    (rw.data || []).forEach(x => { stampCount[x.user_id] = (stampCount[x.user_id] || 0) - window.CONFIG.STAMPS_NEEDED; });
    if (s.error || b.error) return U.show($('oMsg'), false, 'Laden fehlgeschlagen. Ist deine E-Mail als Inhaber eingetragen?');
    slots = s.data.map(r => { const d = new Date(r.starts_at); return { ...r, day: U.dayKey(d), time: U.timeStr(d), at: d.getTime() }; });
    renderSlots();
    bookings = b.data;
    renderClosed();
    renderOverview();
    renderCustomers();
    renderReview();
    renderTikTok();
    renderWalkIn();
    loadSavings();
    const list = b.data.filter(x => x.slots && !x.done && new Date(x.slots.starts_at) >= new Date(from))
      .sort((x, y) => x.slots.starts_at.localeCompare(y.slots.starts_at));
    $('oBookings').innerHTML = list.length ? list.map(x => {
      const d = new Date(x.slots.starts_at);
      const need = window.CONFIG.STAMPS_NEEDED, cur = x.user_id ? Math.max(0, stampCount[x.user_id] || 0) : null;
      const card = x.user_id ? `<span class="badge">Stempel ${Math.min(cur, need)}/${need}</span>` : '';
      return `<div class="bk"><div><b>${esc(U.dayLabel(U.dayKey(d), { weekday: 'short', day: 'numeric', month: 'short' }))}, ${esc(U.timeStr(d))} Uhr · ${esc(x.service)}${x.group_size > 1 ? ` · Person ${esc(x.group_pos)}/${esc(x.group_size)}` : ''}</b>${esc(x.name)}${card} ${x.walk_in ? '<span class="badge">Laufkunde</span>' : ''}${x.phone ? ` · <a href="tel:${esc(x.phone.replace(/[^\d+]/g, ''))}">${esc(x.phone)}</a>` : ''}${x.note ? ' · ' + esc(x.note) : ''}${x.moved_from ? `<span class="badge">verschoben, vorher ${esc(when(x.moved_from))}</span>` : ''}${noteHtml(x.phone)}</div><div class="acts">${actsHtml(x)}</div><div class="edit" hidden></div></div>`;
    }).join('') : '<p class="empty">Noch keine kommenden Buchungen.</p>';
  }

  // Verspätung des Tages: verschiebt die Anzeige aller folgenden Termine (auch bei den Kunden)
  function delayBar(day) {
    const cur = (delays[day] && delays[day].minutes) || 0;
    return `<div class="delay"><span>Verspätung${cur ? ` <b>+${esc(cur)} Min.</b>` : ''}:</span>${[0, 5, 10, 15, 20, 30, 45].map(m => `<button type="button" class="chip" data-delay="${m}" data-day="${esc(day)}" aria-pressed="${m === cur}">${m ? '+' + m : 'keine'}</button>`).join('')}</div>`;
  }
  async function setDelay(day, minutes, fromAt) {
    if (!fromAt) {
      // ab dem nächsten noch offenen Termin dieses Tages
      const open = slots.filter(s => s.day === day && bookings.some(b => b.slot_id === s.id && !b.done) && s.at > Date.now() - 45 * 60000).sort((a, b) => a.at - b.at)[0];
      fromAt = open ? new Date(open.at).toISOString() : U.toInstant(day, '00:00').toISOString();
    }
    return sb.from('day_delay').upsert({ day, minutes, from_at: fromAt, updated_at: new Date().toISOString() });
  }
  $('ovAgenda').addEventListener('click', async e => {
    const d = e.target.closest('[data-delay]'); if (!d) return;
    const { error } = await setDelay(d.dataset.day, +d.dataset.delay);
    U.show($('oMsg'), !error, error ? 'Verspätung speichern hat nicht geklappt.' : (+d.dataset.delay ? `Folgende Termine verschieben sich um ca. ${d.dataset.delay} Min. Deine Kunden sehen das auf der Website und bekommen eine Push-Nachricht, wenn sie die eingeschaltet haben.` : 'Verspätung zurückgesetzt.'));
    load();
  }, true);

  // Schnellknöpfe im Tagesplan: 1. Fertig, 2. Stempel geben (nur mit Kundenkonto)
  function quickHtml(x) {
    if (!x.done && !x.started_at) return `<button type="button" class="donebtn start" data-start="${esc(x.id)}">▶ Kunde ist da – Start</button><button type="button" class="mini" data-done="${esc(x.id)}">gleich Fertig</button>`;
    if (!x.done) return `<span class="livemark">✂ Läuft seit ${esc(U.timeStr(new Date(x.started_at)))}</span><button type="button" class="donebtn" data-done="${esc(x.id)}">✓ Fertig</button><button type="button" class="mini" data-unstart="${esc(x.id)}">Start zurücknehmen</button>`;
    const acct = acctOf(x);
    if (stamped.has(x.id)) return `<span class="donemark">✓ Fertig · Stempel vergeben</span><button type="button" class="mini" data-unstamp="${esc(x.id)}">Stempel zurücknehmen</button>`;
    return '<span class="donemark">✓ Fertig</span>' + (acct ? `<button type="button" class="donebtn stamp" data-stamp="${esc(x.id)}" data-user="${esc(acct)}">✂ Stempel geben</button>` : '')
      + `<button type="button" class="mini" data-undone="${esc(x.id)}">Doch nicht fertig</button>`;
  }

  // Knöpfe einer Buchung (in „Kommende Buchungen“ und im Tagesplan)
  function actsHtml(x) {
    const need = window.CONFIG.STAMPS_NEEDED, cur = x.user_id ? Math.max(0, stampCount[x.user_id] || 0) : null;
    return [
        x.done ? '<span class="badge">erledigt</span>' : `<button type="button" data-done="${esc(x.id)}">Fertig</button>`,
        x.done && acctOf(x) && !stamped.has(x.id) ? `<button type="button" data-stamp="${esc(x.id)}" data-user="${esc(acctOf(x))}">Stempel geben</button>` : '',
        x.user_id && cur >= need ? `<button type="button" data-reward="${esc(x.user_id)}">Gratis-Schnitt einlösen</button>` : '',
        x.phone ? `<button type="button" data-note="${esc(x.id)}">Notiz</button>` : '',
        `<button type="button" data-price="${esc(x.id)}">Preis: ${esc(priceOf(x))} €</button>`,
        x.done ? '' : `<button type="button" data-move="${esc(x.id)}">Verschieben</button>`,
        x.done ? '' : `<button type="button" data-cancel="${esc(x.id)}" data-slot="${esc(x.slot_id)}">Stornieren</button>`
      ].join('');
  }

  // Überblick: Kennzahlen, Tage, Tagesplan mit Uhrzeiten
  const priceOf = x => x.price != null ? +x.price : svcOf(x.service).price;
  const svcOf = name => window.CONFIG.SERVICES.find(s => s.name === name) || { price: 0, min: 45 };
  function renderOverview() {
    const today = U.dayKey(new Date()), week = U.nextDays(7), byslot = {};
    bookings.forEach(x => { byslot[x.slot_id] = x; });
    const booked = slots.filter(s => byslot[s.id]);
    const wk = booked.filter(s => week.includes(s.day));
    const sum = wk.reduce((a, s) => a + priceOf(byslot[s.id]), 0);
    $('ovTiles').innerHTML = [
      [booked.filter(s => s.day === today).length, 'Kunden heute'],
      [wk.length, 'Kunden in 7 Tagen'],
      [sum + ' €', 'Umsatz in 7 Tagen'],
      [slots.filter(s => !s.booked && s.at > Date.now()).length, 'freie Termine']
    ].map(([n, l]) => `<div><b>${esc(n)}</b><span>${esc(l)}</span></div>`).join('');
    const days = [...new Set(slots.map(s => s.day))].sort();
    if (!days.includes(ovDay)) ovDay = days.includes(today) ? today : days.find(d => d >= today) || days[0];
    $('ovDays').innerHTML = days.map(d => {
      const all = slots.filter(s => s.day === d), n = all.filter(s => byslot[s.id]).length;
      return `<button type="button" class="chip${d === today ? ' today' : ''}" data-ov="${d}" aria-pressed="${d === ovDay}">${d === today ? 'Heute' : esc(U.dayLabel(d, { weekday: 'short', day: 'numeric', month: 'numeric' }))}<small>${n} von ${all.length} gebucht</small></button>`;
    }).join('');
    // Fertige Termine ausblenden (bleiben sichtbar, bis der Stempel vergeben ist)
    const isDone = s => { const x = byslot[s.id]; return x && x.done && !(acctOf(x) && !stamped.has(x.id)); };
    const all = slots.filter(s => s.day === ovDay).sort((a, b) => a.at - b.at);
    const nDone = all.filter(isDone).length;
    const list = showDone ? all : all.filter(s => !isDone(s));
    const doneTgl = nDone ? `<button type="button" class="mini showdone" data-showdone>${showDone ? 'Fertige ausblenden' : `✓ ${nDone} fertig – anzeigen`}</button>` : '';
    $('ovAgenda').innerHTML = !ovDay ? '<p class="empty">Noch keine Zeiten angelegt.</p>'
      : `<h3>${esc(U.dayLabel(ovDay, { weekday: 'long', day: 'numeric', month: 'long' }))}</h3>` + delayBar(ovDay) + list.map(s => {
        const x = byslot[s.id], past = s.at + 45 * 60000 < Date.now();
        const dly = delays[ovDay], late = x && !x.done && dly && dly.minutes > 0 && dly.from_at && s.at >= new Date(dly.from_at).getTime() ? dly.minutes : 0;
        if (!x) return `<div class="ag free${past ? ' past' : ''}"><time>${esc(s.time)}</time><div>frei${past ? '' : ` <button type="button" class="mini" data-delslot="${esc(s.id)}">Zeit entfernen</button>`}</div></div>`;
        const sv = svcOf(x.service), end = U.timeStr(new Date(s.at + sv.min * 60000)), bart = /bart/i.test(x.service);
        return `<div class="ag${past || x.done ? ' past' : ''}${x.started_at && !x.done ? ' live' : ''}"><time>${esc(s.time)}<small>bis ${esc(end)}</small>${late ? `<small class="late">→ ca. ${esc(U.timeStr(new Date(s.at + late * 60000)))}</small>` : ''}</time><div>
          <b>${esc(x.name)}</b>${x.group_size > 1 ? ` <span class="badge">Person ${esc(x.group_pos)}/${esc(x.group_size)}</span>` : ''}${x.walk_in ? ' <span class="badge">Laufkunde</span>' : ''}${x.done ? ' <span class="badge">erledigt</span>' : ''}
          <span class="sv${bart ? ' bart' : ''}">${bart ? 'Haarschnitt + Bart' : esc(x.service)} · ${esc(priceOf(x))} €${x.price != null ? ' (angepasst)' : ''}</span>
          ${x.phone ? `<a href="tel:${esc(x.phone.replace(/[^\d+]/g, ''))}">${esc(x.phone)}</a>` : ''}${x.note ? `<em>„${esc(x.note)}“</em>` : ''}${x.moved_from ? '<span class="badge">verschoben</span>' : ''}${noteHtml(x.phone)}
          <div class="quick">${quickHtml(x)}<button type="button" class="mini film" data-film="${esc(x.id)}" aria-pressed="${!!x.film}">🎬 ${x.film ? 'wird gefilmt' : 'Filmen'}</button><button type="button" class="tgl" data-tgl>Bearbeiten</button><button type="button" class="mini del" data-cancel="${esc(x.id)}" data-slot="${esc(x.slot_id)}">Termin löschen</button></div>
          <div class="acts" hidden>${actsHtml(x)}</div><div class="edit" hidden></div></div></div>`;
      }).join('') + doneTgl;
  }
  // Kunden mit Konto: Stempelkarte, Mitglied seit
  function renderCustomers() {
    if (customers === null) { $('cuList').innerHTML = '<p class="empty">Kundenliste konnte nicht geladen werden.</p>'; return; }
    const need = window.CONFIG.STAMPS_NEEDED, q = $('cuSearch').value.trim().toLowerCase();
    $('cuHead').textContent = `Kunden mit Konto (${customers.length})`;
    const list = customers.filter(c => !q || [c.name, c.email, c.phone].some(v => String(v || '').toLowerCase().includes(q)));
    const date = iso => new Date(iso).toLocaleDateString('de-DE', { timeZone: window.CONFIG.TIMEZONE, day: 'numeric', month: 'long', year: 'numeric' });
    $('cuList').innerHTML = !list.length ? `<p class="empty">${customers.length ? 'Niemand gefunden.' : 'Noch keine Kunden mit Konto.'}</p>` : list.map(c => {
      const cur = Math.max(0, c.stamps - c.rewards * need), shown = Math.min(cur, need);
      const dots = Array.from({ length: need }, (_, i) => `<i class="${i < shown ? 'on' : ''}"></i>`).join('') + `<i class="gift${cur >= need ? ' on' : ''}"></i>`;
      return `<div class="cu"><div class="top"><b>${esc(c.name || c.email)}</b><span class="since">Kunde seit ${esc(date(c.member_since))}</span></div>
        <div class="meta">${c.name ? esc(c.email) + ' · ' : ''}${c.phone ? `<a href="tel:${esc(String(c.phone).replace(/[^\d+]/g, ''))}">${esc(c.phone)}</a>` : 'keine Telefonnummer'}</div>
        <div class="card"><span class="dots">${dots}</span><span>${shown}/${need} Stempel${cur >= need ? ' · <b class="ready">Gratis-Schnitt fällig</b>' : ''}</span>${cur > 0 ? `<button type="button" class="mini" data-minus="${esc(c.user_id)}">− 1 Stempel</button>` : ''}</div>
        <div class="meta">${esc(c.visits)} Besuch${c.visits == 1 ? '' : 'e'} · ${esc(c.rewards)}× gratis eingelöst${c.next_booking ? ' · nächster Termin ' + esc(when(c.next_booking)) + ' Uhr' : ''}${c.last_login ? ' · zuletzt angemeldet ' + esc(date(c.last_login)) : ''}</div>
        ${noteHtml(c.phone)}</div>`;
    }).join('');
  }
  $('cuSearch').addEventListener('input', renderCustomers);
  $('cuList').addEventListener('click', e => onAct(e));

  $('ovDays').addEventListener('click', e => { const b = e.target.closest('[data-ov]'); if (!b) return; ovDay = b.dataset.ov; renderOverview(); });

  function renderSlots() {
    const d = $('oDate').value;
    const list = slots.filter(s => s.day === d);
    $('oSlots').innerHTML = list.length ? list.map(s => `<div class="slot"><b>${esc(s.time)}</b><span class="st ${s.booked ? 'b' : ''}">${s.booked ? 'gebucht' : 'frei'}</span>${s.booked ? '' : `<button type="button" data-del="${esc(s.id)}">Entfernen</button>`}</div>`).join('')
      : '<p class="empty">Für diesen Tag sind noch keine Zeiten angelegt.</p>';
  }
  $('oDate').addEventListener('change', renderSlots);

  // Tag sperren: freie Zeiten weg, nachts keine neuen; gebuchte Termine bleiben
  function renderClosed() {
    const d = $('cDay').value, btn = $('cLock');
    btn.dataset.sure = '';
    if (!closedOk) {
      $('cInfo').innerHTML = '<p class="msg err" style="display:block">Die Datenbank kennt gesperrte Tage noch nicht. Das Update muss erst im Supabase SQL Editor laufen.</p>';
      btn.disabled = true; $('cList').innerHTML = ''; return;
    }
    btn.disabled = !d;
    const list = slots.filter(s => s.day === d), nb = list.filter(s => s.booked).length, nf = list.length - nb;
    const isClosed = closed.has(d);
    btn.textContent = isClosed ? '✅ Tag wieder öffnen' : '🚫 An diesem Tag nicht schneiden';
    btn.classList.toggle('ghost', isClosed);
    $('cInfo').innerHTML = !d ? '' : isClosed
      ? `<p class="note">🚫 ${esc(U.dayLabel(d, { weekday: 'long', day: 'numeric', month: 'long' }))} ist gesperrt.${nb ? ` Es gibt noch ${nb} gebuchte${nb > 1 ? '' : 'n'} Termin${nb > 1 ? 'e' : ''}.` : ''}</p>`
      : `<p class="note">${esc(U.dayLabel(d, { weekday: 'long', day: 'numeric', month: 'long' }))}: ${nf} frei, ${nb} gebucht.</p>`
        + (nb ? `<p class="msg err" style="display:block">Achtung: ${nb} Kunde${nb > 1 ? 'n haben' : ' hat'} an diesem Tag schon gebucht. Die Termine bleiben stehen. Sag Bescheid oder verschieb sie.</p>` : '');
    const days = [...closed].sort();
    $('cList').innerHTML = days.length
      ? '<p class="step" style="margin-top:20px">Gesperrte Tage</p><div class="slots">' + days.map(x => `<div class="slot"><b>${esc(U.dayLabel(x, { weekday: 'short', day: 'numeric', month: 'numeric' }))}</b><span class="st b">zu</span><button type="button" data-open="${esc(x)}">Wieder öffnen</button></div>`).join('') + '</div>'
      : '';
  }
  async function setClosed(day, on) {
    const { data, error } = await sb.rpc('set_day_closed', { p_day: day, p_closed: on });
    const lbl = U.dayLabel(day, { weekday: 'long', day: 'numeric', month: 'long' });
    if (error) U.show($('oMsg'), false, 'Das hat nicht geklappt. Bitte versuch es nochmal.');
    else U.show($('oMsg'), true, on
      ? `${lbl} ist gesperrt. ${data.slots} freie Zeit${data.slots === 1 ? '' : 'en'} entfernt.${data.booked ? ` ${data.booked} gebuchte${data.booked > 1 ? '' : 'r'} Termin${data.booked > 1 ? 'e bleiben' : ' bleibt'} stehen.` : ''}`
      : `${lbl} ist wieder offen. ${data.slots} Zeit${data.slots === 1 ? '' : 'en'} nach Öffnungszeiten freigeschaltet.`);
    $('oMsg').scrollIntoView({ block: 'center', behavior: 'smooth' });
    load();
  }
  $('cDay').addEventListener('change', renderClosed);
  $('cLock').addEventListener('click', () => {
    const d = $('cDay').value, btn = $('cLock'); if (!d) return;
    if (closed.has(d)) return setClosed(d, false);
    const nb = slots.filter(s => s.day === d && s.booked).length;
    if (nb && btn.dataset.sure !== '1') { btn.dataset.sure = '1'; btn.textContent = `Trotzdem sperren? (${nb} gebucht)`; return; }
    setClosed(d, true);
  });
  $('cList').addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) setClosed(b.dataset.open, false); });

  function targetDays() {
    const d = $('oDate').value, r = $('oRepeat').value;
    const [y, m, dd] = d.split('-').map(Number);
    const step = r === 'w4' ? 7 : 1, n = r === 'w4' ? 4 : +r, out = [];
    for (let i = 0; i < n; i++) { const x = new Date(Date.UTC(y, m - 1, dd + i * step)); out.push(`${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`); }
    return out;
  }
  async function addTimes(times, days) {
    if (!$('oDate').value) return U.show($('oMsg'), false, 'Bitte wähle einen Tag.');
    const rows = [], open = days.filter(d => !closed.has(d));
    if (!open.length) return U.show($('oMsg'), false, 'Dieser Tag ist gesperrt. Öffne ihn oben unter „Tag sperren“ zuerst wieder.');
    for (const day of open) for (const t of times) {
      const at = U.toInstant(day, t);
      if (at > new Date()) rows.push({ starts_at: at.toISOString() });
    }
    if (!rows.length) return U.show($('oMsg'), false, 'Diese Zeiten liegen in der Vergangenheit.');
    const { data, error } = await sb.from('slots').upsert(rows, { onConflict: 'starts_at', ignoreDuplicates: true }).select('id');
    if (error) return U.show($('oMsg'), false, 'Speichern fehlgeschlagen.');
    U.show($('oMsg'), true, data.length ? `${data.length} Zeit${data.length > 1 ? 'en' : ''} hinzugefügt.` : 'Diese Zeiten gibt es schon.');
    load();
  }
  $('oAdd').addEventListener('click', () => {
    const [fh, fm] = $('oFrom').value.split(':').map(Number), [th, tm] = $('oTo').value.split(':').map(Number), st = +$('oStep').value;
    const out = [];
    for (let m = fh * 60 + fm; m + st <= th * 60 + tm; m += st) out.push(pad(Math.floor(m / 60)) + ':' + pad(m % 60));
    if (!out.length) return U.show($('oMsg'), false, 'Bitte prüfe Von und Bis.');
    addTimes(out, targetDays());
  });
  $('oAuto').addEventListener('click', async () => {
    const C = window.CONFIG, rows = [], now = new Date();
    for (const day of U.nextDays(C.BOOK_DAYS_AHEAD)) {
      const h = C.HOURS[(new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7];
      if (h[2] || closed.has(day)) continue;
      for (const m of String(h[1]).matchAll(/(\d\d):(\d\d)\s*[–-]\s*(\d\d):(\d\d)/g)) {
        for (let t = +m[1] * 60 + +m[2]; t + 45 <= +m[3] * 60 + +m[4]; t += 45) {
          const at = U.toInstant(day, pad(Math.floor(t / 60)) + ':' + pad(t % 60));
          const clash = slots.some(s => s.booked && s.at !== at.getTime() && Math.abs(s.at - at.getTime()) < 45 * 60000);
          if (at > now && !clash) rows.push({ starts_at: at.toISOString() });
        }
      }
    }
    if (!rows.length) return U.show($('oMsg'), false, 'Keine Öffnungszeiten gefunden.');
    const { data, error } = await sb.from('slots').upsert(rows, { onConflict: 'starts_at', ignoreDuplicates: true }).select('id');
    U.show($('oMsg'), !error, error ? 'Speichern fehlgeschlagen.' : `${data.length} Termine freigeschaltet.`);
    load();
  });
  $('oAddOne').addEventListener('click', () => { if ($('oOne').value) addTimes([$('oOne').value], [$('oDate').value]); });

  $('oSlots').addEventListener('click', async e => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    const { error } = await sb.from('slots').delete().eq('id', b.dataset.del).eq('booked', false);
    if (error) U.show($('oMsg'), false, 'Entfernen hat nicht geklappt.');
    load();
  });
  $('ovAgenda').addEventListener('click', e => {
    if (e.target.closest('[data-showdone]')) { showDone = !showDone; return renderOverview(); }
    const t = e.target.closest('[data-tgl]'); if (!t) return onAct(e);
    const row = t.closest('.ag'), a = row.querySelector('.acts'), open = a.hidden;
    a.hidden = !open; t.textContent = open ? 'Schließen' : 'Bearbeiten';
    if (!open) row.querySelector('.edit').hidden = true;
  });
  $('oBookings').addEventListener('click', e => onAct(e));
  async function onAct(e) {
    const ud = e.target.closest('[data-undone]');
    if (ud) {
      if (ud.dataset.sure !== '1') { ud.dataset.sure = '1'; ud.textContent = 'Wirklich zurücknehmen?'; return; }
      const r1 = await sb.from('stamps').delete().eq('booking_id', ud.dataset.undone);
      const r2 = r1.error ? r1 : await sb.from('bookings').update({ done: false, done_at: null }).eq('id', ud.dataset.undone);
      U.show($('oMsg'), !r2.error, r2.error ? 'Zurücknehmen hat nicht geklappt.' : 'Zurückgenommen.');
      return load();
    }
    const mi = e.target.closest('[data-minus]');
    if (mi) {
      if (mi.dataset.sure !== '1') { mi.dataset.sure = '1'; mi.textContent = 'Wirklich 1 Stempel weg?'; return; }
      const { data } = await sb.from('stamps').select('id,booking_id').eq('user_id', mi.dataset.minus).order('created_at', { ascending: false }).limit(1);
      if (data && data[0]) {
        await sb.from('stamps').delete().eq('id', data[0].id);
        if (data[0].booking_id) await sb.from('bookings').update({ done: false }).eq('id', data[0].booking_id);
      }
      return load();
    }
    const ds = e.target.closest('[data-delslot]');
    if (ds) {
      if (ds.dataset.sure !== '1') { ds.dataset.sure = '1'; ds.textContent = 'Wirklich entfernen?'; return; }
      const { error } = await sb.from('slots').delete().eq('id', ds.dataset.delslot).eq('booked', false);
      if (error) U.show($('oMsg'), false, 'Entfernen hat nicht geklappt.');
      return load();
    }
    const pb = e.target.closest('[data-price]');
    if (pb) {
      const x = bookings.find(y => y.id === pb.dataset.price), ed = pb.closest('.bk,.ag').querySelector('.edit');
      if (!ed.hidden && ed.dataset.kind === 'price') { ed.hidden = true; return; }
      ed.hidden = false; ed.dataset.kind = 'price';
      ed.innerHTML = `<label class="f">Preis für ${esc(x.name)} in € (normal ${esc(svcOf(x.service).price)} €)</label><input type="number" inputmode="decimal" min="0" max="999" step="0.5" value="${esc(priceOf(x))}"><button type="button" data-saveprice="${esc(x.id)}">Preis speichern</button>`;
      return;
    }
    const sp = e.target.closest('[data-saveprice]');
    if (sp) {
      const x = bookings.find(y => y.id === sp.dataset.saveprice), v = sp.parentElement.querySelector('input').value.replace(',', '.');
      const n = v === '' ? null : Math.round(+v * 100) / 100;
      if (n !== null && !(n >= 0 && n < 1000)) return U.show($('oMsg'), false, 'Bitte gib einen gültigen Preis ein.');
      const { error } = await sb.from('bookings').update({ price: n === svcOf(x.service).price ? null : n }).eq('id', x.id);
      U.show($('oMsg'), !error, error ? 'Preis speichern hat nicht geklappt.' : 'Preis gespeichert.');
      return load();
    }
    const nb = e.target.closest('[data-note]'), mv = e.target.closest('[data-move]');
    if (nb || mv) {
      const x = bookings.find(y => y.id === (nb || mv).dataset[nb ? 'note' : 'move']), ed = (nb || mv).closest('.bk,.ag').querySelector('.edit');
      if (!ed.hidden && ed.dataset.kind === (nb ? 'note' : 'move')) { ed.hidden = true; return; }
      ed.hidden = false; ed.dataset.kind = nb ? 'note' : 'move';
      if (nb) {
        ed.innerHTML = `<label class="f">Private Notiz zu ${esc(x.name)} (sieht nur du, gilt für alle Termine mit dieser Nummer)</label><textarea rows="3" maxlength="1000">${esc(notes[pkey(x.phone)] || '')}</textarea><button type="button" data-savenote="${esc(pkey(x.phone))}">Notiz speichern</button>`;
      } else {
        const free = slots.filter(s => !s.booked && s.at > Date.now()).sort((a, b) => a.at - b.at);
        ed.innerHTML = free.length ? `<label class="f">Neue Zeit für ${esc(x.name)}</label><select>${free.map(s => `<option value="${esc(s.id)}">${esc(U.dayLabel(s.day, { weekday: 'short', day: 'numeric', month: 'numeric' }))} · ${esc(s.time)} Uhr</option>`).join('')}</select><button type="button" data-savemove="${esc(x.id)}">Verschieben</button><p class="note">Ist der Kunde angemeldet oder hat auf diesem Handy gebucht, sieht er die neue Zeit auf der Website. Ruf ihn trotzdem kurz an.</p>`
          : '<p class="note">Es gibt gerade keine freien Zeiten. Lege zuerst neue Zeiten an.</p>';
      }
      return;
    }
    const sn = e.target.closest('[data-savenote]');
    if (sn) {
      const text = sn.parentElement.querySelector('textarea').value.trim();
      const { error } = text
        ? await sb.from('customer_notes').upsert({ phone_key: sn.dataset.savenote, note: text, updated_at: new Date().toISOString() })
        : await sb.from('customer_notes').delete().eq('phone_key', sn.dataset.savenote);
      U.show($('oMsg'), !error, error ? 'Notiz speichern hat nicht geklappt.' : 'Notiz gespeichert.');
      return load();
    }
    const sm = e.target.closest('[data-savemove]');
    if (sm) {
      sm.disabled = true;
      const { error } = await sb.rpc('move_booking', { p_booking: sm.dataset.savemove, p_new_slot: sm.parentElement.querySelector('select').value });
      U.show($('oMsg'), !error, error ? (/taken/.test(error.message) ? 'Diese Zeit ist inzwischen vergeben.' : 'Verschieben hat nicht geklappt.') : 'Termin verschoben.');
      return load();
    }
    const st = e.target.closest('[data-start]');
    if (st) {
      st.disabled = true;
      const { error } = await sb.from('bookings').update({ started_at: new Date().toISOString() }).eq('id', st.dataset.start);
      if (error) { U.show($('oMsg'), false, 'Start hat nicht geklappt.'); return load(); }
      // Später angefangen als geplant? Dann rechnen, wann die nächsten Kunden drankommen
      const bk = bookings.find(y => y.id === st.dataset.start), sl = bk && slots.find(s => s.id === bk.slot_id);
      let msg = 'Gestartet. Tipp auf „✓ Fertig“, wenn du fertig bist.';
      if (sl && sl.day === U.dayKey(new Date())) {
        const next = slots.filter(s => s.day === sl.day && s.at > sl.at && bookings.some(b => b.slot_id === s.id && !b.done && b.id !== bk.id)).sort((a, b) => a.at - b.at)[0];
        if (next) {
          const late = Math.max(0, Math.ceil((Date.now() + svcOf(bk.service).min * 60000 - next.at) / 300000) * 5);
          const had = (delays[sl.day] && delays[sl.day].minutes) || 0;
          if (late !== had) {
            await setDelay(sl.day, Math.min(late, 240), new Date(next.at).toISOString());
            msg = late ? `Gestartet. Der nächste Kunde kommt so ca. ${late} Min. später dran, er sieht das auf der Website.` : 'Gestartet. Du bist wieder im Plan.';
          }
        }
      }
      U.show($('oMsg'), true, msg);
      return load();
    }
    const us0 = e.target.closest('[data-unstart]');
    if (us0) {
      const { error } = await sb.from('bookings').update({ started_at: null }).eq('id', us0.dataset.unstart);
      U.show($('oMsg'), !error, error ? 'Zurücknehmen hat nicht geklappt.' : 'Start zurückgenommen.');
      return load();
    }
    const dn = e.target.closest('[data-done]');
    if (dn) {
      dn.disabled = true;
      const { error } = await sb.from('bookings').update({ done: true, done_at: new Date().toISOString() }).eq('id', dn.dataset.done);
      if (error) { U.show($('oMsg'), false, 'Das hat nicht geklappt.'); return load(); }
      // Länger gebraucht? Dann verschieben sich die nächsten Termine automatisch
      const bk = bookings.find(y => y.id === dn.dataset.done), sl = bk && slots.find(s => s.id === bk.slot_id);
      if (sl && sl.day === U.dayKey(new Date())) {
        const next = slots.filter(s => s.day === sl.day && s.at > sl.at && bookings.some(b => b.slot_id === s.id && !b.done && b.id !== bk.id)).sort((a, b) => a.at - b.at)[0];
        if (next) {
          const late = Math.max(0, Math.ceil((Date.now() - next.at) / 300000) * 5);
          const had = (delays[sl.day] && delays[sl.day].minutes) || 0;
          if (late || had) {
            await setDelay(sl.day, Math.min(late, 240), new Date(next.at).toISOString());
            U.show($('oMsg'), true, late ? `Fertig. Du bist ca. ${late} Min. hinter dem Plan. Die nächsten Termine sind verschoben, deine Kunden sehen das auf der Website.` : 'Fertig. Du bist wieder im Plan.');
          }
        }
      }
      return load();
    }
    const sg = e.target.closest('[data-stamp]');
    if (sg) {
      sg.disabled = true;
      const r1 = await sb.from('stamps').insert({ user_id: sg.dataset.user, booking_id: sg.dataset.stamp });
      // Buchung dem Konto zuordnen, damit der Kunde sie in seinem Konto sieht
      if (!r1.error) await sb.from('bookings').update({ user_id: sg.dataset.user }).eq('id', sg.dataset.stamp).is('user_id', null);
      U.show($('oMsg'), !r1.error, r1.error ? 'Stempel geben hat nicht geklappt.' : 'Stempel vergeben.');
      return load();
    }
    const us = e.target.closest('[data-unstamp]');
    if (us) {
      if (us.dataset.sure !== '1') { us.dataset.sure = '1'; us.textContent = 'Wirklich zurücknehmen?'; return; }
      const { error } = await sb.from('stamps').delete().eq('booking_id', us.dataset.unstamp);
      U.show($('oMsg'), !error, error ? 'Zurücknehmen hat nicht geklappt.' : 'Stempel zurückgenommen.');
      return load();
    }
    const rw = e.target.closest('[data-reward]');
    if (rw) {
      if (rw.dataset.sure !== '1') { rw.dataset.sure = '1'; rw.textContent = 'Wirklich einlösen?'; return; }
      const { error } = await sb.from('rewards').insert({ user_id: rw.dataset.reward });
      U.show($('oMsg'), !error, error ? 'Einlösen hat nicht geklappt.' : 'Gratis-Schnitt eingelöst. Die Stempelkarte startet neu.');
      return load();
    }
    const b = e.target.closest('[data-cancel]'); if (!b) return;
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = /löschen/.test(b.textContent) ? 'Wirklich löschen?' : 'Wirklich stornieren?'; return; }
    const bk = bookings.find(y => y.id === b.dataset.cancel), sl = slots.find(s => s.id === b.dataset.slot);
    const r1 = await sb.from('bookings').delete().eq('id', b.dataset.cancel);
    // Extra-Zeit eines Laufkunden verschwindet ganz, damit dort keine krumme Online-Zeit frei wird
    const r2 = r1.error ? r1 : sl && sl.walk_in
      ? await sb.from('slots').delete().eq('id', b.dataset.slot)
      : await sb.from('slots').update({ booked: false }).eq('id', b.dataset.slot);
    if (r2.error) U.show($('oMsg'), false, 'Stornieren hat nicht geklappt.');
    // Für den Laufkunden gesperrte Online-Zeiten wieder freigeben
    const back = ((bk && bk.freed_slots) || []).filter(t => new Date(t) > new Date()).map(t => ({ starts_at: t }));
    if (!r2.error && back.length) await sb.from('slots').upsert(back, { onConflict: 'starts_at', ignoreDuplicates: true });
    load();
  }

  // ================= Laufkunden (ohne Online-Termin) =================
  let wkSvc = window.CONFIG.SERVICES[0].name, wkState = 'live';
  const nowTime = () => { const d = new Date(Date.now() - (Date.now() % 300000)); return U.timeStr(d); };
  function wkNow() { $('wkDate').value = U.dayKey(new Date()); $('wkTime').value = nowTime(); wkCheck(); }
  function wkSvcHtml() {
    $('wkSvc').innerHTML = window.CONFIG.SERVICES.map(s => `<button type="button" class="chip" data-svc="${esc(s.name)}" aria-pressed="${s.name === wkSvc}">${esc(s.name)}<small>${esc(s.price)} € · ${esc(s.min)} Min.</small></button>`).join('');
    $('wkPrice').placeholder = svcOf(wkSvc).price + ' (normal)';
  }
  const wkAt = () => $('wkDate').value && $('wkTime').value ? U.toInstant($('wkDate').value, $('wkTime').value) : null;
  // Freie Online-Zeiten, die sich mit dem Laufkunden überschneiden
  function wkOverlap() {
    const at = wkAt(); if (!at) return [];
    const a = at.getTime(), end = a + svcOf(wkSvc).min * 60000;
    return slots.filter(s => !s.booked && s.at !== a && s.at > Date.now() && s.at < end && s.at + 45 * 60000 > a);
  }
  function wkCheck() {
    const at = wkAt(), same = at && slots.find(s => s.at === at.getTime()), ov = wkOverlap();
    let h = '';
    if (same && same.booked) h += '<p class="msg err" style="display:block">Um genau diese Uhrzeit ist schon jemand eingetragen. Nimm eine Minute später.</p>';
    else if (same) h += '<p class="note">Das ist eine freie Online-Zeit. Sie wird mit dem Laufkunden belegt.</p>';
    if (ov.length) h += `<label class="note" style="display:flex;gap:10px;align-items:flex-start;margin-top:12px"><input type="checkbox" id="wkBlock" checked style="width:22px;height:22px;flex:none"> <span>Freie Online-Zeit${ov.length > 1 ? 'en' : ''} ${ov.map(s => esc(s.time)).join(', ')} Uhr sperren, damit da niemand online bucht, während du schneidest. Löschst du den Laufkunden wieder, wird sie wieder frei.</span></label>`;
    $('wkClash').innerHTML = h;
  }
  function renderWalkIn() {
    if (!$('wkSvc').innerHTML) { wkSvcHtml(); wkNow(); } else wkCheck();
    // Vorschläge: bekannte Kunden (mit Konto und frühere Termine)
    const seen = new Map();
    (customers || []).forEach(c => { if (c.name) seen.set(c.name.trim().toLowerCase(), { name: c.name.trim(), phone: c.phone || '' }); });
    bookings.forEach(b => { const k = b.name.trim().toLowerCase(); if (!seen.has(k) || (!seen.get(k).phone && b.phone)) seen.set(k, { name: b.name.trim(), phone: b.phone || '' }); });
    $('wkPeople').innerHTML = [...seen.values()].map(p => `<option value="${esc(p.name)}">${esc(p.phone)}</option>`).join('');
    $('wkPeople')._map = seen;
    const today = U.dayKey(new Date());
    const list = bookings.filter(x => x.walk_in && x.slots && U.dayKey(new Date(x.slots.starts_at)) === today)
      .sort((a, b) => a.slots.starts_at.localeCompare(b.slots.starts_at));
    $('wkList').innerHTML = list.length ? list.map(x => `<div class="bk"><div><b>${esc(U.timeStr(new Date(x.slots.starts_at)))} Uhr · ${esc(x.service)} · ${esc(priceOf(x))} €</b>${esc(x.name)}${x.phone ? ' · ' + esc(x.phone) : ''}${x.done ? ' <span class="badge">erledigt</span>' : x.started_at ? ' <span class="badge">läuft</span>' : ''}</div><div class="acts"><button type="button" data-cancel="${esc(x.id)}" data-slot="${esc(x.slot_id)}">Löschen</button></div></div>`).join('')
      + `<p class="note">Zusammen ${list.reduce((a, x) => a + priceOf(x), 0)} € von Laufkunden heute.</p>`
      : '<p class="empty">Heute noch keine Laufkunden.</p>';
  }
  $('wkSvc').addEventListener('click', e => { const b = e.target.closest('[data-svc]'); if (!b) return; wkSvc = b.dataset.svc; wkSvcHtml(); wkCheck(); });
  $('wkState').addEventListener('click', e => {
    const b = e.target.closest('[data-st]'); if (!b) return; wkState = b.dataset.st;
    $('wkState').querySelectorAll('[data-st]').forEach(x => x.setAttribute('aria-pressed', x === b));
  });
  $('wkNow').addEventListener('click', wkNow);
  $('wkDate').addEventListener('change', wkCheck);
  $('wkTime').addEventListener('change', wkCheck);
  $('wkName').addEventListener('change', () => {
    const p = ($('wkPeople')._map || new Map()).get($('wkName').value.trim().toLowerCase());
    if (p && p.phone && !$('wkPhone').value) $('wkPhone').value = p.phone;
  });
  $('wkList').addEventListener('click', e => onAct(e));
  $('wkForm').addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('wkName').value.trim(), phone = $('wkPhone').value.trim(), at = wkAt();
    if (name.length < 2) return U.show($('oMsg'), false, 'Bitte gib einen Namen ein.');
    if (!at) return U.show($('oMsg'), false, 'Bitte wähle Tag und Uhrzeit.');
    const pv = $('wkPrice').value.replace(',', '.'), price = pv === '' ? null : Math.round(+pv * 100) / 100;
    if (price !== null && !(price >= 0 && price < 1000)) return U.show($('oMsg'), false, 'Bitte gib einen gültigen Preis ein.');
    const a = at.getTime(), now = Date.now(), sv = svcOf(wkSvc);
    const same = slots.find(s => s.at === a);
    if (same && same.booked) return U.show($('oMsg'), false, 'Um genau diese Uhrzeit ist schon jemand eingetragen. Nimm eine Minute später.');
    $('wkSave').disabled = true;
    try {
      // 1. Zeit belegen: freie Online-Zeit nehmen oder eine eigene Zeit nur für den Laufkunden anlegen
      let slotId, made = false;
      if (same) {
        const { data, error } = await sb.from('slots').update({ booked: true }).eq('id', same.id).eq('booked', false).select('id');
        if (error || !data.length) return U.show($('oMsg'), false, 'Diese Zeit wurde gerade online gebucht. Nimm eine andere Uhrzeit.');
        slotId = same.id;
      } else {
        const { data, error } = await sb.from('slots').insert({ starts_at: at.toISOString(), booked: true, walk_in: true }).select('id').single();
        if (error) return U.show($('oMsg'), false, 'Eintragen hat nicht geklappt. Lade die Seite neu und versuch es nochmal.');
        slotId = data.id; made = true;
      }
      // 2. Kunde eintragen
      const acct = phone ? ((customers || []).find(c => c.phone && pkey(c.phone) === pkey(phone)) || {}).user_id : null;
      const started = Math.min(a, now), ended = Math.min(a + sv.min * 60000, now);
      const block = $('wkBlock') && $('wkBlock').checked ? wkOverlap() : [];
      const row = {
        slot_id: slotId, service: wkSvc, name: name.slice(0, 80), phone: phone.slice(0, 40), note: $('wkNote').value.trim().slice(0, 300),
        price: price === sv.price ? null : price, walk_in: true, user_id: acct || null,
        started_at: wkState === 'wait' ? null : new Date(started).toISOString(),
        done: wkState === 'done', done_at: wkState === 'done' ? new Date(ended).toISOString() : null,
        freed_slots: block.length ? block.map(s => new Date(s.at).toISOString()) : null
      };
      const { error } = await sb.from('bookings').insert(row);
      if (error) {
        if (made) await sb.from('slots').delete().eq('id', slotId); else await sb.from('slots').update({ booked: false }).eq('id', slotId);
        return U.show($('oMsg'), false, 'Eintragen hat nicht geklappt. Versuch es nochmal.');
      }
      // 3. Überschneidende freie Online-Zeiten sperren
      if (block.length) await sb.from('slots').delete().in('id', block.map(s => s.id)).eq('booked', false);
      // 4. Sitzt er jetzt im Stuhl, rutscht evtl. der nächste Online-Kunde nach hinten
      let msg = `${name} ist eingetragen und steht in deinem Tagesplan.`;
      const day = $('wkDate').value;
      if (wkState === 'live' && day === U.dayKey(new Date())) {
        const next = slots.filter(s => s.day === day && s.at > a && bookings.some(b => b.slot_id === s.id && !b.done)).sort((x, y) => x.at - y.at)[0];
        if (next) {
          const late = Math.max(0, Math.ceil((started + sv.min * 60000 - next.at) / 300000) * 5);
          const had = (delays[day] && delays[day].minutes) || 0;
          if (late > had) {
            await setDelay(day, Math.min(late, 240), new Date(next.at).toISOString());
            msg += ` Dein nächster Online-Kunde kommt ca. ${late} Min. später dran, er sieht das auf der Website.`;
          }
        }
      }
      U.show($('oMsg'), true, msg);
      $('wkName').value = ''; $('wkPhone').value = ''; $('wkPrice').value = ''; $('wkNote').value = '';
      ovDay = day;
      await load();
      wkNow();
    } finally { $('wkSave').disabled = false; $('oMsg').scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  });

  // ================= Reiter =================
  $('tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]'); if (!b) return;
    $('tabs').querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-pressed', x === b));
    document.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== b.dataset.tab; });
    try { localStorage.setItem('78cuts_tab', b.dataset.tab); } catch (err) {}
  });
  try { const t = localStorage.getItem('78cuts_tab'); if (t) { const b = $('tabs').querySelector(`[data-tab="${t}"]`); if (b) b.click(); } } catch (err) {}

  // ================= Mein Tag =================
  let rvDay = null;
  const minsOf = ms => Math.round(ms / 60000);
  const sign = m => (m > 0 ? '+' : m < 0 ? '−' : '±') + Math.abs(m);
  function dayStats(day) {
    const list = bookings.filter(x => x.slots && U.dayKey(new Date(x.slots.starts_at)) === day)
      .map(x => ({ ...x, at: new Date(x.slots.starts_at).getTime() })).sort((a, b) => a.at - b.at);
    const done = list.filter(x => x.done);
    const timed = done.filter(x => x.done_at).map(x => ({ ...x, end: new Date(x.done_at).getTime() })).sort((a, b) => a.end - b.end);
    let prevEnd = 0;
    timed.forEach(x => {
      x.planEnd = x.at + svcOf(x.service).min * 60000;
      x.diff = minsOf(x.end - x.planEnd);
      // Dauer: ab Start-Knopf, sonst ab Terminbeginn oder dem vorherigen Fertig (was später war)
      // mit „Start“-Knopf: echter Beginn
      const start = x.started_at ? new Date(x.started_at).getTime() : Math.max(x.at, prevEnd);
      x.dur = x.end > start ? minsOf(x.end - start) : null;
      prevEnd = x.end;
    });
    const ontime = timed.filter(x => x.diff <= 5).length;
    const durs = timed.map(x => x.dur).filter(d => d && d < 180);
    const planned = durs.length ? Math.round(timed.filter(x => x.dur && x.dur < 180).reduce((a, x) => a + svcOf(x.service).min, 0) / durs.length) : null;
    return {
      list, done, timed,
      revenue: done.reduce((a, x) => a + priceOf(x), 0),
      noshow: list.filter(x => !x.done && x.at + 60 * 60000 < Date.now()).length,
      score: timed.length ? Math.round(ontime / timed.length * 100) : null,
      maxLate: timed.length ? Math.max(0, ...timed.map(x => x.diff)) : null,
      avgDur: durs.length ? Math.round(durs.reduce((a, b) => a + b, 0) / durs.length) : null,
      planned
    };
  }
  function renderReview() {
    const today = U.dayKey(new Date());
    const days = [...new Set(bookings.filter(x => x.slots).map(x => U.dayKey(new Date(x.slots.starts_at))))].filter(d => d <= today).sort().reverse().slice(0, 14);
    if (!days.includes(rvDay)) rvDay = days[0] || today;
    $('rvDays').innerHTML = days.map(d => `<button type="button" class="chip" data-rv="${d}" aria-pressed="${d === rvDay}">${d === today ? 'Heute' : esc(U.dayLabel(d, { weekday: 'short', day: 'numeric', month: 'numeric' }))}</button>`).join('') || '<p class="empty">Noch keine Tage mit Terminen.</p>';
    const s = dayStats(rvDay);
    const scoreTxt = s.score === null ? '–' : s.score + ' %';
    const tips = [];
    if (s.avgDur && s.planned && s.avgDur > s.planned + 5) tips.push(`Deine Schnitte dauern im Schnitt ${s.avgDur} Min., geplant sind ${s.planned}. Wenn das öfter so ist, stell den Abstand auf 50 oder 60 Minuten um, dann musst du nicht hetzen.`);
    if (s.avgDur && s.planned && s.avgDur < s.planned - 8) tips.push(`Du bist schneller als geplant (Ø ${s.avgDur} Min.). Wenn das so bleibt, kannst du die Abstände kürzer machen und mehr Kunden pro Tag schaffen.`);
    if (s.maxLate > 15) tips.push(`Einmal warst du ${s.maxLate} Min. hinter dem Plan. Nutz dann die Verspätungs-Knöpfe im Tagesplan, damit die Kunden Bescheid wissen.`);
    if (s.score !== null && s.score >= 80) tips.push('Stark: Du hast deine Zeiten an diesem Tag fast immer eingehalten. 💪');
    if (s.noshow) tips.push(`${s.noshow} Kunde${s.noshow > 1 ? 'n sind' : ' ist'} nicht als fertig markiert. Waren sie nicht da? Dann lösch den Termin oder tipp auf „Fertig“.`);
    if (!s.timed.length && s.done.length) tips.push('Für die Pünktlichkeit braucht die App den Zeitpunkt, an dem du auf „✓ Fertig“ tippst. Tipp den Knopf am besten direkt nach jedem Schnitt.');
    $('rvBody').innerHTML = `
      <div class="tiles">
        <div><b>${s.done.length}/${s.list.length}</b><span>Kunden fertig</span></div>
        <div><b>${s.revenue} €</b><span>Umsatz</span></div>
        <div><b>${scoreTxt}</b><span>pünktlich fertig</span></div>
        <div><b>${s.avgDur ? s.avgDur + ' Min.' : '–'}</b><span>Ø pro Schnitt${s.planned ? ` (geplant ${s.planned})` : ''}</span></div>
      </div>
      ${s.score !== null ? `<div class="meter"><i style="width:${s.score}%"></i></div>` : ''}
      ${tips.length ? `<div class="tips">${tips.map(t => `<p>💡 ${esc(t)}</p>`).join('')}</div>` : ''}
      <div class="tl">${s.list.map(x => {
        const t = s.timed.find(y => y.id === x.id);
        const st = !x.done ? '<span class="pill gray">offen</span>' : !t ? '<span class="pill">fertig</span>'
          : `<span class="pill ${t.diff <= 5 ? 'ok' : t.diff <= 15 ? 'warn' : 'bad'}">fertig ${esc(U.timeStr(new Date(t.end)))} · ${esc(sign(t.diff))} Min.</span>`;
        return `<div class="tlr"><time>${esc(U.timeStr(new Date(x.at)))}</time><span>${esc(x.name)}<small>${esc(x.service)} · ${esc(priceOf(x))} €${t && t.dur ? ` · ${esc(t.dur)} Min.` : ''}</small></span>${st}</div>`;
      }).join('') || '<p class="empty">An diesem Tag gab es keine Termine.</p>'}</div>`;
    // Woche
    const ds = [];
    for (let i = 6; i >= 0; i--) ds.push(U.dayKey(new Date(Date.now() - i * 86400000)));
    const rows = ds.map(d => ({ d, s: dayStats(d) })).filter(r => r.s.list.length);
    const maxRev = Math.max(1, ...rows.map(r => r.s.revenue));
    const sum = rows.reduce((a, r) => a + r.s.revenue, 0), cnt = rows.reduce((a, r) => a + r.s.done.length, 0);
    $('rvWeek').innerHTML = rows.length ? `<p class="note">${cnt} Kunden · ${sum} € Umsatz in den letzten 7 Tagen</p>` + rows.map(r => `<div class="wk"><span>${esc(U.dayLabel(r.d, { weekday: 'short', day: 'numeric', month: 'numeric' }))}</span><div class="bar"><i style="width:${Math.round(r.s.revenue / maxRev * 100)}%"></i></div><b>${r.s.revenue} €</b><small>${r.s.done.length} Kd.${r.s.score !== null ? ' · ' + r.s.score + ' % pünktl.' : ''}</small></div>`).join('')
      : '<p class="empty">Noch keine Daten aus den letzten 7 Tagen.</p>';
  }
  $('rvDays').addEventListener('click', e => { const b = e.target.closest('[data-rv]'); if (!b) return; rvDay = b.dataset.rv; renderReview(); });

  // ================= TikTok-Plan =================
  const IDEAS = [
    ['Vorher / Nachher', 'Kunde von vorne und der Seite vor dem Schnitt, dann nach dem Styling. Schnitt genau auf den Beat.', 'barberbeforeandafter'],
    ['Fade in 15 Sekunden', 'Zeitraffer vom ganzen Fade, Handy fest auf Höhe des Ohrs. Am Ende langsam ums Profil drehen.', 'fadehaircut'],
    ['Detail-Shot Übergang', 'Nahaufnahme vom Übergang mit dem Trimmer, gutes Licht von der Seite. Zeigt deine Präzision.', 'skinfade'],
    ['Bart in Form', 'Bart vorher, Konturen mit dem Rasiermesser, Ergebnis. Nur bei „Haarschnitt + Bart“.', 'beardlineup'],
    ['Reaktion des Kunden', 'Spiegel-Moment: Kunde sieht den fertigen Schnitt zum ersten Mal. Nur mit Einverständnis!', 'barberreaction'],
    ['POV: Barber', 'Handy am Kopf oder auf der Brust, du schneidest aus deiner Sicht.', 'povbarber'],
    ['Tool-Check', 'Deine Maschinen und Scheren auf dem Tisch, kurz erklären, wofür was ist.', 'barbertools'],
    ['Freie Termine', 'Kurzer Clip: „Diese Woche noch Termine frei, Link in Bio“ mit Blick auf die Website.', 'barbershop'],
    ['Stempelkarte', '„Jeder 10. Schnitt ist gratis“: zeig die Stempelkarte auf dem Handy.', 'barberlife'],
    ['Ein Tag als Barber', 'Mehrere kurze Clips über den Tag: Aufschließen, erster Kunde, Feierabend.', 'dayinthelifeofabarber']
  ];
  const ttGoal = () => { try { return +localStorage.getItem('78cuts_tt_goal') || 3; } catch (err) { return 3; } };
  function weekStart() { const t = U.dayKey(new Date()), wd = (new Date(t + 'T12:00:00Z').getUTCDay() + 6) % 7; return U.dayKey(new Date(Date.now() - wd * 86400000)); }
  function renderTikTok() {
    const films = bookings.filter(x => x.film && x.slots).sort((a, b) => a.slots.starts_at.localeCompare(b.slots.starts_at));
    const ws = weekStart(), posted = films.filter(x => x.film_status === 'gepostet' && U.dayKey(new Date(x.slots.starts_at)) >= ws).length, goal = ttGoal();
    const filmed = films.filter(x => x.film_status === 'gefilmt').length;
    $('ttGoal').innerHTML = `<div class="tiles"><div><b>${posted}/${goal}</b><span>Posts diese Woche</span></div><div><b>${filmed}</b><span>gefilmt, noch nicht gepostet</span></div><div><b>${films.filter(x => !x.film_status || x.film_status === 'geplant').length}</b><span>geplant zu filmen</span></div></div>
      <div class="meter"><i style="width:${Math.min(100, Math.round(posted / goal * 100))}%"></i></div>
      <div class="delay"><span>Wochenziel:</span>${[2, 3, 5, 7].map(n => `<button type="button" class="chip" data-goal="${n}" aria-pressed="${n === goal}">${n} Posts</button>`).join('')}</div>`;
    const open = films.filter(x => x.film_status !== 'gepostet' || U.dayKey(new Date(x.slots.starts_at)) >= ws);
    $('ttList').innerHTML = open.length ? open.map(x => {
      const st = x.film_status || 'geplant';
      return `<div class="tt"><div class="top"><b>${esc(x.name)}</b><span>${esc(when(x.slots.starts_at))} Uhr · ${esc(x.service)}</span></div>
        <label class="ck"><input type="checkbox" data-filmok="${esc(x.id)}" ${x.film_ok ? 'checked' : ''}><span>Kunde ist einverstanden, dass ich filme und poste</span></label>
        <select data-idea="${esc(x.id)}"><option value="">Idee wählen …</option>${IDEAS.map(([t]) => `<option ${x.film_idea === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
        ${x.film_idea ? `<p class="note">${esc((IDEAS.find(i => i[0] === x.film_idea) || ['', ''])[1])} <a href="https://www.tiktok.com/tag/${encodeURIComponent((IDEAS.find(i => i[0] === x.film_idea) || ['', '', 'barbertok'])[2])}" rel="noopener">▶ Beispiele ansehen</a></p>` : ''}
        <div class="steps">${['geplant', 'gefilmt', 'gepostet'].map(s => `<button type="button" class="chip" data-fst="${s}" data-id="${esc(x.id)}" aria-pressed="${s === st}" ${s !== 'geplant' && !x.film_ok ? 'disabled' : ''}>${s === 'geplant' ? '📝 geplant' : s === 'gefilmt' ? '🎥 gefilmt' : '✅ gepostet'}</button>`).join('')}<button type="button" class="mini" data-film="${esc(x.id)}" aria-pressed="true">Nicht filmen</button></div></div>`;
    }).join('') : '<p class="empty">Noch nichts geplant. Tipp im Tagesplan bei einem Kunden auf „🎬 Filmen“.</p>';
    // Hashtag-Seiten öffnen sich zuverlässig in der TikTok- und Instagram-App
    const tk = tag => 'https://www.tiktok.com/tag/' + encodeURIComponent(tag), ig = tag => 'https://www.instagram.com/explore/tags/' + encodeURIComponent(tag) + '/';
    $('ttIdeas').innerHTML = `<div class="ttlinks"><a href="${tk('barbertok')}" rel="noopener">#barbertok</a><a href="${tk('fade')}" rel="noopener">#fade</a><a href="${tk('bremerhaven')}" rel="noopener">#bremerhaven</a><a href="https://www.tiktok.com/@grb.maxim" rel="noopener">Mein TikTok</a></div>`
      + IDEAS.map(([t, d, q]) => `<details><summary>${esc(t)}</summary><p>${esc(d)}</p><div class="ttlinks"><a href="${tk(q)}" rel="noopener">▶ #${esc(q)} auf TikTok</a><a href="${ig(q)}" data-app="instagram://tag?name=${encodeURIComponent(q)}" rel="noopener">#${esc(q)} auf Instagram</a></div></details>`).join('');
  }
  async function patchBooking(id, fields) {
    const { error } = await sb.from('bookings').update(fields).eq('id', id);
    if (error) U.show($('oMsg'), false, 'Speichern hat nicht geklappt.');
    load();
  }
  const filmClick = e => {
    const f = e.target.closest('[data-film]'); if (!f) return;
    const x = bookings.find(y => y.id === f.dataset.film); if (!x) return;
    patchBooking(x.id, x.film ? { film: false, film_status: null } : { film: true, film_status: 'geplant' });
  };
  $('ovAgenda').addEventListener('click', filmClick);
  $('ttList').addEventListener('click', e => {
    filmClick(e);
    const s = e.target.closest('[data-fst]'); if (s && !s.disabled) patchBooking(s.dataset.id, { film_status: s.dataset.fst });
  });
  $('ttList').addEventListener('change', e => {
    const ok = e.target.closest('[data-filmok]'); if (ok) return patchBooking(ok.dataset.filmok, { film_ok: ok.checked });
    const id = e.target.closest('[data-idea]'); if (id) return patchBooking(id.dataset.idea, { film_idea: id.value || null });
  });
  $('ttGoal').addEventListener('click', e => { const g = e.target.closest('[data-goal]'); if (!g) return; try { localStorage.setItem('78cuts_tt_goal', g.dataset.goal); } catch (err) {} renderTikTok(); });

  // ================= Monatsübersicht =================
  let moMonth = null;
  const monthOf = x => U.dayKey(new Date(x.slots.starts_at)).slice(0, 7);
  const monthLabel = (m, opts) => U.dayLabel(m + '-15', opts || { month: 'long', year: 'numeric' });
  const prevMonth = m => { const [y, mo] = m.split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${pad(mo - 1)}`; };
  const euro = n => (Math.round(n * 100) / 100).toLocaleString('de-DE', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }) + ' €';
  function monthStats(m) {
    const now = Date.now();
    const list = bookings.filter(x => x.slots && monthOf(x) === m).map(x => ({ ...x, at: new Date(x.slots.starts_at).getTime() }));
    const done = list.filter(x => x.done);
    const upcoming = list.filter(x => !x.done && x.at > now - 60 * 60000);
    const days = [...new Set(done.map(x => U.dayKey(new Date(x.at))))].sort();
    const revenue = done.reduce((a, x) => a + priceOf(x), 0);
    return {
      list, done, upcoming, days, revenue,
      openValue: upcoming.reduce((a, x) => a + priceOf(x), 0),
      noshow: list.filter(x => !x.done && x.at + 60 * 60000 < now).length,
      walkIn: done.filter(x => x.walk_in).length
    };
  }
  function renderMonth() {
    const cur = U.dayKey(new Date()).slice(0, 7);
    const months = [...new Set([cur, ...bookings.filter(x => x.slots).map(monthOf)])].filter(m => m <= cur).sort().reverse().slice(0, 12);
    if (!months.includes(moMonth)) moMonth = cur;
    $('moMonths').innerHTML = months.map(m => `<button type="button" class="chip" data-mo="${m}" aria-pressed="${m === moMonth}">${m === cur ? 'Dieser Monat' : esc(monthLabel(m, { month: 'short', year: '2-digit' }))}</button>`).join('');
    const s = monthStats(moMonth), p = monthStats(prevMonth(moMonth)), isCur = moMonth === cur;
    // Laufender Monat: fair mit dem Vormonat bis zum gleichen Tag vergleichen
    const today = U.dayKey(new Date()).slice(8);
    const pRev = isCur ? p.done.filter(x => U.dayKey(new Date(x.at)).slice(8) <= today).reduce((a, x) => a + priceOf(x), 0) : p.revenue;
    const diff = pRev ? Math.round((s.revenue - pRev) / pRev * 100) : null;
    const perDay = s.days.length ? s.revenue / s.days.length : 0;
    const save = s.revenue * svRate() / 100;
    // Leistungen
    const bySvc = {};
    s.done.forEach(x => { const k = x.service || 'Sonstiges'; bySvc[k] = bySvc[k] || { n: 0, sum: 0 }; bySvc[k].n++; bySvc[k].sum += priceOf(x); });
    // Stammkunden des Monats
    const byCu = {};
    s.done.forEach(x => { const k = pkey(x.phone) || String(x.name || '').trim().toLowerCase(); if (!k) return; byCu[k] = byCu[k] || { name: x.name, n: 0, sum: 0 }; byCu[k].n++; byCu[k].sum += priceOf(x); });
    const top = Object.values(byCu).sort((a, b) => b.n - a.n || b.sum - a.sum).slice(0, 5);
    // Tage
    const dayRows = s.days.map(d => { const l = s.done.filter(x => U.dayKey(new Date(x.at)) === d); return { d, n: l.length, rev: l.reduce((a, x) => a + priceOf(x), 0) }; });
    const maxRev = Math.max(1, ...dayRows.map(r => r.rev));
    const best = dayRows.slice().sort((a, b) => b.rev - a.rev)[0];
    const tips = [];
    const pName = monthLabel(prevMonth(moMonth), { month: 'long' }) + (isCur ? ` bis zum ${+today}.` : '');
    if (diff !== null) tips.push(diff >= 0 ? `${diff} % mehr Umsatz als im ${pName} (${euro(pRev)}). 📈` : `${Math.abs(diff)} % weniger Umsatz als im ${pName} (${euro(pRev)}).`);
    if (best && dayRows.length > 1) tips.push(`Bester Tag: ${U.dayLabel(best.d, { weekday: 'long', day: 'numeric', month: 'long' })} mit ${euro(best.rev)} und ${best.n} Kunden.`);
    if (s.noshow) tips.push(`${s.noshow} Termin${s.noshow > 1 ? 'e sind' : ' ist'} nicht als fertig markiert und fehlt deshalb im Umsatz.`);
    if (s.revenue) tips.push(`Sparplan: ${svRate()} % davon sind ${euro(save)} zum Zurücklegen.`);
    $('moBody').innerHTML = `
      <div class="tiles">
        <div><b>${euro(s.revenue)}</b><span>Umsatz${isCur ? ' bisher' : ''}</span></div>
        <div><b>${s.done.length}</b><span>Kunden fertig${s.walkIn ? ` (${s.walkIn} Laufkd.)` : ''}</span></div>
        <div><b>${s.days.length}</b><span>Arbeitstage</span></div>
        <div><b>${euro(Math.round(perDay))}</b><span>Ø pro Arbeitstag</span></div>
        ${isCur ? `<div><b>${euro(s.revenue + s.openValue)}</b><span>Prognose mit ${s.upcoming.length} gebuchten Terminen</span></div>` : ''}
        <div><b>${diff === null ? '–' : (diff > 0 ? '+' : '') + diff + ' %'}</b><span>zum Vormonat</span></div>
      </div>
      ${tips.length ? `<div class="tips">${tips.map(t => `<p>💡 ${esc(t)}</p>`).join('')}</div>` : ''}
      ${Object.keys(bySvc).length ? `<p class="step" style="margin-top:8px">Leistungen</p>${Object.entries(bySvc).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `<div class="wk"><span>${esc(k)}</span><div class="bar"><i style="width:${Math.round(v.n / s.done.length * 100)}%"></i></div><b>${v.n}×</b><small>${euro(v.sum)}</small></div>`).join('')}` : ''}
      ${top.length ? `<p class="step" style="margin-top:20px">Stammkunden im Monat</p><div class="tl">${top.map((c, i) => `<div class="tlr"><time>${i + 1}.</time><span>${esc(c.name)}<small>${euro(c.sum)}</small></span><span class="pill${c.n > 1 ? ' ok' : ''}">${c.n}× da</span></div>`).join('')}</div>` : ''}
      <p class="step" style="margin-top:20px">Umsatz pro Tag</p>
      ${dayRows.length ? dayRows.map(r => `<div class="wk"><span>${esc(U.dayLabel(r.d, { weekday: 'short', day: 'numeric', month: 'numeric' }))}</span><div class="bar"><i style="width:${Math.round(r.rev / maxRev * 100)}%"></i></div><b>${euro(r.rev)}</b><small>${r.n} Kd.</small></div>`).join('') : '<p class="empty">In diesem Monat ist noch kein Kunde als fertig markiert.</p>'}`;
  }
  $('moMonths').addEventListener('click', e => { const b = e.target.closest('[data-mo]'); if (!b) return; moMonth = b.dataset.mo; renderMonth(); });

  // ================= Sparplan =================
  let sv = { rate: 20, goals: [], moves: [], ok: false };
  const svRate = () => sv.rate;
  async function loadSavings() {
    const [st, g, mv] = await Promise.all([
      sb.from('savings_settings').select('rate').eq('id', 1).maybeSingle(),
      sb.from('savings_goals').select('*').order('pos').order('created_at'),
      sb.from('savings_moves').select('*').order('day', { ascending: false }).order('created_at', { ascending: false })
    ]);
    sv = { rate: st.data ? st.data.rate : 20, goals: g.data || [], moves: mv.data || [], ok: !st.error && !g.error && !mv.error };
    renderMonth();
    renderSavings();
  }
  function renderSavings() {
    if (!sv.ok) { $('svTop').innerHTML = '<p class="empty">Der Sparplan konnte nicht geladen werden.</p>'; return; }
    const cur = U.dayKey(new Date()).slice(0, 7);
    const pot = sv.moves.reduce((a, m) => a + +m.amount, 0);
    const putFor = m => sv.moves.filter(x => x.month === m).reduce((a, x) => a + +x.amount, 0);
    // Monate mit Umsatz, die noch nicht (ganz) zurückgelegt sind: diesen und die 5 davor
    const rows = []; let m = cur;
    for (let i = 0; i < 6; i++, m = prevMonth(m)) {
      const rev = monthStats(m).revenue, soll = Math.round(rev * sv.rate) / 100, ist = putFor(m);
      if (rev || ist) rows.push({ m, rev, soll, ist, rest: Math.max(0, Math.round((soll - ist) * 100) / 100) });
    }
    // Durchschnitt der letzten 3 abgeschlossenen Monate für die Ziel-Rechnung
    const past = [1, 2, 3].map(i => { let x = cur; for (let k = 0; k < i; k++) x = prevMonth(x); return monthStats(x).revenue; }).filter(Boolean);
    const avgRev = past.length ? past.reduce((a, b) => a + b, 0) / past.length : monthStats(cur).revenue;
    const perMonth = avgRev * sv.rate / 100;
    sv.perMonth = perMonth;
    $('svTop').innerHTML = `
      <div class="tiles">
        <div><b>${euro(pot)}</b><span>im Spartopf</span></div>
        <div><b>${sv.rate} %</b><span>vom Umsatz zurücklegen</span></div>
        <div><b>≈ ${euro(Math.round(perMonth))}</b><span>pro Monat${past.length ? ` (Ø der letzten ${past.length} Mon.)` : ''}</span></div>
      </div>
      <div class="delay"><span>Sparquote:</span>${[10, 15, 20, 25, 30].map(n => `<button type="button" class="chip" data-rate="${n}" aria-pressed="${n === sv.rate}">${n} %</button>`).join('')}</div>
      <p class="step" style="margin-top:20px">Zurücklegen pro Monat</p>
      ${rows.length ? `<div class="tl">${rows.map(r => `<div class="tlr"><time>${esc(monthLabel(r.m, { month: 'short' }))}</time><span>${euro(r.soll)} von ${euro(r.rev)}<small>${r.m === cur ? 'läuft noch · ' : ''}${r.ist ? `schon ${euro(r.ist)} zurückgelegt` : 'noch nichts zurückgelegt'}</small></span>${r.rest > 0 ? `<button type="button" class="mini" data-put="${r.m}" data-amt="${r.rest}">✓ ${euro(r.rest)} zurückgelegt</button>` : `<span class="pill ok">erledigt</span>`}</div>`).join('')}</div>` : '<p class="empty">Sobald du Kunden als fertig markierst, steht hier, wie viel du zurücklegen solltest.</p>'}`;
    // Ziele: der Spartopf füllt die Ziele der Reihe nach
    let left = Math.max(0, pot);
    $('svGoals').innerHTML = sv.goals.length ? sv.goals.map((g, i) => {
      const tgt = +g.target, have = Math.min(tgt, left); left -= have;
      const pct = Math.round(have / tgt * 100), rest = tgt - have;
      let info = rest <= 0 ? '🎉 Geschafft! Das Geld für dieses Ziel ist da.' : '';
      if (rest > 0 && g.due) {
        const [y, mo] = g.due.split('-').map(Number), [cy, cm] = cur.split('-').map(Number);
        const n = (y - cy) * 12 + (mo - cm) + 1;
        if (n <= 0) info = `Der Termin ist vorbei, es fehlen noch ${euro(rest)}.`;
        else { const need = rest / n; info = `Noch ${euro(rest)} in ${n} Monat${n > 1 ? 'en' : ''}: das sind ${euro(Math.ceil(need))} pro Monat. ` + (perMonth >= need ? 'Mit deiner Sparquote schaffst du das. ✅' : perMonth > 0 ? `Mit ${sv.rate} % kommst du auf etwa ${euro(Math.round(perMonth))}, also stell die Quote höher oder den Termin später.` : ''); }
      } else if (rest > 0 && perMonth > 0) {
        const n = Math.ceil(rest / perMonth);
        info = `Noch ${euro(rest)}. Mit deiner Sparquote dauert das etwa ${n} Monat${n > 1 ? 'e' : ''}.`;
      }
      return `<div class="svg"><div class="top"><b>${esc(g.name)}</b><span>${euro(have)} / ${euro(tgt)}${g.due ? ` · bis ${esc(monthLabel(g.due.slice(0, 7), { month: 'short', year: 'numeric' }))}` : ''}</span></div>
        <div class="meter"><i style="width:${pct}%"></i></div>
        <p class="note">${esc(info)}</p>
        <div class="acts">${i > 0 ? `<button type="button" class="mini" data-gup="${esc(g.id)}">↑ Wichtiger</button>` : ''}<button type="button" class="mini del" data-gdel="${esc(g.id)}">Ziel löschen</button></div></div>`;
    }).join('') + (sv.goals.length > 1 ? '<p class="note">Der Spartopf füllt deine Ziele von oben nach unten.</p>' : '') : '<p class="empty">Noch kein Sparziel. Leg unten eins an, z. B. eine neue Maschine.</p>';
    $('svHist').innerHTML = sv.moves.length ? `<div class="tl">${sv.moves.slice(0, 20).map(x => `<div class="tlr"><time>${esc(U.dayLabel(x.day, { day: 'numeric', month: 'numeric' }))}</time><span>${+x.amount > 0 ? 'Eingezahlt' : 'Entnommen'}<small>${x.month ? 'für ' + esc(monthLabel(x.month, { month: 'long' })) : ''}${x.month && x.note ? ' · ' : ''}${esc(x.note || '')}</small></span><span class="pill ${+x.amount > 0 ? 'ok' : 'bad'}">${+x.amount > 0 ? '+' : '−'}${euro(Math.abs(+x.amount))}</span><button type="button" class="mini del" data-mdel="${esc(x.id)}" aria-label="Eintrag löschen">✕</button></div>`).join('')}</div>` : '<p class="empty">Noch keine Einzahlungen.</p>';
  }
  async function svDo(q, okText) {
    const { error } = await q;
    if (error) U.show($('oMsg'), false, 'Speichern hat nicht geklappt.');
    else if (okText) U.show($('oMsg'), true, okText);
    loadSavings();
  }
  $('svTop').addEventListener('click', e => {
    const r = e.target.closest('[data-rate]');
    if (r) { sv.rate = +r.dataset.rate; renderSavings(); renderMonth(); return svDo(sb.from('savings_settings').upsert({ id: 1, rate: sv.rate, updated_at: new Date().toISOString() })); }
    const p = e.target.closest('[data-put]');
    if (p) { p.disabled = true; svDo(sb.from('savings_moves').insert({ month: p.dataset.put, amount: +p.dataset.amt, day: U.dayKey(new Date()) }), `${euro(+p.dataset.amt)} in den Spartopf gelegt. 💰`); }
  });
  $('svGoals').addEventListener('click', async e => {
    const d = e.target.closest('[data-gdel]');
    if (d) { const g = sv.goals.find(x => x.id === d.dataset.gdel); if (g && confirm(`Sparziel „${g.name}“ löschen? Das Geld im Spartopf bleibt.`)) svDo(sb.from('savings_goals').delete().eq('id', g.id)); return; }
    const u = e.target.closest('[data-gup]');
    if (u) {
      const i = sv.goals.findIndex(x => x.id === u.dataset.gup); if (i < 1) return;
      const order = sv.goals.slice(); [order[i - 1], order[i]] = [order[i], order[i - 1]];
      await Promise.all(order.map((g, k) => sb.from('savings_goals').update({ pos: k }).eq('id', g.id)));
      loadSavings();
    }
  });
  $('svGoalForm').addEventListener('submit', e => {
    e.preventDefault();
    const due = $('svgDue').value;
    svDo(sb.from('savings_goals').insert({ name: $('svgName').value.trim(), target: +$('svgTarget').value, due: due ? due + '-01' : null, pos: sv.goals.length }), 'Sparziel angelegt.');
    e.target.reset(); e.target.closest('details').open = false;
  });
  $('svMoveForm').addEventListener('submit', e => {
    e.preventDefault();
    const dir = e.submitter && e.submitter.dataset.dir === '-1' ? -1 : 1, amt = +$('svmAmount').value;
    if (!(amt > 0)) return;
    svDo(sb.from('savings_moves').insert({ amount: dir * amt, note: $('svmNote').value.trim() || null, day: U.dayKey(new Date()) }), dir > 0 ? `${euro(amt)} eingezahlt.` : `${euro(amt)} entnommen.`);
    e.target.reset();
  });
  $('svHist').addEventListener('click', e => {
    const d = e.target.closest('[data-mdel]'); if (!d) return;
    if (confirm('Diesen Eintrag löschen?')) svDo(sb.from('savings_moves').delete().eq('id', d.dataset.mdel));
  });

  start();
  setInterval(() => { if (!$('ownView').hidden && !document.querySelector('.edit:not([hidden]), .ag .acts:not([hidden])')) load(); }, 60000);
})();
