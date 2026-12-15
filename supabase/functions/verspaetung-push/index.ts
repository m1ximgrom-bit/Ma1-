// Schickt Kunden eine Push-Nachricht, wenn der Inhaber eine Verspätung einträgt.
// Wird vom Datenbank-Trigger on_delay_change mit { day: "YYYY-MM-DD" } aufgerufen.
// Jeder Aufruf rechnet alles selbst aus der Datenbank nach; push_log verhindert doppelte Nachrichten.
import * as webpush from "jsr:@negrel/webpush@0.5.0";
import { createClient } from "npm:@supabase/supabase-js@2";

const SITE = "https://888-flax-nine.vercel.app";
const TZ = "Europe/Berlin";
const MIN_CHANGE = 10; // erst ab 10 Min. Unterschied zur letzten Nachricht erneut melden

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const hhmm = (d: Date) =>
  new Intl.DateTimeFormat("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
const dayOf = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

let server: webpush.ApplicationServer | null = null;
async function appServer() {
  if (server) return server;
  const { data } = await db.from("notify_config").select("vapid_keys").eq("id", 1).maybeSingle();
  if (!data?.vapid_keys) throw new Error("vapid_keys fehlen in notify_config");
  const vapidKeys = await webpush.importVapidKeys(data.vapid_keys, { extractable: false });
  server = await webpush.ApplicationServer.new({ contactInformation: SITE, vapidKeys });
  return server;
}

const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST" }, 405);
  let day = "";
  try { day = String((await req.json()).day || ""); } catch { /* leer */ }
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return json({ error: "day" }, 400);

  const { data: dl } = await db.from("day_delay").select("minutes,from_at").eq("day", day).maybeSingle();
  const minutes = dl?.minutes || 0;
  const fromAt = minutes > 0 && dl?.from_at ? new Date(dl.from_at).getTime() : 0;

  // Gebuchte, noch offene Termine dieses Tages, die die Verspätung betrifft
  const lo = new Date(Date.parse(day + "T00:00:00Z") - 14 * 3600e3).toISOString();
  const hi = new Date(Date.parse(day + "T00:00:00Z") + 38 * 3600e3).toISOString();
  const { data: bk, error } = await db.from("bookings")
    .select("slot_id,user_id,moved_from_slot,done,slots!inner(starts_at)")
    .gte("slots.starts_at", lo).lt("slots.starts_at", hi).eq("done", false);
  if (error) return json({ error: error.message }, 500);
  const now = Date.now();
  const hit = (bk || []).map((b: any) => ({ ...b, at: new Date(b.slots.starts_at) }))
    .filter((b) => dayOf(b.at) === day && b.at.getTime() > now - 10 * 60e3 && b.at.getTime() >= fromAt);
  if (!hit.length) return json({ sent: 0, hit: 0, rows: (bk || []).length });

  // Geräte dieser Kunden (per gemerkter Termin-ID oder Konto)
  const slotIds = [...new Set(hit.flatMap((b) => [b.slot_id, b.moved_from_slot].filter(Boolean)))];
  const userIds = [...new Set(hit.map((b) => b.user_id).filter(Boolean))];
  const [bySlot, byUser] = await Promise.all([
    db.from("push_subs").select("*").overlaps("slot_ids", slotIds),
    userIds.length ? db.from("push_subs").select("*").in("user_id", userIds) : Promise.resolve({ data: [] as any[] }),
  ]);
  const subs = new Map<string, any>();
  [...(bySlot.data || []), ...(byUser.data || [])].forEach((s) => subs.set(s.endpoint, s));
  if (bySlot.error) console.error("push_subs", bySlot.error);
  if (!subs.size) return json({ sent: 0, hit: hit.length, subs: 0, err: bySlot.error?.message });

  const { data: logs } = await db.from("push_log").select("endpoint,minutes").eq("day", day).in("endpoint", [...subs.keys()]);
  const last = new Map((logs || []).map((l: any) => [l.endpoint, l.minutes as number]));

  const app = await appServer();
  let sent = 0;
  for (const s of subs.values()) {
    const prev = last.get(s.endpoint);
    if (minutes > 0 ? prev !== undefined && Math.abs(minutes - prev) < MIN_CHANGE : !prev) continue;
    const mine = hit.filter((b) => s.slot_ids.includes(b.slot_id) || s.slot_ids.includes(b.moved_from_slot) || (s.user_id && b.user_id === s.user_id))
      .sort((a, b) => a.at.getTime() - b.at.getTime())[0];
    if (!mine) continue;
    const msg = minutes > 0
      ? { title: `Ca. ${minutes} Min. Verspätung`, body: `Dein Termin um ${hhmm(mine.at)} Uhr startet heute eher gegen ${hhmm(new Date(mine.at.getTime() + minutes * 60e3))} Uhr. Sorry! Dein 78 cuts Barber` }
      : { title: "Wieder im Plan", body: `Dein Termin um ${hhmm(mine.at)} Uhr findet wie geplant statt. Bis gleich!` };
    try {
      await app.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } })
        .pushTextMessage(JSON.stringify({ ...msg, url: SITE + "/" }), { ttl: 3 * 3600, topic: "verspaetung" });
      await db.from("push_log").upsert({ endpoint: s.endpoint, day, minutes, sent_at: new Date().toISOString() });
      sent++;
    } catch (e) {
      if (e instanceof webpush.PushMessageError && (e.isGone() || e.response.status === 404)) {
        await db.from("push_subs").delete().eq("endpoint", s.endpoint);
      } else console.error("push", e instanceof webpush.PushMessageError ? e.response.status + " " + await e.response.text() : e);
    }
  }
  return json({ sent, hit: hit.length, subs: subs.size });
});
