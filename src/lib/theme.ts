// Colores por salón: each shop can pick a ready-made palette or its own main colour (accent) and background.
// Pure functions, no imports (used by the server pages, the owner panel's live preview and the tests).
//
// The public pages are a dark design (white text over the background, the accent as big text, buttons and
// glows), so a theme must keep it readable. WCAG 2 contrast, checked here and again on the server:
//   • secondary text (68 % white over the background) ≥ 4.5:1  → the background must be dark enough;
//   • accent over the background ≥ 3:1 (big text / buttons / marks), a warning under 4.5:1;
//   • text on accent buttons: black or white, whichever reads better (always ≥ 4.5:1).
// A shop without a theme gets exactly the original look (no CSS variables are set at all).

export type ThemeInput = { preset?: string | null; accent?: string | null; bg?: string | null };
export type Palette = { id: string; name: string; accent: string; bg: string };

export const DEFAULT_ACCENT = "#a87a24";
export const DEFAULT_BG = "#fbeef0";
/** Text colour of the light design (deep plum, almost black: used as the accent black). */
export const INK = "#2a1a20";

export const PALETTES: Palette[] = [
  { id: "mafia", name: "Rosa y oro", accent: DEFAULT_ACCENT, bg: DEFAULT_BG },
  { id: "champagne", name: "Champagne", accent: "#8c6219", bg: "#fbf5ea" },
  { id: "rosa", name: "Rosa intenso", accent: "#c2386f", bg: "#fff1f5" },
  { id: "nude", name: "Nude", accent: "#8f5440", bg: "#f7ece4" },
  { id: "lila", name: "Lila", accent: "#7a4bb0", bg: "#f6f0fb" },
  { id: "vino", name: "Vino", accent: "#8e1f3c", bg: "#fbeff0" },
  { id: "negro", name: "Negro y crema", accent: "#2a2420", bg: "#f8f3ec" },
  { id: "coral", name: "Coral", accent: "#c0432d", bg: "#fff2ee" },
  { id: "fucsia", name: "Fucsia", accent: "#b0127a", bg: "#fdeef8" },
  { id: "menta", name: "Menta", accent: "#1d7259", bg: "#eefaf5" },
  { id: "azul", name: "Azul", accent: "#2b5fb0", bg: "#eef4fc" },
  { id: "cobre", name: "Cobre", accent: "#9c4f28", bg: "#fbf0e8" },
];

export const MIN_TEXT = 4.5; // secondary text on the background
export const MIN_ACCENT = 3; // accent on the background (big text, buttons): below this the theme is refused
export const GOOD_ACCENT = 4.5; // below this (and ≥ 3) the owner sees a warning

const HEX = /^#[0-9a-f]{6}$/;
/** "#ABC" / "abc123" / "#AbC123" → "#aabbcc"; anything else → null. */
export function normHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let v = value.trim().toLowerCase();
  if (!v.startsWith("#")) v = `#${v}`;
  if (/^#[0-9a-f]{3}$/.test(v)) v = `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  return HEX.test(v) ? v : null;
}

type RGB = [number, number, number];
const rgbOf = (hex: string): RGB => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const hexOf = ([r, g, b]: RGB) => `#${[r, g, b].map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0")).join("")}`;
function hslOf(hex: string): [number, number, number] {
  const [r, g, b] = rgbOf(hex).map((c) => c / 255);
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const l = (max + min) / 2; const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}
function hexFromHsl(h: number, s: number, l: number) {
  const c = (1 - Math.abs(2 * l - 1)) * s; const x = c * (1 - Math.abs(((h / 60) % 2) - 1)); const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return hexOf([(r + m) * 255, (g + m) * 255, (b + m) * 255]);
}
/** a·(1−t) + b·t, per channel (sRGB, like CSS color-mix in srgb). */
export const mix = (a: string, b: string, t: number) => { const x = rgbOf(a); const y = rgbOf(b); return hexOf([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as RGB); };

export function luminance(hex: string) {
  const [r, g, b] = rgbOf(hex).map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio (1 … 21). */
export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
/** Text on this colour: white when it reads at least 3:1 (big bold button text), else the ink colour. */
export const onColor = (hex: string) => (contrast(hex, "#ffffff") >= 3 ? "#ffffff" : INK);
/** The page's secondary text: 72 % ink over the (light) background. */
export const softTextOn = (bg: string) => mix(bg, INK, 0.72);

export type ThemeCheck = { ok: boolean; textRatio: number; accentRatio: number; warning: string; error: string };
export function checkTheme(accent: string, bg: string): ThemeCheck {
  const textRatio = contrast(softTextOn(bg), bg);
  const accentRatio = contrast(accent, bg);
  let error = "";
  let warning = "";
  if (textRatio < MIN_TEXT) error = "El fondo es muy oscuro: los textos no se leerían. Elige un fondo más claro.";
  else if (accentRatio < MIN_ACCENT) error = "El color principal casi no se distingue del fondo. Elige uno más oscuro o un fondo más claro.";
  else if (accentRatio < GOOD_ACCENT) warning = "Se lee, pero con poco contraste en textos chicos. Puedes oscurecer un poco el color principal.";
  return { ok: !error, textRatio: Math.round(textRatio * 10) / 10, accentRatio: Math.round(accentRatio * 10) / 10, warning, error };
}

/** The closest lighter version of the background (towards white) that passes the text check (for "Arreglar contraste"). */
export function fixBackground(bg: string) {
  for (let t = 0; t <= 1.0001; t += 0.02) { const c = mix(bg, "#ffffff", t); if (contrast(softTextOn(c), c) >= MIN_TEXT + 0.05) return c; }
  return "#ffffff";
}
/** The closest version of the accent (towards white, or black on a light accent) with ≥ 4.5:1 on the background. */
export function fixAccent(accent: string, bg: string) {
  if (contrast(accent, bg) >= GOOD_ACCENT) return accent;
  for (let t = 0.02; t <= 1.0001; t += 0.02) { const c = mix(accent, INK, t); if (contrast(c, bg) >= GOOD_ACCENT) return c; }
  return INK;
}

export type Theme = { isDefault: boolean; preset: string | null; accent: string; bg: string; onAccent: string;
  /** Accent as used inside the background glows: darkened until white text over it reads at least as well as on the original orange. */ glow: string;
  /** Light tint of the accent (the original design's #ffd0de highlight). */ glowHi: string; spark: string };

const DEFAULT_THEME: Theme = { isDefault: true, preset: null, accent: DEFAULT_ACCENT, bg: DEFAULT_BG, onAccent: "#ffffff", glow: "#e9a1b8", glowHi: "#ffe4ec", spark: "#d8b27a" };

/**
 * What a shop's saved columns mean. Nothing saved (or the default palette) → the original look. A saved theme
 * that fails the contrast check (e.g. edited in the database by hand) also falls back to the original look.
 */
export function resolveTheme(input: ThemeInput | null | undefined): Theme {
  const preset = PALETTES.find((p) => p.id === input?.preset) ?? null;
  const accent = normHex(input?.accent) ?? preset?.accent ?? null;
  const bg = normHex(input?.bg) ?? preset?.bg ?? null;
  if (!accent || !bg) return DEFAULT_THEME;
  if (accent === DEFAULT_ACCENT && bg === DEFAULT_BG) return DEFAULT_THEME;
  if (!checkTheme(accent, bg).ok) return DEFAULT_THEME;
  // Light design: the background glows are a soft tint of the accent, the sparks a lighter one.
  const glow = mix(accent, "#ffffff", 0.45);
  return { isDefault: false, preset: preset && preset.accent === accent && preset.bg === bg ? preset.id : null, accent, bg, onAccent: onColor(accent), glow, glowHi: mix(accent, "#ffffff", 0.8), spark: mix(accent, "#ffffff", 0.3) };
}

/** CSS variables for the public pages (.mf). Empty for the default theme, so it stays byte-for-byte the original. */
export function mfVars(theme: Theme): Record<string, string> {
  if (theme.isDefault) return {};
  return { "--mf-accent": theme.accent, "--mf-dark": theme.bg, "--mf-on-accent": theme.onAccent, "--mf-glow": theme.glow, "--mf-glow-hi": theme.glowHi, "--mf-spark": theme.spark };
}
/** CSS variables for the owner/barber panels (.pk): only the accent (the panels keep their own light background). */
export function panelVars(theme: Theme): Record<string, string> {
  if (theme.isDefault) return {};
  // The panels' background is #fdf6f4: an accent too light for it keeps the default gold.
  if (contrast(theme.accent, "#fdf6f4") < MIN_ACCENT) return {};
  return { "--a": theme.accent, "--a-on": theme.onAccent };
}

/** Initials for the logo placeholder ("Beauty Mafia" → "BM", "Don Pepa Nails" → "DP"). */
export function initials(name: string) {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean).filter((w) => !/^(barber[ií]a|barbershop|sal[oó]n|studio|estudio|by|the|la|el|de|del|los|las)$/i.test(w));
  const pick = words.length ? words : name.split(/\s+/).filter(Boolean);
  return (pick.slice(0, 2).map((w) => w[0]).join("") || "B").toLocaleUpperCase("es-CL");
}

/**
 * What Admin › Salón › Colores saves. null / the default palette → all nulls (the original look). A palette
 * id alone takes its colours. Own colours must be valid "#rrggbb" and pass checkTheme, else an error message.
 */
export function themeToSave(input: ThemeInput | null): { preset: string | null; accent: string | null; bg: string | null } | { error: string } {
  if (!input) return { preset: null, accent: null, bg: null };
  const preset = input.preset == null || input.preset === "" ? null : PALETTES.find((p) => p.id === input.preset) ?? undefined;
  if (preset === undefined) return { error: "Esa paleta no existe." };
  const rawAccent = input.accent == null || input.accent === "" ? null : normHex(input.accent);
  const rawBg = input.bg == null || input.bg === "" ? null : normHex(input.bg);
  if ((input.accent != null && input.accent !== "" && !rawAccent) || (input.bg != null && input.bg !== "" && !rawBg)) return { error: "Revisa los colores (formato #RRGGBB)." };
  const accent = rawAccent ?? preset?.accent ?? null;
  const bg = rawBg ?? preset?.bg ?? null;
  if (!accent || !bg) return { error: "Elige una paleta o los dos colores." };
  if (accent === DEFAULT_ACCENT && bg === DEFAULT_BG) return { preset: null, accent: null, bg: null };
  const check = checkTheme(accent, bg);
  if (!check.ok) return { error: check.error };
  const samePreset = preset && preset.accent === accent && preset.bg === bg ? preset.id : PALETTES.find((p) => p.accent === accent && p.bg === bg)?.id ?? null;
  return { preset: samePreset, accent, bg };
}
