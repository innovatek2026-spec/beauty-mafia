// Servicios por profesional. Each professional may keep her own services (name, price, duration; optionally
// copied from the salon's catalog). Every new service or change waits as "pendiente" until the owner approves it
// in /admin; meanwhile clients keep seeing the approved version (or nothing, for a new one).
// A professional with no approved services of her own offers the salon's catalog (as before).
//
// Outside this file an own service travels with a NEGATIVE id (-<bm_barber_services.id>), so the booking page,
// /api/availability, /api/bookings and the staff "agendar" sheet tell it apart from a salon service (positive id)
// without new fields. bm_bookings keeps the snapshot (name, price, duration) as always, plus barber_service_id.
import type { PoolClient } from "pg";
import { q, tx } from "./db";
import { effectiveClip } from "./clips";
import { imageUrl } from "./data";
import { int, text } from "./http";
import type { PublicService } from "./types";

export const MAX_PRO_SERVICES = 40;

export type ProServiceStatus = "aprobado" | "pendiente" | "nuevo" | "rechazado";
/** A professional's service as she (and the owner) sees it: the approved version plus any pending change. */
export type ProService = {
  id: number; barberId: number; baseServiceId: number | null;
  approved: { name: string; description: string; price: number; duration: number } | null;
  pending: { action: "save" | "delete"; name: string; description: string; price: number; duration: number; at: string } | null;
  rejected: { at: string; note: string } | null;
  status: ProServiceStatus;
};
/** One pending request for the owner's list. */
export type ProRequest = ProService & { barberName: string };

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? "" : String(v));
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : str(v));

const fromRow = (r: Row): ProService => {
  const approved = r.name == null ? null : { name: str(r.name), description: str(r.description), price: Number(r.price), duration: Number(r.duration) };
  const pending = r.pending_action === "save" || r.pending_action === "delete"
    ? { action: r.pending_action, name: r.pending_action === "delete" ? approved?.name ?? "" : str(r.pending_name), description: r.pending_action === "delete" ? approved?.description ?? "" : str(r.pending_description),
        price: r.pending_action === "delete" ? approved?.price ?? 0 : Number(r.pending_price), duration: r.pending_action === "delete" ? approved?.duration ?? 0 : Number(r.pending_duration), at: iso(r.pending_at) } as ProService["pending"]
    : null;
  const rejected = r.rejected_at ? { at: iso(r.rejected_at), note: str(r.rejected_note) } : null;
  const status: ProServiceStatus = pending ? (approved ? "pendiente" : "nuevo") : approved ? "aprobado" : "rechazado";
  return { id: Number(r.id), barberId: Number(r.barber_id), baseServiceId: r.base_service_id == null ? null : Number(r.base_service_id), approved, pending, rejected, status };
};

/** Every (not deleted) own service of one professional, or of the whole salon (barberId undefined). */
export async function listProServices(shopId: number, barberId?: number): Promise<ProService[]> {
  const params: unknown[] = [shopId];
  let where = "shop_id = $1 and not deleted";
  if (barberId !== undefined) { params.push(barberId); where += " and barber_id = $2"; }
  return (await q<Row>(`select * from bm_barber_services where ${where} order by barber_id, sort, id`, params)).map(fromRow);
}

/** The owner's "por aprobar" list (newest last), with the professional's name. */
export async function pendingRequests(shopId: number): Promise<ProRequest[]> {
  const rows = await q<Row>(
    `select s.*, b.name as barber_name from bm_barber_services s join bm_barbers b on b.id = s.barber_id and b.shop_id = s.shop_id
     where s.shop_id = $1 and not s.deleted and not b.deleted and s.pending_action is not null order by s.pending_at, s.id`, [shopId]);
  return rows.map((r) => ({ ...fromRow(r), barberName: str(r.barber_name) }));
}

/** Approved own services of each active professional of the salon, ready for the booking page (negative ids). */
export async function publicProServices(shopId: number): Promise<Map<number, PublicService[]>> {
  const rows = await q<Row>(
    `select s.id, s.barber_id, s.name, s.description, s.price, s.duration, s.base_service_id, c.photo_id, c.caption, c.clip
     from bm_barber_services s left join bm_services c on c.id = s.base_service_id and c.shop_id = s.shop_id
     where s.shop_id = $1 and not s.deleted and s.name is not null order by s.barber_id, s.sort, s.id`, [shopId]);
  const out = new Map<number, PublicService[]>();
  for (const r of rows) {
    const name = str(r.name);
    const list = out.get(Number(r.barber_id)) ?? [];
    list.push({ id: -Number(r.id), name, description: str(r.description), price: Number(r.price), duration: Number(r.duration), photo: imageUrl(r.photo_id), caption: str(r.caption),
      clip: effectiveClip(r.clip == null || r.clip === "" ? null : str(r.clip), name), baseId: r.base_service_id == null ? null : Number(r.base_service_id) });
    out.set(Number(r.barber_id), list);
  }
  return out;
}

export type ChosenService = { id: number | null; proServiceId: number | null; name: string; price: number; duration: number };
type Runner = Pick<PoolClient, "query">;
const viaQ: Runner = { query: (async (sql: string, params: unknown[]) => ({ rows: await q(sql, params) })) as unknown as Runner["query"] };

/**
 * The service a booking uses for this professional. Negative id = one of her own approved services.
 * Positive id = a salon service, allowed only while she has no approved services of her own
 * (staff may still pick any salon service: anyCatalog). Returns null when it is not bookable.
 */
export async function serviceForBooking(shopId: number, barberId: number, serviceId: unknown, opts: { client?: Runner; anyCatalog?: boolean; includeInactive?: boolean } = {}): Promise<ChosenService | null> {
  const run = opts.client ?? viaQ;
  const id = int(serviceId);
  if (!Number.isInteger(id) || id === 0) return null;
  if (id < 0) {
    const { rows: [r] } = await run.query("select id, base_service_id, name, price, duration from bm_barber_services where id = $1 and shop_id = $2 and barber_id = $3 and not deleted and name is not null", [-id, shopId, barberId]);
    return r ? { id: r.base_service_id == null ? null : Number(r.base_service_id), proServiceId: Number(r.id), name: String(r.name), price: Number(r.price), duration: Number(r.duration) } : null;
  }
  if (!opts.anyCatalog) {
    const { rows: [own] } = await run.query("select 1 from bm_barber_services where shop_id = $1 and barber_id = $2 and not deleted and name is not null limit 1", [shopId, barberId]);
    if (own) return null;
  }
  const { rows: [s] } = await run.query(`select id, name, price, duration from bm_services where id = $1 and shop_id = $2 and not deleted ${opts.includeInactive ? "" : "and active"}`, [id, shopId]);
  return s ? { id: Number(s.id), proServiceId: null, name: String(s.name), price: Number(s.price), duration: Number(s.duration) } : null;
}

type Fields = { name: string; description: string; price: number; duration: number };
function readFields(body: Record<string, unknown>): Fields | string {
  const name = text(body.name, 60);
  const price = int(body.price);
  const duration = int(body.duration);
  if (name.length < 2) return "Escribe el nombre del servicio.";
  if (!(price >= 0 && price <= 10_000_000)) return "Revisa el precio.";
  if (!(duration >= 5 && duration <= 600)) return "La duración debe estar entre 5 y 600 minutos.";
  return { name, description: text(body.description, 140), price, duration };
}

/** The professional creates or edits one of her services: it waits for the owner's approval. */
export async function requestSave(shopId: number, barberId: number, body: Record<string, unknown>): Promise<string | null> {
  const fields = readFields(body);
  if (typeof fields === "string") return fields;
  const id = int(body.id);
  if (id > 0) {
    const [row] = await q<Row>("select name, description, price, duration from bm_barber_services where id = $1 and shop_id = $2 and barber_id = $3 and not deleted", [id, shopId, barberId]);
    if (!row) return "Ese servicio no existe.";
    // Same as the approved version: any waiting change is simply withdrawn.
    if (row.name != null && str(row.name) === fields.name && str(row.description) === fields.description && Number(row.price) === fields.price && Number(row.duration) === fields.duration) {
      await q("update bm_barber_services set pending_action = null, pending_at = null where id = $1 and shop_id = $2", [id, shopId]);
      return null;
    }
    await q(`update bm_barber_services set pending_action = 'save', pending_name = $1, pending_description = $2, pending_price = $3, pending_duration = $4, pending_at = now(),
      rejected_at = null, rejected_note = '' where id = $5 and shop_id = $6 and barber_id = $7`, [fields.name, fields.description, fields.price, fields.duration, id, shopId, barberId]);
    return null;
  }
  const [count] = await q<{ n: number }>("select count(*)::int n from bm_barber_services where shop_id = $1 and barber_id = $2 and not deleted", [shopId, barberId]);
  if (Number(count?.n) >= MAX_PRO_SERVICES) return `Puedes tener hasta ${MAX_PRO_SERVICES} servicios.`;
  let base: number | null = null;
  if (int(body.baseServiceId) > 0) {
    const [svc] = await q<{ id: number }>("select id from bm_services where id = $1 and shop_id = $2 and not deleted", [int(body.baseServiceId), shopId]);
    base = svc ? Number(svc.id) : null;
  }
  await q(`insert into bm_barber_services (shop_id, barber_id, base_service_id, pending_action, pending_name, pending_description, pending_price, pending_duration, pending_at, sort)
    values ($1, $2, $3, 'save', $4, $5, $6, $7, now(), (select coalesce(max(sort), 0) + 1 from bm_barber_services where shop_id = $1 and barber_id = $2))`,
    [shopId, barberId, base, fields.name, fields.description, fields.price, fields.duration]);
  return null;
}

/** The professional removes a service: a never-approved one goes at once; an approved one waits for the owner. */
export async function requestDelete(shopId: number, barberId: number, id: number): Promise<string | null> {
  const [row] = await q<Row>("select name from bm_barber_services where id = $1 and shop_id = $2 and barber_id = $3 and not deleted", [id, shopId, barberId]);
  if (!row) return "Ese servicio no existe.";
  if (row.name == null) await q("update bm_barber_services set deleted = true, pending_action = null where id = $1 and shop_id = $2", [id, shopId]);
  else await q("update bm_barber_services set pending_action = 'delete', pending_at = now(), rejected_at = null, rejected_note = '' where id = $1 and shop_id = $2", [id, shopId]);
  return null;
}

/** The professional withdraws her waiting change (a never-approved service disappears). */
export async function withdrawRequest(shopId: number, barberId: number, id: number): Promise<string | null> {
  const [row] = await q<Row>("select name from bm_barber_services where id = $1 and shop_id = $2 and barber_id = $3 and not deleted", [id, shopId, barberId]);
  if (!row) return "Ese servicio no existe.";
  if (row.name == null) await q("update bm_barber_services set deleted = true, pending_action = null where id = $1 and shop_id = $2", [id, shopId]);
  else await q("update bm_barber_services set pending_action = null, pending_at = null where id = $1 and shop_id = $2", [id, shopId]);
  return null;
}

/** The owner approves or rejects a waiting change. */
export async function decide(shopId: number, id: number, approve: boolean, note: unknown): Promise<string | null> {
  return tx(async (client) => {
    const { rows: [row] } = await client.query("select * from bm_barber_services where id = $1 and shop_id = $2 and not deleted for update", [id, shopId]);
    if (!row) return "Esa solicitud ya no existe.";
    if (!row.pending_action) return "Esa solicitud ya fue revisada.";
    if (approve && row.pending_action === "delete") {
      await client.query("update bm_barber_services set deleted = true, pending_action = null, pending_at = null where id = $1 and shop_id = $2", [id, shopId]);
    } else if (approve) {
      await client.query(`update bm_barber_services set name = pending_name, description = coalesce(pending_description, ''), price = pending_price, duration = pending_duration, approved_at = now(),
        pending_action = null, pending_at = null, rejected_at = null, rejected_note = '' where id = $1 and shop_id = $2`, [id, shopId]);
    } else {
      await client.query("update bm_barber_services set pending_action = null, pending_at = null, rejected_at = now(), rejected_note = $3 where id = $1 and shop_id = $2", [id, shopId, text(note, 140)]);
    }
    return null;
  });
}

/** The owner removes a professional's service right away (no approval needed: it is her decision). */
export async function ownerRemove(shopId: number, id: number): Promise<string | null> {
  const rows = await q("update bm_barber_services set deleted = true, pending_action = null where id = $1 and shop_id = $2 and not deleted returning id", [id, shopId]);
  return rows.length ? null : "Ese servicio no existe.";
}

/** The professional hides a rejected new service from her list. */
export async function dismissRejected(shopId: number, barberId: number, id: number): Promise<string | null> {
  await q("update bm_barber_services set deleted = true where id = $1 and shop_id = $2 and barber_id = $3 and name is null and pending_action is null", [id, shopId, barberId]);
  return null;
}

/** The services a staff sheet offers for one professional: her approved own ones (negative ids), else the catalog. */
export async function staffServiceList(shopId: number, barberId: number, catalog: { id: number; name: string; price: number; duration: number }[]) {
  const own = (await publicProServices(shopId)).get(barberId) ?? [];
  return own.length ? own.map((s) => ({ id: s.id, name: s.name, price: s.price, duration: s.duration })) : catalog;
}
