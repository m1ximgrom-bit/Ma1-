// Kundenkonto: Anmeldung per E-Mail-Link, Stempelkarte, eigene Termine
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

  async function start() {
    const { data: { session } } = await sb.auth.getSession();
    $('loginView').hidden = !!session;
    $('cardView').hidden = !session;
    $('logout').hidden = !session;
    if (session) load(session.user);
  }

  $('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true;
    const { error } = await sb.auth.signInWithOtp({ email: $('em').value.trim(), options: { emailRedirectTo: location.origin + location.pathname } });
    btn.disabled = false;
    U.show($('lMsg'), !error, error ? 'Das hat nicht geklappt. Bitte versuch es in ein paar Minuten noch einmal.' : 'Check dein E-Mail-Postfach und tippe auf den Link.');
  });
  $('logout').addEventListener('click', async () => { await sb.auth.signOut(); start(); });
  sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_IN') start(); });

  async function load(user) {
    $('who').textContent = 'Angemeldet als ' + user.email;
    const [st, rw, pr, bk] = await Promise.all([
      sb.from('stamps').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      sb.from('rewards').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      sb.from('profiles').select('name,phone').eq('user_id', user.id).maybeSingle(),
      sb.from('bookings').select('id,service,moved_from,group_size,slots(starts_at)').eq('user_id', user.id)
    ]);
    renderCard(st.count || 0, rw.count || 0);
    if (pr.data) { $('pn').value = pr.data.name || ''; $('pp').value = pr.data.phone || ''; }
    const now = new Date();
    const up = (bk.data || []).filter(b => b.slots && new Date(b.slots.starts_at) > now).sort((a, b) => a.slots.starts_at.localeCompare(b.slots.starts_at));
    $('myB').innerHTML = up.length ? up.map(b => { const d = new Date(b.slots.starts_at); return `<div class="bk"><div><b>${esc(U.dayLabel(U.dayKey(d), { weekday: 'long', day: 'numeric', month: 'long' }))}, ${esc(U.timeStr(d))} Uhr</b>${esc(b.service)}${b.group_size > 1 ? ' für ' + esc(b.group_size) + ' Personen' : ''}${b.moved_from ? `<span class="badge">Vom Barber verschoben, vorher ${esc(U.dayLabel(U.dayKey(new Date(b.moved_from)), { weekday: 'short', day: 'numeric', month: 'numeric' }))} ${esc(U.timeStr(new Date(b.moved_from)))} Uhr</span>` : ''}</div><button type="button" data-cancel="${esc(b.id)}">Stornieren</button></div>`; }).join('')
      : '<p class="empty">Keine kommenden Termine.</p>';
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
    U.show($('pMsg'), !error, error ? 'Speichern fehlgeschlagen.' : 'Gespeichert. Beim Buchen wird das jetzt automatisch ausgefüllt.');
  });

  start();
})();
