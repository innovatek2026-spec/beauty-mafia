import { q } from "./db";
import type { DepositMode, PlanStatus, Settings, ShopLook } from "./types";
import { DEFAULT_ACCENT, initials, mfVars, panelVars, resolveTheme } from "./theme";
import { LEGAL_SLUGS } from "@/lib/legal";

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? "" : String(v));

export const settingsFrom = (row: Row): Settings & { hasPassword: boolean } => ({
  id: Number(row.id),
  slug: str(row.slug),
  shopName: str(row.shop_name) || "Salón",
  tagline: str(row.tagline),
  city: str(row.city),
  address: str(row.address),
  whatsapp: str(row.whatsapp),
  instagram: str(row.instagram),
  ownerEmail: str(row.owner_email),
  slotStep: Number(row.slot_step) || 30,
  bookingDays: Number(row.booking_days) || 30,
  planStatus: (str(row.plan_status) || "trial") as PlanStatus,
  exempt: Boolean(row.exempt),
  emailVerified: Boolean(row.email_verified_at) || Boolean(row.exempt),
  hasPassword: Boolean(row.owner_password),
  stampsEvery: Number(row.stamps_every) || 0,
  depositMode: (["fixed", "percent"].includes(str(row.deposit_mode)) ? str(row.deposit_mode) : "off") as DepositMode,
  depositValue: Number(row.deposit_value) || 0,
  mpConnected: Boolean(row.mp_token_enc),
  lat: row.lat == null ? null : Number(row.lat),
  lng: row.lng == null ? null : Number(row.lng),
  themePreset: row.theme_preset ? str(row.theme_preset) : null,
  themeAccent: row.theme_accent ? str(row.theme_accent) : null,
  themeBg: row.theme_bg ? str(row.theme_bg) : null,
  logoId: row.logo_id ? Number(row.logo_id) : null,
  businessType: str(row.business_type) || "salon",
});

/** The shop's colours as CSS variables, its logo and initials (see src/lib/theme.ts). */
export function shopLook(shop: Pick<Settings, "shopName" | "themePreset" | "themeAccent" | "themeBg" | "logoId">): ShopLook {
  const theme = resolveTheme({ preset: shop.themePreset, accent: shop.themeAccent, bg: shop.themeBg });
  return { vars: mfVars(theme), panelVars: panelVars(theme), logo: shop.logoId ? `/api/img/${shop.logoId}` : "", initials: initials(shop.shopName), themeColor: theme.isDefault ? DEFAULT_ACCENT : theme.bg };
}

export async function getShop(id: number) {
  if (!Number.isInteger(id) || id <= 0) return null;
  const [row] = await q<Row>("select * from bm_shops where id = $1", [id]);
  return row ? settingsFrom(row) : null;
}

export async function getShopBySlug(slug: unknown) {
  if (typeof slug !== "string" || !SLUG_RE.test(slug)) return null;
  const [row] = await q<Row>("select * from bm_shops where slug = $1", [slug]);
  return row ? settingsFrom(row) : null;
}

export async function getShopByOwnerEmail(email: string) {
  const [row] = await q<Row>("select * from bm_shops where lower(owner_email) = lower($1)", [email.trim()]);
  return row ? settingsFrom(row) : null;
}

// ——— slugs ———
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/** Paths the platform itself uses (a shop can never take them). */
export const RESERVED_SLUGS = new Set([
  "admin", "api", "app", "profesional", "profesionales", "super", "registro", "reservar", "privacidad", "terminos", "ingresar", "login", "logout", "precios", "planes",
  "ayuda", "soporte", "blog", "static", "public", "assets", "fonts", "seed", "_next", "favicon.ico", "icon.png", "apple-icon.png", "robots.txt", "sitemap.xml", "og.jpg", "www", "demo",
  ...LEGAL_SLUGS,
]);

export function slugify(name: string) {
  const base = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 34).replace(/-+$/, "");
  return base.length >= 3 ? base : `salon-${base || "nuevo"}`.replace(/-+$/, "");
}

/** A free slug based on the shop name ("salon-glamour", then "-2", "-3"…). */
export async function freeSlug(name: string) {
  const base = slugify(name);
  for (let i = 1; i < 50; i++) {
    const candidate = i === 1 ? base : `${base}-${i}`;
    if (RESERVED_SLUGS.has(candidate) || !SLUG_RE.test(candidate)) continue;
    const [taken] = await q("select 1 from bm_shops where slug = $1", [candidate]);
    if (!taken) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/** A new shop's page stays unpublished until its owner verifies the email (emailed 6-digit code). */
export const isUnpublished = (shop: Pick<Settings, "emailVerified" | "exempt">) => !shop.exempt && !shop.emailVerified;

export const isSuspended = (shop: Pick<Settings, "planStatus" | "exempt">) => !shop.exempt && shop.planStatus === "suspended";
