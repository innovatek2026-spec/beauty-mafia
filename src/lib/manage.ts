// Changes shared by the owner panel and the barber portal. Every one is scoped to one shop.
import { clearCompletion } from "./caja";
import { q, tx } from "./db";
import { int, text } from "./http";
import { isDate, isTime } from "./time";

/** barberId null = a closure of the whole shop. The barber must belong to the shop. */
export async function addBlock(shopId: number, body: Record<string, unknown>, barberId: number | null) {
  const startDate = body.startDate;
  const endDate = body.endDate || body.startDate;
  if (!isDate(startDate) || !isDate(endDate) || endDate < startDate) return "Revisa las fechas.";
  const partial = Boolean(body.startTime || body.endTime);
  if (partial && (!isTime(body.startTime) || !isTime(body.endTime) || body.endTime <= body.startTime)) return "Revisa el horario del bloqueo.";
  if (barberId !== null) {
    const [own] = await q("select 1 from bm_barbers where id = $1 and shop_id = $2 and not deleted", [barberId, shopId]);
    if (!own) return "Esa profesional no existe.";
  }
  await q("insert into bm_blocks (shop_id, barber_id, start_date, end_date, start_time, end_time, reason) values ($1,$2,$3,$4,$5,$6,$7)", [shopId, barberId, startDate, endDate, partial ? body.startTime : null, partial ? body.endTime : null, text(body.reason, 120)]);
  return null;
}

export async function setBookingStatus(shopId: number, id: number, status: unknown, barberId?: number) {
  if (!["confirmada", "realizada", "cancelada"].includes(String(status))) return "Estado no válido.";
  const params: unknown[] = [id, shopId];
  let where = "id = $1 and shop_id = $2";
  if (barberId !== undefined) { params.push(barberId); where += " and barber_id = $3"; }
  try {
    return await tx(async (client) => {
      const { rows } = await client.query(`select status from bm_bookings where ${where} for update`, params);
      if (!rows.length) return "No encontramos esa reserva.";
      // Leaving "Realizada" undoes its payment, commission and products sold (stock back).
      if (rows[0].status === "realizada" && status !== "realizada") await clearCompletion(client, shopId, id);
      await client.query(`update bm_bookings set status = $${params.length + 1}${status === "confirmada" ? ", hold_until = null, deposit_status = case when deposit_status in ('pending', 'expired') then 'none' else deposit_status end" : ""} where ${where}`, [...params, status]);
      return null;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23P01") return "Esa hora ya está tomada por otra reserva.";
    throw error;
  }
}

/** An image id the shop may use (its own upload), or null. */
export async function ownImage(shopId: number, value: unknown) {
  const id = idOf(value);
  if (!id) return null;
  const [row] = await q("select 1 from bm_images where id = $1 and shop_id = $2", [id, shopId]);
  return row ? id : null;
}

export const idOf = (value: unknown) => { const n = int(value); return Number.isInteger(n) && n > 0 ? n : 0; };
