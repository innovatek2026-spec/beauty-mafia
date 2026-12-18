// WhatsApp Cloud API bot (Meta Graph API). OFF on the SaaS platform: each barbershop uses its own WhatsApp and
// each barber confirms from his own phone (wa.me links). Kept behind WA_BOT_ENABLED=1 (default off); even then
// it stays inert until WA_TOKEN and WA_PHONE_NUMBER_ID are set.
//
// Flow (matches the reference video):
//  1. A client writes anything → greeting with three reply buttons: Agendar cita / Ver ubicaciones / Necesito ayuda.
//     A Cloud API message holds EITHER one URL button OR up to three reply buttons (only approved templates can mix both),
//     so the greeting uses three reply buttons (looks like the video: one bubble, three buttons) and tapping
//     "Agendar cita" answers with a CTA-URL message that opens /reservar?tel=<wa number>&nombre=<name>.
//  2. A booking whose phone matches a chat → "Listo <Nombre>, tu reserva quedó agendada…" + "✅ Confirmado" button.
//  3. Tap "Confirmado" → booking.wa_confirmed_at is set and the card PNG goes out as an image with caption.
// Free-form messages only go out inside WhatsApp's 24-hour customer window; outside it they are skipped and logged.
import { createHmac, timingSafeEqual } from "node:crypto";
import { getSettings } from "./data";
import { q, ready } from "./db";
import { sendMail, mailReady } from "./mail";
import { DEMO_SHOP_ID } from "./schema";
import { toTime } from "./time";
import { bookingText, barberConfirmText, cleanName, confirmedCaption, firstName } from "./wa-text";

export { bookingText, barberConfirmText, confirmedCaption };

const env = (key: string) => process.env[key]?.trim() ?? "";
const GRAPH_VERSION = "v21.0";
export const DEFAULT_GREETING = "¡Hola, *{nombre}*! 👋\nBienvenida a *{salon}* 💅\n\nElige en qué te podemos ayudar hoy 👇";
const HELP_PAUSE_HOURS = 2;

export const BTN = { book: "bm_book", where: "bm_where", help: "bm_help", confirm: "bm_confirm:" } as const;

export function waConfig() {
  return {
    token: Boolean(env("WA_TOKEN")),
    phoneNumberId: Boolean(env("WA_PHONE_NUMBER_ID")),
    appSecret: Boolean(env("WA_APP_SECRET")),
    verifyToken: Boolean(env("WA_VERIFY_TOKEN")),
  };
}
/** Is the central bot switched on for this deployment? Default off (the SaaS does not use a central bot). */
export const waBotEnabled = () => env("WA_BOT_ENABLED") === "1";
/** Can the bot send messages at all? (switched on AND configured) */
export const waReady = () => waBotEnabled() && Boolean(env("WA_TOKEN") && env("WA_PHONE_NUMBER_ID"));
/** Where links in messages point: this deployment on a Vercel preview, else SITE_URL. */
export const siteUrl = () =>
  (env("VERCEL_ENV") === "preview" && env("VERCEL_URL") ? `https://${env("VERCEL_URL")}` : env("SITE_URL") || "https://beauty-mafia-saas.vercel.app").replace(/\/$/, "");
export const webhookUrl = () => `${siteUrl()}/api/whatsapp`;
export const verifyTokenValue = () => env("WA_VERIFY_TOKEN");

// ---------- schema: created by lib/schema.ts ----------
export const ensureWa = () => ready();

/** The shop's bot switch and greeting. */
export async function waSettings(shopId: number) {
  const [row] = await q<{ wa_enabled: boolean; wa_greeting: string }>("select wa_enabled, wa_greeting from bm_shops where id = $1", [shopId]);
  return { enabled: row ? row.wa_enabled !== false : true, greeting: row?.wa_greeting || "" };
}

async function log(waId: string, direction: "in" | "out" | "skip" | "error", kind: string, detail = "", msgId: string | null = null, shopId: number | null = null) {
  try {
    const rows = await q("insert into bm_wa_events (wa_id, direction, kind, detail, msg_id, shop_id) values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning id", [waId, direction, kind, detail.slice(0, 500), msgId, shopId]);
    return rows.length > 0;
  } catch (error) {
    console.error("wa log failed", error);
    return true;
  }
}

// ---------- signature ----------
/** X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(raw body, app secret). Refuses everything when no secret is set. */
export function validSignature(raw: string, header: string | null, secret = env("WA_APP_SECRET")) {
  if (!secret || !header || !header.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(raw, "utf8").digest();
  const given = Buffer.from(header.slice(7), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// ---------- sending ----------
type Outgoing = Record<string, unknown>;
async function graphSend(to: string, payload: Outgoing) {
  const base = (env("WA_GRAPH_BASE") || "https://graph.facebook.com").replace(/\/$/, "");
  const res = await fetch(`${base}/${GRAPH_VERSION}/${env("WA_PHONE_NUMBER_ID")}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env("WA_TOKEN")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, ...payload }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Graph ${res.status}: ${body.slice(0, 300)}`);
  return body;
}

/** Sends only inside the 24 h customer window; otherwise logs a skip. Never throws. */
async function send(waId: string, kind: string, payload: Outgoing) {
  if (!waReady()) { await log(waId, "skip", kind, "WA_TOKEN/WA_PHONE_NUMBER_ID no configurados"); return false; }
  const [chat] = await q<{ open: boolean }>("select last_inbound_at > now() - interval '24 hours' as open from bm_wa_chats where wa_id = $1", [waId]);
  if (!chat?.open) { await log(waId, "skip", kind, "fuera de la ventana de 24 h (sin plantillas)"); return false; }
  try {
    const result = await graphSend(waId, payload);
    await log(waId, "out", kind, result);
    return true;
  } catch (error) {
    console.error("wa send failed", kind, error);
    await log(waId, "error", kind, error instanceof Error ? error.message : String(error));
    return false;
  }
}

const textMsg = (body: string, preview = false) => ({ type: "text", text: { body, preview_url: preview } });
const buttonsMsg = (body: string, buttons: { id: string; title: string }[]) => ({
  type: "interactive",
  interactive: { type: "button", body: { text: body }, action: { buttons: buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })) } },
});
const ctaMsg = (body: string, label: string, url: string) => ({
  type: "interactive",
  interactive: { type: "cta_url", body: { text: body }, action: { name: "cta_url", parameters: { display_text: label.slice(0, 20), url } } },
});

// ---------- texts ----------
export function greetingText(template: string, name: string, shop: string) {
  let body = (template.trim() || DEFAULT_GREETING).replaceAll("{salon}", shop).replaceAll("{barberia}", shop);
  const first = firstName(cleanName(name));
  body = first ? body.replaceAll("{nombre}", first) : body.replace(/,?\s*\*?\{nombre\}\*?/g, "");
  return body.slice(0, 1024);
}
const place = (s: { address: string; city: string }) => [s.address, s.city].filter(Boolean).join(", ");
const mapsLink = (s: { address: string; city: string; shopName: string }) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place(s) || s.shopName)}`;

// ---------- incoming webhook ----------
type WaMessage = {
  from?: string; id?: string; type?: string;
  text?: { body?: string };
  interactive?: { type?: string; button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
  button?: { payload?: string; text?: string };
};
type WaValue = { metadata?: { phone_number_id?: string }; contacts?: { wa_id?: string; profile?: { name?: string } }[]; messages?: WaMessage[] };

export async function handleWebhook(payload: unknown) {
  const entries = (payload as { entry?: { changes?: { field?: string; value?: WaValue }[] }[] })?.entry ?? [];
  let handled = 0;
  for (const entry of entries) for (const change of entry.changes ?? []) {
    const value = change.value;
    if (!value?.messages?.length) continue; // delivery/read statuses: nothing to do
    const ourId = env("WA_PHONE_NUMBER_ID");
    if (ourId && value.metadata?.phone_number_id && value.metadata.phone_number_id !== ourId) continue;
    for (const message of value.messages) {
      const waId = String(message.from ?? "").replace(/\D/g, "");
      if (!waId || !message.id) continue;
      const contact = value.contacts?.find((c) => c.wa_id === message.from) ?? value.contacts?.[0];
      const name = cleanName(contact?.profile?.name ?? "");
      // Meta retries deliveries: each message id is handled once.
      const fresh = await log(waId, "in", message.type ?? "", JSON.stringify(message.text?.body ?? message.interactive ?? message.button ?? "").slice(0, 300), message.id);
      if (!fresh) continue;
      await q(`insert into bm_wa_chats (wa_id, name, last_inbound_at) values ($1, $2, now())
               on conflict (wa_id) do update set name = coalesce(nullif(excluded.name, ''), bm_wa_chats.name), last_inbound_at = now(), updated_at = now()`, [waId, name]);
      await onMessage(waId, name, message);
      handled++;
    }
  }
  return handled;
}

/** The shop a chat talks to: the one of the client's last booking, else the demo shop (the platform number's own). */
async function chatShop(waId: string) {
  const [chat] = await q<{ shop_id: number | null }>("select c.shop_id from bm_wa_chats c join bm_shops s on s.id = c.shop_id where c.wa_id = $1", [waId]);
  return Number(chat?.shop_id) || DEMO_SHOP_ID;
}

async function onMessage(waId: string, name: string, message: WaMessage) {
  const reply = message.interactive?.button_reply?.id ?? message.interactive?.list_reply?.id ?? message.button?.payload ?? "";
  if (reply.startsWith(BTN.confirm)) return confirmBooking(waId, reply.slice(BTN.confirm.length));
  const shopId = await chatShop(waId);
  const { enabled, greeting } = await waSettings(shopId);
  if (!enabled) { await log(waId, "skip", "bot", "bot apagado", null, shopId); return; }
  const settings = await getSettings(shopId);

  if (reply === BTN.book) {
    const url = `${siteUrl()}/${settings.slug}/reservar?tel=${encodeURIComponent(`+${waId}`)}${name ? `&nombre=${encodeURIComponent(name)}` : ""}`;
    await send(waId, "book_link", ctaMsg("Elige profesional, servicio, día y hora en 1 minuto 👇\nTu reserva quedará vinculada a este WhatsApp.", "Agendar cita", url));
    return;
  }
  if (reply === BTN.where) {
    const where = place(settings);
    await send(waId, "location", textMsg(`📍 *${settings.shopName}*\n${where || "Escríbenos y te enviamos la dirección."}\n\n🗺️ Cómo llegar: ${mapsLink(settings)}`, true));
    return;
  }
  if (reply === BTN.help) {
    await q(`update bm_wa_chats set paused_until = now() + interval '${HELP_PAUSE_HOURS} hours', state = 'help', updated_at = now() where wa_id = $1`, [waId]);
    await send(waId, "help", textMsg("Listo 🙌 Le avisamos al equipo. Una persona te responderá por aquí en breve."));
    await notifyOwner(waId, name, settings);
    return;
  }

  // Anything else: greet, unless a person is handling this chat right now.
  const [chat] = await q<{ paused: boolean }>("select coalesce(paused_until > now(), false) as paused from bm_wa_chats where wa_id = $1", [waId]);
  if (chat?.paused) { await log(waId, "skip", "greeting", "chat en pausa (pidió ayuda)"); return; }
  await send(waId, "greeting", buttonsMsg(greetingText(greeting, name, settings.shopName), [
    { id: BTN.book, title: "📅 Agendar cita" },
    { id: BTN.where, title: "📍 Ver ubicaciones" },
    { id: BTN.help, title: "🙋 Necesito ayuda" },
  ]));
}

async function notifyOwner(waId: string, name: string, settings: { ownerEmail: string; shopName: string }) {
  if (!mailReady() || !settings.ownerEmail) { await log(waId, "skip", "owner_mail", "correo no configurado"); return; }
  try {
    await sendMail(settings.ownerEmail, `WhatsApp: ${name || `+${waId}`} necesita ayuda`,
      `${name || "Un cliente"} (+${waId}) tocó "Necesito ayuda" en el WhatsApp de ${settings.shopName}.\n\nEl bot queda en pausa ${HELP_PAUSE_HOURS} horas en ese chat.\nEscríbele: https://wa.me/${waId}\n`, settings.shopName);
    await log(waId, "out", "owner_mail");
  } catch (error) {
    await log(waId, "error", "owner_mail", error instanceof Error ? error.message : String(error));
  }
}

async function confirmBooking(waId: string, code: string) {
  if (!/^[0-9a-f]{20}$/.test(code)) return;
  const [row] = await q<{ client_name: string; client_phone: string; status: string }>("select client_name, client_phone, status from bm_bookings b join bm_shops s on s.id = b.shop_id where b.code = $1 and (s.exempt or s.plan_status <> 'suspended')", [code]);
  // The button only works from the WhatsApp the booking belongs to.
  if (!row || row.client_phone.replace(/\D/g, "") !== waId) { await log(waId, "skip", "confirm", "reserva no encontrada para este número"); return; }
  if (row.status === "cancelada") {
    await send(waId, "confirm_cancelled", textMsg("Esta reserva está cancelada. Si quieres agendar otra hora, escríbenos por aquí 💅"));
    return;
  }
  await q("update bm_bookings set wa_confirmed_at = coalesce(wa_confirmed_at, now()) where code = $1", [code]);
  await send(waId, "card", { type: "image", image: { link: `${siteUrl()}/api/card/${code}.png`, caption: confirmedCaption(row.client_name) } });
}

// ---------- outgoing after a booking ----------
type BookingRow = { shop_id: number; client_name: string; client_phone: string; barber_name: string; service_name: string; day: string; start_min: number; code: string; status: string };
async function bookingRow(bookingId: number, shopId?: number) {
  const params: unknown[] = [bookingId];
  if (shopId !== undefined) params.push(shopId);
  const [b] = await q<BookingRow>(
    `select shop_id, client_name, client_phone, barber_name, service_name, to_char(day,'YYYY-MM-DD') as day, start_min, code, status from bm_bookings where id = $1 ${shopId !== undefined ? "and shop_id = $2" : ""}`, params);
  return b ?? null;
}
const textInput = (b: BookingRow, s: { address: string; city: string }) => ({ name: String(b.client_name), date: String(b.day), time: toTime(Number(b.start_min)), service: String(b.service_name), barber: String(b.barber_name), address: place(s) });

/** Called after a booking is saved. Does nothing unless the bot is on, configured, and the client wrote in the last 24 h. */
export async function notifyBookingCreated(bookingId: number) {
  try {
    if (!waReady()) return;
    const b = await bookingRow(bookingId);
    if (!b) return;
    const waId = String(b.client_phone).replace(/\D/g, "");
    const [chat] = await q("select 1 from bm_wa_chats where wa_id = $1", [waId]);
    if (!chat) return; // this client never wrote to the bot
    // From now on this chat talks about this client's shop.
    await q("update bm_wa_chats set shop_id = $1, updated_at = now() where wa_id = $2", [b.shop_id, waId]);
    const { enabled } = await waSettings(b.shop_id);
    if (!enabled) { await log(waId, "skip", "booking", "bot apagado", null, b.shop_id); return; }
    const settings = await getSettings(b.shop_id);
    await send(waId, "booking", buttonsMsg(bookingText(textInput(b, settings)), [{ id: `${BTN.confirm}${b.code}`, title: "✅ Confirmado" }]));
  } catch (error) {
    console.error("wa booking notify failed", error);
  }
}

export type ConfirmDelivery = { sent: boolean; reason: string; message: string };

/**
 * The barber confirmed a booking: the client gets the "Listo… ✅ Confirmado" message and the card image
 * through the bot, when the bot can reach them (configured, switched on for the shop, and the client wrote
 * in the last 24 h: outside that window WhatsApp only allows approved templates). Otherwise sent = false and
 * the app falls back to its share/wa.me flow with the same text and card.
 */
export async function sendBarberConfirmation(shopId: number, bookingId: number): Promise<ConfirmDelivery> {
  if (!waBotEnabled()) return { sent: false, reason: "bot_disabled", message: "" };
  const b = await bookingRow(bookingId, shopId);
  if (!b) return { sent: false, reason: "not_found", message: "" };
  const settings = await getSettings(shopId);
  const message = barberConfirmText(textInput(b, settings));
  const waId = String(b.client_phone).replace(/\D/g, "");
  if (!waReady()) return { sent: false, reason: "not_configured", message };
  const { enabled } = await waSettings(shopId);
  if (!enabled) return { sent: false, reason: "bot_off", message };
  const [chat] = await q<{ open: boolean }>("select last_inbound_at > now() - interval '24 hours' as open from bm_wa_chats where wa_id = $1", [waId]);
  if (!chat?.open) { await log(waId, "skip", "barber_confirm", "fuera de la ventana de 24 h: confirmación por la app", null, shopId); return { sent: false, reason: "window_closed", message }; }
  await q("update bm_wa_chats set shop_id = $1, updated_at = now() where wa_id = $2", [shopId, waId]);
  const first = await send(waId, "barber_confirm", textMsg(message));
  if (!first) return { sent: false, reason: "send_failed", message };
  await send(waId, "card", { type: "image", image: { link: `${siteUrl()}/api/card/${b.code}.png`, caption: confirmedCaption(b.client_name) } });
  return { sent: true, reason: "whatsapp", message };
}

/** For the owner panel. */
export async function waStatus(shopId: number) {
  const config = waConfig();
  const { enabled, greeting } = await waSettings(shopId);
  const [counts] = await q<{ chats: number; open: number; last: Date | null }>(
    "select (select count(*)::int from bm_wa_chats where shop_id = $1) chats, (select count(*)::int from bm_wa_chats where shop_id = $1 and last_inbound_at > now() - interval '24 hours') open, (select max(last_inbound_at) from bm_wa_chats where shop_id = $1) last", [shopId]);
  const token = verifyTokenValue();
  return {
    configured: config.token && config.phoneNumberId && config.appSecret && config.verifyToken,
    config,
    webhookUrl: webhookUrl(),
    verifyToken: token,
    verifyHint: token ? `${token.slice(0, 4)}…${token.slice(-2)}` : "",
    enabled,
    greeting: greeting || DEFAULT_GREETING,
    defaultGreeting: DEFAULT_GREETING,
    chats: Number(counts?.chats) || 0,
    openChats: Number(counts?.open) || 0,
    lastInbound: counts?.last ? new Date(counts.last).toISOString() : null,
  };
}

// ---------- sello verificado: the code goes to the booker's WhatsApp ----------
/**
 * Can the platform's Cloud API number send the stamp code? Independent of the bot switch (the bot stays off on
 * the SaaS): only needs WA_TOKEN + WA_PHONE_NUMBER_ID, and WA_STAMP_CODE=off turns it off.
 * Outside WhatsApp's 24 h window only an approved template is delivered: set WA_OTP_TEMPLATE (an
 * "authentication" template with a copy-code button) and optionally WA_OTP_TEMPLATE_LANG (default "es").
 * Without a template the code goes as free-form text, which WhatsApp only delivers inside the 24 h window.
 */
export const stampCodeWaReady = () => env("WA_STAMP_CODE") !== "off" && Boolean(env("WA_TOKEN") && env("WA_PHONE_NUMBER_ID"));

export async function sendStampCodeWa(phone: string, code: string, shopName: string): Promise<{ sent: boolean; mode: string; error?: string }> {
  if (!stampCodeWaReady()) return { sent: false, mode: "off" };
  const to = phone.replace(/\D/g, "");
  if (!to) return { sent: false, mode: "off", error: "sin teléfono" };
  const template = env("WA_OTP_TEMPLATE");
  const payload: Outgoing = template
    ? { type: "template", template: { name: template, language: { code: env("WA_OTP_TEMPLATE_LANG") || "es" }, components: [
        { type: "body", parameters: [{ type: "text", text: code }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
      ] } }
    : textMsg(`*${code}* es tu código para sumar el sello en ${shopName} 💅\n\nDíctaselo a tu profesional. Vence en 10 minutos. Si no estás en el salón, ignora este mensaje.`);
  try {
    const result = await graphSend(to, payload);
    await log(to, "out", "stamp_code", `${template ? "template" : "text"} ${result.replace(/\d{4}(?!\d)/g, "····")}`.slice(0, 300));
    return { sent: true, mode: template ? "template" : "text" };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).replace(/\b\d{4}\b/g, "····");
    console.error("wa stamp code failed", message.slice(0, 200));
    await log(to, "error", "stamp_code", message);
    return { sent: false, mode: template ? "template" : "text", error: message.slice(0, 200) };
  }
}
