// Colores y logo por salón, against a running LOCAL app (scripts/test/run-local.sh).
// Pure contrast rules (transpiled from src/lib/theme.ts), palettes, saving a theme through /api/admin (palette,
// own colours, refused low-contrast combinations, reset), CSS variables on the public pages only for shops that
// chose colours, logo upload (type/size/content checks, square 512 WEBP, metadata stripped, old image removed,
// PNG for Wallet), logo in the header circle, panels (owner + barber) get the look, shop isolation, Google Wallet
// class/banner follow the shop's colours and logo (fake Wallet API).
//   BASE=… MAIL_OUTBOX=… DATABASE_URL=… [WALLET_MOCK=…] node scripts/test/tema-test.mjs
import { readFileSync, existsSync } from "node:fs";
import pg from "pg";
import sharp from "sharp";
import ts from "typescript";

const BASE = (process.env.BASE || "http://127.0.0.1:3100").replace(/\/$/, "");
const MOCK = (process.env.WALLET_MOCK || "").replace(/\/$/, "");
const RUN = `tm${Date.now().toString(36)}`;
let passed = 0;
const failures = [];
function check(name, condition, info = "") {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.log(`  ✗ ${name}${info !== "" ? ` — ${typeof info === "string" ? info : JSON.stringify(info).slice(0, 400)}` : ""}`); }
}
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const sql = (text, params = []) => db.query(text, params).then((r) => r.rows);

const source = readFileSync(new URL("../../src/lib/theme.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const T = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);

function mailCode(to, word) {
  const file = process.env.MAIL_OUTBOX;
  if (!file || !existsSync(file)) return "";
  const mails = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.to.toLowerCase() === to.toLowerCase() && m.subject.includes(word));
  return mails.length ? (mails[mails.length - 1].subject.match(/\d{6}/) || [""])[0] : "";
}
class Client {
  constructor() { this.cookies = {}; this.bearer = ""; }
  headers(extra = {}) { return { ...extra, ...(Object.keys(this.cookies).length ? { Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ") } : {}), ...(this.bearer ? { Authorization: `Bearer ${this.bearer}` } : {}) }; }
  keep(res) { for (const raw of res.headers.getSetCookie?.() ?? []) { const [pair] = raw.split(";"); const [k, ...v] = pair.split("="); if (v.join("=")) this.cookies[k.trim()] = v.join("="); } }
  async req(method, path, body) {
    const res = await fetch(BASE + path, { method, headers: this.headers(body !== undefined ? { "Content-Type": "application/json" } : {}), body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    this.keep(res);
    const type = res.headers.get("content-type") || "";
    return { status: res.status, type, location: res.headers.get("location") || "", data: type.includes("json") ? await res.json().catch(() => null) : await res.text() };
  }
  async upload(path, buf, type, name = "logo.png") {
    const form = new FormData();
    form.append("file", new Blob([buf], { type }), name);
    const res = await fetch(BASE + path, { method: "POST", headers: this.headers(), body: form });
    return { status: res.status, data: await res.json().catch(() => null) };
  }
  async del(path) { const res = await fetch(BASE + path, { method: "DELETE", headers: this.headers() }); return { status: res.status, data: await res.json().catch(() => null) }; }
  get(p) { return this.req("GET", p); }
  post(p, b) { return this.req("POST", p, b); }
}
const allWeek = Array.from({ length: 7 }, () => ({ open: true, start: "10:00", end: "20:00", breaks: [] }));
async function shop(tag) {
  const owner = new Client();
  const email = `tm-${RUN}-${tag.toLowerCase()}@example.com`;
  const signup = await owner.post("/api/admin/auth", { action: "signup", shopName: `Tema ${tag} ${RUN}`, city: "Prueba", email, password: "clave-segura-123", accept: true, whatsapp: tag === "A" ? "+56987650031" : "+56987650032" });
  if (signup.status !== 200) throw new Error(`signup ${tag}: ${JSON.stringify(signup.data)}`);
  await owner.post("/api/admin", { action: "verifyEmail", code: mailCode(email, "verificar") });
  const bEmail = `tm-barber-${RUN}-${tag.toLowerCase()}@example.com`;
  await owner.post("/api/admin", { action: "saveBarber", name: `Profesional ${tag}`, schedule: allWeek, email: bEmail, password: "profesional-123", active: true });
  const admin = (await owner.get("/api/admin")).data;
  const app = new Client();
  app.bearer = (await new Client().post("/api/barber/auth", { email: bEmail, password: "profesional-123", app: true })).data?.token ?? "";
  return { tag, owner, app, slug: signup.data.slug, shopId: admin.settings.id, barber: admin.barbers[0], service: [...admin.services].sort((a, b) => a.duration - b.duration)[0] };
}
const page = async (path) => String((await new Client().get(path)).data);
const varsIn = (html) => /--mf-accent:#[0-9a-f]{6}/.test(html);
async function meta(buf) { return sharp(buf).metadata(); }
async function fetchBuf(path) { const res = await fetch(BASE + path); return { status: res.status, type: res.headers.get("content-type") || "", cache: res.headers.get("cache-control") || "", buf: Buffer.from(await res.arrayBuffer()) }; }

async function main() {
  await db.connect();
  console.log("— contrast rules (src/lib/theme.ts)");
  check("WCAG contrast white/black = 21, gold/white ≈ 3.84", Math.round(T.contrast("#ffffff", "#000000")) === 21 && Math.abs(T.contrast("#a87a24", "#ffffff") - 3.84) < 0.05);
  check("normHex: #ABC → #aabbcc, junk → null", T.normHex("#ABC") === "#aabbcc" && T.normHex("12ab3F") === "#12ab3f" && T.normHex("red") === null && T.normHex("#12345") === null && T.normHex(3) === null);
  check("≥ 10 palettes, unique ids, first = Rosa y oro (original)", T.PALETTES.length >= 10 && new Set(T.PALETTES.map((p) => p.id)).size === T.PALETTES.length && T.PALETTES[0].accent === "#a87a24" && T.PALETTES[0].bg === "#fbeef0" && T.PALETTES[0].name === "Rosa y oro");
  for (const p of T.PALETTES) {
    const c = T.checkTheme(p.accent, p.bg);
    const th = T.resolveTheme({ preset: p.id });
    // Light design: dark text on a light background. The original gold is a big-type accent (≥ 3:1, with the
    // warning); every other palette ≥ 4.5:1. Button text (big, bold) ≥ 3:1.
    const accentOk = p.id === "mafia" ? c.accentRatio >= 3 && th.isDefault && th.onAccent === "#ffffff" : c.accentRatio >= 4.5 && !c.warning && T.contrast(th.onAccent, th.accent) >= 3;
    check(`palette ${p.name}: text ${c.textRatio}:1 ≥ 4.5, accent ${c.accentRatio}:1, button text readable`, c.ok && c.textRatio >= 4.5 && accentOk, c);
  }
  check("dark background refused (black)", !T.checkTheme("#e9a1b8", "#000000").ok && /fondo/i.test(T.checkTheme("#e9a1b8", "#000000").error));
  check("mid-grey background refused", !T.checkTheme("#000000", "#555555").ok);
  check("accent ≈ background refused", !T.checkTheme("#f6e3e7", "#fbeef0").ok && /principal/i.test(T.checkTheme("#f6e3e7", "#fbeef0").error));
  const mid = T.checkTheme("#b0607c", "#fbeef0");
  check("accent between 3 and 4.5 → allowed with a warning", mid.ok && mid.warning !== "" && mid.accentRatio >= 3 && mid.accentRatio < 4.5, mid);
  for (const [a, b] of [["#e9a1b8", "#000000"], ["#ffccdd", "#ffeef4"], ["#f0e0e0", "#fbeef0"], ["#777700", "#333300"]]) {
    const nb = T.checkTheme(a, b).textRatio < 4.5 ? T.fixBackground(b) : b;
    const na = T.fixAccent(a, nb);
    const after = T.checkTheme(na, nb);
    check(`"Arreglar contraste" ${a}/${b} → ${na}/${nb} passes with no warning`, after.ok && !after.warning, after);
  }
  check("onColor: white on dark rose/gold, ink on light colours", T.onColor("#c2386f") === "#ffffff" && T.onColor("#a87a24") === "#ffffff" && T.onColor("#ffffff") === "#2a1a20" && T.onColor("#f2d0da") === "#2a1a20");
  check("no theme → original look, no CSS variables", T.resolveTheme(null).isDefault && Object.keys(T.mfVars(T.resolveTheme(null))).length === 0 && Object.keys(T.mfVars(T.resolveTheme({ preset: "mafia" }))).length === 0);
  check("default colours given explicitly → original look", T.resolveTheme({ accent: "#A87A24", bg: "#fbeef0" }).isDefault);
  check("tampered DB values (unreadable) → original look", T.resolveTheme({ accent: "#ffffff", bg: "#fafafa" }).isDefault && T.resolveTheme({ accent: "javascript:x", bg: "#000" }).isDefault);
  const gold = T.resolveTheme({ preset: "champagne" });
  const gv = T.mfVars(gold);
  check("palette → vars accent/dark/on-accent/glow", gv["--mf-accent"] === "#8c6219" && gv["--mf-dark"] === "#fbf5ea" && gv["--mf-on-accent"] === "#ffffff" && /^#[0-9a-f]{6}$/.test(gv["--mf-glow"]) && /^#[0-9a-f]{6}$/.test(gv["--mf-glow-hi"]), gv);
  check("glows are light tints (dark text stays readable over them)", T.PALETTES.filter((p) => p.id !== "mafia").every((p) => T.contrast("#2a1a20", T.resolveTheme({ preset: p.id }).glowHi) >= 7));
  check("panel vars: accent + its text colour; none for the original", T.panelVars(gold)["--a"] === "#8c6219" && T.panelVars(gold)["--a-on"] === "#ffffff" && Object.keys(T.panelVars(T.resolveTheme(null))).length === 0);
  check("themeToSave: null/original → all null", JSON.stringify(T.themeToSave(null)) === JSON.stringify({ preset: null, accent: null, bg: null }) && T.themeToSave({ accent: "#a87a24", bg: "#fbeef0" }).accent === null);
  check("themeToSave: palette id alone takes its colours", T.themeToSave({ preset: "menta" }).accent === "#1d7259" && T.themeToSave({ preset: "menta" }).preset === "menta");
  check("themeToSave: own colours equal to a palette → that palette id", T.themeToSave({ accent: "#8C6219", bg: "#fbf5ea" }).preset === "champagne");
  check("themeToSave: unknown palette / bad hex / dark bg → error", "error" in T.themeToSave({ preset: "neon-x" }) && "error" in T.themeToSave({ accent: "rojo", bg: "#ffffff" }) && "error" in T.themeToSave({ accent: "#ff0000", bg: "#101010" }));
  check("initials: 'Beauty Mafia' → BM, 'Nails by Pepa' → NP", T.initials("Beauty Mafia") === "BM" && T.initials("Nails by Pepa") === "NP" && T.initials("") === "B");

  console.log("— schema v9");
  const health = (await new Client().get("/api/health")).data;
  check("/api/health schemaVersion ≥ 9", Number(health?.schemaVersion) >= 9, health);
  const cols = (await sql("select column_name from information_schema.columns where table_schema = 'bty_saas' and table_name = 'bm_shops' and column_name in ('theme_preset','theme_accent','theme_bg','logo_id')")).map((r) => r.column_name).sort();
  check("bm_shops has theme_preset/theme_accent/theme_bg/logo_id", cols.join(",") === "logo_id,theme_accent,theme_bg,theme_preset", cols);

  const A = await shop("A");
  const B = await shop("B");

  console.log("— original look until the owner picks colours");
  let homeA = await page(`/${A.slug}`);
  check("new shop: no colour variables on its page (original orange)", !varsIn(homeA) && homeA.includes("shop-badge is-initials"), homeA.slice(0, 200));
  check("new shop: initials badge next to the name", homeA.includes(">TA<") || homeA.includes(`>${T.initials(`Tema A ${RUN}`)}<`));
  check("original shop 1 (beauty-mafia-demo) page has no variables either", !varsIn(await page("/beauty-mafia-demo")));
  let adminA = (await A.owner.get("/api/admin")).data;
  check("panel GET: settings carry null theme + logo, look with empty vars", adminA.settings.themePreset === null && adminA.settings.themeAccent === null && adminA.settings.logoId === null && adminA.look && Object.keys(adminA.look.vars).length === 0 && adminA.look.logo === "", adminA.look);

  console.log("— saving colours (owner panel)");
  let r = await new Client().post("/api/admin", { action: "saveTheme", preset: "oro" });
  check("not signed in → 401", r.status === 401);
  r = await A.app.post("/api/admin", { action: "saveTheme", preset: "oro" });
  check("barber token cannot change the shop's colours", r.status === 401);
  r = await A.owner.post("/api/admin", { action: "saveTheme", preset: "champagne" });
  check("palette Champagne saved", r.status === 200 && r.data.theme?.preset === "champagne", r.data);
  homeA = await page(`/${A.slug}`);
  check("home page carries the gold variables", homeA.includes("--mf-accent:#8c6219") && homeA.includes("--mf-dark:#fbf5ea") && homeA.includes("--mf-on-accent:#ffffff"), homeA.slice(0, 300));
  check("home page: browser bar colour = shop background", /<meta name="theme-color" content="#fbf5ea"/.test(homeA));
  const reservarA = await page(`/${A.slug}/reservar`);
  check("booking page (/reservar) carries the variables too", reservarA.includes("--mf-accent:#8c6219"));
  check("shop B is untouched", !varsIn(await page(`/${B.slug}`)) && !varsIn(await page(`/${B.slug}/reservar`)));
  adminA = (await A.owner.get("/api/admin")).data;
  check("owner panel look: panel accent = gold, black text", adminA.look.panelVars["--a"] === "#8c6219" && adminA.look.panelVars["--a-on"] === "#ffffff", adminA.look);
  const barberA = (await A.app.get("/api/barber")).data;
  check("barber app gets the shop look too", barberA.look?.panelVars?.["--a"] === "#8c6219" && barberA.look?.initials, barberA.look);
  const barberB = (await B.app.get("/api/barber")).data;
  check("shop B's barber app keeps the original", barberB.look && Object.keys(barberB.look.panelVars).length === 0);

  r = await A.owner.post("/api/admin", { action: "saveTheme", accent: "#ff3b3b", bg: "#141414" });
  check("own colours with a dark background → refused with a message", r.status === 400 && /fondo/i.test(r.data?.error || ""), r.data);
  r = await A.owner.post("/api/admin", { action: "saveTheme", accent: "#f6e3e7", bg: "#fbeef0" });
  check("accent that disappears on the background → refused", r.status === 400 && /principal/i.test(r.data?.error || ""), r.data);
  r = await A.owner.post("/api/admin", { action: "saveTheme", accent: "<script>", bg: "#ffffff" });
  check("non-hex colour → refused", r.status === 400);
  r = await A.owner.post("/api/admin", { action: "saveTheme", preset: "../x" });
  check("unknown palette → refused", r.status === 400);
  check("refused saves kept the gold theme", (await page(`/${A.slug}`)).includes("--mf-accent:#8c6219"));
  r = await A.owner.post("/api/admin", { action: "saveTheme", accent: "#1F4FA0", bg: "#F0F5FF" });
  check("own colours (blue on ice) saved, normalised, no palette id", r.status === 200 && r.data.theme?.accent === "#1f4fa0" && r.data.theme?.bg === "#f0f5ff" && r.data.theme?.preset === null, r.data);
  const row = (await sql("select theme_preset, theme_accent, theme_bg from bty_saas.bm_shops where id = $1", [A.shopId]))[0];
  check("stored in bm_shops", row.theme_accent === "#1f4fa0" && row.theme_bg === "#f0f5ff" && row.theme_preset === null, row);
  check("/cita page of a booking also gets the colours", await (async () => {
    const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    const w = await A.app.post("/api/barber", { action: "manualBooking", barberId: A.barber.id, date: day, time: "12:00", serviceId: A.service.id, name: "(Demo) Tema Cita", phone: "+56971230001" });
    const tok = (await A.app.get("/api/barber")).data.bookings.find((b) => b.id === w.data?.id)?.rsvpToken;
    return tok ? (await page(`/cita/${tok}`)).includes("--mf-accent:#1f4fa0") : false;
  })());
  r = await A.owner.post("/api/admin", { action: "saveTheme", reset: true });
  check("Volver al original → nulls, page without variables", r.status === 200 && !varsIn(await page(`/${A.slug}`)) && (await sql("select theme_accent from bty_saas.bm_shops where id = $1", [A.shopId]))[0].theme_accent === null);
  await sql("update bty_saas.bm_shops set theme_accent = '#ffffff', theme_bg = '#ffffff' where id = $1", [A.shopId]);
  check("unreadable colours written straight into the DB → page falls back to the original", !varsIn(await page(`/${A.slug}`)));
  await sql("update bty_saas.bm_shops set theme_accent = null, theme_bg = null where id = $1", [A.shopId]);

  console.log("— logo");
  const wide = await sharp({ create: { width: 900, height: 500, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 1 } } }).composite([{ input: Buffer.from('<svg width="900" height="500"><circle cx="450" cy="250" r="200" fill="#fff"/></svg>'), top: 0, left: 0 }]).png().toBuffer();
  r = await new Client().upload("/api/admin/logo", wide, "image/png");
  check("not signed in → 401", r.status === 401);
  r = await A.app.upload("/api/admin/logo", wide, "image/png");
  check("barber cannot upload the shop logo", r.status === 401);
  r = await A.owner.upload("/api/admin/logo", Buffer.from("esto no es una imagen, aunque diga png"), "image/png");
  check("fake image (text with image/png type) → refused", r.status === 400 && /leer|imagen/i.test(r.data?.error || ""), r.data);
  r = await A.owner.upload("/api/admin/logo", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><script>alert(1)</script></svg>'), "image/svg+xml", "logo.svg");
  check("SVG → refused (type)", r.status === 400, r.data);
  r = await A.owner.upload("/api/admin/logo", await sharp({ create: { width: 200, height: 200, channels: 3, background: "#000" } }).gif().toBuffer(), "image/gif", "logo.gif");
  check("GIF → refused (type)", r.status === 400, r.data);
  const svgAsPng = await A.owner.upload("/api/admin/logo", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300"/></svg>'), "image/png");
  check("SVG content sent as image/png → refused (decoded format checked)", svgAsPng.status === 400, svgAsPng.data);
  r = await A.owner.upload("/api/admin/logo", await sharp({ create: { width: 40, height: 40, channels: 3, background: "#123" } }).png().toBuffer(), "image/png");
  check("tiny image (40×40) → refused", r.status === 400 && /chica/i.test(r.data?.error || ""), r.data);
  r = await A.owner.upload("/api/admin/logo", Buffer.alloc(4_200_000, 1), "image/jpeg");
  check("over 4 MB → refused", r.status === 400 && /grande/i.test(r.data?.error || ""), r.data);
  const exifJpeg = await sharp({ create: { width: 640, height: 640, channels: 3, background: "#225" } }).withExif({ IFD0: { Copyright: "secreto", Artist: "GPS-TEST" } }).jpeg().toBuffer();
  check("(fixture has EXIF)", Boolean((await meta(exifJpeg)).exif));
  r = await A.owner.upload("/api/admin/logo", exifJpeg, "image/jpeg");
  check("square JPEG with EXIF → saved", r.status === 200 && r.data.logoId > 0 && r.data.logo === `/api/img/${r.data.logoId}`, r.data);
  const first = r.data.logoId;
  let img = await fetchBuf(`/api/img/${first}`);
  let m = await meta(img.buf);
  check("stored as 512×512 WEBP, immutable cache", img.status === 200 && img.type === "image/webp" && m.format === "webp" && m.width === 512 && m.height === 512 && img.cache.includes("immutable"), { type: img.type, w: m.width, h: m.height });
  check("metadata (EXIF) stripped", !m.exif && !img.buf.includes(Buffer.from("GPS-TEST")));
  r = await A.owner.upload("/api/admin/logo", wide, "image/png");
  check("wide PNG → saved (server crops to a square)", r.status === 200 && r.data.logoId > first, r.data);
  const second = r.data.logoId;
  img = await fetchBuf(`/api/img/${second}`);
  m = await meta(img.buf);
  check("wide logo → 512×512, under 120 KB", m.width === 512 && m.height === 512 && img.buf.length < 120_000, { w: m.width, h: m.height, bytes: img.buf.length });
  check("previous logo image deleted", (await sql("select 1 from bty_saas.bm_images where id = $1", [first])).length === 0);
  check("new logo belongs to shop A", (await sql("select shop_id from bty_saas.bm_images where id = $1", [second]))[0]?.shop_id === A.shopId);
  const pngVer = await fetchBuf(`/api/img/${second}?png=1`);
  check("PNG version for Google Wallet (?png=1)", pngVer.status === 200 && pngVer.type === "image/png" && (await meta(pngVer.buf)).format === "png");
  homeA = await page(`/${A.slug}`);
  check("home page header: logo in the circle", homeA.includes(`/api/img/${second}`) && homeA.includes("shop-badge") && homeA.includes("Logo de Tema A"));
  check("booking page header: logo too", (await page(`/${A.slug}/reservar`)).includes(`/api/img/${second}`));
  check("panels: look.logo", (await A.owner.get("/api/admin")).data.look.logo === `/api/img/${second}` && (await A.app.get("/api/barber")).data.look.logo === `/api/img/${second}`);
  check("shop B still shows initials (no logo)", !(await page(`/${B.slug}`)).includes(`/api/img/${second}`) && (await B.owner.get("/api/admin")).data.look.logo === "");
  r = await B.owner.upload("/api/admin/logo", exifJpeg, "image/jpeg");
  check("shop B uploads its own logo without touching A's", r.status === 200 && (await sql("select logo_id from bty_saas.bm_shops where id = $1", [A.shopId]))[0].logo_id == second);
  const bLogo = r.data.logoId;
  r = await B.owner.del("/api/admin/logo");
  check("shop B removes its logo → back to initials, image deleted, A keeps its own", r.status === 200 && (await B.owner.get("/api/admin")).data.look.logo === "" && (await sql("select 1 from bty_saas.bm_images where id = $1", [bLogo])).length === 0 && (await A.owner.get("/api/admin")).data.look.logo === `/api/img/${second}`);
  check("DELETE not signed in → 401", (await new Client().del("/api/admin/logo")).status === 401);

  if (MOCK) {
    console.log("— Google Wallet follows the colours and logo");
    await A.owner.post("/api/admin", { action: "saveStamps", every: 4 });
    await A.owner.post("/api/admin", { action: "saveTheme", preset: "menta" });
    const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const w = await A.app.post("/api/barber", { action: "manualBooking", barberId: A.barber.id, date: day, time: "15:00", serviceId: A.service.id, name: "(Demo) Tema Wallet", phone: "+56971230002" });
    const tok = (await A.app.get("/api/barber")).data.bookings.find((b) => b.id === w.data?.id)?.rsvpToken;
    const save = await new Client().get(`/api/wallet/save?t=${tok}`);
    check("save link works with a themed shop", save.status === 303 && save.location.startsWith("https://pay.google.com/"), save.status);
    const st = await (await fetch(`${MOCK}/__state`)).json();
    const cls = st.classes.find((c) => c.id.endsWith(`.bm_shop_${A.shopId}`));
    check("class: background = shop background, logo = shop logo (PNG)", cls?.hexBackgroundColor === "#eefaf5" && cls?.programLogo?.sourceUri?.uri === `${BASE}/api/img/${second}?png=1`, { bg: cls?.hexBackgroundColor, logo: cls?.programLogo?.sourceUri?.uri });
    const obj = st.objects.filter((o) => o.classId === cls?.id).pop();
    const heroUri = obj?.heroImage?.sourceUri?.uri || "";
    const hero = heroUri ? await fetch(heroUri) : null;
    const heroBuf = hero ? Buffer.from(await hero.arrayBuffer()) : Buffer.alloc(0);
    check("banner renders with the shop's colours + logo (PNG 1032×336)", hero?.status === 200 && heroBuf.subarray(1, 4).toString() === "PNG" && heroBuf.readUInt32BE(16) === 1032, heroUri);
    const sample = heroBuf.length ? await sharp(heroBuf).extract({ left: 5, top: 5, width: 1, height: 1 }).raw().toBuffer() : Buffer.alloc(3);
    check("banner background is the shop's mint, not the original plum", Math.abs(sample[0] - 0xee) < 14 && Math.abs(sample[1] - 0xfa) < 14 && Math.abs(sample[2] - 0xf5) < 14, [...sample]);
    const clsB = st.classes.find((c) => c.id.endsWith(`.bm_shop_${B.shopId}`));
    check("shop B's class (if any) keeps the app icon", !clsB || clsB.programLogo?.sourceUri?.uri === `${BASE}/icon.png`);
    await A.owner.post("/api/admin", { action: "saveTheme", reset: true });
  } else console.log("  (no WALLET_MOCK: Wallet checks skipped)");

  await db.end();
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log(failures.map((f) => ` - ${f}`).join("\n")); process.exit(1); }
}
main().catch((error) => { console.error(error); process.exit(1); });
