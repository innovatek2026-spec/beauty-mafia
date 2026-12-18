import { createHash, timingSafeEqual } from "node:crypto";

// ——— Platform-to-platform admin access (Barber Mafia's /super → Beauty Mafia) ———
// Cristian's Barber Mafia Admin app (/super on barber-mafia) can delete a Beauty Mafia local. The deletion itself
// runs HERE, with Beauty Mafia's own code (lib/super-admin.ts: preview, typed confirmation, demo/exempt protection,
// Mercado Pago cancellation with this project's token and "bty-shop-" subscriptions, bm_admin_log), so there is
// one deletion logic per product. Barber Mafia calls /api/platform/shops with "Authorization: Bearer
// <PLATFORM_ADMIN_SECRET>" (same value in both Vercel projects, Sensitive) and only from a super-admin session.
// Without the variable (or with a short one) the endpoint stays off.

const MIN_SECRET = 32;
const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();

export type PlatformAuth = "ok" | "off" | "denied";

export function platformAdminAuth(request: Request): PlatformAuth {
  const secret = process.env.PLATFORM_ADMIN_SECRET?.trim() ?? "";
  if (secret.length < MIN_SECRET) return "off";
  const match = /^Bearer\s+(\S+)$/i.exec((request.headers.get("authorization") ?? "").trim());
  if (!match) return "denied";
  return timingSafeEqual(digest(match[1]), digest(secret)) ? "ok" : "denied";
}

/** Who asked, as it is written in bm_admin_log: "<email> · Barber Mafia /super". */
export function platformActor(value: unknown) {
  const email = typeof value === "string" ? value.trim().toLowerCase().slice(0, 120) : "";
  return `${/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "desconocido"} · Barber Mafia /super`;
}
