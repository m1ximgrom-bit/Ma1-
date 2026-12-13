// Inhaber-Bereich: Login, Zeiten anlegen und entfernen, Buchungen sehen
(function () {
  const { $, esc, pad } = U;
  if (!U.configured()) { $('setup').hidden = false; return; }
  const sb = U.client();
  let delays = {}, slots = [], stampCount = {}, bookings = [], ovDay = null, notes = {}, customers = [], stamped = new Set();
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
    $('oDate').value = $('oDate').value || U.dayKey(new Date()); load();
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
    const [s, b, st, rw, cn, cu, dl] = await Promise.all([
      sb.from('slots').select('id,starts_at,booked').gte('starts_at', from).order('starts_at'),
      sb.from('bookings').select('id,slot_id,service,name,phone,note,user_id,done,group_size,group_pos,moved_from,price,slots(starts_at)'),
      sb.from('stamps').select('user_id,booking_id'),
      sb.from('rewards').select('user_id'),
      sb.from('customer_notes').select('phone_key,note'),
      sb.rpc('admin_customers'),
      sb.from('day_delay').select('day,minutes,from_at').gte('day', U.dayKey(new Date()))
    ]);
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
    renderOverview();
    renderCustomers();
    const list = b.data.filter(x => x.slots && new Date(x.slots.starts_at) >= new Date(from))
      .sort((x, y) => x.slots.starts_at.localeCompare(y.slots.starts_at));
    $('oBookings').innerHTML = list.length ? list.map(x => {
      const d = new Date(x.slots.starts_at);
      const need = window.CONFIG.STAMPS_NEEDED, cur = x.user_id ? Math.max(0, stampCount[x.user_id] || 0) : null;
      const card = x.user_id ? `<span class="badge">Stempel ${Math.min(cur, need)}/${need}</span>` : '';
      return `<div class="bk"><div><b>${esc(U.dayLabel(U.dayKey(d), { weekday: 'short', day: 'numeric', month: 'short' }))}, ${esc(U.timeStr(d))} Uhr · ${esc(x.service)}${x.group_size > 1 ? ` · Person ${esc(x.group_pos)}/${esc(x.group_size)}` : ''}</b>${esc(x.name)}${card} · <a href="tel:${esc(x.phone.replace(/[^\d+]/g, ''))}">${esc(x.phone)}</a>${x.note ? ' · ' + esc(x.note) : ''}${x.moved_from ? `<span class="badge">verschoben, vorher ${esc(when(x.moved_from))}</span>` : ''}${noteHtml(x.phone)}</div><div class="acts">${actsHtml(x)}</div><div class="edit" hidden></div></div>`;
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
    U.show($('oMsg'), !error, error ? 'Verspätung speichern hat nicht geklappt.' : (+d.dataset.delay ? `Folgende Termine verschieben sich um ca. ${d.dataset.delay} Min. Deine Kunden sehen das auf der Website.` : 'Verspätung zurückgesetzt.'));
    load();
  }, true);

  // Schnellknöpfe im Tagesplan: 1. Fertig, 2. Stempel geben (nur mit Kundenkonto)
  function quickHtml(x) {
    if (!x.done) return `<button type="button" class="donebtn" data-done="${esc(x.id)}">✓ Fertig</button>`;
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
        `<button type="button" data-note="${esc(x.id)}">Notiz</button>`,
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
    const list = slots.filter(s => s.day === ovDay).sort((a, b) => a.at - b.at);
    $('ovAgenda').innerHTML = !ovDay ? '<p class="empty">Noch keine Zeiten angelegt.</p>'
      : `<h3>${esc(U.dayLabel(ovDay, { weekday: 'long', day: 'numeric', month: 'long' }))}</h3>` + delayBar(ovDay) + list.map(s => {
        const x = byslot[s.id], past = s.at + 45 * 60000 < Date.now();
        const dly = delays[ovDay], late = x && !x.done && dly && dly.minutes > 0 && dly.from_at && s.at >= new Date(dly.from_at).getTime() ? dly.minutes : 0;
        if (!x) return `<div class="ag free${past ? ' past' : ''}"><time>${esc(s.time)}</time><div>frei${past ? '' : ` <button type="button" class="mini" data-delslot="${esc(s.id)}">Zeit entfernen</button>`}</div></div>`;
        const sv = svcOf(x.service), end = U.timeStr(new Date(s.at + sv.min * 60000)), bart = /bart/i.test(x.service);
        return `<div class="ag${past || x.done ? ' past' : ''}"><time>${esc(s.time)}<small>bis ${esc(end)}</small>${late ? `<small class="late">→ ca. ${esc(U.timeStr(new Date(s.at + late * 60000)))}</small>` : ''}</time><div>
          <b>${esc(x.name)}</b>${x.group_size > 1 ? ` <span class="badge">Person ${esc(x.group_pos)}/${esc(x.group_size)}</span>` : ''}${x.done ? ' <span class="badge">erledigt</span>' : ''}
          <span class="sv${bart ? ' bart' : ''}">${bart ? 'Haarschnitt + Bart' : esc(x.service)} · ${esc(priceOf(x))} €${x.price != null ? ' (angepasst)' : ''}</span>
          <a href="tel:${esc(x.phone.replace(/[^\d+]/g, ''))}">${esc(x.phone)}</a>${x.note ? `<em>„${esc(x.note)}“</em>` : ''}${x.moved_from ? '<span class="badge">verschoben</span>' : ''}${noteHtml(x.phone)}
          <div class="quick">${quickHtml(x)}<button type="button" class="tgl" data-tgl>Bearbeiten</button><button type="button" class="mini del" data-cancel="${esc(x.id)}" data-slot="${esc(x.slot_id)}">Termin löschen</button></div>
          <div class="acts" hidden>${actsHtml(x)}</div><div class="edit" hidden></div></div></div>`;
      }).join('');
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

  function targetDays() {
    const d = $('oDate').value, r = $('oRepeat').value;
    const [y, m, dd] = d.split('-').map(Number);
    const step = r === 'w4' ? 7 : 1, n = r === 'w4' ? 4 : +r, out = [];
    for (let i = 0; i < n; i++) { const x = new Date(Date.UTC(y, m - 1, dd + i * step)); out.push(`${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`); }
    return out;
  }
  async function addTimes(times, days) {
    if (!$('oDate').value) return U.show($('oMsg'), false, 'Bitte wähle einen Tag.');
    const rows = [];
    for (const day of days) for (const t of times) {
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
      if (h[2]) continue;
      for (const m of String(h[1]).matchAll(/(\d\d):(\d\d)\s*[–-]\s*(\d\d):(\d\d)/g)) {
        for (let t = +m[1] * 60 + +m[2]; t + 45 <= +m[3] * 60 + +m[4]; t += 45) {
          const at = U.toInstant(day, pad(Math.floor(t / 60)) + ':' + pad(t % 60));
          if (at > now) rows.push({ starts_at: at.toISOString() });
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
      const r2 = r1.error ? r1 : await sb.from('bookings').update({ done: false }).eq('id', ud.dataset.undone);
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
    const dn = e.target.closest('[data-done]');
    if (dn) {
      dn.disabled = true;
      const { error } = await sb.from('bookings').update({ done: true }).eq('id', dn.dataset.done);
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
    const r1 = await sb.from('bookings').delete().eq('id', b.dataset.cancel);
    const r2 = r1.error ? r1 : await sb.from('slots').update({ booked: false }).eq('id', b.dataset.slot);
    if (r2.error) U.show($('oMsg'), false, 'Stornieren hat nicht geklappt.');
    load();
  }

  start();
  setInterval(() => { if (!$('ownView').hidden && !document.querySelector('.edit:not([hidden]), .ag .acts:not([hidden])')) load(); }, 60000);
})();
