import { q } from "./db";
import { getShop, shopLook } from "./shop";
import { effectiveClip } from "./clips";
import type { Barber, Block, Booking, DayHours, PublicBarber, PublicService, PublicSettings, Schedule, Service, Settings } from "./types";
import { isTime, toTime } from "./time";

/** Bumped when stored images were re-processed in place (same ids), so browsers drop year-long cached copies. */
export const IMAGE_REV = 2;
export const imageUrl = (id: unknown) => (id ? `/api/img/${id}?v=${IMAGE_REV}` : "");

const DEFAULT_DAY: DayHours = { open: true, start: "10:00", end: "20:00", breaks: [] };
export function cleanSchedule(input: unknown): Schedule {
  const list = Array.isArray(input) ? input : [];
  return Array.from({ length: 7 }, (_, i) => {
    const raw = (list[i] ?? {}) as Partial<DayHours>;
    const start = isTime(raw.start) ? raw.start : DEFAULT_DAY.start;
    const end = isTime(raw.end) && raw.end > start ? raw.end : start < "20:00" ? "20:00" : "23:59";
    const breaks = (Array.isArray(raw.breaks) ? raw.breaks : [])
      .filter((b) => b && isTime(b.start) && isTime(b.end) && b.end > b.start)
      .slice(0, 4)
      .map((b) => ({ start: b.start, end: b.end }));
    return { open: i === 0 && list[i] === undefined ? false : Boolean(raw.open ?? true), start, end, breaks };
  });
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? "" : String(v));

/** One shop's settings (throws when the shop does not exist: callers pass ids from sessions or the database). */
export async function getSettings(shopId: number): Promise<Settings & { hasPassword: boolean }> {
  const shop = await getShop(shopId);
  if (!shop) throw new Error(`Salón ${shopId} no encontrada`);
  return shop;
}
export const publicSettings = (s: Settings): PublicSettings => ({ slug: s.slug, shopName: s.shopName, tagline: s.tagline, city: s.city, address: s.address, whatsapp: s.whatsapp, instagram: s.instagram, bookingDays: s.bookingDays,
  deposit: s.depositMode !== "off" && s.mpConnected && s.depositValue > 0 ? { mode: s.depositMode, value: s.depositValue } : null, look: shopLook(s) });

const barberFrom = (r: Row): Barber => ({
  id: Number(r.id), shopId: Number(r.shop_id), name: str(r.name), specialty: str(r.specialty), bio: str(r.bio), photoId: r.photo_id ? Number(r.photo_id) : null, photo: imageUrl(r.photo_id),
  sort: Number(r.sort), active: Boolean(r.active), schedule: cleanSchedule(r.schedule), email: str(r.email), phone: str(r.phone), hasLogin: Boolean(r.email && r.password_hash),
  commission: r.commission == null ? 50 : Number(r.commission),
});
export async function getBarbers(shopId: number, onlyActive = false): Promise<Barber[]> {
  return (await q<Row>(`select * from bm_barbers where shop_id = $1 and not deleted ${onlyActive ? "and active" : ""} order by sort, id`, [shopId])).map(barberFrom);
}
/** A barber of this shop (shopId required: a barber id from another shop finds nothing). */
export async function getBarber(shopId: number, id: number): Promise<Barber | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const [row] = await q<Row>("select * from bm_barbers where id = $1 and shop_id = $2 and not deleted", [id, shopId]);
  return row ? barberFrom(row) : null;
}
export const publicBarber = (b: Barber): PublicBarber => ({ id: b.id, name: b.name, specialty: b.specialty, bio: b.bio, photo: b.photo, workDays: b.schedule.map((d) => d.open) });

const serviceFrom = (r: Row): Service => ({
  id: Number(r.id), name: str(r.name), description: str(r.description), price: Number(r.price), duration: Number(r.duration),
  photoId: r.photo_id ? Number(r.photo_id) : null, photo: imageUrl(r.photo_id), caption: str(r.caption), sort: Number(r.sort), active: Boolean(r.active),
  clip: r.clip == null || r.clip === "" ? null : str(r.clip),
});
export async function getServices(shopId: number, onlyActive = false): Promise<Service[]> {
  return (await q<Row>(`select * from bm_services where shop_id = $1 and not deleted ${onlyActive ? "and active" : ""} order by sort, id`, [shopId])).map(serviceFrom);
}
export const publicService = (s: Service): PublicService => ({ id: s.id, name: s.name, description: s.description, price: s.price, duration: s.duration, photo: s.photo, caption: s.caption, clip: effectiveClip(s.clip, s.name) });

const blockFrom = (r: Row): Block => ({
  id: Number(r.id), barberId: r.barber_id == null ? null : Number(r.barber_id), startDate: str(r.start_date), endDate: str(r.end_date),
  startTime: r.start_time ? str(r.start_time) : null, endTime: r.end_time ? str(r.end_time) : null, reason: str(r.reason),
});
/** Blocks touching [from, to], of one barber plus the shop-wide ones (barberId undefined = all). */
export async function getBlocks(shopId: number, from: string, to: string, barberId?: number): Promise<Block[]> {
  const params: unknown[] = [from, to, shopId];
  let where = "end_date >= $1 and start_date <= $2 and shop_id = $3";
  if (barberId !== undefined) { params.push(barberId); where += " and (barber_id is null or barber_id = $4)"; }
  return (await q<Row>(`select id, barber_id, to_char(start_date,'YYYY-MM-DD') start_date, to_char(end_date,'YYYY-MM-DD') end_date, start_time, end_time, reason from bm_blocks where ${where} order by start_date, id`, params)).map(blockFrom);
}

export const bookingFrom = (r: Row): Booking => ({
  id: Number(r.id), barberId: Number(r.barber_id), serviceId: r.service_id == null ? null : Number(r.service_id), barberName: str(r.barber_name), serviceName: str(r.service_name),
  price: Number(r.price), duration: Number(r.duration), date: str(r.day), time: toTime(Number(r.start_min)), endTime: toTime(Number(r.end_min)),
  name: str(r.client_name), phone: str(r.client_phone), email: str(r.client_email), status: str(r.status) as Booking["status"], createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : str(r.created_at), code: str(r.code),
  waConfirmed: Boolean(r.wa_confirmed_at), barberConfirmed: Boolean(r.barber_confirmed_at), confirmChannel: r.confirm_channel ? str(r.confirm_channel) : null,
  source: r.source === "manual" ? "manual" : "online", reminded: Boolean(r.reminded_at),
  payMethod: r.pay_method ? (str(r.pay_method) as Booking["payMethod"]) : null, charged: r.charged == null ? null : Number(r.charged), tip: Number(r.tip) || 0, freeReward: Boolean(r.free_reward),
  productsTotal: Number(r.products_total) || 0,
  depositAmount: Number(r.deposit_amount) || 0, depositStatus: r.deposit_status ? str(r.deposit_status) : "none", holdUntil: r.hold_until instanceof Date ? r.hold_until.toISOString() : r.hold_until ? str(r.hold_until) : null,
  rsvpToken: r.rsvp_token ? str(r.rsvp_token) : undefined, rsvp: r.rsvp === "voy" || r.rsvp === "cancelo" ? r.rsvp : null,
  stampOk: Boolean(r.stamp_ok), stampCheck: r.stamp_check ? (str(r.stamp_check) as Booking["stampCheck"]) : null,
});
export const BOOKING_COLS = "id, shop_id, barber_id, service_id, barber_name, service_name, price, duration, to_char(day,'YYYY-MM-DD') as day, start_min, end_min, client_name, client_phone, client_email, status, created_at, code, wa_confirmed_at, barber_confirmed_at, confirm_channel, source, reminded_at, pay_method, charged, tip, free_reward, deposit_amount, deposit_status, hold_until, rsvp_token, rsvp, stamp_ok, stamp_check, (select coalesce(sum(x.total), 0) from bm_sales x where x.booking_id = bm_bookings.id and x.shop_id = bm_bookings.shop_id)::int as products_total";
export async function getBookings(shopId: number, from: string, to: string, barberId?: number): Promise<Booking[]> {
  const params: unknown[] = [from, to, shopId];
  let where = "day between $1 and $2 and shop_id = $3";
  if (barberId !== undefined) { params.push(barberId); where += " and barber_id = $4"; }
  return (await q<Row>(`select ${BOOKING_COLS} from bm_bookings where ${where} order by day, start_min, id`, params)).map(bookingFrom);
}
