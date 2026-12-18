import { q, tx } from "./db";
import * as mp from "./mercadopago";
import { DEMO_SHOP_ID } from "./schema";

type Fail = { ok: false; error: string; status?: number; mpActive?: boolean };

const ACTIVE_MP = ["authorized", "pending", "paused"];

/** What deleting a shop would remove (shown in /super's confirmation). */
export async function shopDeletionPreview(shopId: number) {
  const [row] = await q<Record<string, unknown>>(
    `select s.id, s.slug, s.shop_name, s.owner_email, s.exempt, s.plan_status, b.mp_preapproval_id, b.mp_status, b.paid_until, b.plan,
       (select count(*)::int from bm_barbers x where x.shop_id = s.id) as barbers,
       (select count(*)::int from bm_services x where x.shop_id = s.id) as services,
       (select count(*)::int from bm_bookings x where x.shop_id = s.id) as bookings,
       (select count(distinct x.client_phone)::int from bm_bookings x where x.shop_id = s.id and x.client_phone <> '') as clients,
       (select count(*)::int from bm_client_notes x where x.shop_id = s.id) as notes,
       (select count(*)::int from bm_wallet_passes x where x.shop_id = s.id) as wallet_passes,
       (select count(*)::int from bm_payments x where x.shop_id = s.id) as payments,
       (select count(*)::int from bm_products x where x.shop_id = s.id) as products,
       (select count(*)::int from bm_images x where x.shop_id = s.id) as images
     from bm_shops s left join bm_subscriptions b on b.shop_id = s.id where s.id = $1`,
    [shopId],
  );
  if (!row) return null;
  const paidUntil = row.paid_until ? new Date(String(row.paid_until)) : null;
  return {
    id: Number(row.id), slug: String(row.slug), name: String(row.shop_name), ownerEmail: String(row.owner_email), exempt: Boolean(row.exempt),
    protected: Boolean(row.exempt) || Number(row.id) === DEMO_SHOP_ID,
    mpPreapprovalId: row.mp_preapproval_id ? String(row.mp_preapproval_id) : null,
    mpStatus: row.mp_status ? String(row.mp_status) : null,
    mpActive: Boolean(row.mp_preapproval_id) && ACTIVE_MP.includes(String(row.mp_status ?? "")),
    paidUntil: paidUntil ? paidUntil.toISOString() : null,
    paidAhead: Boolean(paidUntil && paidUntil > new Date()),
    plan: row.plan ? String(row.plan) : null,
    counts: {
      barbers: Number(row.barbers), services: Number(row.services), bookings: Number(row.bookings), clients: Number(row.clients), notes: Number(row.notes),
      walletPasses: Number(row.wallet_passes), payments: Number(row.payments), products: Number(row.products), images: Number(row.images),
    },
  };
}
export type DeletionPreview = NonNullable<Awaited<ReturnType<typeof shopDeletionPreview>>>;

const norm = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
/** The typed confirmation must be the shop's slug or its exact name (accents/case ignored). */
export const confirmationMatches = (typed: unknown, shop: { slug: string; name: string }) => {
  const value = typeof typed === "string" ? norm(typed) : "";
  return value.length > 0 && (value === norm(shop.slug) || value === norm(shop.name));
};

/**
 * Deletes a shop and everything it owns in bm_saas (barbers, services, bookings, blocks, clients' notes, payments,
 * subscription row, products, sales, images, devices, Wallet pass rows, stamp codes… all ON DELETE CASCADE), plus
 * the rows keyed only by its emails or id (sign-in codes, failed attempts, WhatsApp chats/events). Shop 1 and any
 * exempt shop are protected. An active Mercado Pago subscription is cancelled first; if that fails the shop is kept
 * unless forceMp is set. Every deletion is written to bm_admin_log.
 */
export async function deleteShop(shopId: number, input: { confirm: unknown; forceMp?: unknown; actor: string }): Promise<{ ok: true; mpCancelled: boolean; log: number } | Fail> {
  if (!Number.isInteger(shopId) || shopId <= 0) return { ok: false, error: "Salón no válida." };
  const shop = await shopDeletionPreview(shopId);
  if (!shop) return { ok: false, error: "Ese salón ya no existe.", status: 404 };
  if (shop.protected) return { ok: false, error: "Este salón está protegido y no se puede eliminar.", status: 403 };
  if (!confirmationMatches(input.confirm, shop)) return { ok: false, error: `Para confirmar escribe exactamente el enlace del salón: ${shop.slug}` };

  let mpCancelled = false;
  let mpError = "";
  if (shop.mpActive && shop.mpPreapprovalId) {
    if (mp.mpReady()) {
      try { await mp.cancelPreapproval(shop.mpPreapprovalId); mpCancelled = true; }
      catch (error) { mpError = error instanceof Error ? error.message.slice(0, 160) : "error"; console.error("delete shop: MP cancel failed:", mpError); }
    } else mpError = "MP_ACCESS_TOKEN no configurado";
    if (!mpCancelled && input.forceMp !== true) {
      return { ok: false, status: 409, mpActive: true, error: "No se pudo cancelar su suscripción de Mercado Pago. Cancélala en Mercado Pago o confirma «Eliminar igual» (el cobro podría seguir activo)." };
    }
  }

  const logId = await tx(async (client) => {
    await client.query("select 1 from bm_shops where id = $1 for update", [shopId]);
    const { rows: emails } = await client.query("select lower(email) as e from bm_barbers where shop_id = $1 and email is not null and email <> ''", [shopId]);
    const owner = shop.ownerEmail.toLowerCase();
    const allEmails = [owner, ...emails.map((r: { e: string }) => r.e)];
    await client.query("delete from bm_codes where lower(email) = any($1::text[])", [allEmails]);
    await client.query("delete from bm_auth_failures where lower(ident) = any($1::text[])", [allEmails]);
    await client.query("delete from bm_wa_chats where shop_id = $1", [shopId]);
    await client.query("delete from bm_wa_events where shop_id = $1", [shopId]);
    // Break the shop ↔ logo image cycle, then the shop: every table with shop_id cascades.
    await client.query("update bm_shops set logo_id = null where id = $1", [shopId]);
    const deleted = await client.query("delete from bm_shops where id = $1 and not exempt and id <> $2", [shopId, DEMO_SHOP_ID]);
    if (deleted.rowCount !== 1) throw new Error("shop not deleted");
    const { rows } = await client.query(
      "insert into bm_admin_log (actor, action, shop_id, shop_slug, shop_name, detail) values ($1, 'delete_shop', $2, $3, $4, $5::jsonb) returning id",
      [input.actor, shopId, shop.slug, shop.name, JSON.stringify({ ownerEmail: shop.ownerEmail, counts: shop.counts, mpStatus: shop.mpStatus, mpCancelled, mpError: mpError || undefined, forcedWithMp: Boolean(shop.mpActive && !mpCancelled), paidUntil: shop.paidUntil, plan: shop.plan })],
    );
    return Number(rows[0].id);
  });
  console.log(`super: shop ${shopId} (${shop.slug}) deleted by ${input.actor}; log ${logId}`);
  return { ok: true, mpCancelled, log: logId };
}

/** Latest entries of the platform owner's log (deletions), newest first. */
export async function adminLog(limit = 20) {
  const rows = await q<Record<string, unknown>>("select id, at, actor, action, shop_id, shop_slug, shop_name, detail from bm_admin_log order by at desc, id desc limit $1", [limit]);
  return rows.map((r) => ({ id: Number(r.id), at: new Date(String(r.at)).toISOString(), actor: String(r.actor), action: String(r.action), shopId: r.shop_id === null ? null : Number(r.shop_id), slug: String(r.shop_slug), name: String(r.shop_name), detail: r.detail as Record<string, unknown> }));
}
