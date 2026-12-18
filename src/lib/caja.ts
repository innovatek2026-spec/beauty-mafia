// Caja y comisiones, productos, tarjeta de sellos y clientes que no vuelven.
// Every function is scoped to one shop; barberId (when given) limits it to that barber's own bookings.
import type { PoolClient } from "pg";
import { getBarber } from "./data";
import { q, tx } from "./db";
import { checkStampCode, consumeStampCode, StampCodeError } from "./stamp-code";
import { int, text, toMobile } from "./http";
import { addDays, isDate, todayInChile } from "./time";
import type { PayMethod, Product } from "./types";

class Refused extends Error {}

export const PAY_METHODS: PayMethod[] = ["efectivo", "transferencia", "tarjeta", "otro"];
export const PAY_LABEL: Record<string, string> = { efectivo: "Efectivo", transferencia: "Transferencia", tarjeta: "Tarjeta", otro: "Otro", mercadopago: "Abono online (Mercado Pago)", sin_registrar: "Sin registrar" };
const isMethod = (v: unknown): v is PayMethod => PAY_METHODS.includes(v as PayMethod);
const MAX_MONEY = 10_000_000;
type Client = Pick<PoolClient, "query">;

// ——— Productos ———
const productFrom = (r: Record<string, unknown>): Product => ({ id: Number(r.id), name: String(r.name), price: Number(r.price), stock: r.stock == null ? null : Number(r.stock), active: Boolean(r.active) });

export async function listProducts(shopId: number, onlyActive = false) {
  return (await q(`select id, name, price, stock, active from bm_products where shop_id = $1 and not deleted ${onlyActive ? "and active" : ""} order by sort, id`, [shopId])).map(productFrom);
}

export async function saveProduct(shopId: number, body: Record<string, unknown>) {
  const id = int(body.id) > 0 ? int(body.id) : 0;
  const name = text(body.name, 60);
  const price = int(body.price);
  const stockRaw = body.stock;
  const stock = stockRaw === null || stockRaw === undefined || stockRaw === "" ? null : int(stockRaw);
  if (name.length < 2) return "Escribe el nombre del producto.";
  if (!(price >= 0 && price <= MAX_MONEY)) return "Revisa el precio.";
  if (stock !== null && !(stock >= 0 && stock <= 100000)) return "Revisa el stock (o déjalo vacío).";
  if (id) {
    const rows = await q("update bm_products set name=$1, price=$2, stock=$3, active=$4 where id=$5 and shop_id=$6 and not deleted returning id", [name, price, stock, body.active !== false, id, shopId]);
    if (!rows.length) return "Ese producto no existe.";
  } else {
    const [{ n }] = await q<{ n: number }>("select count(*)::int n from bm_products where shop_id = $1 and not deleted", [shopId]);
    if (Number(n) >= 200) return "Máximo 200 productos.";
    await q("insert into bm_products (shop_id, name, price, stock, active, sort) values ($1,$2,$3,$4,$5,(select coalesce(max(sort),0)+1 from bm_products where shop_id=$1))", [shopId, name, price, stock, body.active !== false]);
  }
  return null;
}

export async function deleteProduct(shopId: number, id: number) {
  const rows = await q("update bm_products set deleted = true, active = false where id = $1 and shop_id = $2 returning id", [id, shopId]);
  return rows.length ? null : "Ese producto no existe.";
}

type Line = { productId: number; qty: number };
function cleanLines(input: unknown): Line[] | string {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input) || input.length > 30) return "Revisa los productos.";
  const merged = new Map<number, number>();
  for (const raw of input) {
    const productId = int((raw as Line)?.productId);
    const qty = int((raw as Line)?.qty);
    if (!(productId > 0) || !(qty >= 1 && qty <= 99)) return "Revisa los productos.";
    merged.set(productId, (merged.get(productId) ?? 0) + qty);
  }
  return [...merged].map(([productId, qty]) => ({ productId, qty }));
}

/** Gives back the stock of a booking's sales and deletes them (re-recording a payment, or "Reactivar"). */
async function undoSales(client: Client, shopId: number, bookingId: number) {
  const { rows } = await client.query("delete from bm_sales where shop_id = $1 and booking_id = $2 returning product_id, qty", [shopId, bookingId]);
  for (const r of rows) if (r.product_id) await client.query("update bm_products set stock = stock + $1 where id = $2 and shop_id = $3 and stock is not null", [r.qty, r.product_id, shopId]);
}

/** Saves sales lines (the shop's own products only), decrementing stock; refuses selling more than there is. */
async function addSales(client: Client, shopId: number, lines: Line[], meta: { bookingId: number | null; barberId: number | null; method: PayMethod; day: string }) {
  let total = 0;
  for (const line of lines) {
    const { rows } = await client.query(
      "update bm_products set stock = case when stock is null then null else stock - $1 end where id = $2 and shop_id = $3 and not deleted and (stock is null or stock >= $1) returning id, name, price, stock",
      [line.qty, line.productId, shopId]);
    if (!rows.length) {
      const { rows: found } = await client.query("select name, stock from bm_products where id = $1 and shop_id = $2 and not deleted", [line.productId, shopId]);
      if (!found.length) throw new Refused("Ese producto no existe.");
      throw new Refused(`Solo quedan ${found[0].stock} de ${found[0].name}.`);
    }
    const p = rows[0];
    const lineTotal = Number(p.price) * line.qty;
    total += lineTotal;
    await client.query("insert into bm_sales (shop_id, booking_id, barber_id, product_id, name, unit_price, qty, total, pay_method, day) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
      [shopId, meta.bookingId, meta.barberId, p.id, p.name, p.price, line.qty, lineTotal, meta.method, meta.day]);
  }
  return total;
}

/** A sale without a booking (Caja › "Venta suelta"), owner only. */
export async function looseSale(shopId: number, body: Record<string, unknown>) {
  const lines = cleanLines(body.products);
  if (typeof lines === "string") return lines;
  if (!lines.length) return "Agrega al menos un producto.";
  const method = isMethod(body.method) ? body.method : null;
  if (!method) return "Elige cómo pagó.";
  const barberId = int(body.barberId) > 0 ? int(body.barberId) : null;
  if (barberId && !(await getBarber(shopId, barberId))) return "Esa profesional no existe.";
  try {
    const total = await tx((client) => addSales(client, shopId, lines, { bookingId: null, barberId, method, day: todayInChile() }));
    return { ok: true, total };
  } catch (error) {
    if (error instanceof Refused) return error.message;
    throw error;
  }
}

// ——— Tarjeta de sellos ———
const ts = "(day + make_interval(mins => start_min))";
/** Stamps of one client (phone "+569…"): verified realizadas (stamp_ok) since the last free one. */
export async function stampState(shopId: number, every: number, phone: string, excludeId = 0, client?: Client) {
  if (!(every > 0) || !phone) return null;
  const sql = `select count(*)::int n from bm_bookings b where shop_id = $1 and client_phone = $2 and status = 'realizada' and stamp_ok and not free_reward and id <> $3
      and ${ts} > coalesce((select max(f.day + make_interval(mins => f.start_min)) from bm_bookings f where f.shop_id = $1 and f.client_phone = $2 and f.free_reward and f.status = 'realizada' and f.id <> $3), '-infinity'::timestamp)`;
  const rows = client ? (await client.query(sql, [shopId, phone, excludeId])).rows : await q(sql, [shopId, phone, excludeId]);
  const count = Number(rows[0]?.n) || 0;
  return { every, count, due: count >= every };
}

/** Phones of the shop whose next visit is free (for the "Este servicio es gratis" badge). */
export async function rewardPhones(shopId: number, every: number) {
  if (!(every > 0)) return [];
  const rows = await q<{ client_phone: string }>(
    `select b.client_phone from bm_bookings b where b.shop_id = $1 and b.client_phone <> '' and b.status = 'realizada' and b.stamp_ok and not b.free_reward
       and (b.day + make_interval(mins => b.start_min)) > coalesce((select max(f.day + make_interval(mins => f.start_min)) from bm_bookings f where f.shop_id = b.shop_id and f.client_phone = b.client_phone and f.free_reward and f.status = 'realizada'), '-infinity'::timestamp)
     group by b.client_phone having count(*) >= $2 limit 500`, [shopId, every]);
  return rows.map((r) => String(r.client_phone));
}

export async function saveStamps(shopId: number, every: unknown) {
  const n = int(every);
  if (!(n === 0 || (n >= 2 && n <= 30))) return "Elige cada cuántos servicios (2 a 30) o apágala.";
  await q("update bm_shops set stamps_every = $1, updated_at = now() where id = $2", [n, shopId]);
  return null;
}

// ——— Marcar realizada con pago ———
/**
 * "Realizada" with how it was paid: method, amount charged (default the service price; 0 when it is the free
 * cut of the stamp card), tip and products sold. Re-recording replaces the previous payment and sales.
 */
export async function completeBooking(shop: { id: number; stampsEvery: number }, id: number, body: Record<string, unknown>, barberId?: number) {
  const method = isMethod(body.method) ? body.method : null;
  if (!method) return "Elige cómo pagó.";
  const lines = cleanLines(body.products);
  if (typeof lines === "string") return lines;
  const tip = body.tip === undefined || body.tip === "" || body.tip === null ? 0 : int(body.tip);
  if (!(tip >= 0 && tip <= 1_000_000)) return "Revisa la propina.";
  // Sello verificado: the code the client dictated (one attempt, counted even if the Realizada is not saved).
  let codeId = 0;
  if (body.stampCode !== undefined && body.stampCode !== null && body.stampCode !== "" && shop.stampsEvery > 0) {
    try { codeId = await checkStampCode(shop.id, id, body.stampCode, barberId); }
    catch (error) { if (error instanceof StampCodeError) return error.message; throw error; }
  }
  try {
    return await tx(async (client) => {
      const params: unknown[] = [id, shop.id];
      if (barberId !== undefined) params.push(barberId);
      const { rows } = await client.query(
        `select b.id, b.barber_id, b.price, b.status, b.client_phone, b.free_reward, b.stamp_ok, b.stamp_check, to_char(b.day,'YYYY-MM-DD') as day, coalesce(br.commission, 50) as commission
           from bm_bookings b left join bm_barbers br on br.id = b.barber_id and br.shop_id = b.shop_id
          where b.id = $1 and b.shop_id = $2 ${barberId !== undefined ? "and b.barber_id = $3" : ""} for update of b`, params);
      const booking = rows[0];
      if (!booking) throw new Refused("No encontramos esa reserva.");
      if (!["confirmada", "realizada"].includes(String(booking.status))) throw new Refused("Esa reserva no está activa.");
      const stampsApply = shop.stampsEvery > 0 && Boolean(booking.client_phone);
      const wasVerified = booking.status === "realizada" && Boolean(booking.stamp_ok);
      const verified = codeId > 0 && stampsApply ? await consumeStampCode(client, codeId, id) : false;
      if (codeId > 0 && stampsApply && !verified) throw new Refused("Ese código ya se usó. Envía uno nuevo.");
      let free = body.freeReward === true;
      if (free && !booking.free_reward) {
        // Redeeming the free cut needs the same proof as a stamp: the code (or a visit already verified).
        if (!verified && !wasVerified) throw new Refused("Para canjear el servicio gratis, confirma primero el código que le llegó al cliente.");
        const stamps = await stampState(shop.id, shop.stampsEvery, String(booking.client_phone), id, client);
        if (!stamps?.due) throw new Refused("Este cliente todavía no tiene un servicio gratis.");
      }
      if (!shop.stampsEvery && !booking.free_reward) free = false;
      const charged = body.charged === undefined || body.charged === "" || body.charged === null ? (free ? 0 : Number(booking.price)) : int(body.charged);
      if (!(charged >= 0 && charged <= MAX_MONEY)) throw new Refused("Revisa el monto cobrado.");
      // Only a verified visit counts as a stamp. Re-recording a payment keeps what the visit already had.
      const stampOk = verified || wasVerified;
      const stampCheck = verified ? "codigo" : booking.status === "realizada" && booking.stamp_check ? String(booking.stamp_check) : stampsApply ? "sin_sello" : null;
      await undoSales(client, shop.id, id);
      const productsTotal = await addSales(client, shop.id, lines, { bookingId: id, barberId: Number(booking.barber_id), method, day: String(booking.day) });
      await client.query(
        `update bm_bookings set status = 'realizada', pay_method = $1, charged = $2, tip = $3, free_reward = $4, commission_pct = coalesce(commission_pct, $5), done_at = coalesce(done_at, now()),
                stamp_ok = $8, stamp_check = $9, stamp_verified_at = case when $10 then now() else stamp_verified_at end
          where id = $6 and shop_id = $7`, [method, charged, tip, free, Number(booking.commission), id, shop.id, stampOk, stampCheck, verified]);
      const stamps = stampsApply ? await stampState(shop.id, shop.stampsEvery, String(booking.client_phone), 0, client) : null;
      return { ok: true, charged, tip, productsTotal, total: charged + tip + productsTotal, stampVerified: stampOk, stampCheck, stamps };
    });
  } catch (error) {
    if (error instanceof Refused) return error.message;
    throw error;
  }
}

/** A booking leaves "Realizada" (Reactivar/Cancelar): payment, commission and sales are undone (stock back). */
export async function clearCompletion(client: Client, shopId: number, id: number) {
  await undoSales(client, shopId, id);
  // The stamp goes too: a visit marked Realizada again needs a new code (stamps done before v7 included).
  await client.query("update bm_bookings set pay_method = null, charged = null, tip = 0, free_reward = false, commission_pct = null, done_at = null, stamp_ok = false, stamp_check = null, stamp_verified_at = null where id = $1 and shop_id = $2", [id, shopId]);
}

export async function setCommission(shopId: number, barberId: number, pct: unknown) {
  const value = int(pct);
  if (!(value >= 0 && value <= 100)) return "La comisión va de 0 a 100 %.";
  const rows = await q("update bm_barbers set commission = $1 where id = $2 and shop_id = $3 and not deleted returning id", [value, barberId, shopId]);
  return rows.length ? null : "Esa profesional no existe.";
}

// ——— Caja: cierre del día / semana / mes ———
const mondayOf = (date: string) => addDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7));
const monthEnd = (date: string) => addDays(`${addDays(`${date.slice(0, 8)}01`, 32).slice(0, 8)}01`, -1);
export function periodRange(period: unknown, date: unknown) {
  const anchor = isDate(date) ? date : todayInChile();
  if (period === "semana") { const from = mondayOf(anchor); return { period: "semana" as const, from, to: addDays(from, 6) }; }
  if (period === "mes") { const from = `${anchor.slice(0, 8)}01`; return { period: "mes" as const, from, to: monthEnd(anchor) }; }
  return { period: "dia" as const, from: anchor, to: anchor };
}

type DoneRow = { amount: number; price: number; pct: number; free_reward: boolean };
/**
 * The barber's commission. A free cut of the stamp card is paid by the shop: the barber still earns his
 * commission on the service's regular price, and that amount is the free cut's cost to the local.
 */
const commissionOf = (r: DoneRow) => Math.round(((r.free_reward ? r.price : r.amount) * r.pct) / 100);

async function doneRows(shopId: number, from: string, to: string, barberId?: number) {
  const params: unknown[] = [shopId, from, to];
  if (barberId !== undefined) params.push(barberId);
  const rows = await q<Record<string, unknown>>(
    `select b.barber_id, b.barber_name, to_char(b.day,'YYYY-MM-DD') as day, coalesce(b.charged, b.price) as amount, b.price, b.tip, b.pay_method, b.free_reward, b.service_name,
            case when b.deposit_status in ('paid', 'paid_late') then b.deposit_amount else 0 end as deposit,
            coalesce(b.commission_pct, br.commission, 50) as pct
       from bm_bookings b left join bm_barbers br on br.id = b.barber_id and br.shop_id = b.shop_id
      where b.shop_id = $1 and b.status = 'realizada' and b.day between $2::date and $3::date ${barberId !== undefined ? "and b.barber_id = $4::int" : ""}`, params);
  return rows.map((r) => ({ barber_id: Number(r.barber_id), barber_name: String(r.barber_name), day: String(r.day), amount: Number(r.amount) || 0, price: Number(r.price) || 0, tip: Number(r.tip) || 0, pay_method: r.pay_method ? String(r.pay_method) : null,
    deposit: Number(r.deposit) || 0, pct: Number(r.pct), free_reward: Boolean(r.free_reward), service: String(r.service_name) }));
}

async function salesRows(shopId: number, from: string, to: string, barberId?: number) {
  const params: unknown[] = [shopId, from, to];
  if (barberId !== undefined) params.push(barberId);
  return (await q<Record<string, unknown>>(
    `select barber_id, name, qty, total, pay_method, to_char(day,'YYYY-MM-DD') as day from bm_sales where shop_id = $1 and day between $2::date and $3::date ${barberId !== undefined ? "and barber_id = $4::int" : ""}`, params))
    .map((r) => ({ barber_id: r.barber_id == null ? null : Number(r.barber_id), name: String(r.name), qty: Number(r.qty), total: Number(r.total), pay_method: String(r.pay_method), day: String(r.day) }));
}

export async function cashReport(shopId: number, periodInput: unknown, dateInput: unknown) {
  const { period, from, to } = periodRange(periodInput, dateInput);
  const [done, sales, barbers] = await Promise.all([
    doneRows(shopId, from, to), salesRows(shopId, from, to),
    q<{ id: number; name: string; commission: number }>("select id, name, commission from bm_barbers where shop_id = $1 and not deleted order by sort, id", [shopId]),
  ]);
  const method = new Map<string, number>();
  const addTo = (k: string, v: number) => { if (v) method.set(k, (method.get(k) ?? 0) + v); };
  const per = new Map<number, { barberId: number; name: string; count: number; services: number; tips: number; commission: number; local: number; products: number; free: number }>();
  const row = (id: number, name: string) => {
    if (!per.has(id)) per.set(id, { barberId: id, name, count: 0, services: 0, tips: 0, commission: 0, local: 0, products: 0, free: 0 });
    return per.get(id)!;
  };
  for (const r of done) {
    const online = Math.min(r.deposit, r.amount);
    addTo("mercadopago", online);
    addTo(r.pay_method ?? "sin_registrar", r.amount - online + r.tip);
    const p = row(r.barber_id, r.barber_name);
    const c = commissionOf(r);
    p.count += 1; p.services += r.amount; p.tips += r.tip; p.commission += c; p.local += r.amount - c; if (r.free_reward) p.free += 1;
  }
  const products = new Map<string, { name: string; qty: number; total: number }>();
  for (const s of sales) {
    addTo(s.pay_method, s.total);
    const p = products.get(s.name) ?? { name: s.name, qty: 0, total: 0 };
    p.qty += s.qty; p.total += s.total; products.set(s.name, p);
    if (s.barber_id) row(s.barber_id, barbers.find((b) => Number(b.id) === s.barber_id)?.name ?? "Profesional").products += s.total;
  }
  const sum = (f: (r: (typeof done)[number]) => number) => done.reduce((a, r) => a + f(r), 0);
  const services = sum((r) => r.amount);
  const tips = sum((r) => r.tip);
  const productsTotal = sales.reduce((a, s) => a + s.total, 0);
  const commissions = sum(commissionOf);
  const order = ["efectivo", "transferencia", "tarjeta", "otro", "mercadopago", "sin_registrar"];
  return {
    period, from, to, today: todayInChile(),
    totals: { count: done.length, services, tips, products: productsTotal, total: services + tips + productsTotal, commissions, local: services - commissions + productsTotal, free: done.filter((r) => r.free_reward).length,
      /** "Servicio gratis (sellos)": what the free cuts cost the local (the commissions it still pays) and their regular value. */
      freeCost: done.filter((r) => r.free_reward).reduce((a, r) => a + commissionOf(r) - r.amount, 0),
      freeValue: done.filter((r) => r.free_reward).reduce((a, r) => a + r.price, 0),
      unregistered: done.filter((r) => !r.pay_method).length },
    byMethod: order.filter((k) => method.has(k)).map((k) => ({ method: k, label: PAY_LABEL[k], amount: method.get(k)! })),
    perBarber: [...per.values()].sort((a, b) => b.services - a.services),
    products: [...products.values()].sort((a, b) => b.total - a.total),
    commissions: barbers.map((b) => ({ barberId: Number(b.id), name: String(b.name), pct: Number(b.commission) })),
  };
}

// ——— Ganancias (barber and owner): from "Realizada", with the amount actually charged ———
type Totals = { total: number; count: number };
export async function earningsData(shopId: number, barberId?: number) {
  const today = todayInChile();
  const week = mondayOf(today);
  const month = `${today.slice(0, 8)}01`;
  const prevMonth = `${addDays(month, -1).slice(0, 8)}01`;
  const from = [week, prevMonth].sort()[0];
  const [done, sales] = await Promise.all([doneRows(shopId, from, today, barberId), salesRows(shopId, from, today, barberId)]);
  const inDay = (d: string) => d === today, inWeek = (d: string) => d >= week, inMonth = (d: string) => d >= month, inPrev = (d: string) => d < month;
  const pick = (rows: typeof done, f: (d: string) => boolean): Totals => { const l = rows.filter((r) => f(r.day)); return { total: l.reduce((a, r) => a + r.amount, 0), count: l.length }; };
  const money = (rows: typeof done, f: (d: string) => boolean, g: (r: (typeof done)[number]) => number) => rows.filter((r) => f(r.day)).reduce((a, r) => a + g(r), 0);
  const prod = (f: (d: string) => boolean) => sales.filter((s) => f(s.day)).reduce((a, s) => a + s.total, 0);
  const top = new Map<string, { name: string; count: number; total: number }>();
  for (const r of done.filter((x) => inMonth(x.day))) { const t = top.get(r.service) ?? { name: r.service, count: 0, total: 0 }; t.count += 1; t.total += r.amount; top.set(r.service, t); }
  const ids = [...new Set(done.map((r) => r.barber_id))];
  const perBarber = barberId !== undefined ? [] : ids.map((id) => {
    const rows = done.filter((r) => r.barber_id === id);
    return { barberId: id, name: rows[0].barber_name, day: pick(rows, inDay), week: pick(rows, inWeek), month: pick(rows, inMonth), commissionMonth: money(rows, inMonth, commissionOf), tipsMonth: money(rows, inMonth, (r) => r.tip) };
  }).sort((a, b) => b.month.total - a.month.total);
  const [unmarked] = await q<{ n: number }>(
    `select count(*)::int n from bm_bookings where shop_id = $1 and status = 'confirmada' and day >= $2::date and day < $3::date ${barberId !== undefined ? "and barber_id = $4::int" : ""}`,
    barberId !== undefined ? [shopId, month, today, barberId] : [shopId, month, today]);
  const extra = (f: (d: string) => boolean) => ({ commission: money(done, f, commissionOf), tips: money(done, f, (r) => r.tip), products: prod(f) });
  return {
    today, weekStart: week, monthStart: month,
    day: pick(done, inDay), week: pick(done, inWeek), month: pick(done, inMonth), prevMonth: pick(done, inPrev),
    extras: { day: extra(inDay), week: extra(inWeek), month: extra(inMonth), prevMonth: extra(inPrev) },
    commissionPct: barberId !== undefined ? (await getBarber(shopId, barberId))?.commission ?? 50 : null,
    topServices: [...top.values()].sort((a, b) => b.count - a.count || b.total - a.total).slice(0, 5),
    perBarber, unmarked: Number(unmarked?.n) || 0,
  };
}

// ——— Clientes que no vuelven ———
/**
 * Clients (by phone) whose last "Realizada" visit was `days` or more ago and who have nothing booked ahead.
 * For a barber: only clients whose last visit was with him.
 */
export async function lostClients(shopId: number, daysInput: unknown, barberId?: number) {
  const days = [30, 45, 60].includes(int(daysInput)) ? int(daysInput) : 30;
  const today = todayInChile();
  const limitDay = addDays(today, -days);
  const params: unknown[] = [shopId, limitDay, today];
  if (barberId !== undefined) params.push(barberId);
  const rows = await q<Record<string, unknown>>(
    `select g.*, n.invited_at from (
       select client_phone as phone, (array_agg(client_name order by day desc, start_min desc))[1] as name, to_char(max(day),'YYYY-MM-DD') as last_visit, count(*)::int as visits,
              (array_agg(service_name order by day desc, start_min desc))[1] as service, (array_agg(service_id order by day desc, start_min desc))[1] as service_id,
              (array_agg(barber_name order by day desc, start_min desc))[1] as barber, (array_agg(barber_id order by day desc, start_min desc))[1] as barber_id
         from bm_bookings where shop_id = $1 and status = 'realizada' and client_phone <> ''
        group by client_phone having max(day) <= $2::date
     ) g
     left join bm_client_notes n on n.shop_id = $1 and n.client_key = g.phone
     where not exists (select 1 from bm_bookings f where f.shop_id = $1 and f.client_phone = g.phone and f.day >= $3::date and f.status in ('confirmada', 'pendiente_pago'))
     ${barberId !== undefined ? "and g.barber_id = $4::int" : ""}
     order by g.last_visit desc limit 300`, params);
  return {
    days, today,
    clients: rows.map((r) => ({
      phone: String(r.phone), name: String(r.name), lastVisit: String(r.last_visit), visits: Number(r.visits), service: String(r.service ?? ""), serviceId: r.service_id == null ? null : Number(r.service_id),
      barber: String(r.barber ?? ""), barberId: Number(r.barber_id), invitedAt: r.invited_at ? new Date(String(r.invited_at)).toISOString() : null,
      daysAway: Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${String(r.last_visit)}T12:00:00Z`)) / 86_400_000),
    })),
  };
}

/** "Invitar a volver": remembers when (the WhatsApp itself opens on the staff's phone). */
export async function markInvited(shopId: number, phoneInput: unknown, barberId?: number) {
  const phone = typeof phoneInput === "string" ? toMobile(phoneInput) : null;
  if (!phone) return "Cliente no encontrado.";
  const params: unknown[] = [shopId, phone];
  if (barberId !== undefined) params.push(barberId);
  const [known] = await q(`select 1 from bm_bookings where shop_id = $1 and client_phone = $2 ${barberId !== undefined ? "and barber_id = $3" : ""} limit 1`, params);
  if (!known) return "Cliente no encontrado.";
  await q(`insert into bm_client_notes (shop_id, client_key, note, invited_at) values ($1, $2, '', now())
           on conflict (shop_id, client_key) do update set invited_at = now()`, [shopId, phone]);
  return null;
}
