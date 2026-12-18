import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { q, tx } from "./db";
import { HOLD_MINUTES, checkDepositConfig } from "./deposit-rules";
import { bookingPush, sendBarberPush } from "./push";
import { openSecret, sealSecret } from "./secret-box";

// Abono al reservar, paid with Mercado Pago straight into EACH SHOP'S OWN account (same model as BarberPro).
//
// This is NOT the platform's billing: lib/mercadopago + MP_ACCESS_TOKEN are Cristian's account for the
// subscriptions and are never used here. Every call here carries the token of ONE shop, read from its own
// bm_shops row and decrypted with that shop's id bound in (lib/secret-box), so a token can never serve
// another shop. The token never goes back to a browser and is never logged. The platform takes no cut.
//
// Flow (Checkout Pro):
//   1. The client books: the booking is saved as "pendiente_pago" with hold_until = now + 15 min (the slot
//      is held), and a preference is created with the shop's token (external_reference "bm-dep-<id>",
//      expiration = hold_until) → the client goes to Mercado Pago.
//   2. Mercado Pago sends the client back to /cita/<token>?pago=mp and notifies /api/mp/deposit?shop=<slug>.
//      Both only trigger a CHECK: the payment is read again from Mercado Pago with the shop's token and must
//      be approved, in CLP, for at least the deposit, collected by the connected account, for this booking.
//   3. Approved → the booking becomes "confirmada" (deposit paid). Not paid in 15 min → "cancelada" (expired),
//      the slot is free again. A payment that arrives after expiry re-takes the slot when still free, else it
//      is flagged "paid_late" so the shop refunds it.

export class ShopMpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const base = () => (process.env.MP_API_BASE?.trim() || "https://api.mercadopago.com").replace(/\/+$/, "");
const TOKEN = /^(APP_USR|TEST)-[\w-]{20,300}$/;
const REF = "bm-dep-";

async function mpCall<T>(token: string, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method === "POST") headers["X-Idempotency-Key"] = randomUUID();
  const response = await fetch(`${base()}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(10_000) });
  const data = (await response.json().catch(() => null)) as (T & { message?: string }) | null;
  // The message never includes the token (only the method, the path without query and MP's status).
  if (!response.ok || !data) throw new ShopMpError(response.status, `Mercado Pago ${method} ${path.split("?")[0]} → ${response.status}`);
  return data;
}

/** Whose token is this (GET /users/me)? Throws a message for the owner when it is not usable. */
export async function whoIs(tokenInput: string) {
  const token = tokenInput.trim();
  if (!TOKEN.test(token)) throw new ShopMpError(400, "Ese no parece un Access Token de Mercado Pago. Cópialo completo desde Tus integraciones › Credenciales de producción (empieza con APP_USR-).");
  let user: { id: number | string; nickname?: string; site_id?: string };
  try {
    user = await mpCall(token, "GET", "/users/me");
  } catch (error) {
    const status = error instanceof ShopMpError ? error.status : 0;
    if (status === 401 || status === 403) throw new ShopMpError(400, "Mercado Pago rechazó ese Access Token. Revisa que esté completo y que sea el de producción.");
    throw new ShopMpError(502, "No pudimos hablar con Mercado Pago. Inténtalo de nuevo en un momento.");
  }
  if (user.site_id && user.site_id !== "MLC") throw new ShopMpError(400, `Esa cuenta de Mercado Pago es de otro país (${user.site_id}). Los abonos se cobran en pesos chilenos: usa una cuenta de Mercado Pago Chile.`);
  return { id: String(user.id), nickname: String(user.nickname ?? "").slice(0, 120) || `Cuenta ${user.id}`, live: token.startsWith("APP_USR-") };
}

/** The shop's own token, decrypted. Only ever called with the shop id of the request being served. */
async function tokenOf(shopId: number) {
  const [row] = await q<{ mp_token_enc: string | null; mp_user_id: string; mp_live: boolean }>("select mp_token_enc, mp_user_id, mp_live from bm_shops where id = $1", [shopId]);
  if (!row?.mp_token_enc) return null;
  const token = openSecret(shopId, row.mp_token_enc);
  return token ? { token, mpUserId: String(row.mp_user_id ?? ""), live: Boolean(row.mp_live) } : null;
}

/** What the owner's panel shows. Never the token. */
export async function depositStatus(shopId: number) {
  const [row] = await q<Record<string, unknown>>("select mp_token_enc, mp_nickname, mp_live, mp_connected_at, deposit_mode, deposit_value from bm_shops where id = $1", [shopId]);
  const readable = row?.mp_token_enc ? openSecret(shopId, String(row.mp_token_enc)) !== null : false;
  const recent = await q<Record<string, unknown>>(
    `select id, client_name, deposit_amount, deposit_status, to_char(day,'YYYY-MM-DD') as day, start_min, barber_name from bm_bookings
      where shop_id = $1 and deposit_amount > 0 order by id desc limit 10`, [shopId]);
  return {
    connected: Boolean(row?.mp_token_enc && readable),
    needsReconnect: Boolean(row?.mp_token_enc && !readable),
    nickname: String(row?.mp_nickname ?? ""),
    live: row?.mp_live !== false,
    connectedAt: row?.mp_connected_at ? new Date(String(row.mp_connected_at)).toISOString() : null,
    mode: String(row?.deposit_mode ?? "off"),
    value: Number(row?.deposit_value) || 0,
    holdMinutes: HOLD_MINUTES,
    recent: recent.map((r) => ({ id: Number(r.id), name: String(r.client_name), amount: Number(r.deposit_amount), status: String(r.deposit_status), date: String(r.day), minutes: Number(r.start_min), barber: String(r.barber_name) })),
  };
}

export async function connectMp(shopId: number, tokenInput: unknown) {
  const token = typeof tokenInput === "string" ? tokenInput.trim() : "";
  const account = await whoIs(token);
  await q("update bm_shops set mp_token_enc = $1, mp_user_id = $2, mp_nickname = $3, mp_live = $4, mp_connected_at = now(), updated_at = now() where id = $5",
    [sealSecret(shopId, token), account.id, account.nickname, account.live, shopId]);
  return { nickname: account.nickname, live: account.live };
}

export async function disconnectMp(shopId: number) {
  // Without an account the deposit cannot be charged: it is switched off too.
  await q("update bm_shops set mp_token_enc = null, mp_user_id = '', mp_nickname = '', mp_connected_at = null, deposit_mode = 'off', updated_at = now() where id = $1", [shopId]);
}

export async function saveDepositConfig(shopId: number, mode: unknown, value: unknown) {
  const config = checkDepositConfig(mode, value);
  if (typeof config === "string") return config;
  if (config.mode !== "off" && !(await tokenOf(shopId))) return "Primero conecta tu cuenta de Mercado Pago.";
  await q("update bm_shops set deposit_mode = $1, deposit_value = $2, updated_at = now() where id = $3", [config.mode, config.value, shopId]);
  return null;
}

/** Frees the slots of holds whose 15 minutes passed without payment (one barber/day, or the whole shop). */
export async function expireHolds(client: Pick<PoolClient, "query"> | null, shopId: number, barberId?: number, day?: string) {
  const params: unknown[] = [shopId];
  let where = "shop_id = $1 and status = 'pendiente_pago' and hold_until < now()";
  if (barberId !== undefined && day) { params.push(barberId, day); where += " and barber_id = $2 and day = $3::date"; }
  const sql = `update bm_bookings set status = 'cancelada', deposit_status = 'expired' where ${where} returning id`;
  return client ? (await client.query(sql, params)).rows.length : (await q(sql, params)).length;
}

/** Creates the Mercado Pago checkout for one held booking with the shop's own token. Returns the URL. */
export async function startDepositCheckout(shop: { id: number; slug: string; shopName: string }, booking: { id: number; rsvpToken: string; amount: number; holdUntil: Date; service: string; date: string; time: string; name: string; email: string }, appUrl: string) {
  const found = await tokenOf(shop.id);
  if (!found) throw new ShopMpError(503, "Este salón no tiene Mercado Pago conectado.");
  const back = `${appUrl}/cita/${booking.rsvpToken}?pago=mp`;
  const https = appUrl.startsWith("https://");
  const preference = await mpCall<{ id: string; init_point?: string; sandbox_init_point?: string }>(found.token, "POST", "/checkout/preferences", {
    items: [{ id: `abono-${booking.id}`, title: `Abono reserva Nº ${String(booking.id).padStart(4, "0")} · ${shop.shopName}`.slice(0, 250), description: `${booking.service} · ${booking.date} ${booking.time}`.slice(0, 250), quantity: 1, currency_id: "CLP", unit_price: booking.amount }],
    external_reference: `${REF}${booking.id}`,
    metadata: { bm_shop_id: shop.id, bm_booking_id: booking.id },
    payer: { name: booking.name.slice(0, 100), ...(booking.email ? { email: booking.email } : {}) },
    back_urls: { success: back, pending: back, failure: `${back}&mp=fallo` },
    ...(https ? { auto_return: "approved", notification_url: `${appUrl}/api/mp/deposit?shop=${encodeURIComponent(shop.slug)}&source_news=webhooks` } : {}),
    binary_mode: true,
    expires: true,
    expiration_date_to: booking.holdUntil.toISOString(),
  });
  const url = found.live ? preference.init_point : preference.sandbox_init_point || preference.init_point;
  if (!url) throw new ShopMpError(502, "Mercado Pago no entregó el enlace de pago.");
  return url;
}

type MpPayment = { id: number | string; status?: string; external_reference?: string | null; transaction_amount?: number; currency_id?: string; collector_id?: number | string; collector?: { id?: number | string } | null };

/**
 * One payment read from Mercado Pago with THIS shop's token. Anything not collected by the shop's account,
 * not for one of its bookings, not in CLP or for less than the deposit is ignored. Returns the booking's state.
 */
async function applyPayment(shopId: number, mpUserId: string, payment: MpPayment): Promise<{ bookingId: number; state: string } | null> {
  const ref = String(payment.external_reference ?? "");
  if (!ref.startsWith(REF)) return null;
  const bookingId = Number(ref.slice(REF.length));
  if (!Number.isInteger(bookingId) || bookingId < 1) return null;
  const collector = String(payment.collector_id ?? payment.collector?.id ?? "");
  if (mpUserId && collector && collector !== mpUserId) return null;
  if (payment.status !== "approved") return { bookingId, state: "pending" };
  const result = await tx(async (client) => {
    const { rows } = await client.query("select id, status, deposit_amount, deposit_status, barber_id, client_name, service_name, to_char(day,'YYYY-MM-DD') as day, start_min from bm_bookings where id = $1 and shop_id = $2 for update", [bookingId, shopId]);
    const b = rows[0];
    if (!b || Number(b.deposit_amount) <= 0) return null;
    if (payment.currency_id !== "CLP" || Number(payment.transaction_amount) < Number(b.deposit_amount)) return { bookingId, state: "rejected", push: null };
    if (b.deposit_status === "paid" || b.deposit_status === "paid_late") return { bookingId, state: String(b.deposit_status), push: null };
    const paymentId = String(payment.id).slice(0, 40);
    if (b.status === "pendiente_pago") {
      await client.query("update bm_bookings set status = 'confirmada', deposit_status = 'paid', mp_payment_id = $1, hold_until = null where id = $2 and shop_id = $3", [paymentId, bookingId, shopId]);
      return { bookingId, state: "paid", push: b };
    }
    if (b.status === "cancelada" && b.deposit_status === "expired") {
      // Paid after the 15 minutes: take the slot back when nobody else has it (savepoint: the exclusion constraint may refuse).
      await client.query("savepoint late");
      try {
        await client.query("update bm_bookings set status = 'confirmada', deposit_status = 'paid', mp_payment_id = $1, hold_until = null where id = $2 and shop_id = $3", [paymentId, bookingId, shopId]);
        return { bookingId, state: "paid", push: b };
      } catch (error) {
        if ((error as { code?: string }).code !== "23P01") throw error;
        await client.query("rollback to savepoint late");
        await client.query("update bm_bookings set deposit_status = 'paid_late', mp_payment_id = $1 where id = $2 and shop_id = $3", [paymentId, bookingId, shopId]);
        return { bookingId, state: "paid_late", push: null };
      }
    }
    await client.query("update bm_bookings set deposit_status = 'paid', mp_payment_id = $1 where id = $2 and shop_id = $3", [paymentId, bookingId, shopId]);
    return { bookingId, state: "paid", push: null };
  });
  if (result?.push) {
    const b = result.push;
    const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const push = bookingPush({ id: bookingId, clientName: String(b.client_name), service: String(b.service_name), date: String(b.day), time: toTime(Number(b.start_min)) });
    await sendBarberPush(shopId, Number(b.barber_id), { ...push, title: "Nueva reserva con abono 💅" }).catch(() => undefined);
  }
  return result ? { bookingId: result.bookingId, state: result.state } : null;
}

/** The client came back from Mercado Pago: looks the booking's payments up in the shop's account. */
export async function checkDeposit(shopId: number, bookingId: number) {
  const found = await tokenOf(shopId);
  if (!found) return "none";
  const data = await mpCall<{ results?: MpPayment[] }>(found.token, "GET", `/v1/payments/search?external_reference=${encodeURIComponent(`${REF}${bookingId}`)}&sort=date_created&criteria=desc&limit=20`);
  let best = "none";
  for (const payment of Array.isArray(data.results) ? data.results : []) {
    const result = await applyPayment(shopId, found.mpUserId, payment);
    if (!result || result.bookingId !== bookingId) continue;
    if (result.state === "paid" || result.state === "paid_late") return result.state;
    best = result.state;
  }
  return best;
}

/** A notification on /api/mp/deposit?shop=<slug>: reads the payment (or order) again with the shop's token. */
export async function handleDepositNotification(shopId: number, topic: string, dataId: string) {
  const found = await tokenOf(shopId);
  if (!found) return { handled: false };
  if (topic === "payment" || topic === "payments") {
    const payment = await mpCall<MpPayment>(found.token, "GET", `/v1/payments/${encodeURIComponent(dataId)}`).catch((error) => {
      if (error instanceof ShopMpError && error.status === 404) return null; // not this shop's payment
      throw error;
    });
    if (!payment) return { handled: false };
    return { handled: Boolean(await applyPayment(shopId, found.mpUserId, payment)) };
  }
  if (topic === "merchant_order" || topic === "topic_merchant_order_wh") {
    const order = await mpCall<{ payments?: { id: number | string }[] }>(found.token, "GET", `/merchant_orders/${encodeURIComponent(dataId)}`);
    let handled = false;
    for (const item of order.payments ?? []) {
      const payment = await mpCall<MpPayment>(found.token, "GET", `/v1/payments/${encodeURIComponent(String(item.id))}`);
      handled = Boolean(await applyPayment(shopId, found.mpUserId, payment)) || handled;
    }
    return { handled };
  }
  return { handled: false };
}
