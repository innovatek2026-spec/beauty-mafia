// Sello verificado con código (tarjeta de sellos).
//
// Problem it solves: a friend books with HIS phone and sends someone else to the chair, to collect stamps faster.
// When the barber marks a booking "Realizada", he taps "Enviar código al WhatsApp del cliente": a random 4-digit
// code goes to the phone that booked (WhatsApp Cloud API when the deployment has it) and is also shown on that
// booking's /cita/<token> link (the link only the booker received). The person in the chair dictates it; only a
// correct code makes the visit count as a stamp (and lets the free cut be redeemed). "Marcar sin sello" always
// stays available, so the shop is never blocked.
//
// Rules: crypto RNG, stored as salt + HMAC-SHA256 with a server key (plus an AES-GCM copy only for the /cita
// page, wiped as soon as the code is no longer usable), valid 10 minutes, 5 attempts, single use. A new code
// replaces the previous one; 60 s between sends; at most 5 sends per booking per hour, 8 per phone per hour and
// 120 per shop per hour.
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { q, tx } from "./db";
import { openSecret, sealSecret } from "./secret-box";
import { sendStampCodeWa, stampCodeWaReady } from "./whatsapp";

export const CODE_TTL_MINUTES = 10;
export const CODE_MAX_ATTEMPTS = 5;
export const RESEND_SECONDS = 60;
export const MAX_SENDS_PER_BOOKING_HOUR = 5;
export const MAX_SENDS_PER_PHONE_HOUR = 8;
export const MAX_SENDS_PER_SHOP_HOUR = 120;

export class StampCodeError extends Error {
  constructor(message: string, public status = 400, public retryIn = 0) { super(message); }
}

const key = () => `barbermafia:stamp-code:${process.env.SESSION_SECRET || process.env.DATABASE_URL || "bm"}`;
function hashCode(bookingId: number, code: string, salt = randomBytes(16).toString("base64url")) {
  return `${salt}$${createHmac("sha256", key()).update(`${bookingId}:${salt}:${code}`).digest("base64url")}`;
}
function sameCode(bookingId: number, code: string, stored: string) {
  const [salt, digest] = stored.split("$");
  if (!salt || !digest) return false;
  const expected = Buffer.from(hashCode(bookingId, code, salt).split("$")[1]);
  const given = Buffer.from(digest);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
/** "+56912345678" → "+56 9 •••• 5678" (the barber sees where it went, not the whole number). */
export const maskPhone = (phone: string) => { const d = phone.replace(/\D/g, ""); return d.length >= 8 ? `+${d.slice(0, 2)} ${d.slice(2, 3)} •••• ${d.slice(-4)}` : "•••• "; };
export const isCode = (v: unknown): v is string => typeof v === "string" && /^\d{4}$/.test(v.trim());

type Who = { role: "owner" | "barber"; id: number | null };
type Shop = { id: number; stampsEvery: number; shopName: string };

/** Booking eligible for a code: this shop (and this barber), stamps on, a phone, active. */
async function eligible(client: PoolClient | null, shop: Shop, bookingId: number, barberId?: number) {
  if (!(shop.stampsEvery > 0)) throw new StampCodeError("La tarjeta de sellos está apagada en este salón.");
  const params: unknown[] = [bookingId, shop.id];
  if (barberId !== undefined) params.push(barberId);
  const sql = `select id, client_phone, status, stamp_ok, rsvp_token from bm_bookings where id = $1 and shop_id = $2 ${barberId !== undefined ? "and barber_id = $3" : ""}`;
  const rows = client ? (await client.query(sql, params)).rows : await q(sql, params);
  const b = rows[0];
  if (!b) throw new StampCodeError("No encontramos esa reserva.", 404);
  if (!String(b.client_phone ?? "")) throw new StampCodeError("Esta reserva no tiene teléfono: márcala sin sello.");
  if (!["confirmada", "realizada"].includes(String(b.status))) throw new StampCodeError("Esa reserva no está activa.");
  if (b.status === "realizada" && b.stamp_ok) throw new StampCodeError("Esta visita ya tiene su sello verificado.");
  return { phone: String(b.client_phone), rsvpToken: b.rsvp_token ? String(b.rsvp_token) : "" };
}

/** "Enviar código al WhatsApp del cliente". */
export async function sendStampCode(shop: Shop, bookingId: number, who: Who, barberId?: number) {
  if (Math.random() < 0.1) await wipeOldStampCodes();
  const created = await tx(async (client) => {
    await client.query("select pg_advisory_xact_lock(7270017, $1)", [bookingId]);
    const booking = await eligible(client, shop, bookingId, barberId);
    const { rows: [last] } = await client.query(
      `select ceil(extract(epoch from (created_at + interval '${RESEND_SECONDS} seconds' - now())))::int as wait,
              (select count(*)::int from bm_stamp_codes where booking_id = $1 and created_at > now() - interval '1 hour') as booking_hour,
              (select count(*)::int from bm_stamp_codes where client_phone = $2 and created_at > now() - interval '1 hour') as phone_hour,
              (select count(*)::int from bm_stamp_codes where shop_id = $3 and created_at > now() - interval '1 hour') as shop_hour
         from (select 1) one left join lateral (select created_at from bm_stamp_codes where booking_id = $1 order by id desc limit 1) c on true`,
      [bookingId, booking.phone, shop.id]);
    const wait = Number(last?.wait) || 0;
    if (wait > 0) throw new StampCodeError(`Espera ${wait} s para enviar otro código.`, 429, wait);
    if (Number(last?.booking_hour) >= MAX_SENDS_PER_BOOKING_HOUR) throw new StampCodeError("Ya enviaste varios códigos para esta cita. Espera un rato o márcala sin sello.", 429, 600);
    if (Number(last?.phone_hour) >= MAX_SENDS_PER_PHONE_HOUR) throw new StampCodeError("Se enviaron demasiados códigos a este número. Espera un rato o márcala sin sello.", 429, 600);
    if (Number(last?.shop_hour) >= MAX_SENDS_PER_SHOP_HOUR) throw new StampCodeError("Demasiados códigos enviados en la última hora. Inténtalo más tarde.", 429, 600);
    // A resend invalidates every code still open for this booking.
    await client.query("update bm_stamp_codes set replaced_at = now(), code_box = null where booking_id = $1 and used_at is null and replaced_at is null", [bookingId]);
    const code = String(randomInt(0, 10_000)).padStart(4, "0");
    const { rows: [row] } = await client.query(
      `insert into bm_stamp_codes (shop_id, booking_id, client_phone, code_hash, code_box, sent_by, sent_by_id, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7, now() + interval '${CODE_TTL_MINUTES} minutes') returning id, expires_at`,
      [shop.id, bookingId, booking.phone, hashCode(bookingId, code), sealSecret(shop.id, code), who.role, who.id]);
    return { id: Number(row.id), code, expiresAt: new Date(row.expires_at).toISOString(), ...booking };
  });
  // WhatsApp (outside the transaction: a slow Graph call never holds the lock).
  let whatsapp = { sent: false, mode: "off", error: undefined as string | undefined };
  if (stampCodeWaReady()) {
    whatsapp = { error: undefined, ...(await sendStampCodeWa(created.phone, created.code, shop.shopName)) };
    await q("update bm_stamp_codes set channel = $1, wa_status = $2, wa_error = $3 where id = $4",
      [whatsapp.sent ? "whatsapp" : "cita", whatsapp.sent ? `accepted:${whatsapp.mode}` : `failed:${whatsapp.mode}`, whatsapp.error ?? null, created.id]);
  }
  return {
    ok: true,
    expiresAt: created.expiresAt,
    ttlSeconds: CODE_TTL_MINUTES * 60,
    resendIn: RESEND_SECONDS,
    attempts: CODE_MAX_ATTEMPTS,
    phone: maskPhone(created.phone),
    /** WhatsApp accepted the message (delivery outside the 24 h window needs an approved template). */
    whatsapp: whatsapp.sent,
    whatsappMode: whatsapp.mode,
    /** The booker's own link, where the code is also shown. */
    rsvpToken: created.rsvpToken,
  };
}

/**
 * Checks a dictated code (one attempt, committed even when the Realizada is not saved). Returns the code's id
 * when right; the caller consumes it inside its own transaction with consumeStampCode (single use).
 */
export async function checkStampCode(shopId: number, bookingId: number, code: unknown, barberId?: number) {
  if (!isCode(code)) throw new StampCodeError("Escribe los 4 dígitos del código.");
  const params: unknown[] = [bookingId, shopId];
  if (barberId !== undefined) params.push(barberId);
  const owned = await q(`select 1 from bm_bookings where id = $1 and shop_id = $2 ${barberId !== undefined ? "and barber_id = $3" : ""}`, params);
  if (!owned.length) throw new StampCodeError("No encontramos esa reserva.", 404);
  const [row] = await q<{ id: number; code_hash: string; attempts: number }>(
    `update bm_stamp_codes set attempts = attempts + 1
      where id = (select id from bm_stamp_codes where booking_id = $1 and shop_id = $2 order by id desc limit 1)
        and used_at is null and replaced_at is null and expires_at > now() and attempts < ${CODE_MAX_ATTEMPTS}
      returning id, code_hash, attempts`, [bookingId, shopId]);
  if (!row) {
    const [last] = await q<{ used: boolean; expired: boolean; locked: boolean }>(
      `select used_at is not null as used, expires_at <= now() as expired, attempts >= ${CODE_MAX_ATTEMPTS} as locked
         from bm_stamp_codes where booking_id = $1 and shop_id = $2 order by id desc limit 1`, [bookingId, shopId]);
    if (!last) throw new StampCodeError("Primero envía el código al WhatsApp del cliente.");
    if (last.used) throw new StampCodeError("Ese código ya se usó. Envía uno nuevo.");
    if (last.locked) throw new StampCodeError("Demasiados intentos con este código. Envía uno nuevo o márcala sin sello.", 429);
    throw new StampCodeError("El código venció. Envía uno nuevo.");
  }
  if (sameCode(bookingId, String(code).trim(), String(row.code_hash))) return Number(row.id);
  const left = CODE_MAX_ATTEMPTS - Number(row.attempts);
  if (left <= 0) {
    await q("update bm_stamp_codes set code_box = null where id = $1", [row.id]);
    throw new StampCodeError("Código incorrecto. Se acabaron los intentos: envía un código nuevo o márcala sin sello.", 429);
  }
  throw new StampCodeError(`Código incorrecto. Te queda${left === 1 ? "" : "n"} ${left} intento${left === 1 ? "" : "s"}.`);
}

/** Single use: marks the checked code used inside the Realizada's transaction (false = already used/replaced). */
export async function consumeStampCode(client: PoolClient, codeId: number, bookingId: number) {
  const { rows } = await client.query("update bm_stamp_codes set used_at = now(), code_box = null where id = $1 and booking_id = $2 and used_at is null and replaced_at is null returning id", [codeId, bookingId]);
  return rows.length > 0;
}

/** For the booker's /cita page: the code still usable for this booking, if any. */
export async function activeStampCode(shopId: number, bookingId: number) {
  const [row] = await q<{ code_box: string | null; expires_at: Date }>(
    `select code_box, expires_at from bm_stamp_codes where booking_id = $1 and shop_id = $2 and used_at is null and replaced_at is null
        and expires_at > now() and attempts < ${CODE_MAX_ATTEMPTS} order by id desc limit 1`, [bookingId, shopId]);
  if (!row?.code_box) return null;
  const code = openSecret(shopId, row.code_box);
  return code ? { code, expiresAt: new Date(row.expires_at).toISOString() } : null;
}

/** Housekeeping (cheap, occasional): no readable copy of a code outlives its 10 minutes. */
export async function wipeOldStampCodes() {
  await q("update bm_stamp_codes set code_box = null where code_box is not null and expires_at < now()").catch(() => undefined);
}
