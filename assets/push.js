// Push-Nachrichten für Kunden (z. B. bei Verspätung). Nutzung: Push.mount(element, sb, () => [Termin-IDs])
(function () {
  const C = window.CONFIG;
  const ok = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!C.VAPID_PUBLIC_KEY;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const key = () => { const s = C.VAPID_PUBLIC_KEY.replace(/-/g, '+').replace(/_/g, '/'); const b = atob(s + '='.repeat((4 - s.length % 4) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); };
  let reg = null;
  const getReg = async () => reg || (reg = await navigator.serviceWorker.register('/sw.js'));
  const current = async () => { if (!ok) return null; const r = await navigator.serviceWorker.getRegistration('/'); return r ? r.pushManager.getSubscription() : null; };

  async function save(sb, sub, ids) {
    const j = sub.toJSON();
    return sb.rpc('push_subscribe', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_slots: ids.slice(0, 30) });
  }

  window.Push = {
    // Bestehendes Abo mit den aktuellen Terminen abgleichen (ohne Nachfrage)
    async sync(sb, ids) {
      try { const sub = await current(); if (sub && Notification.permission === 'granted') await save(sb, sub, ids); } catch (e) {}
    },
    async mount(el, sb, getIds) {
      if (!el) return;
      const draw = async () => {
        if (!ok) { el.innerHTML = ''; return; }
        if (ios && !standalone) {
          el.innerHTML = '<p class="pushHint">Push bei Verspätung aufs iPhone: tippe unten auf <b>Teilen</b> und dann <b>Zum Home-Bildschirm</b>. Öffne 78 cuts dann von dort und schalte es hier ein.</p>';
          return;
        }
        if (Notification.permission === 'denied') { el.innerHTML = '<p class="pushHint">Benachrichtigungen sind für diese Seite blockiert. Du kannst sie in den Browser-Einstellungen erlauben.</p>'; return; }
        const on = !!(await current()) && Notification.permission === 'granted';
        el.innerHTML = on
          ? '<p class="pushHint on">Push ist an: Du bekommst eine Nachricht, wenn es bei deinem Termin später wird. <button type="button" class="linkBtn" data-push="off">Ausschalten</button></p>'
          : '<button type="button" class="btn ghost pushBtn" data-push="on">Push bei Verspätung aktivieren</button>';
      };
      el.addEventListener('click', async e => {
        const b = e.target.closest('[data-push]'); if (!b) return;
        b.disabled = true;
        try {
          if (b.dataset.push === 'on') {
            if (await Notification.requestPermission() !== 'granted') return draw();
            const r = await getReg(); await navigator.serviceWorker.ready;
            const sub = (await r.pushManager.getSubscription()) || await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key() });
            const { error } = await save(sb, sub, getIds());
            if (error) throw error;
          } else {
            const sub = await current();
            if (sub) { await sb.rpc('push_unsubscribe', { p_endpoint: sub.endpoint }); await sub.unsubscribe(); }
          }
        } catch (err) {
          console.error(err);
          el.insertAdjacentHTML('beforeend', '<p class="pushHint">Das hat leider nicht geklappt. Bitte versuch es noch einmal.</p>');
          b.disabled = false; return;
        }
        draw();
      });
      draw();
      Push.sync(sb, getIds());
    }
  };
})();
