// Google Wallet hero image: the wide banner (1032x336) at the bottom of the loyalty pass, drawn as a stamp card.
// Wallet has no native stamp grid, so each client's object points at a PNG of its own state: N slots (the shop's
// "cada N"), the earned ones filled with a sparkle stamp, the rest outlined, "X de N · tu próximo servicio gratis"
// and the shop name; a full card shows "¡Servicio gratis listo!".
//
// URL: /api/wallet/hero/<shop>-<filled>-<every>-<rev>-<sig>.png. The state is IN the url (Google only refetches
// an image when its url changes) and signed with a server key, so nobody can guess or forge one, and every url is
// immutable (cached for a year). No phone, name or object id in it: only the shop id, which the image shows
// anyway. rev = design version + shop name (+ the shop's own colours and logo id, when set), so a rename gives new urls.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";

export const HERO_W = 1032;
export const HERO_H = 336;
const DESIGN = "h1";
const DEFAULT_BG = "#2a1a20"; // the pass background (hexBackgroundColor) of the original look
export const DEFAULT_ACCENT = "#d6ae5c"; // Beauty Mafia gold (shops without their own colours)

const env = (name: string) => (process.env[name] ?? "").trim();
function key() { return `hero|${env("GOOGLE_WALLET_ID_SALT") || env("SESSION_SECRET") || "beauty-mafia-wallet"}`; }

/** accent/bg only for shops with their own colours, logoId only with a logo (the original look adds nothing to rev). */
export type HeroShop = { id: number; shopName: string; accent?: string | null; bg?: string | null; logoId?: number | null };
export type HeroState = { filled: number; every: number };

const revOf = (shop: HeroShop) => createHash("sha256").update(`${DESIGN}|${shop.shopName}|${shop.accent ?? ""}${shop.bg ? `|${shop.bg}` : ""}${shop.logoId ? `|logo${shop.logoId}` : ""}`).digest("hex").slice(0, 6);
const sign = (body: string) => createHmac("sha256", key()).update(body).digest("hex").slice(0, 20);

/** The signed path of the image of this state (relative; the caller adds the site). */
export function heroPath(shop: HeroShop, state: HeroState) {
  const every = Math.max(1, Math.min(99, Math.floor(state.every)));
  const filled = Math.max(0, Math.min(every, Math.floor(state.filled)));
  const body = `${shop.id}-${filled}-${every}-${revOf(shop)}`;
  return `/api/wallet/hero/${body}-${sign(body)}.png`;
}

/** Parses + verifies a key from the url; null when it is malformed or the signature doesn't match. */
export function readHeroKey(raw: string) {
  const m = /^(\d{1,9})-(\d{1,2})-(\d{1,2})-([0-9a-f]{6})-([0-9a-f]{20})(?:\.png)?$/.exec(raw);
  if (!m) return null;
  const [, shopId, filled, every, rev, sig] = m;
  const expected = Buffer.from(sign(`${shopId}-${filled}-${every}-${rev}`));
  if (!timingSafeEqual(expected, Buffer.from(sig))) return null;
  const state = { shopId: Number(shopId), filled: Number(filled), every: Number(every), rev };
  if (!(state.every >= 1 && state.filled <= state.every)) return null;
  return state;
}
/** True when the key was made for the shop as it is now (name/design); an old url still renders, today's look. */
export const heroRevMatches = (shop: HeroShop, rev: string) => revOf(shop) === rev;

// ——— assets (read once per instance) ———
type FontDef = { name: string; data: Buffer; weight: 400 | 700 | 800 | 900; style: "normal" | "italic" };
const cache = globalThis as unknown as { bmHeroAssets?: Promise<{ fonts: FontDef[]; logo: string | null }> };
function assets() {
  if (!cache.bmHeroAssets) {
    const dir = join(process.cwd(), "assets", "card-fonts");
    const list = [
      ["ArchivoX", "archivo-black-italic-x.ttf", 900, "italic"],
      ["Archivo", "archivo-bold.ttf", 700, "normal"],
      ["Archivo", "archivo-regular.ttf", 400, "normal"],
      ["Barlow", "barlow-condensed-700.ttf", 700, "normal"],
    ] as const;
    cache.bmHeroAssets = (async () => {
      const fonts = await Promise.all(list.map(async ([name, file, weight, style]) => ({ name, data: await readFile(join(dir, file)), weight, style })));
      let logo: string | null = null;
      try {
        // The app icon (/icon.png, 512x512): a square around the face, as a round badge.
        const png = await sharp(await readFile(join(process.cwd(), "src", "app", "icon.png"))).resize(176, 176).png().toBuffer();
        logo = `data:image/png;base64,${png.toString("base64")}`;
      } catch {
        logo = null;
      }
      return { fonts, logo };
    })();
  }
  return cache.bmHeroAssets;
}

const validHex = (value: string | null | undefined) => (value && /^#[0-9a-f]{6}$/i.test(value) ? value : DEFAULT_ACCENT);
function rgba(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function Scissors({ size, color }: { size: number; color: string }) {
  // Beauty Mafia: a sparkle (four-point star) instead of the barber scissors. Name kept so callers stay the same.
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color} stroke="none">
      <path d="M12 2c.6 4.6 2.4 7.4 7.8 10-5.4 2.6-7.2 5.4-7.8 10-.6-4.6-2.4-7.4-7.8-10C9.6 9.4 11.4 6.6 12 2z" />
    </svg>
  );
}

/** Slot layout: up to 10 in a row; more go in 2 or 3 rows, smaller. */
function grid(every: number) {
  const rows = every <= 10 ? 1 : every <= 20 ? 2 : 3;
  const perRow = Math.ceil(every / rows);
  const areaW = 620;
  const areaH = rows === 1 ? 150 : 180;
  const gapRatio = 0.22;
  const byW = areaW / (perRow + (perRow - 1) * gapRatio);
  const byH = areaH / (rows + (rows - 1) * gapRatio);
  const size = Math.floor(Math.min(byW, byH, 104));
  return { rows, perRow, size, gap: Math.max(6, Math.round(size * gapRatio)) };
}

function shortName(name: string) {
  const clean = name.replace(/\s+/g, " ").trim() || "Tu salón";
  return clean.length > 30 ? `${clean.slice(0, 29).trimEnd()}…` : clean;
}

/** Text on the accent: white unless the accent is light (same rule as the pages, src/lib/theme.ts). */
function onAccent(hex: string) {
  const lum = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const n = parseInt(hex.slice(1), 16);
  const l = 0.2126 * lum((n >> 16) & 255) + 0.7152 * lum((n >> 8) & 255) + 0.0722 * lum(n & 255);
  const white = 1.05 / (l + 0.05);
  return white >= 4.5 || white >= (l + 0.05) / 0.05 ? "#ffffff" : "#000000";
}

/** shopLogo: the shop's own logo image (any format sharp reads), already loaded by the caller; null = app icon. */
export async function renderHero(shop: HeroShop, state: HeroState, init?: ResponseInit, shopLogo?: Buffer | null) {
  const assetsNow = await assets();
  const { fonts } = assetsNow;
  let logo = assetsNow.logo;
  if (shopLogo) {
    try { logo = `data:image/png;base64,${(await sharp(shopLogo).resize(176, 176, { fit: "cover" }).png().toBuffer()).toString("base64")}`; } catch { /* keep the app icon */ }
  }
  const accent = validHex(shop.accent);
  const BG = shop.bg && /^#[0-9a-f]{6}$/i.test(shop.bg) ? shop.bg : DEFAULT_BG;
  const ink = onAccent(accent);
  const every = Math.max(1, Math.min(99, state.every));
  const filled = Math.max(0, Math.min(every, state.filled));
  const full = filled >= every;
  const name = shortName(shop.shopName).toLocaleUpperCase("es-CL");
  const nameSize = name.length <= 14 ? 44 : name.length <= 20 ? 36 : 28;
  const g = grid(every);
  const rows = Array.from({ length: g.rows }, (_, r) => Array.from({ length: Math.min(g.perRow, every - r * g.perRow) }, (__, i) => r * g.perRow + i));

  return new ImageResponse(
    (
      <div style={{ width: HERO_W, height: HERO_H, display: "flex", position: "relative", overflow: "hidden", background: BG, fontFamily: "Archivo", color: "#f4f1ec" }}>
        {/* warm glow + subtle diagonal stripes  on the right edge */}
        <div style={{ position: "absolute", left: 0, top: 0, width: HERO_W, height: HERO_H, display: "flex", backgroundImage: `radial-gradient(circle at 78% 30%, ${rgba(accent, full ? 0.3 : 0.16)} 0%, ${rgba(accent, 0)} 55%)` }} />
        <div style={{ position: "absolute", left: 0, top: 0, width: HERO_W, height: HERO_H, display: "flex", backgroundImage: "linear-gradient(180deg, rgba(255,255,255,0.035) 0%, rgba(0,0,0,0.18) 100%)" }} />
        <div style={{ position: "absolute", right: 0, top: 0, width: 14, height: HERO_H, display: "flex", backgroundImage: `repeating-linear-gradient(135deg, ${accent} 0px, ${accent} 12px, #f4f1ec 12px, #f4f1ec 24px, #2b4c9a 24px, #2b4c9a 36px, #f4f1ec 36px, #f4f1ec 48px)`, opacity: 0.9 }} />

        {/* left: logo + shop name */}
        <div style={{ position: "absolute", left: 44, top: 0, width: 260, height: HERO_H, display: "flex", flexDirection: "column", justifyContent: "center" }}>
          <div style={{ width: 96, height: 96, borderRadius: 48, display: "flex", alignItems: "center", justifyContent: "center", border: `4px solid ${accent}`, background: shop.bg ? "rgba(255,255,255,0.08)" : "#3a2630", overflow: "hidden" }}>
            {logo
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={logo} width={88} height={88} alt="" style={{ width: 88, height: 88, borderRadius: 44 }} />
              : <Scissors size={52} color={accent} />}
          </div>
          <div style={{ display: "flex", marginTop: 18, fontFamily: "Barlow", fontWeight: 700, fontSize: nameSize, lineHeight: 1.02, letterSpacing: 0.5, color: "#ffffff", maxWidth: 260 }}>{name}</div>
          <div style={{ display: "flex", marginTop: 10, fontSize: 19, fontWeight: 700, letterSpacing: 3, color: accent }}>TARJETA DE SELLOS</div>
        </div>
        <div style={{ position: "absolute", left: 330, top: 40, width: 2, height: HERO_H - 80, display: "flex", background: "rgba(244,241,236,0.10)" }} />

        {/* right: slots + text */}
        <div style={{ position: "absolute", left: 362, top: 0, width: 640, height: HERO_H, display: "flex", flexDirection: "column", justifyContent: "center" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: g.gap }}>
            {rows.map((row, r) => (
              <div key={r} style={{ display: "flex", gap: g.gap }}>
                {row.map((i) => {
                  const on = i < filled;
                  return on ? (
                    <div key={i} style={{ width: g.size, height: g.size, borderRadius: g.size / 2, display: "flex", alignItems: "center", justifyContent: "center", backgroundImage: `linear-gradient(150deg, ${accent} 0%, ${rgba(accent, 0.78)} 100%)`, boxShadow: `0 0 ${Math.round(g.size / 4)}px ${rgba(accent, 0.45)}`, border: "3px solid rgba(255,255,255,0.22)" }}>
                      <Scissors size={Math.round(g.size * 0.56)} color={ink} />
                    </div>
                  ) : (
                    <div key={i} style={{ width: g.size, height: g.size, borderRadius: g.size / 2, display: "flex", alignItems: "center", justifyContent: "center", border: `3px dashed ${rgba("#f4f1ec", 0.32)}`, background: "rgba(255,255,255,0.03)", fontFamily: "Barlow", fontWeight: 700, fontSize: Math.round(g.size * 0.36), color: "rgba(244,241,236,0.30)" }}>{String(i + 1)}</div>
                  );
                })}
              </div>
            ))}
          </div>
          {full ? (
            <div style={{ display: "flex", alignItems: "center", marginTop: 26 }}>
              <div style={{ display: "flex", fontFamily: "ArchivoX", fontStyle: "italic", fontWeight: 900, fontSize: 44, lineHeight: 1, color: "#ffffff" }}>¡Servicio gratis listo!</div>
              <div style={{ display: "flex", marginLeft: 18, padding: "8px 16px", borderRadius: 24, background: accent, fontSize: 20, fontWeight: 700, letterSpacing: 1.5, color: ink }}>{`${every} DE ${every}`}</div>
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "baseline", marginTop: 26, whiteSpace: "nowrap" }}>
              <div style={{ display: "flex", fontFamily: "ArchivoX", fontStyle: "italic", fontWeight: 900, fontSize: 44, lineHeight: 1, color: "#ffffff" }}>{`${filled} de ${every}`}</div>
              <div style={{ display: "flex", marginLeft: 14, fontSize: 28, fontWeight: 400, color: "rgba(244,241,236,0.78)" }}>· tu próximo servicio gratis</div>
            </div>
          )}
        </div>
      </div>
    ),
    { width: HERO_W, height: HERO_H, fonts, ...init },
  );
}
