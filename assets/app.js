// Öffentliche Website: Leistungen anzeigen, freie Zeiten laden, buchen
(function () {
  const C = window.CONFIG, { $, esc } = U;

  $('yr').textContent = new Date().getFullYear();
  $('svcList').innerHTML = C.SERVICES.map(s => `<div><h3>${esc(s.name)}</h3><b>${esc(s.price)} €</b><span>${esc(s.desc)} · ca. ${esc(s.min)} Min.</span></div>`).join('');
  $('svcSel').innerHTML = C.SERVICES.map((s, i) => `<label><input type="radio" name="svc" value="${esc(s.id)}" ${i ? '' : 'checked'}> ${esc(s.name)}<b>${esc(s.price)} €</b></label>`).join('');
  const wd = (new Date().getDay() + 6) % 7;
  $('hours').innerHTML = C.HOURS.map((h, i) => `<div class="${i === wd ? 'today' : ''}"><span>${esc(h[0])}</span><span>${esc(h[1])}</span></div>`).join('');

  const days = U.nextDays(C.BOOK_DAYS_AHEAD);
  let slots = [], selDay = null, selSlot = null;
  const service = () => C.SERVICES.find(x => x.id === document.querySelector('input[name=svc]:checked').value);

  function renderDays() {
    if (!selDay || !slots.some(s => s.day === selDay)) selDay = days.find(d => slots.some(s => s.day === d)) || days[0];
    $('days').innerHTML = days.map(d => {
      const n = slots.filter(s => s.day === d).length;
      return `<button type="button" class="chip" data-d="${d}" aria-pressed="${d === selDay}" ${n ? '' : 'disabled'}>${U.dayLabel(d, { weekday: 'short', day: 'numeric', month: 'numeric' })}<small>${n ? n + ' frei' : '–'}</small></button>`;
    }).join('');
    renderTimes();
  }
  function renderTimes() {
    const f = slots.filter(s => s.day === selDay);
    if (selSlot && !f.some(s => s.id === selSlot)) selSlot = null;
    $('times').innerHTML = !slots.length ? '<p class="empty">Gerade sind keine Termine frei. Ruf uns gern an.</p>'
      : f.map(s => `<button type="button" class="chip" data-s="${esc(s.id)}" aria-pressed="${s.id === selSlot}">${esc(s.time)}</button>`).join('');
    renderSum();
  }
  function renderSum() {
    const sl = slots.find(x => x.id === selSlot), s = service();
    $('form').hidden = !sl;
    if (sl) $('sum').textContent = `${s.name} (${s.price} €) am ${U.dayLabel(sl.day, { weekday: 'long', day: 'numeric', month: 'long' })} um ${sl.time} Uhr`;
  }

  $('days').addEventListener('click', e => { const b = e.target.closest('[data-d]'); if (!b) return; selDay = b.dataset.d; selSlot = null; renderDays(); });
  $('times').addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (!b) return; selSlot = b.dataset.s; $('msg').className = 'msg'; renderTimes(); });
  $('svcSel').addEventListener('change', renderSum);

  if (!U.configured()) { $('times').innerHTML = '<p class="empty">Online-Buchung wird gerade eingerichtet.</p>'; return; }
  const sb = U.client();

  async function load() {
    const until = U.toInstant(days[days.length - 1], '23:59');
    const { data, error } = await sb.from('slots').select('id,starts_at').eq('booked', false)
      .gt('starts_at', new Date().toISOString()).lte('starts_at', until.toISOString()).order('starts_at');
    if (error) { $('times').innerHTML = '<p class="empty">Termine konnten nicht geladen werden. Bitte ruf uns an.</p>'; return; }
    slots = data.map(r => { const d = new Date(r.starts_at); return { id: r.id, day: U.dayKey(d), time: U.timeStr(d) }; });
    renderDays();
  }

  $('form').addEventListener('submit', async e => {
    e.preventDefault();
    if ($('web').value) return; // Spam-Schutz
    const sl = slots.find(x => x.id === selSlot); if (!sl) return;
    const s = service(), btn = e.target.querySelector('button');
    btn.disabled = true;
    const { error } = await sb.rpc('book_slot', { p_slot: sl.id, p_service: s.name, p_name: $('nm').value, p_phone: $('ph').value, p_note: $('nt').value });
    btn.disabled = false;
    if (error) {
      U.show($('msg'), false, /taken/.test(error.message) ? 'Diese Uhrzeit wurde gerade vergeben. Bitte wähle eine andere.' : 'Buchen hat nicht geklappt. Bitte prüfe deine Angaben oder ruf uns an.');
    } else {
      U.show($('msg'), true, `Gebucht! ${s.name} am ${U.dayLabel(sl.day, { weekday: 'long', day: 'numeric', month: 'long' })} um ${sl.time} Uhr. Wir freuen uns auf dich.`);
      e.target.reset(); selSlot = null;
    }
    load();
  });

  load();
  setInterval(load, 60000);
})();
