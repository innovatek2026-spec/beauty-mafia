import { createSign } from "node:crypto";
import { q } from "./db";

// Native push for the barbers' Android app through Firebase Cloud Messaging (HTTP v1), same as BarberPro.
// OFF until Firebase is configured: site env FIREBASE_SERVICE_ACCOUNT (service-account JSON, one line or
// base64) and the app built with that project's google-services.json (GitHub secret GOOGLE_SERVICES_JSON).
// Until then the app checks for new bookings itself (every minute open, ~15 min closed).
// Device tokens live in bm_barber_devices, one row per phone, always tied to a barber AND their shop.

type ServiceAccount = { project_id: string; client_email: string; private_key: string };

function serviceAccount(): ServiceAccount | null {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FCM_SERVICE_ACCOUNT || "").trim();
  if (!raw) return null;
  try {
    const text = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    const account = JSON.parse(text) as Partial<ServiceAccount>;
    if (!account.project_id || !account.client_email || !account.private_key) return null;
    return { project_id: account.project_id, client_email: account.client_email, private_key: account.private_key.replace(/\\n/g, "\n") };
  } catch {
    return null;
  }
}
export const fcmReady = () => serviceAccount() !== null;
/** FCM HTTP v1 host (FCM_API_BASE only for local tests with a fake FCM). */
const fcmBase = () => (process.env.FCM_API_BASE?.trim() || "https://fcm.googleapis.com").replace(/\/+$/, "");

// Android channel created by the app (mobile/www/app.js): high importance (banner at the top), the
// original "venta" cash-register sound (res/raw/venta.ogg) and vibration. Channel sounds can't change once
// created on a phone, so a new sound means a new id here and in the app.
export const PUSH_CHANNEL = "reservas_venta";
export const PUSH_SOUND = "venta";

const SHORT_DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const SHORT_MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];
function chileDay(offset: number) {
  const now = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
/** "hoy", "mañana" or "jue 17 dic" (barbershops' day, America/Santiago). */
export function pushDay(date: string) {
  if (date === chileDay(0)) return "hoy";
  if (date === chileDay(1)) return "mañana";
  const value = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(value.getTime())) return date;
  return `${SHORT_DAYS[value.getUTCDay()]} ${value.getUTCDate()} ${SHORT_MONTHS[value.getUTCMonth()]}`;
}
/** "Nueva reserva 💅" / "Camila · Esmaltado permanente · mañana 16:00" — same wording as the app's own notices. */
export function bookingPush(booking: { id?: number; clientName: string; service: string; date: string; time: string }) {
  const first = booking.clientName.trim().split(/\s+/)[0] || "Cliente";
  const body = [first, booking.service, `${pushDay(booking.date)} ${booking.time}`.trim()].filter(Boolean).join(" · ");
  return {
    title: "Nueva reserva 💅",
    body,
    data: { bookingId: booking.id ? String(booking.id) : "", client: first, service: booking.service, date: booking.date, time: booking.time },
  };
}

const TOKEN = /^[\w:\-.]{20,512}$/;
const MAX_PER_BARBER = 5;

export async function registerDevice(shopId: number, barberId: number, token: string, platform: string) {
  if (!TOKEN.test(token)) return false;
  await q(`insert into bm_barber_devices (shop_id, barber_id, token, platform) values ($1,$2,$3,$4)
           on conflict (token) do update set shop_id = excluded.shop_id, barber_id = excluded.barber_id, platform = excluded.platform, updated_at = now()`, [shopId, barberId, token, platform.slice(0, 20) || "android"]);
  await q(`delete from bm_barber_devices where id in (select id from bm_barber_devices where shop_id = $1 and barber_id = $2 order by updated_at desc offset ${MAX_PER_BARBER})`, [shopId, barberId]);
  return true;
}

export async function unregisterDevice(shopId: number, barberId: number, token: string) {
  if (!TOKEN.test(token)) return;
  await q("delete from bm_barber_devices where token = $1 and shop_id = $2 and barber_id = $3", [token, shopId, barberId]);
}

const cache = globalThis as unknown as { bmFcm?: { token: string; until: number; email: string } };
async function accessToken(account: ServiceAccount) {
  const cached = cache.bmFcm;
  if (cached && cached.email === account.client_email && cached.until > Date.now() + 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iss: account.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(account.private_key).toString("base64url");
  const response = await fetch(process.env.FCM_TOKEN_URL?.trim() || "https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }), signal: AbortSignal.timeout(10_000) });
  const data = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!data.access_token) throw new Error(`FCM token exchange failed: ${response.status} ${data.error ?? ""}`.trim());
  cache.bmFcm = { token: data.access_token, until: Date.now() + (data.expires_in ?? 3600) * 1000, email: account.client_email };
  return data.access_token;
}

/** Sends a notification to every phone of one barber of one shop. Never throws. */
export async function sendBarberPush(shopId: number, barberId: number, message: { title: string; body: string; data?: Record<string, string> }) {
  const account = serviceAccount();
  if (!account) return { sent: 0, devices: 0, configured: false, errors: [] as string[] };
  const targets = await q<{ id: number; token: string }>("select id, token from bm_barber_devices where shop_id = $1 and barber_id = $2", [shopId, barberId]);
  if (!targets.length) return { sent: 0, devices: 0, configured: true, errors: [] as string[] };
  let sent = 0;
  const errors: string[] = [];
  try {
    const token = await accessToken(account);
    const title = message.title.slice(0, 120);
    const body = message.body.slice(0, 240);
    const gone: number[] = [];
    await Promise.allSettled(targets.map(async (target) => {
      const response = await fetch(`${fcmBase()}/v1/projects/${account.project_id}/messages:send`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ message: { token: target.token,
          notification: { title: title, body: body },
          // Data copy too: the app uses it to show the same notice (and sound) when it is open.
          data: { kind: "booking", title: title, body: body, ...(message.data ?? {}) },
          android: { priority: "high", ttl: "86400s", notification: { channel_id: PUSH_CHANNEL, sound: PUSH_SOUND, notification_priority: "PRIORITY_MAX", visibility: "PUBLIC", default_vibrate_timings: true } } } }),
      });
      if (response.ok) { sent += 1; return; }
      const detail = (await response.json().catch(() => null)) as { error?: { status?: string; details?: { errorCode?: string }[] } } | null;
      const code = detail?.error?.details?.find((d) => d.errorCode)?.errorCode || detail?.error?.status || String(response.status);
      errors.push(code);
      if (response.status === 404 || code === "UNREGISTERED" || code === "INVALID_ARGUMENT") gone.push(Number(target.id));
      console.error(`FCM send error (shop ${shopId}, barber ${barberId}): ${response.status} ${code}`);
    }));
    if (gone.length) await q("delete from bm_barber_devices where id = any($1::int[]) and shop_id = $2", [gone, shopId]);
  } catch (error) {
    console.error(`FCM error (shop ${shopId}, barber ${barberId}):`, error instanceof Error ? error.message : error);
    errors.push(error instanceof Error ? error.message.slice(0, 120) : "error");
  }
  if (sent) console.log(`FCM sent ${sent}/${targets.length} (shop ${shopId}, barber ${barberId})`);
  return { sent, devices: targets.length, configured: true, errors };
}

// ——— The platform owner's phones (Beauty Mafia Admin app, cl.barbermafia.superadmin) ———
// "Nuevo salón 💅" every time a shop signs up, with the shop's own photo (its logo, when it has one).
// Own Android channel with its own sound, different from the barbers' app: since Admin 1.3 the "moneda" coin
// sound (res/raw/moneda.ogg) on channel nuevas_salones_moneda (high importance; created natively by the app
// and again by the /super page). Channels are immutable on a phone, so a new sound = a new id. Admin 1.2 has
// neither that channel nor the file: Firebase then falls back to its manifest default channel nuevas_salones
// (the old "venta" sound), so 1.2 keeps ringing until it is updated.
// Tokens in bm_super_devices, registered only from a super-admin session (/api/super › registerDevice).
export const SUPER_CHANNEL = "nuevas_salones_moneda";
export const SUPER_SOUND = "moneda";
/**
 * SQL for a shop's picture (alias s = bm_shops): its LOGO (Admin › Salón › Logo, the circle on its page), else
 * its page photo (the first barber photo the public page shows in its hero, same order), else null (default icon).
 */
export const SHOP_PHOTO_SQL = `coalesce(s.logo_id, (select b.photo_id from bm_barbers b where b.shop_id = s.id and b.active and not b.deleted and b.photo_id is not null order by b.sort, b.id limit 1))`;

/** Public https address of the shop's photo for the notification (PNG: FCM/Android decode it everywhere), or "". */
export function shopImageUrl(origin: string, logoId: number | null | undefined) {
  const base = (origin || "").replace(/\/+$/, "");
  return logoId && /^https?:\/\/[^/]+$/.test(base) ? `${base}/api/img/${Number(logoId)}?png=1` : "";
}
const MAX_SUPER_DEVICES = 5;

export async function registerSuperDevice(email: string, token: string, platform: string) {
  if (!TOKEN.test(token)) return false;
  await q(`insert into bm_super_devices (email, token, platform) values ($1,$2,$3)
           on conflict (token) do update set email = excluded.email, platform = excluded.platform, updated_at = now()`, [email.toLowerCase(), token, platform.slice(0, 20) || "android"]);
  await q(`delete from bm_super_devices where id in (select id from bm_super_devices order by updated_at desc offset ${MAX_SUPER_DEVICES})`);
  return true;
}
export async function unregisterSuperDevice(token: string) {
  if (!TOKEN.test(token)) return;
  await q("delete from bm_super_devices where token = $1", [token]);
}
export async function superDeviceCount(email: string) {
  const [row] = await q<{ n: number }>("select count(*)::int as n from bm_super_devices where email = $1", [email.toLowerCase()]);
  return Number(row?.n ?? 0);
}

/** "Nuevo salón 💅" / "Salón X · Los Ángeles · prueba 3 días". */
export function newShopPush(shop: { id: number; name: string; city: string; slug: string; trialDays: number; image?: string }) {
  const body = [shop.name.trim() || shop.slug, shop.city.trim(), `prueba ${shop.trialDays} día${shop.trialDays === 1 ? "" : "s"}`].filter(Boolean).join(" · ");
  return { title: "Nuevo salón 💅", body, image: shop.image || "", data: { shopId: String(shop.id), slug: shop.slug } };
}

/** Sends a notice to every registered phone of the super-admin (current SUPER email). Never throws. */
export async function sendSuperPush(email: string, message: { title: string; body: string; image?: string; data?: Record<string, string> }, kind = "new_shop") {
  const account = serviceAccount();
  if (!account) return { sent: 0, devices: 0, configured: false, errors: [] as string[] };
  let targets: { id: number; token: string }[] = [];
  try {
    targets = await q<{ id: number; token: string }>("select id, token from bm_super_devices where email = $1", [email.toLowerCase()]);
  } catch (error) {
    console.error("FCM super devices read failed:", error instanceof Error ? error.message : error);
    return { sent: 0, devices: 0, configured: true, errors: ["db"] };
  }
  if (!targets.length) return { sent: 0, devices: 0, configured: true, errors: [] as string[] };
  let sent = 0;
  const errors: string[] = [];
  try {
    const token = await accessToken(account);
    const title = message.title.slice(0, 120);
    const body = message.body.slice(0, 240);
    // FCM fetches the picture itself, so only a public https address (plain http only in local tests with a fake FCM).
    const image = /^https:\/\//.test(message.image ?? "") || (process.env.FCM_API_BASE && /^http:\/\//.test(message.image ?? "")) ? String(message.image).slice(0, 500) : "";
    const gone: number[] = [];
    await Promise.allSettled(targets.map(async (target) => {
      const response = await fetch(`${fcmBase()}/v1/projects/${account.project_id}/messages:send`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ message: { token: target.token,
          // image = the shop's photo: Android shows it as the large picture (collapsed: thumbnail at the right).
          notification: { title, body, ...(image ? { image } : {}) },
          data: { kind, title, body, ...(image ? { image } : {}), ...(message.data ?? {}) },
          android: { priority: "high", ttl: "86400s", notification: { channel_id: SUPER_CHANNEL, sound: SUPER_SOUND, notification_priority: "PRIORITY_MAX", visibility: "PUBLIC", default_vibrate_timings: true, ...(image ? { image } : {}) } } } }),
      });
      if (response.ok) { sent += 1; return; }
      const detail = (await response.json().catch(() => null)) as { error?: { status?: string; details?: { errorCode?: string }[] } } | null;
      const code = detail?.error?.details?.find((d) => d.errorCode)?.errorCode || detail?.error?.status || String(response.status);
      errors.push(code);
      if (response.status === 404 || code === "UNREGISTERED" || code === "INVALID_ARGUMENT") gone.push(Number(target.id));
      console.error(`FCM super send error: ${response.status} ${code}`);
    }));
    if (gone.length) await q("delete from bm_super_devices where id = any($1::int[])", [gone]);
  } catch (error) {
    console.error("FCM super error:", error instanceof Error ? error.message : error);
    errors.push(error instanceof Error ? error.message.slice(0, 120) : "error");
  }
  if (sent) console.log(`FCM super sent ${sent}/${targets.length}`);
  return { sent, devices: targets.length, configured: true, errors };
}

/** After a shop signs up: tell the platform owner. Reads the shop itself; never throws (sign-up never depends on it). */
export async function notifyNewShop(shopId: number, email: string, trialDays: number, origin = "") {
  try {
    const [shop] = await q<{ id: number; shop_name: string; city: string; slug: string; logo_id: string | null }>(`select s.id, s.shop_name, s.city, s.slug, ${SHOP_PHOTO_SQL} as logo_id from bm_shops s where s.id = $1`, [shopId]);
    if (!shop) return null;
    // A brand-new shop usually has no photo yet: then no image (the app icon shows), never a broken one.
    const image = shopImageUrl(origin, shop.logo_id ? Number(shop.logo_id) : null);
    return await sendSuperPush(email, newShopPush({ id: Number(shop.id), name: String(shop.shop_name), city: String(shop.city ?? ""), slug: String(shop.slug), trialDays, image }));
  } catch (error) {
    console.error("new shop push failed:", error instanceof Error ? error.message : error);
    return null;
  }
}
