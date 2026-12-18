import { availability } from "@/lib/availability";
import { getBarber } from "@/lib/data";
import { tx } from "@/lib/db";
import { publicShop } from "@/lib/guard";
import { bookingPush, sendBarberPush } from "@/lib/push";
import { isSuspended, isUnpublished } from "@/lib/shop";
import { fail, int, ok, text, toMobile } from "@/lib/http";
import { isCode } from "@/lib/codes";
import { q } from "@/lib/db";
import { isDate, isTime, toMin } from "@/lib/time";
import { notifyBookingCreated } from "@/lib/whatsapp";
import { after } from "next/server";
import { depositFor, HOLD_MINUTES } from "@/lib/deposit-rules";
import { ShopMpError, startDepositCheckout } from "@/lib/deposit";
import { stampState } from "@/lib/caja";
import { walletOffered } from "@/lib/wallet";
import { publicSettings } from "@/lib/data";
import { serviceForBooking } from "@/lib/pro-services";

const originOf = (request: Request) => {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? url.host;
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
};

export const dynamic = "force-dynamic";

class Taken extends Error {}

// A client books: checks the hour is still free (inside one transaction) and saves it.
// The database itself refuses two overlapping bookings for one barber (exclusion constraint).
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body) return fail("Solicitud no válida.");
  const shop = await publicShop(body.shop);
  if (!shop) return fail("Salón no encontrada.", 404);
  if (isUnpublished(shop)) return fail("Esta página de reservas todavía no está publicada.", 403);
  if (isSuspended(shop)) return fail("Este salón no está recibiendo reservas en línea.", 403);
  const name = text(body.name, 100);
  const phoneRaw = text(body.phone, 30);
  const email = text(body.email, 160).toLowerCase();
  const date = body.date;
  const time = body.time;
  if (name.length < 2) return fail("Escribe tu nombre.");
  const phone = toMobile(phoneRaw);
  if (!phone) return fail("Escribe tu número de WhatsApp (ej: +56 9 1234 5678).");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("Revisa tu correo.");
  if (!isDate(date) || !isTime(time)) return fail("Elige un día y una hora.");
  const barber = await getBarber(shop.id, int(body.barberId));
  if (!barber || !barber.active) return fail("Esa profesional no está disponible.", 404);
  const settings = shop;
  const depositConfig = publicSettings(shop).deposit;
  try {
    const saved = await tx(async (client) => {
      // Her own approved service (negative id: her price and duration) or, when she has none, a salon service.
      const service = await serviceForBooking(shop.id, barber.id, body.serviceId, { client });
      if (!service) throw new Error("Ese servicio no está disponible.");
      // One booking at a time per barber and day while we check and save.
      await client.query("select pg_advisory_xact_lock($1, $2)", [barber.id, Number(date.replaceAll("-", "")) % 2147483647]);
      const day = await availability({ barber, duration: Number(service.duration), date, step: settings.slotStep, bookingDays: settings.bookingDays, client });
      if (!day.slots.some((slot) => slot.time === time && slot.available)) throw new Taken();
      const start = toMin(time);
      // Abono al reservar: the booking waits "pendiente de pago" (slot held for 15 minutes) until Mercado Pago confirms.
      const deposit = depositFor(depositConfig, Number(service.price));
      const [row] = (await client.query(
        `insert into bm_bookings (barber_id, service_id, barber_name, service_name, price, duration, day, start_min, end_min, client_name, client_phone, client_email, shop_id, status, deposit_amount, deposit_status, hold_until, barber_service_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, case when $15::int > 0 then now() + make_interval(mins => ${HOLD_MINUTES}) end, $17) returning id, code, rsvp_token, hold_until`,
        [barber.id, service.id, barber.name, service.name, service.price, service.duration, date, start, start + Number(service.duration), name, phone, email, shop.id,
          deposit > 0 ? "pendiente_pago" : "confirmada", deposit, deposit > 0 ? "pending" : "none", service.proServiceId],
      )).rows;
      return { id: Number(row.id), code: String(row.code), rsvpToken: String(row.rsvp_token), holdUntil: row.hold_until ? new Date(row.hold_until).toISOString() : null, deposit,
        barber: barber.name, service: String(service.name), price: Number(service.price), duration: Number(service.duration), date, time };
    });
    if (saved.deposit > 0) {
      try {
        const payUrl = await startDepositCheckout(shop, { id: saved.id, rsvpToken: saved.rsvpToken, amount: saved.deposit, holdUntil: new Date(saved.holdUntil ?? Date.now() + HOLD_MINUTES * 60_000), service: saved.service, date, time, name, email }, originOf(request));
        return ok({ ...saved, payUrl });
      } catch (error) {
        // No checkout, no hold: the slot is given back right away.
        await q("delete from bm_bookings where id = $1 and shop_id = $2 and status = 'pendiente_pago'", [saved.id, shop.id]);
        console.error("deposit checkout failed:", error instanceof Error ? error.message : "error");
        return fail(error instanceof ShopMpError && error.status === 503 ? "Este salón no puede cobrar el abono ahora. Escríbele por WhatsApp." : "Mercado Pago no respondió. Inténtalo de nuevo en un momento.", 502);
      }
    }
    const stamps = await stampState(shop.id, shop.stampsEvery, phone).catch(() => null);
    // WhatsApp bot: "Listo <Nombre>, tu reserva quedó agendada…" when this phone wrote to the bot in the last 24 h.
    after(() => notifyBookingCreated(saved.id));
    // Native push to the barber's phone (only when Firebase is configured).
    after(() => sendBarberPush(shop.id, barber.id, bookingPush({ id: saved.id, clientName: name, service: saved.service, date, time })).then(() => undefined));
    return ok({ ...saved, stamps, wallet: Boolean(stamps) && walletOffered(shop) });
  } catch (error) {
    if (error instanceof Taken || (error as { code?: string }).code === "23P01") return fail("Esa hora se acaba de ocupar. Elige otra.", 409);
    if (error instanceof Error && error.message.startsWith("Ese servicio")) return fail(error.message, 404);
    console.error("booking failed", error);
    return fail("No pudimos guardar tu reserva. Inténtalo nuevamente.", 500);
  }
}

// Undo: whoever holds a booking's code can delete it within 15 minutes of making it
// (a wrong tap right after booking). After that, changes go through the barbershop.
export async function DELETE(request: Request) {
  const body = await request.json().catch(() => null);
  if (!isCode(body?.code)) return fail("Reserva no encontrada.", 404);
  const rows = await q("delete from bm_bookings where code = $1 and created_at > now() - interval '15 minutes' and deposit_status not in ('paid', 'paid_late') returning id", [body.code]);
  return rows.length ? ok() : fail("Esta reserva ya no se puede deshacer en línea. Escríbenos por WhatsApp.", 404);
}
