import { SHOP_PHOTO_SQL } from "./push";
import type { PoolClient } from "pg";
import { q, tx } from "./db";
import { computeStatus, daysLeft, paidUntilAfterPayment, type BillingFacts } from "./billing-rules";
import * as mp from "./mercadopago";
import { PLATFORM } from "./platform";
import { PLANS, TRIAL_DAYS, formatCLP, monthlyValue, planById, type PlanId } from "./plans";

// Subscription billing (same rules as BarberPro). bm_shops.plan_status is the one status every page reads
// (suspended → public page "no disponible", public API 403); this module keeps it in line with bm_subscriptions:
//   · trial until trial_ends_at (sign-up + 3 days), then suspended unless something is paid;
//   · active while paid_until (Mercado Pago charges or transfers marked in /super) is in the future;
//   · manual_status = true (set in /super, and the exempt demo shop) → never changed automatically.
// The check runs on page/API visits (at most once a minute per server), after every Mercado Pago
// notification or return from the checkout, and from the daily cron (/api/billing/cron, production only).

type Fail = { ok: false; error: string; status?: number };
const fail = (error: string, status = 400): Fail => ({ ok: false, error, status });
export const PAYMENTS_OFF = "Pagos aún no configurados. Escríbenos para activar tu plan por transferencia.";
// "bty-" keeps Beauty Mafia's subscriptions apart from Barber Mafia's ("bm-shop-…") in the shared Mercado Pago account.
const REF_PREFIX = "bty-shop-";

type Row = Record<string, unknown>;
const dateOf = (value: unknown) => {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};
const iso = (value: unknown) => dateOf(value)?.toISOString() ?? null;

/** Every shop gets a billing row: exempt shops are manual, the rest get the trial counted from sign-up. */
async function ensureRows() {
  await q(`insert into bm_subscriptions (shop_id, manual_status, trial_ends_at)
    select s.id, s.exempt, case when s.exempt then null else s.created_at + make_interval(days => ${TRIAL_DAYS}) end
    from bm_shops s where not exists (select 1 from bm_subscriptions b where b.shop_id = s.id)
    on conflict (shop_id) do nothing`);
}

async function factsFor(shopIds: number[] | null) {
  return q<Row>(
    `select b.shop_id, s.plan_status, b.manual_status, b.trial_ends_at, b.paid_until, b.mp_status, b.authorized_at,
       exists (select 1 from bm_payments p where p.shop_id = b.shop_id and p.source = 'mercadopago' and p.status = 'rejected' and b.authorized_at is not null and p.paid_at >= b.authorized_at) as rejected
     from bm_subscriptions b join bm_shops s on s.id = b.shop_id
     ${shopIds ? "where b.shop_id = any($1::int[])" : ""}`,
    shopIds ? [shopIds] : [],
  );
}

const toFacts = (row: Row): BillingFacts => ({
  manual: Boolean(row.manual_status), trialEndsAt: dateOf(row.trial_ends_at), paidUntil: dateOf(row.paid_until), mpStatus: row.mp_status ? String(row.mp_status) : null,
  authorizedAt: dateOf(row.authorized_at), rejectedSinceAuthorized: Boolean(row.rejected),
});

/** Applies computeStatus to the given shops (all when null). Returns the shops whose status changed. */
export async function enforce(shopIds: number[] | null = null, now = new Date()) {
  const changed: { shopId: number; from: string; to: string }[] = [];
  for (const row of await factsFor(shopIds)) {
    const status = computeStatus(toFacts(row), now);
    if (!status || status === row.plan_status) continue;
    await q("update bm_shops set plan_status = $1, updated_at = now() where id = $2", [status, row.shop_id]);
    changed.push({ shopId: Number(row.shop_id), from: String(row.plan_status), to: status });
  }
  if (changed.length) console.log("Billing status changes:", JSON.stringify(changed));
  return changed;
}

const state = globalThis as unknown as { bmBillingTick?: number; bmBillingRun?: Promise<void> | null };
const tickEvery = () => {
  const value = Number(process.env.BILLING_CHECK_MS);
  return Number.isFinite(value) && value >= 0 ? value : 60_000;
};

/** The automatic check (trial expired → suspended, paid → active), at most once per BILLING_CHECK_MS per server. Never throws. */
export function billingTick(): Promise<void> {
  if (state.bmBillingRun) return state.bmBillingRun;
  if (Date.now() - (state.bmBillingTick ?? 0) < tickEvery()) return Promise.resolve();
  state.bmBillingRun = (async () => {
    try {
      await ensureRows();
      await enforce();
      state.bmBillingTick = Date.now();
    } catch (error) {
      console.error("Billing check skipped:", error instanceof Error ? error.message : error);
    } finally {
      state.bmBillingRun = null;
    }
  })();
  return state.bmBillingRun;
}

// ——— Mercado Pago ———

async function subscriptionOf(shopId: number) {
  await ensureRows();
  const [row] = await q<Row>("select * from bm_subscriptions where shop_id = $1", [shopId]);
  return row ?? null;
}

/** Records one subscription charge once; an approved charge extends paid_until by the plan's months. */
async function recordCharge(shopId: number, planId: PlanId, charge: mp.MpAuthorizedPayment) {
  const outcome = mp.chargeOutcome(charge);
  if (outcome === "pending") return;
  const ref = `ap-${charge.id}`;
  const plan = planById(planId) ?? planById("mensual")!;
  const paidAt = dateOf(charge.debit_date) ?? dateOf(charge.last_modified) ?? dateOf(charge.date_created) ?? new Date();
  await tx(async (client: PoolClient) => {
    await client.query("select 1 from bm_subscriptions where shop_id = $1 for update", [shopId]);
    const existing = (await client.query("select id, status, shop_id from bm_payments where mp_ref = $1", [ref])).rows[0];
    if (existing && Number(existing.shop_id) !== shopId) return; // a charge of another shop's subscription: never touch it
    if (existing?.status === "approved" || existing?.status === outcome) return;
    let periodUntil: Date | null = null;
    if (outcome === "approved") {
      const sub = (await client.query("select paid_until, trial_ends_at from bm_subscriptions where shop_id = $1", [shopId])).rows[0];
      periodUntil = paidUntilAfterPayment({ paidUntil: dateOf(sub?.paid_until), trialEndsAt: dateOf(sub?.trial_ends_at) }, paidAt, plan.months);
      await client.query("update bm_subscriptions set paid_until = $1, plan = $2, updated_at = now() where shop_id = $3", [periodUntil, plan.id, shopId]);
    }
    const amount = Math.round(Number(charge.transaction_amount) || plan.price);
    const note = charge.payment?.status_detail ? String(charge.payment.status_detail).slice(0, 200) : "";
    if (existing) await client.query("update bm_payments set plan=$1, amount=$2, status=$3, paid_at=$4, period_until=$5, note=$6 where id=$7", [plan.id, amount, outcome, paidAt, periodUntil, note, existing.id]);
    else await client.query("insert into bm_payments (shop_id, source, mp_ref, plan, amount, status, paid_at, period_until, note) values ($1,'mercadopago',$2,$3,$4,$5,$6,$7,$8)", [shopId, ref, plan.id, amount, outcome, paidAt, periodUntil, note]);
  });
}

/**
 * Reads the shop's Mercado Pago subscription and its charges from the API and applies them. Webhooks only
 * say "something changed": the API answer is the only thing trusted. `minAgeMs` skips a recent check.
 */
export async function syncSubscription(shopId: number, minAgeMs = 0): Promise<{ ok: true; synced: boolean } | Fail> {
  const sub = await subscriptionOf(shopId);
  if (!sub?.mp_preapproval_id || !mp.mpReady()) return { ok: true, synced: false };
  const checkedAt = dateOf(sub.checked_at);
  if (minAgeMs && checkedAt && Date.now() - checkedAt.getTime() < minAgeMs) return { ok: true, synced: false };
  const id = String(sub.mp_preapproval_id);
  const pre = await mp.getPreapproval(id);
  // The subscription must be the one this shop created (external_reference "bty-shop-<id>-…").
  if (!String(pre.external_reference ?? "").startsWith(`${REF_PREFIX}${shopId}-`)) {
    console.error(`Preapproval ${id} does not belong to shop ${shopId}; ignored.`);
    return fail("La suscripción de Mercado Pago no corresponde a este salón.", 409);
  }
  const charges = await mp.listAuthorizedPayments(id).catch((error) => { console.error("MP charges list failed:", error instanceof Error ? error.message : error); return []; });
  const planId = (planById(sub.mp_plan)?.id ?? "mensual") as PlanId;
  const status = typeof pre.status === "string" ? pre.status.slice(0, 20) : String(sub.mp_status ?? "");
  await q(
    `update bm_subscriptions set mp_status = $1, next_charge_at = $2,
       authorized_at = case when $1 = 'authorized' and authorized_at is null then now() else authorized_at end,
       cancelled_at = case when $1 = 'cancelled' and cancelled_at is null then now() else cancelled_at end,
       plan = case when $1 = 'authorized' then $3 else plan end, checked_at = now(), updated_at = now()
     where shop_id = $4 and mp_preapproval_id = $5`,
    [status, dateOf(pre.next_payment_date), planId, shopId, id],
  );
  for (const charge of charges) {
    if (charge.preapproval_id && charge.preapproval_id !== id) continue;
    await recordCharge(shopId, planId, charge);
  }
  await enforce([shopId]);
  return { ok: true, synced: true };
}

/**
 * The plan that limits the shop right now: the one paid and active, or the Mercado Pago subscription that is
 * authorized. Trial and exempt shops have no limit.
 */
export async function currentPlan(shopId: number) {
  const [row] = await q<Row>(`select b.plan, b.mp_plan, b.mp_status, s.plan_status, s.exempt from bm_subscriptions b join bm_shops s on s.id = b.shop_id where b.shop_id = $1`, [shopId]);
  if (!row || row.exempt) return null;
  if (row.mp_status === "authorized" && planById(row.mp_plan)) return planById(row.mp_plan);
  if (row.plan_status === "active" && planById(row.plan)) return planById(row.plan);
  return null;
}

/** Active barbers the shop has (for plans with a barber limit). */
export async function activeBarbers(shopId: number, exceptId = 0) {
  const [row] = await q<{ n: number }>("select count(*)::int n from bm_barbers where shop_id = $1 and active and not deleted and id <> $2", [shopId, exceptId]);
  return Number(row?.n) || 0;
}

/** Refusal text when saving this barber as active would pass the plan's barber limit, else null. */
export async function barberLimitError(shopId: number, barberId: number, willBeActive: boolean) {
  if (!willBeActive) return null;
  const plan = await currentPlan(shopId);
  if (!plan?.maxBarbers) return null;
  if ((await activeBarbers(shopId, barberId)) + 1 > plan.maxBarbers) return `Tu plan ${plan.label} es para ${plan.maxBarbers} profesional activa. Para agregar más, cámbiate a un plan Salón (o deja inactivo a otra profesional).`;
  return null;
}

/** Starts the Mercado Pago checkout for a plan. Returns the URL to send the owner to. */
export async function startCheckout(shopId: number, shopName: string, planInput: unknown, payerInput: unknown, appUrl: string): Promise<{ ok: true; url: string } | Fail> {
  const plan = planById(planInput);
  if (!plan) return fail("Elige un plan.");
  if (plan.maxBarbers) {
    const active = await activeBarbers(shopId);
    if (active > plan.maxBarbers) return fail(`El plan ${plan.label} es para ${plan.maxBarbers} profesional activa y tienes ${active}. Deja inactivos a los demás en «Profesionales» o elige un plan Salón.`, 409);
  }
  if (!mp.mpReady()) return fail(PAYMENTS_OFF, 503);
  const payerEmail = typeof payerInput === "string" ? payerInput.trim().toLowerCase().slice(0, 160) : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail)) return fail("Escribe el correo de tu cuenta de Mercado Pago.");
  const sub = await subscriptionOf(shopId);
  if (!sub) return fail("No encontramos tu salón.", 404);
  const [shop] = await q<{ exempt: boolean }>("select exempt from bm_shops where id = $1", [shopId]);
  if (shop?.exempt) return fail("Este salón no paga plan (cuenta de demostración).", 409);
  if (sub.mp_preapproval_id && sub.mp_status === "authorized") return fail("Ya tienes una suscripción activa en Mercado Pago. Para cambiar de plan, cancélala primero y luego elige el nuevo.", 409);
  const previous = sub.mp_preapproval_id && sub.mp_status === "pending" ? String(sub.mp_preapproval_id) : null;
  let created: mp.MpPreapproval;
  try {
    created = await mp.createPreapproval({
      reason: `${PLATFORM.name} ${plan.label} · ${shopName}`.slice(0, 120),
      externalReference: `${REF_PREFIX}${shopId}-${plan.id}-${Date.now()}`,
      payerEmail,
      months: plan.months,
      amount: plan.price,
      backUrl: `${appUrl}/admin?pago=mp`,
    });
  } catch (error) {
    console.error("Mercado Pago checkout error:", error instanceof Error ? error.message : error);
    if (error instanceof mp.MpError && error.status === 400) return fail("Mercado Pago rechazó ese correo. Escribe el correo de tu cuenta de Mercado Pago Chile.", 400);
    return fail("Mercado Pago no respondió. Inténtalo de nuevo en un momento.", 502);
  }
  if (!created.id || !created.init_point) return fail("Mercado Pago no entregó el enlace de pago. Inténtalo de nuevo.", 502);
  await q(
    `update bm_subscriptions set mp_preapproval_id = $1, mp_status = $2, mp_plan = $3, payer_email = $4, authorized_at = null, cancelled_at = null, next_charge_at = null, checked_at = null, updated_at = now()
     where shop_id = $5`,
    [created.id, created.status ?? "pending", plan.id, payerEmail, shopId],
  );
  // An unfinished earlier checkout is closed so it can never be paid by mistake.
  if (previous && previous !== created.id) await mp.cancelPreapproval(previous).catch(() => undefined);
  return { ok: true, url: created.init_point };
}

/** The owner cancels their Mercado Pago subscription. What is already paid stays active until paid_until. */
export async function cancelSubscription(shopId: number): Promise<{ ok: true } | Fail> {
  const sub = await subscriptionOf(shopId);
  if (!sub?.mp_preapproval_id || !["authorized", "pending", "paused"].includes(String(sub.mp_status ?? ""))) return fail("No tienes una suscripción de Mercado Pago para cancelar.");
  if (!mp.mpReady()) return fail(PAYMENTS_OFF, 503);
  try {
    await mp.cancelPreapproval(String(sub.mp_preapproval_id));
  } catch (error) {
    console.error("Mercado Pago cancel error:", error instanceof Error ? error.message : error);
    return fail("Mercado Pago no respondió. Inténtalo de nuevo en un momento.", 502);
  }
  await q("update bm_subscriptions set mp_status = 'cancelled', cancelled_at = now(), next_charge_at = null, updated_at = now() where shop_id = $1", [shopId]);
  await enforce([shopId]);
  return { ok: true };
}

/** A webhook said a subscription or one of its charges changed: find the shop and re-read it from the API. */
export async function handleNotification(topic: string, resourceId: string): Promise<{ handled: boolean; shopId?: number }> {
  if (!mp.mpReady() || !resourceId) return { handled: false };
  let preapprovalId: string | null = null;
  if (topic === "subscription_preapproval" || topic === "preapproval") preapprovalId = resourceId;
  else if (topic === "subscription_authorized_payment" || topic === "authorized_payment") preapprovalId = (await mp.getAuthorizedPayment(resourceId)).preapproval_id ?? null;
  else if (topic === "payment") preapprovalId = await mp.preapprovalOfPayment(resourceId).catch(() => null);
  if (!preapprovalId) return { handled: false };
  const [row] = await q<{ shop_id: number }>("select shop_id from bm_subscriptions where mp_preapproval_id = $1", [preapprovalId]);
  if (!row) return { handled: false };
  const result = await syncSubscription(Number(row.shop_id));
  return { handled: result.ok, shopId: Number(row.shop_id) };
}

/** Daily cron: re-read every Mercado Pago subscription, then the automatic check for all shops. */
export async function syncAll() {
  await ensureRows();
  const rows = await q<{ shop_id: number }>("select shop_id from bm_subscriptions where mp_preapproval_id is not null and coalesce(mp_status, '') <> 'cancelled'");
  let synced = 0;
  for (const row of rows) {
    try {
      const result = await syncSubscription(Number(row.shop_id));
      if (result.ok && result.synced) synced += 1;
    } catch (error) {
      console.error(`Billing sync failed for shop ${row.shop_id}:`, error instanceof Error ? error.message : error);
    }
  }
  const changed = await enforce();
  return { synced, changed: changed.length };
}

// ——— What the owner's panel shows ———

export async function billingInfo(shopId: number) {
  const sub = await subscriptionOf(shopId);
  const [shop] = await q<{ plan_status: string; exempt: boolean }>("select plan_status, exempt from bm_shops where id = $1", [shopId]);
  const [last] = await q<Row>("select amount, status, paid_at, source, plan from bm_payments where shop_id = $1 order by paid_at desc, id desc limit 1", [shopId]);
  const limiting = await currentPlan(shopId);
  return {
    status: shop?.plan_status ?? "trial",
    /** Active-barber limit of the current plan (Individual = 1), or null (Salón, trial, exempt). */
    barberLimit: limiting?.maxBarbers ? { max: limiting.maxBarbers, plan: limiting.label } : null,
    exempt: Boolean(shop?.exempt),
    manual: Boolean(sub?.manual_status),
    plan: sub?.plan ? String(sub.plan) : null,
    trialEndsAt: iso(sub?.trial_ends_at),
    trialDaysLeft: daysLeft(dateOf(sub?.trial_ends_at)),
    paidUntil: iso(sub?.paid_until),
    nextChargeAt: iso(sub?.next_charge_at),
    mp: sub?.mp_preapproval_id ? { status: sub.mp_status ? String(sub.mp_status) : null, plan: sub.mp_plan ? String(sub.mp_plan) : null, payerEmail: sub.payer_email ? String(sub.payer_email) : null, cancelledAt: iso(sub.cancelled_at) } : null,
    lastPayment: last ? { amount: Number(last.amount), status: String(last.status), paidAt: iso(last.paid_at), source: String(last.source), plan: last.plan ? String(last.plan) : null } : null,
    paymentsReady: mp.mpReady(),
    plans: PLANS,
  };
}
export type BillingInfo = Awaited<ReturnType<typeof billingInfo>>;

// ——— Super-admin ———

export async function superOverview() {
  await ensureRows();
  const shops = await q<Row>(
    `select s.id, s.slug, s.shop_name, s.owner_email, s.city, s.whatsapp, s.plan_status, s.exempt, s.created_at, ${SHOP_PHOTO_SQL} as logo_id,
       b.manual_status, b.trial_ends_at, b.paid_until, b.plan, b.mp_status, b.next_charge_at,
       (select count(*)::int from bm_barbers x where x.shop_id = s.id and not x.deleted) as barbers,
       (select count(*)::int from bm_bookings x where x.shop_id = s.id) as bookings,
       (select row_to_json(p) from (select amount, status, paid_at, source, plan from bm_payments p where p.shop_id = s.id order by paid_at desc, id desc limit 1) p) as last_payment
     from bm_shops s left join bm_subscriptions b on b.shop_id = s.id order by s.id`,
  );
  const [received] = await q<{ total: number; month: number; all_time: number; count: number }>(
    `select coalesce(sum(amount) filter (where paid_at > now() - interval '30 days'), 0)::bigint as total,
       coalesce(sum(amount) filter (where paid_at >= date_trunc('month', now() at time zone 'America/Santiago') at time zone 'America/Santiago'), 0)::bigint as month,
       coalesce(sum(amount), 0)::bigint as all_time, count(*)::int as count
     from bm_payments where status = 'approved'`,
  );
  let mrr = 0;
  const now = new Date();
  const list = shops.map((s) => {
    const plan = planById(s.plan);
    const paidUntil = dateOf(s.paid_until);
    const paying = s.plan_status === "active" && !s.exempt && plan && ((paidUntil && paidUntil > now) || s.mp_status === "authorized");
    if (paying && plan) mrr += monthlyValue(plan);
    return {
      id: Number(s.id), slug: String(s.slug), name: String(s.shop_name), ownerEmail: String(s.owner_email), city: String(s.city ?? ""), whatsapp: String(s.whatsapp ?? ""), status: String(s.plan_status), exempt: Boolean(s.exempt),
      logo: s.logo_id ? `/api/img/${Number(s.logo_id)}` : "", createdAt: iso(s.created_at), manual: Boolean(s.manual_status), trialEndsAt: iso(s.trial_ends_at), paidUntil: iso(s.paid_until), plan: s.plan ? String(s.plan) : null,
      mpStatus: s.mp_status ? String(s.mp_status) : null, nextChargeAt: iso(s.next_charge_at), barbers: Number(s.barbers), bookings: Number(s.bookings),
      lastPayment: s.last_payment as { amount: number; status: string; paid_at: string; source: string; plan: string | null } | null,
      mrr: paying && plan ? monthlyValue(plan) : 0,
    };
  });
  return {
    shops: list, mrr, mrrText: formatCLP(mrr), received30d: Number(received?.total ?? 0),
    receivedMonth: Number(received?.month ?? 0), receivedAllTime: Number(received?.all_time ?? 0), paymentsCount: Number(received?.count ?? 0),
  };
}

async function shopExists(shopId: number) {
  const [row] = await q("select 1 from bm_shops where id = $1", [shopId]);
  return Boolean(row);
}

/** Manual status from /super ("auto" gives the shop back to automatic billing). */
export async function superSetStatus(shopId: number, status: string): Promise<{ ok: true } | Fail> {
  if (!(await shopExists(shopId))) return fail("Ese salón ya no existe.", 404);
  await ensureRows();
  if (status === "auto") {
    await q("update bm_subscriptions set manual_status = false, updated_at = now() where shop_id = $1", [shopId]);
    await enforce([shopId]);
    return { ok: true };
  }
  if (status !== "active" && status !== "trial" && status !== "suspended") return fail("Revisa el estado.");
  await q("update bm_subscriptions set manual_status = true, updated_at = now() where shop_id = $1", [shopId]);
  await q("update bm_shops set plan_status = $1, updated_at = now() where id = $2", [status, shopId]);
  return { ok: true };
}

/** Adds days of trial (from today or from the current trial end, whichever is later). Back to automatic billing. */
export async function superExtendTrial(shopId: number, daysInput: unknown): Promise<{ ok: true } | Fail> {
  const days = Math.round(Number(daysInput));
  if (!Number.isFinite(days) || days < 1 || days > 90) return fail("Elige entre 1 y 90 días.");
  if (!(await shopExists(shopId))) return fail("Ese salón ya no existe.", 404);
  await ensureRows();
  await q("update bm_subscriptions set trial_ends_at = greatest(coalesce(trial_ends_at, now()), now()) + make_interval(days => $1::int), manual_status = false, updated_at = now() where shop_id = $2", [days, shopId]);
  await enforce([shopId]);
  return { ok: true };
}

/** A transfer received by Cristian: extends paid_until by the plan's months and records the payment. */
export async function superMarkPaid(shopId: number, planInput: unknown, amountInput: unknown, noteInput: unknown): Promise<{ ok: true } | Fail> {
  const plan = planById(planInput);
  if (!plan) return fail("Elige el plan pagado.");
  const amount = amountInput === undefined || amountInput === null || amountInput === "" ? plan.price : Math.round(Number(amountInput));
  if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000) return fail("Revisa el monto.");
  if (!(await shopExists(shopId))) return fail("Ese salón ya no existe.", 404);
  await ensureRows();
  const note = typeof noteInput === "string" ? noteInput.trim().slice(0, 200) : "";
  await tx(async (client) => {
    await client.query("select 1 from bm_subscriptions where shop_id = $1 for update", [shopId]);
    const sub = (await client.query("select paid_until from bm_subscriptions where shop_id = $1", [shopId])).rows[0];
    const now = new Date();
    const current = dateOf(sub?.paid_until);
    // A transfer counts from today, or from the end of what is already paid.
    const periodUntil = paidUntilAfterPayment({ paidUntil: current && current > now ? current : null, trialEndsAt: null }, now, plan.months);
    await client.query("update bm_subscriptions set paid_until = $1, plan = $2, manual_status = false, updated_at = now() where shop_id = $3", [periodUntil, plan.id, shopId]);
    await client.query("insert into bm_payments (shop_id, source, plan, amount, status, paid_at, period_until, note) values ($1,'manual',$2,$3,'approved',now(),$4,$5)", [shopId, plan.id, amount, periodUntil, note || "Transferencia"]);
  });
  await enforce([shopId]);
  return { ok: true };
}

/** A new shop's billing row: TRIAL_DAYS of trial from now. */
export async function startTrial(client: PoolClient, shopId: number) {
  await client.query(`insert into bm_subscriptions (shop_id, manual_status, trial_ends_at) values ($1, false, now() + make_interval(days => ${TRIAL_DAYS})) on conflict (shop_id) do nothing`, [shopId]);
}
