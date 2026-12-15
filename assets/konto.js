// Kundenkonto: Anmeldung mit E-Mail + Passwort, Stempelkarte, eigene Termine
(function () {
  const C = window.CONFIG, { $, esc } = U;
  const need = C.STAMPS_NEEDED;
  $('rewardTxt').textContent = C.REWARD;

  function renderCard(total, redeemed) {
    const cur = Math.max(0, total - redeemed * need);
    const ready = cur >= need;
    const shown = Math.min(cur, need);
    let html = '';
    for (let i = 1; i <= need; i++) html += `<span class="st${i <= shown ? ' on' : ''}" aria-label="Stempel ${i}${i <= shown ? ' gesammelt' : ''}">${i <= shown ? '✂' : i}</span>`;
    html += `<span class="st gift${ready ? ' on' : ''}">Gratis</span>`;
    $('stamps').innerHTML = html;
    $('scCount').textContent = `${shown} von ${need} Stempeln`;
    $('scFoot').textContent = ready ? `Glückwunsch! Dein ${C.REWARD.replace(/ gratis$/, '')} ist gratis. Sag einfach beim nächsten Besuch Bescheid.`
      : `Noch ${need - shown} Besuch${need - shown === 1 ? '' : 'e'} bis zum ${C.REWARD}.`;
  }

  // Vorschau ohne Datenbank
  if (!U.configured()) {
    $('cardView').hidden = false;
    $('cardView').querySelector('.wrap').insertAdjacentHTML('afterbegin', '<span class="demo">Vorschau: So sieht die Stempelkarte für eingeloggte Kunden aus.</span>');
    renderCard(6, 0);
    $('who').textContent = 'Angemeldet als max@beispiel.de';
    $('myB').innerHTML = '<p class="empty">Keine kommenden Termine.</p>';
    return;
  }

  const sb = U.client();
  let myIds = [], pushOn = false;

  async function start() {
    const { data: { session } } = await sb.auth.getSession();
    if (!$('newPwForm').hidden) return; // gerade neues Passwort setzen
    $('loginView').hidden = !!session;
    $('cardView').hidden = !session;
    $('logout').hidden = !session;
    if (session) load(session.user);
  }

  $('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const mode = (e.submitter && e.submitter.dataset.mode) || 'in';
    const email = $('em').value.trim(), password = $('pw').value;
    const btns = e.target.querySelectorAll('button'); btns.forEach(b => { b.disabled = true; });
    let msg = null, ok = false;
    if (mode === 'up') {
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) msg = /registered|exists/i.test(error.message) ? 'Mit dieser E-Mail gibt es schon ein Konto. Tippe auf „Anmelden“.' : /password/i.test(error.message) ? 'Das Passwort braucht mindestens 6 Zeichen.' : 'Konto erstellen hat nicht geklappt. Bitte prüfe deine E-Mail-Adresse.';
      else if (!data.session) msg = (data.user && data.user.identities && !data.user.identities.length) ? 'Mit dieser E-Mail gibt es schon ein Konto. Tippe auf „Anmelden“.' : 'Fast geschafft: Bitte bestätige noch den Link in deinem E-Mail-Postfach.';
      else ok = true;
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) msg = /confirm/i.test(error.message) ? 'Bitte bestätige zuerst den Link in deinem E-Mail-Postfach.' : 'E-Mail oder Passwort stimmt nicht. Noch kein Konto? Tippe auf „Neues Konto erstellen“.';
      else ok = true;
    }
    btns.forEach(b => { b.disabled = false; });
    if (msg) U.show($('lMsg'), false, msg);
    if (ok) start();
  });
  $('forgot').addEventListener('click', async e => {
    e.preventDefault();
    const email = $('em').value.trim();
    if (!email) return U.show($('lMsg'), false, 'Gib zuerst oben deine E-Mail ein und tippe dann noch mal auf „Passwort vergessen?“.');
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    U.show($('lMsg'), !error, error ? 'Gerade können keine E-Mails verschickt werden. Bitte versuch es später noch mal oder melde dich beim Barber.' : 'Wir haben dir einen Link geschickt. Damit kannst du ein neues Passwort setzen.');
  });
  $('newPwForm').addEventListener('submit', async e => {
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ password: $('npw').value });
    U.show($('npMsg'), !error, error ? 'Speichern hat nicht geklappt.' : 'Neues Passwort gespeichert.');
    if (!error) setTimeout(() => { $('newPwForm').hidden = true; start(); }, 1200);
  });
  $('logout').addEventListener('click', async () => { await sb.auth.signOut(); start(); });
  sb.auth.onAuthStateChange((ev) => {
    if (ev === 'PASSWORD_RECOVERY') { $('loginView').hidden = false; $('loginForm').hidden = true; $('newPwForm').hidden = false; $('cardView').hidden = true; return; }
    if (ev === 'SIGNED_IN' && $('newPwForm').hidden) start();
  });

  async function load(user) {
    $('who').textContent = 'Angemeldet als ' + user.email;
    await sb.rpc('claim_my_bookings'); // ohne Konto gebuchte Termine (gleiche Telefonnummer) übernehmen
    const [st, rw, pr, bk, dly] = await Promise.all([
      sb.from('stamps').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      sb.from('rewards').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      sb.from('profiles').select('name,phone').eq('user_id', user.id).maybeSingle(),
      sb.from('bookings').select('id,slot_id,service,moved_from,group_size,slots(starts_at)').eq('user_id', user.id),
      sb.from('day_delay').select('day,minutes,from_at').gt('minutes', 0).gte('day', U.dayKey(new Date()))
    ]);
    const dl = {}; (dly.data || []).forEach(r => { dl[r.day] = r; });
    const late = iso => { const d = new Date(iso), r = dl[U.dayKey(d)]; return r && r.from_at && d.getTime() >= new Date(r.from_at).getTime() ? r.minutes : 0; };
    renderCard(st.count || 0, rw.count || 0);
    if (pr.data) { $('pn').value = pr.data.name || ''; $('pp').value = pr.data.phone || ''; }
    const now = new Date();
    const up = (bk.data || []).filter(b => b.slots && new Date(b.slots.starts_at) > now).sort((a, b) => a.slots.starts_at.localeCompare(b.slots.starts_at));
    $('myB').innerHTML = up.length ? up.map(b => { const d = new Date(b.slots.starts_at); return `<div class="bk"><div><b>${esc(U.dayLabel(U.dayKey(d), { weekday: 'long', day: 'numeric', month: 'long' }))}, ${esc(U.timeStr(d))} Uhr</b>${esc(b.service)}${late(b.slots.starts_at) ? `<span class="badge late">Verspätung: ca. ${esc(late(b.slots.starts_at))} Min. später, gegen ${esc(U.timeStr(new Date(d.getTime() + late(b.slots.starts_at) * 60000)))} Uhr</span>` : ''}${b.group_size > 1 ? ' für ' + esc(b.group_size) + ' Personen' : ''}${b.moved_from ? `<span class="badge">Vom Barber verschoben, vorher ${esc(U.dayLabel(U.dayKey(new Date(b.moved_from)), { weekday: 'short', day: 'numeric', month: 'numeric' }))} ${esc(U.timeStr(new Date(b.moved_from)))} Uhr</span>` : ''}</div><button type="button" data-cancel="${esc(b.id)}">Stornieren</button></div>`; }).join('')
      : '<p class="empty">Keine kommenden Termine.</p>';
    myIds = up.map(b => b.slot_id);
    if (window.Push) { if (!pushOn) { pushOn = true; Push.mount($('myPush'), sb, () => myIds); } else Push.sync(sb, myIds); }
  }

  // Eigenen Termin stornieren (zweimal tippen); der Barber bekommt eine Nachricht
  $('myB').addEventListener('click', async e => {
    const b = e.target.closest('[data-cancel]'); if (!b) return;
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Wirklich stornieren?'; return; }
    b.disabled = true;
    const { error } = await sb.rpc('cancel_my_booking', { p_booking: b.dataset.cancel });
    const { data: { user } } = await sb.auth.getUser();
    if (user) await load(user);
    U.show($('cMsg'), !error, error ? (/past/.test(error.message) ? 'Dieser Termin hat schon angefangen und kann nicht mehr storniert werden. Bitte ruf an.' : 'Stornieren hat nicht geklappt. Bitte ruf an.') : 'Dein Termin ist storniert. Der Barber wurde benachrichtigt.');
  });

  $('saveP').addEventListener('click', async () => {
    const { data: { user } } = await sb.auth.getUser(); if (!user) return;
    const { error } = await sb.from('profiles').upsert({ user_id: user.id, name: $('pn').value.trim(), phone: $('pp').value.trim() });
    if (error) return U.show($('pMsg'), false, 'Speichern fehlgeschlagen.');
    const { data: n } = await sb.rpc('claim_my_bookings');
    await load(user);
    U.show($('pMsg'), true, n > 0 ? `Gespeichert. ${n} Termin${n > 1 ? 'e' : ''}, die du ohne Konto gebucht hast, ${n > 1 ? 'sind' : 'ist'} jetzt in deinem Konto.` : 'Gespeichert. Beim Buchen wird das jetzt automatisch ausgefüllt.');
  });

  start();
})();
