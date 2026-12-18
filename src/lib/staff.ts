// Tools of the barber app and the owner panel: bookings added by hand (walk-ins), moving a booking,
// slots for the picker, the day-before reminders, client cards (history + private notes) and earnings.
// Every function is scoped to one shop; barberId (when given) limits it to that barber's own bookings.
import { availability } from "./availability";
import { stampState } from "./caja";
import { BOOKING_COLS, bookingFrom, getBarber } from "./data";
import { q, tx } from "./db";
import { text, toMobile } from "./http";
import { addDays, isDate, isTime, todayInChile, toMin } from "./time";
import type { Settings } from "./types";
import { serviceForBooking } from "./pro-services";

class Refused extends Error {}
const overlapError = (error: unknown) => (error as { code?: string }).code === "23P01";
const dayLock = (barberId: number, date: string) => [barberId, Number(date.replaceAll("-", "")) % 2147483647];

/** Partial or full-day blocks of the barber (or the whole shop) that overlap [start, end) on that day. */
async function blockedBy(client: { query: (sql: string, params: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }, shopId: number, barberId: number, date: string, start: number, end: number) {
  const { rows } = await client.query(
    "select start_time, end_time, reason from bm_blocks where shop_id = $1 and (barber_id is null or barber_id = $2) and start_date <= $3 and end_date >= $3",
    [shopId, barberId, date],
  );
  return rows.find((r) => !r.start_time || (toMin(String(r.start_time)) < end && start < toMin(String(r.end_time))));
}

/**
 * A booking the barber or the owner adds by hand (a walk-in, a phone call, "Agendar de nuevo").
 * Any time of the day is allowed (even outside opening hours), but never over another booking or a block.
 * Phone optional. Returns an error text or the new booking's id and code.
 */
export async function manualBooking(shop: Settings, barberId: number, body: Record<string, unknown>) {
  const barber = await getBarber(shop.id, barberId);
  if (!barber) return "Esa profesional no existe.";
  const name = text(body.name, 100);
  if (name.length < 2) return "Escribe el nombre del cliente.";
  const phoneRaw = text(body.phone, 30);
  const phone = phoneRaw ? toMobile(phoneRaw) : "";
  if (phone === null) return "Revisa el WhatsApp del cliente (ej: +56 9 1234 5678) o déjalo vacío.";
  const date = body.date;
  const time = body.time;
  if (!isDate(date) || !isTime(time)) return "Elige el día y la hora.";
  const today = todayInChile();
  if (date < addDays(today, -60) || date > addDays(today, 365)) return "Elige una fecha más cercana.";
  const start = toMin(time);
  try {
    return await tx(async (client) => {
      // Her own approved service (negative id) or any salon service (staff may book either).
      const service = await serviceForBooking(shop.id, barber.id, body.serviceId, { client, anyCatalog: true, includeInactive: true });
      if (!service) throw new Refused("Elige un servicio.");
      const duration = Math.round(Number(body.duration) || Number(service.duration));
      if (!(duration >= 5 && duration <= 600)) throw new Refused("La duración debe estar entre 5 y 600 minutos.");
      const end = start + duration;
      if (end > 24 * 60) throw new Refused("La cita termina después de medianoche.");
      await client.query("select pg_advisory_xact_lock($1, $2)", dayLock(barber.id, date));
      const block = await blockedBy(client, shop.id, barber.id, date, start, end);
      if (block) throw new Refused(`Ese horario está bloqueado${block.reason ? ` (${block.reason})` : ""}.`);
      const [row] = (await client.query(
        `insert into bm_bookings (shop_id, barber_id, service_id, barber_name, service_name, price, duration, day, start_min, end_min, client_name, client_phone, client_email, source, barber_confirmed_at, confirm_channel, barber_service_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'','manual',now(),'app',$13) returning id, code`,
        [shop.id, barber.id, service.id, barber.name, service.name, service.price, duration, date, start, end, name, phone, service.proServiceId],
      )).rows;
      return { id: Number(row.id), code: String(row.code) };
    });
  } catch (error) {
    if (error instanceof Refused) return error.message;
    if (overlapError(error)) return "Ese horario se cruza con otra cita.";
    throw error;
  }
}

/** Free start times of one barber's day for a service length (the same rules clients see), for the pickers. */
export async function staffSlots(shop: Settings, barberId: number, date: unknown, duration: unknown, ignoreBookingId?: number) {
  const barber = await getBarber(shop.id, barberId);
  if (!barber) return "Esa profesional no existe.";
  if (!isDate(date)) return "Elige un día.";
  const minutes = Math.round(Number(duration) || 30);
  if (!(minutes >= 5 && minutes <= 600)) return "Revisa la duración.";
  // Staff may look further ahead than clients.
  const day = await availability({ barber, duration: minutes, date, step: shop.slotStep, bookingDays: Math.max(shop.bookingDays, 120), ignoreBookingId });
  return { closed: day.closed, times: day.slots.filter((s) => s.available).map((s) => s.time) };
}

/**
 * "Cambiar hora": moves a booking to another free slot (availability-aware: inside the barber's hours, not over
 * another booking or a block). The owner may also hand it to another barber of the shop.
 */
export async function moveBooking(shop: Settings, id: number, body: Record<string, unknown>, onlyBarberId?: number) {
  const date = body.date;
  const time = body.time;
  if (!isDate(date) || !isTime(time)) return "Elige el nuevo día y la hora.";
  const params: unknown[] = [id, shop.id];
  if (onlyBarberId !== undefined) params.push(onlyBarberId);
  const [current] = await q<{ barber_id: number; duration: number; status: string }>(
    `select barber_id, duration, status from bm_bookings where id = $1 and shop_id = $2 ${onlyBarberId !== undefined ? "and barber_id = $3" : ""}`, params);
  if (!current) return "No encontramos esa reserva.";
  if (current.status === "cancelada") return "Esa reserva está cancelada.";
  const targetId = onlyBarberId ?? (Number(body.barberId) || Number(current.barber_id));
  const barber = await getBarber(shop.id, targetId);
  if (!barber) return "Esa profesional no existe.";
  try {
    return await tx(async (client) => {
      await client.query("select pg_advisory_xact_lock($1, $2)", dayLock(barber.id, date));
      const day = await availability({ barber, duration: Number(current.duration), date, step: shop.slotStep, bookingDays: Math.max(shop.bookingDays, 120), client, ignoreBookingId: barber.id === Number(current.barber_id) ? id : undefined });
      if (!day.slots.some((s) => s.time === time && s.available)) throw new Refused("Esa hora no está libre. Elige otra.");
      const start = toMin(time);
      const { rows } = await client.query(
        `update bm_bookings set day = $1, start_min = $2, end_min = $2 + duration, barber_id = $3, barber_name = $4, moved_at = now(), reminded_at = null
          where id = $5 and shop_id = $6 returning ${BOOKING_COLS}`,
        [date, start, barber.id, barber.name, id, shop.id],
      );
      if (!rows.length) throw new Refused("No encontramos esa reserva.");
      return { booking: bookingFrom(rows[0]) };
    });
  } catch (error) {
    if (error instanceof Refused) return error.message;
    if (overlapError(error)) return "Esa hora se cruza con otra cita.";
    throw error;
  }
}

/** The barber opened WhatsApp with the day-before reminder: remember it so the list shows "✓ Recordado". */
export async function markReminded(shopId: number, id: number, barberId?: number) {
  const params: unknown[] = [id, shopId];
  if (barberId !== undefined) params.push(barberId);
  const rows = await q(`update bm_bookings set reminded_at = now() where id = $1 and shop_id = $2 ${barberId !== undefined ? "and barber_id = $3" : ""} returning id`, params);
  return rows.length ? null : "No encontramos esa reserva.";
}

// ——— Ficha del cliente ———
/** A client is found by phone ("+569…") inside the shop; walk-ins without phone by name. */
export function clientKey(phone: unknown, name: unknown) {
  const p = typeof phone === "string" ? toMobile(phone.trim()) : null;
  if (p) return { key: p, phone: p, name: "" };
  const n = text(name, 100).toLowerCase().replace(/\s+/g, " ");
  return n.length >= 2 ? { key: `nombre:${n}`, phone: "", name: n } : null;
}

export async function clientProfile(shopId: number, phone: unknown, name: unknown, stampsEvery = 0) {
  const who = clientKey(phone, name);
  if (!who) return "Cliente no encontrado.";
  const rows = who.phone
    ? await q(`select ${BOOKING_COLS} from bm_bookings where shop_id = $1 and client_phone = $2 order by day desc, start_min desc limit 60`, [shopId, who.phone])
    : await q(`select ${BOOKING_COLS} from bm_bookings where shop_id = $1 and client_phone = '' and lower(regexp_replace(trim(client_name), '\\s+', ' ', 'g')) = $2 order by day desc, start_min desc limit 60`, [shopId, who.name]);
  const visits = rows.map(bookingFrom);
  const [note] = await q<{ note: string; updated_at: Date }>("select note, updated_at from bm_client_notes where shop_id = $1 and client_key = $2", [shopId, who.key]);
  const done = visits.filter((v) => v.status === "realizada");
  const today = todayInChile();
  const stamps = who.phone ? await stampState(shopId, stampsEvery, who.phone) : null;
  return {
    key: who.key,
    stamps,
    name: visits[0]?.name ?? text(name, 100),
    phone: who.phone,
    note: note?.note ?? "",
    noteUpdatedAt: note?.updated_at ? new Date(note.updated_at).toISOString() : null,
    visits,
    stats: {
      done: done.length,
      spent: done.reduce((sum, v) => sum + (v.charged ?? v.price) + (v.tip ?? 0) + (v.productsTotal ?? 0), 0),
      cancelled: visits.filter((v) => v.status === "cancelada").length,
      lastVisit: done[0]?.date ?? visits.find((v) => v.date <= today && v.status !== "cancelada")?.date ?? null,
      next: [...visits].reverse().find((v) => v.date >= today && v.status === "confirmada") ?? null,
      lastServiceId: visits.find((v) => v.status !== "cancelada")?.serviceId ?? null,
    },
  };
}

/** Private note about a client (only staff of the shop ever see it). Only clients the shop has a booking of. */
export async function saveClientNote(shopId: number, phone: unknown, name: unknown, note: unknown) {
  const who = clientKey(phone, name);
  if (!who) return "Cliente no encontrado.";
  const [known] = who.phone
    ? await q("select 1 from bm_bookings where shop_id = $1 and client_phone = $2 limit 1", [shopId, who.phone])
    : await q("select 1 from bm_bookings where shop_id = $1 and client_phone = '' and lower(regexp_replace(trim(client_name), '\\s+', ' ', 'g')) = $2 limit 1", [shopId, who.name]);
  if (!known) return "Cliente no encontrado.";
  const value = typeof note === "string" ? note.replace(/\r/g, "").trim().slice(0, 1000) : "";
  await q(`insert into bm_client_notes (shop_id, client_key, note) values ($1, $2, $3)
           on conflict (shop_id, client_key) do update set note = excluded.note, updated_at = now()`, [shopId, who.key, value]);
  return null;
}

/** Tomorrow's bookings still to remind (with phone, active), per barber: for the evening push. */
export async function tomorrowToRemind() {
  const tomorrow = addDays(todayInChile(), 1);
  return {
    tomorrow,
    rows: await q<{ shop_id: number; barber_id: number; n: number }>(
      `select k.shop_id, k.barber_id, count(*)::int n from bm_bookings k
         join bm_barbers b on b.id = k.barber_id and b.shop_id = k.shop_id
         join bm_shops s on s.id = k.shop_id
        where k.day = $1 and k.status = 'confirmada' and k.client_phone <> '' and k.reminded_at is null
          and not b.deleted and b.active and (s.exempt or s.plan_status <> 'suspended')
          and (b.reminder_push_on is distinct from $1::date)
        group by k.shop_id, k.barber_id`, [tomorrow]),
  };
}

