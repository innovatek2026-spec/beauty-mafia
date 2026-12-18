// Platform subscription plans (same as BarberPro) (prices in Chilean pesos, IVA incluido). Safe to import in the browser:
// it holds no secrets and imports nothing.

export type PlanId = "individual" | "individual_semestral" | "individual_anual" | "mensual" | "semestral" | "anual";
export type PlanTier = "individual" | "barberia";
/**
 * tier: Individual (1 profesional activa) or Salón (profesionales ilimitadas). period: Mensual / Semestral / Anual.
 * maxBarbers: how many ACTIVE barbers the plan allows (undefined = unlimited).
 * The Salón ids stay "mensual" / "semestral" / "anual" so existing subscriptions keep their plan.
 */
export type Plan = { id: PlanId; tier: PlanTier; period: "Mensual" | "Semestral" | "Anual"; label: string; months: number; price: number; every: string; maxBarbers?: number };

/** Prices (CLP, IVA incluido). Change them here only: every page, the checkout and the savings read these. */
export const PRICES = {
  individual: { mensual: 19990, semestral: 99990, anual: 179990 },
  barberia: { mensual: 39990, semestral: 149990, anual: 269990 },
} as const;
export const INDIVIDUAL_PRICE = PRICES.individual.mensual;
export const TIER_LABEL: Record<PlanTier, string> = { individual: "Individual", barberia: "Salón" };
export const TIER_NOTE: Record<PlanTier, string> = { individual: "1 profesional", barberia: "Profesionales ilimitadas" };

const plan = (id: PlanId, tier: PlanTier, period: Plan["period"], months: number, price: number): Plan => ({
  id, tier, period, label: `${TIER_LABEL[tier]} ${period}`, months, price, every: months === 1 ? "cada mes" : `cada ${months} meses`, ...(tier === "individual" ? { maxBarbers: 1 } : {}),
});

export const PLANS: Plan[] = [
  plan("individual", "individual", "Mensual", 1, PRICES.individual.mensual),
  plan("individual_semestral", "individual", "Semestral", 6, PRICES.individual.semestral),
  plan("individual_anual", "individual", "Anual", 12, PRICES.individual.anual),
  plan("mensual", "barberia", "Mensual", 1, PRICES.barberia.mensual),
  plan("semestral", "barberia", "Semestral", 6, PRICES.barberia.semestral),
  plan("anual", "barberia", "Anual", 12, PRICES.barberia.anual),
];

/** Days of free trial a new barbershop gets when its owner signs up. */
export const TRIAL_DAYS = 3;

export const planById = (id: unknown): Plan | null => PLANS.find((plan) => plan.id === id) ?? null;

/** 29990 → "$29.990" (Chilean format: dot for thousands, no decimals). */
export function formatCLP(amount: number) {
  const rounded = Math.round(Number(amount) || 0);
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${rounded < 0 ? "-" : ""}$${digits}`;
}

/** What a plan is worth per month, for the platform's MRR. */
export const monthlyValue = (plan: Plan) => Math.round(plan.price / plan.months);

/** What a longer plan saves against paying the SAME tier's Mensual every month for the same months ($ and %). */
export function planSavings(p: Plan) {
  const monthly = PLANS.find((x) => x.tier === p.tier && x.months === 1)!;
  const full = monthly.price * p.months;
  const saved = full - p.price;
  return { full, saved, percent: full > 0 ? Math.round((saved / full) * 100) : 0 };
}

/** "Individual $19.990 · $99.990 · $179.990 / Salón …" style summary for hints. */
export const plansSummary = (fmt: (n: number) => string) =>
  (["individual", "barberia"] as PlanTier[]).map((t) => `${TIER_LABEL[t]} (${TIER_NOTE[t].toLowerCase()}): ${PLANS.filter((p) => p.tier === t).map((p) => `${p.period} ${fmt(p.price)}`).join(", ")}`).join(" · ");
