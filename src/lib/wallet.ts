import { createHash, createHmac, createSign } from "node:crypto";
import { stampState } from "./caja";
import { q, tx } from "./db";
import { getShop } from "./shop";
import type { Settings } from "./types";
import { heroPath, type HeroShop } from "./wallet-hero";
import { resolveTheme } from "./theme";

// Google Wallet: the shop's "tarjeta de sellos" as a loyalty pass (one loyalty CLASS per shop, one loyalty
// OBJECT per client of that shop). Created through the Wallet REST API with the platform's service account
// (the same Firebase Admin SDK account, added as Developer of the issuer in the Google Pay & Wallet Console),
// saved by the client through a signed "save to Google Wallet" link, and updated (PATCH) on each Realizada.
// OFF unless GOOGLE_WALLET_ISSUER_ID and a service account (GOOGLE_WALLET_SERVICE_ACCOUNT or
// FIREBASE_SERVICE_ACCOUNT) are set. While the issuer is in demo mode only its test users can save passes.
// Nothing here may ever break a booking or a Realizada: every caller catches.

type ServiceAccount = { client_email: string; private_key: string };
const env = (name: string) => (process.env[name] ?? "").trim();

function serviceAccount(): ServiceAccount | null {
  const raw = env("GOOGLE_WALLET_SERVICE_ACCOUNT") || env("FIREBASE_SERVICE_ACCOUNT");
  if (!raw) return null;
  try {
    const text = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    const account = JSON.parse(text) as Partial<ServiceAccount>;
    if (!account.client_email || !account.private_key) return null;
    return { client_email: account.client_email, private_key: account.private_key.replace(/\\n/g, "\n") };
  } catch {
    return null;
  }
}
const issuerId = () => (/^\d{10,25}$/.test(env("GOOGLE_WALLET_ISSUER_ID")) ? env("GOOGLE_WALLET_ISSUER_ID") : "");
export const walletReady = () => Boolean(issuerId() && serviceAccount());
/** The button shows only when Wallet is configured AND the shop has its stamp card on. */
export const walletOffered = (shop: Pick<Settings, "stampsEvery">) => walletReady() && shop.stampsEvery > 0;

const API = () => (env("GOOGLE_WALLET_API_BASE") || "https://walletobjects.googleapis.com/walletobjects/v1").replace(/\/$/, "");
const TOKEN_URL = () => env("GOOGLE_OAUTH_TOKEN_URL") || "https://oauth2.googleapis.com/token";
/** Separates environments sharing one issuer (preview vs production). Letters/digits only. */
const prefix = () => (env("GOOGLE_WALLET_PREFIX") || "bm").replace(/[^a-z0-9]/gi, "").slice(0, 12) || "bm";

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
function signJwt(account: ServiceAccount, claims: object) {
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64(claims)}`;
  return `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(account.private_key).toString("base64url")}`;
}

const cache = globalThis as unknown as { bmWallet?: { token: string; until: number; key: string } };
async function accessToken(account: ServiceAccount) {
  const key = `${account.client_email}|${TOKEN_URL()}`;
  const cached = cache.bmWallet;
  if (cached && cached.key === key && cached.until > Date.now() + 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const assertion = signJwt(account, { iss: account.client_email, scope: "https://www.googleapis.com/auth/wallet_object.issuer", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 });
  const response = await fetch(TOKEN_URL(), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }), signal: AbortSignal.timeout(10_000) });
  const data = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!data.access_token) throw new WalletError(`token ${response.status} ${data.error ?? ""}`.trim(), response.status);
  cache.bmWallet = { token: data.access_token, until: Date.now() + (data.expires_in ?? 3600) * 1000, key };
  return data.access_token;
}

export class WalletError extends Error {
  constructor(message: string, public status = 0) { super(message); }
}
async function call(method: "GET" | "POST" | "PUT" | "PATCH", path: string, body?: object) {
  const account = serviceAccount();
  if (!account) throw new WalletError("not configured", 503);
  const token = await accessToken(account);
  const response = await fetch(`${API()}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000) });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const reason = (data.error as { message?: string } | undefined)?.message ?? "";
    throw new WalletError(`${method} ${path.split("/")[1] ?? path} ${response.status} ${reason.slice(0, 160)}`.trim(), response.status);
  }
  return data;
}

// ——— ids (no phone or name in them) ———
export const classIdFor = (shopId: number) => `${issuerId()}.${prefix()}_shop_${shopId}`;
function salt() { return env("GOOGLE_WALLET_ID_SALT") || env("SESSION_SECRET") || "beauty-mafia-wallet"; }
/** Stable per shop + client phone, a keyed hash: the phone can't be read back or guessed from the id. */
export const objectIdFor = (shopId: number, phone: string) =>
  `${issuerId()}.${prefix()}_s${shopId}_c${createHmac("sha256", salt()).update(`${shopId}|${phone}`).digest("hex").slice(0, 24)}`;

/**
 * Where Google fetches the pass images when there is no request to read the host from (updates after a
 * Realizada): GOOGLE_WALLET_PUBLIC_URL (the stable preview alias on the preview), else this deployment on a
 * Vercel preview, else SITE_URL.
 */
export const publicSite = () =>
  (env("GOOGLE_WALLET_PUBLIC_URL") || (env("VERCEL_ENV") === "preview" && env("VERCEL_URL") ? `https://${env("VERCEL_URL")}` : "") || env("SITE_URL") || "https://beauty-mafia-saas.vercel.app").replace(/\/$/, "");

// ——— what the pass shows ———
const DARK = "#2a1a20"; // the booking pages' background (the original theme)
/** The shop's look on the pass: its own colours and logo when it set them, else the original orange + app icon. */
export function heroShop(shop: Settings): HeroShop {
  const theme = resolveTheme({ preset: shop.themePreset, accent: shop.themeAccent, bg: shop.themeBg });
  return { id: shop.id, shopName: shop.shopName, ...(theme.isDefault ? {} : { accent: theme.accent, bg: theme.bg }), ...(shop.logoId ? { logoId: shop.logoId } : {}) };
}
type Stamps = { every: number; count: number; due: boolean };
function progressText(s: Stamps) {
  const filled = Math.min(s.count, s.every);
  return s.due ? `¡${s.every} de ${s.every}! Tu próximo servicio es gratis` : `${filled} de ${s.every} para tu servicio gratis`;
}
function pointsFields(s: Stamps) {
  const filled = Math.min(s.count, s.every);
  const left = Math.max(0, s.every - s.count);
  return {
    loyaltyPoints: { label: "Sellos", balance: { int: filled } },
    secondaryLoyaltyPoints: { label: s.due ? "Servicio gratis" : "Te faltan", balance: { string: s.due ? "¡Listo!" : `${left} ${left === 1 ? "servicio" : "servicios"}` } },
    textModulesData: [{ id: "progreso", header: "Tarjeta de sellos", body: progressText(s) }, { id: "regla", header: "Cómo funciona", body: `Cada ${s.every} servicios, 1 gratis. Se suma un sello cada vez que tu profesional marca tu servicio como realizado.` }],
  };
}

/** The stamp card banner (heroImage): a signed, versioned image url of this exact state (see wallet-hero.tsx). */
function heroField(shop: Settings, s: Stamps, site: string) {
  const filled = Math.min(s.count, s.every);
  const text = filled >= s.every ? `¡Servicio gratis listo! ${s.every} de ${s.every} sellos` : `${filled} de ${s.every} sellos · tu próximo servicio gratis`;
  return { heroImage: {
    sourceUri: { uri: `${site.replace(/\/$/, "")}${heroPath(heroShop(shop), { filled, every: s.every })}` },
    contentDescription: { defaultValue: { language: "es-419", value: `${text} · ${shop.shopName}`.slice(0, 120) } },
  } };
}
/** Everything that changes with each stamp: points, texts and the banner. */
const progressFields = (shop: Settings, s: Stamps, site: string) => ({ ...pointsFields(s), ...heroField(shop, s, site) });

function classBody(shop: Settings, site: string) {
  const name = shop.shopName.slice(0, 60);
  const locations = shop.lat != null && shop.lng != null ? [{ latitude: shop.lat, longitude: shop.lng }] : [];
  return {
    id: classIdFor(shop.id),
    issuerName: name,
    programName: `Tarjeta de sellos · ${name}`.slice(0, 60),
    programLogo: { sourceUri: { uri: shop.logoId ? `${site}/api/img/${shop.logoId}?png=1` : `${site}/icon.png` }, contentDescription: { defaultValue: { language: "es-419", value: `Logo de ${name}` } } },
    hexBackgroundColor: heroShop(shop).bg ?? DARK,
    // Default banner (0 de N) for any object without its own; every object sets its own on insert/update.
    ...(shop.stampsEvery > 0 ? heroField(shop, { every: shop.stampsEvery, count: 0, due: false }, site) : {}),
    reviewStatus: "UNDER_REVIEW",
    countryCode: "CL",
    multipleDevicesAndHoldersAllowedStatus: "ONE_USER_ALL_DEVICES",
    // Up to 10 points; Google alone decides if and when to show a "nearby" notice for them.
    ...(locations.length ? { merchantLocations: locations.slice(0, 10) } : {}),
    linksModuleData: { uris: [{ uri: `${site}/${shop.slug}/reservar`, description: "Reservar mi próxima hora", id: "reservar" }] },
  };
}

function objectBody(shop: Settings, objectId: string, firstName: string, stamps: Stamps, site: string) {
  const reservar = `${site}/${shop.slug}/reservar`;
  const wa = shop.whatsapp.replace(/\D/g, "");
  return {
    id: objectId,
    classId: classIdFor(shop.id),
    state: "ACTIVE",
    accountName: (firstName || "Cliente").slice(0, 40),
    accountId: objectId.split(".")[1]?.slice(-10) ?? "",
    barcode: { type: "QR_CODE", value: reservar, alternateText: "Reserva de nuevo" },
    linksModuleData: { uris: [
      { uri: reservar, description: "Reservar de nuevo", id: "reservar" },
      ...(wa ? [{ uri: `https://wa.me/${wa}`, description: `WhatsApp de ${shop.shopName}`.slice(0, 60), id: "whatsapp" }] : []),
    ] },
    ...progressFields(shop, stamps, site),
  };
}

// ——— class + object upkeep ———
/** Creates the shop's class, or updates it when its name, coordinates or links changed since last time. */
export async function ensureClass(shop: Settings, site: string) {
  const body = classBody(shop, site);
  const sig = createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 32);
  const [row] = await q<{ wallet_class_sig: string | null }>("select wallet_class_sig from bm_shops where id = $1", [shop.id]);
  if (row?.wallet_class_sig === sig) return body.id;
  try {
    await call("POST", "/loyaltyClass", body);
  } catch (error) {
    if (!(error instanceof WalletError) || error.status !== 409) throw error;
    await call("PUT", `/loyaltyClass/${encodeURIComponent(body.id)}`, body);
  }
  await q("update bm_shops set wallet_class_sig = $1 where id = $2", [sig, shop.id]);
  return body.id;
}

/** Shop + client phone → the object exists with today's stamps, and is remembered for later updates. */
export async function ensureObject(shop: Settings, phone: string, firstName: string, site: string) {
  const stamps = await stampState(shop.id, shop.stampsEvery, phone);
  if (!stamps) throw new WalletError("stamps off", 409);
  const [known] = await q<{ object_id: string }>("select object_id from bm_wallet_passes where shop_id = $1 and client_phone = $2", [shop.id, phone]);
  const objectId = known?.object_id ?? objectIdFor(shop.id, phone);
  const body = objectBody(shop, objectId, firstName, stamps, site);
  try {
    await call("POST", "/loyaltyObject", body);
  } catch (error) {
    if (!(error instanceof WalletError) || error.status !== 409) throw error;
    await call("PATCH", `/loyaltyObject/${encodeURIComponent(objectId)}`, { classId: body.classId, accountName: body.accountName, barcode: body.barcode, linksModuleData: body.linksModuleData, ...progressFields(shop, stamps, site) });
  }
  await q(`insert into bm_wallet_passes (shop_id, client_phone, object_id, synced_points) values ($1,$2,$3,$4)
           on conflict (shop_id, client_phone) do update set synced_points = excluded.synced_points, updated_at = now()`, [shop.id, phone, objectId, stamps.count]);
  return { objectId, stamps };
}

/**
 * After Admin › Salón saves a new name or coordinates: re-sends the shop's class right away (only when it
 * changed; ensureClass compares its signature) so passes show the new name / merchantLocations without waiting
 * for the next save link. Best effort: never throws, never fails the save.
 */
export async function refreshWalletClass(shopId: number, site: string) {
  try {
    if (!walletReady()) return { updated: false, reason: "off" };
    const shop = await getShop(shopId);
    if (!shop || !walletOffered(shop)) return { updated: false, reason: "stamps off" };
    await ensureClass(shop, site);
    return { updated: true };
  } catch (error) {
    console.error("wallet class refresh failed:", error instanceof Error ? error.message : "error");
    return { updated: false, reason: "error" };
  }
}

/** The "Guardar en Google Wallet" link: a JWT signed with the service account, referring to existing ids only. */
export function saveUrl(objectId: string, site: string) {
  const account = serviceAccount();
  if (!account) throw new WalletError("not configured", 503);
  const jwt = signJwt(account, { iss: account.client_email, aud: "google", typ: "savetowallet", iat: Math.floor(Date.now() / 1000), origins: [site], payload: { loyaltyObjects: [{ id: objectId }] } });
  return `https://pay.google.com/gp/v/save/${jwt}`;
}

/** Everything for one save link of one client of one shop. */
export async function walletLinkFor(shop: Settings, phone: string, firstName: string, site: string) {
  if (!walletOffered(shop)) throw new WalletError("off", 404);
  await ensureClass(shop, site);
  const { objectId } = await ensureObject(shop, phone, firstName, site);
  return saveUrl(objectId, site);
}

/**
 * After a Realizada / free cut / undo: updates the client's pass (only when the client has one) with the
 * stamps now, and once per full card adds a "¡Tu próximo servicio es gratis!" message that notifies the phone.
 * Google limits notifying messages (about 3 per pass per 24 h), so only one per full card (notified_cycle).
 * Never throws.
 */
export async function syncWalletForBooking(shopId: number, bookingId: number) {
  try {
    if (!walletReady()) return { synced: false, reason: "off" };
    const [row] = await q<{ client_phone: string }>("select client_phone from bm_bookings where id = $1 and shop_id = $2", [bookingId, shopId]);
    if (!row?.client_phone) return { synced: false, reason: "no phone" };
    return await syncWalletForClient(shopId, String(row.client_phone));
  } catch (error) {
    console.error("wallet sync failed:", error instanceof Error ? error.message : "error");
    return { synced: false, reason: "error" };
  }
}

export async function syncWalletForClient(shopId: number, phone: string) {
  const [pass] = await q<{ object_id: string; notified_cycle: number }>("select object_id, notified_cycle from bm_wallet_passes where shop_id = $1 and client_phone = $2", [shopId, phone]);
  if (!pass) return { synced: false, reason: "no pass" };
  const shop = await getShop(shopId);
  if (!shop) return { synced: false, reason: "no shop" };
  const stamps = shop.stampsEvery > 0 ? await stampState(shopId, shop.stampsEvery, phone) : null;
  if (!stamps) return { synced: false, reason: "stamps off" };
  const objectId = String(pass.object_id);
  await call("PATCH", `/loyaltyObject/${encodeURIComponent(objectId)}`, progressFields(shop, stamps, publicSite()));
  let notified = false;
  if (stamps.due) {
    const [{ n }] = await q<{ n: number }>("select count(*)::int n from bm_bookings where shop_id = $1 and client_phone = $2 and free_reward and status = 'realizada'", [shopId, phone]);
    const cycle = Number(n) || 0;
    // Claimed atomically: two Realizadas finishing together still send one notice.
    const claimed = Number(pass.notified_cycle) !== cycle
      ? await q("update bm_wallet_passes set notified_cycle = $1 where shop_id = $2 and client_phone = $3 and notified_cycle <> $1 returning 1", [cycle, shopId, phone])
      : [];
    if (claimed.length) {
      try {
        await call("POST", `/loyaltyObject/${encodeURIComponent(objectId)}/addMessage`, { message: {
          id: `full_${cycle}_${Date.now().toString(36)}`, header: "¡Tarjeta completa! 🎉", body: `Tu próximo servicio en ${shop.shopName} es gratis. Reserva cuando quieras.`.slice(0, 200), messageType: "TEXT_AND_NOTIFY",
        } });
        notified = true;
      } catch (error) {
        // 429 / quota: the pass already shows the full card; skip the notice rather than retry.
        console.error("wallet message failed:", error instanceof Error ? error.message : "error");
      }
    }
  }
  await q("update bm_wallet_passes set synced_points = $1, updated_at = now() where shop_id = $2 and client_phone = $3", [stamps.count, shopId, phone]);
  return { synced: true, count: stamps.count, due: stamps.due, notified };
}

/**
 * Staff's client card: the short link the client opens to save the card (the client's latest booking token in
 * THIS shop). Only clients with a booking in the shop; never another shop's.
 */
export async function staffWalletLink(shop: Settings, phone: unknown, origin: string) {
  if (!walletOffered(shop)) return "La tarjeta de sellos en Google Wallet no está activa.";
  const p = typeof phone === "string" ? phone.trim() : "";
  if (!/^\+\d{10,15}$/.test(p)) return "Este cliente no tiene celular.";
  const [row] = await q<{ rsvp_token: string }>("select rsvp_token from bm_bookings where shop_id = $1 and client_phone = $2 order by day desc, start_min desc limit 1", [shop.id, p]);
  if (!row) return "Cliente no encontrado.";
  return { url: `${origin.replace(/\/$/, "")}/api/wallet/save?t=${row.rsvp_token}` };
}

// ——— "Avisar en su Wallet" (ficha del cliente) ———
/** Our own cap, under Google's (about 3 notifying messages per pass per 24 h): 1 per client per 24 h. */
export const NOTICE_HOURS = 24;
const NOTICE_MAX = 300;
export type NoticeSender = { role: "owner" | "barber"; id: number | null; name: string };
export type NoticeInfo = { walletPass: boolean; lastNotice: { at: string; by: string } | null; noticedToday: boolean; nextNoticeAt: string | null };

/** Only clients with a booking in this shop (and, for a barber, with him). */
async function knownClient(shopId: number, phone: string, barberId?: number) {
  const params: unknown[] = [shopId, phone];
  if (barberId !== undefined) params.push(barberId);
  const [row] = await q(`select 1 from bm_bookings where shop_id = $1 and client_phone = $2 ${barberId !== undefined ? "and barber_id = $3" : ""} limit 1`, params);
  return Boolean(row);
}

/** For the ficha: does the client have a Wallet object of this shop, and when was the last notice. */
export async function noticeInfo(shop: Settings, phone: string, barberId?: number): Promise<NoticeInfo> {
  const none: NoticeInfo = { walletPass: false, lastNotice: null, noticedToday: false, nextNoticeAt: null };
  if (!phone || !walletOffered(shop)) return none;
  const [[pass], [last], mine] = await Promise.all([
    q("select 1 from bm_wallet_passes where shop_id = $1 and client_phone = $2", [shop.id, phone]),
    q<{ sent_at: Date; sent_by_name: string; recent: boolean; next_at: Date }>(
      `select sent_at, sent_by_name, sent_at > now() - make_interval(hours => $3) as recent, sent_at + make_interval(hours => $3) as next_at
         from bm_wallet_notices where shop_id = $1 and client_phone = $2 and status = 'sent' order by sent_at desc limit 1`, [shop.id, phone, NOTICE_HOURS]),
    barberId !== undefined ? knownClient(shop.id, phone, barberId) : Promise.resolve(true),
  ]);
  return {
    walletPass: Boolean(pass) && mine,
    lastNotice: last ? { at: new Date(last.sent_at).toISOString(), by: String(last.sent_by_name) } : null,
    noticedToday: Boolean(last?.recent),
    nextNoticeAt: last?.recent ? new Date(last.next_at).toISOString() : null,
  };
}

/**
 * Adds the staff's message to the client's loyalty object (TEXT_AND_NOTIFY: the phone shows a notice).
 * The 24 h slot is claimed in a short transaction (advisory lock per shop + client) before calling Google, so
 * two taps at once still send one. A Wallet failure releases the slot, is logged as failed, and comes back as a
 * friendly text; nothing else changes. Returns an error text, { failStatus, error }, or the sent notice.
 */
export async function sendWalletNotice(shop: Settings, phoneInput: unknown, messageInput: unknown, sender: NoticeSender, barberId?: number) {
  if (!walletOffered(shop)) return "La tarjeta de sellos en Google Wallet no está activa.";
  const phone = typeof phoneInput === "string" ? phoneInput.trim() : "";
  if (!/^\+\d{10,15}$/.test(phone)) return "Este cliente no tiene celular.";
  const message = typeof messageInput === "string" ? messageInput.replace(/\r/g, "").trim() : "";
  if (message.length < 3) return "Escribe el mensaje del aviso.";
  if (message.length > NOTICE_MAX) return `El aviso puede tener hasta ${NOTICE_MAX} caracteres.`;
  if (!(await knownClient(shop.id, phone, barberId))) return "Cliente no encontrado.";
  const [pass] = await q<{ object_id: string }>("select object_id from bm_wallet_passes where shop_id = $1 and client_phone = $2", [shop.id, phone]);
  if (!pass) return "Este cliente todavía no tiene la tarjeta en su Google Wallet.";
  const objectId = String(pass.object_id);
  const claim = await tx(async (client) => {
    await client.query("select pg_advisory_xact_lock(7270017, hashtext($1))", [`${shop.id}|${phone}`]);
    const { rows } = await client.query(
      `select 1 from bm_wallet_notices where shop_id = $1 and client_phone = $2 and sent_at > now() - make_interval(hours => $3)
          and (status = 'sent' or (status = 'sending' and sent_at > now() - interval '2 minutes')) limit 1`, [shop.id, phone, NOTICE_HOURS]);
    if (rows.length) return null;
    const { rows: made } = await client.query(
      `insert into bm_wallet_notices (shop_id, client_phone, object_id, message, sent_by, sent_by_id, sent_by_name) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [shop.id, phone, objectId, message, sender.role, sender.id, sender.name.slice(0, 60)]);
    return Number(made[0].id);
  });
  if (claim === null) return { failStatus: 429, error: "Ya avisaste hoy a este cliente. Puedes volver a avisarle 24 horas después del último aviso, o escribirle por WhatsApp." };
  try {
    await call("POST", `/loyaltyObject/${encodeURIComponent(objectId)}/addMessage`, { message: {
      id: `aviso_${claim}`, header: shop.shopName.slice(0, 60) || "Tu salón", body: message, messageType: "TEXT_AND_NOTIFY",
    } });
  } catch (error) {
    const status = error instanceof WalletError ? error.status : 0;
    const reason = error instanceof WalletError ? error.message.slice(0, 200) : "error";
    await q("update bm_wallet_notices set status = 'failed', error = $1 where id = $2 and shop_id = $3", [reason, claim, shop.id]).catch(() => undefined);
    console.error("wallet notice failed:", reason);
    const text = status === 429
      ? "Google Wallet no acepta más avisos para esta tarjeta por ahora. Inténtalo mañana, o escríbele por WhatsApp."
      : status === 404
        ? "No encontramos la tarjeta de este cliente en Google Wallet. Puedes enviarle de nuevo el enlace para guardarla, o escribirle por WhatsApp."
        : "Google Wallet no respondió y el aviso no se envió. Inténtalo en un rato, o escríbele por WhatsApp.";
    return { failStatus: 502, error: text };
  }
  const [row] = await q<{ sent_at: Date }>("update bm_wallet_notices set status = 'sent' where id = $1 and shop_id = $2 returning sent_at", [claim, shop.id]);
  return { ok: true, sentAt: new Date(row?.sent_at ?? Date.now()).toISOString(), by: sender.name };
}
