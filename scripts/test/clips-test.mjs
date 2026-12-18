// Biblioteca de clips de referencia, against a running LOCAL app (scripts/test/run-local.sh).
// Default matching by service name (pure function, transpiled from src/lib/clips.ts), the static clip files,
// automatic defaults for existing and new shops on the public booking page, and the owner's per-service choice
// (library clip / "none" = use the photo / automatic) persisted through /api/admin, with shop isolation.
//   BASE=… MAIL_OUTBOX=… DATABASE_URL=… node scripts/test/clips-test.mjs
import { readFileSync, existsSync } from "node:fs";
import pg from "pg";
import ts from "typescript";

const BASE = (process.env.BASE || "http://127.0.0.1:3100").replace(/\/$/, "");
const RUN = `cl${Date.now().toString(36)}`;
let passed = 0;
const failures = [];
function check(name, condition, info = "") {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.log(`  ✗ ${name}${info !== "" ? ` — ${typeof info === "string" ? info : JSON.stringify(info).slice(0, 400)}` : ""}`); }
}
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const sql = (text, params = []) => db.query(text, params).then((r) => r.rows);

// src/lib/clips.ts has no imports: transpile it and load it as a module.
const source = readFileSync(new URL("../../src/lib/clips.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const clips = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);

function mailCode(to, word) {
  const file = process.env.MAIL_OUTBOX;
  if (!file || !existsSync(file)) return "";
  const mails = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.to.toLowerCase() === to.toLowerCase() && m.subject.includes(word));
  return mails.length ? (mails[mails.length - 1].subject.match(/\d{6}/) || [""])[0] : "";
}
class Client {
  constructor() { this.cookies = {}; }
  async req(method, path, body) {
    const headers = { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(Object.keys(this.cookies).length ? { Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ") } : {}) };
    const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    for (const raw of res.headers.getSetCookie?.() ?? []) { const [pair] = raw.split(";"); const [k, ...v] = pair.split("="); if (v.join("=")) this.cookies[k.trim()] = v.join("="); }
    const type = res.headers.get("content-type") || "";
    return { status: res.status, type, data: type.includes("json") ? await res.json().catch(() => null) : await res.text() };
  }
  get(p) { return this.req("GET", p); }
  post(p, b) { return this.req("POST", p, b); }
}
async function shop(tag) {
  const owner = new Client();
  const email = `cl-${RUN}-${tag.toLowerCase()}@example.com`;
  const signup = await owner.post("/api/admin/auth", { action: "signup", shopName: `CL ${tag} ${RUN}`, city: "Prueba", email, password: "clave-segura-123", accept: true, whatsapp: tag === "A" ? "+56987650021" : "+56987650022" });
  if (signup.status !== 200) throw new Error(`signup ${tag}: ${JSON.stringify(signup.data)}`);
  await owner.post("/api/admin", { action: "verifyEmail", code: mailCode(email, "verificar") });
  await owner.post("/api/admin", { action: "saveBarber", name: `Profesional ${tag}`, schedule: Array.from({ length: 7 }, () => ({ open: true, start: "10:00", end: "20:00", breaks: [] })), active: true });
  return { tag, owner, slug: signup.data.slug };
}
const services = async (s) => (await s.owner.get("/api/admin")).data.services;
/** The clip each service gets on the public booking page (from the server-rendered payload), by service name. */
async function publicClips(slug) {
  const page = await new Client().get(`/${slug}/reservar`);
  const html = String(page.data).replace(/\\"/g, '"');
  const out = {};
  for (const m of html.matchAll(/\{"id":\d+,"name":"([^"]+)","description":"[^"]*","price":\d+,"duration":\d+,"photo":"[^"]*","caption":"[^"]*","clip":(null|"[^"]*")\}/g)) out[m[1]] = JSON.parse(m[2]);
  return { status: page.status, clips: out };
}
const save = (s, svc, extra) => s.owner.post("/api/admin", { action: "saveService", id: svc.id, name: svc.name, description: svc.description, price: svc.price, duration: svc.duration, photoId: svc.photoId, caption: svc.caption, active: svc.active, ...extra });

async function main() {
  await db.connect();
  console.log("— default clip by service name");
  const cases = { "Manicure tradicional": "manicura", "MANICURE": "manicura", "Esmaltado permanente": "unas-gel", "Uñas gel": "unas-gel", "Uñas acrílicas (set completo)": "unas-acrilicas", "Uñas polygel": "unas-acrilicas",
    "Retoque de acrílicas": "unas-acrilicas", "Nail art (por uña)": "esmaltado", "Esmaltado tradicional": "esmaltado", "Pedicure spa": "pedicura", "Extensión de pestañas clásicas": "extension-pestanas", "Extensión volumen ruso": "extension-pestanas",
    "Lifting de pestañas": "lifting-pestanas", "Combo lifting + laminado": "lifting-pestanas", "Diseño de cejas": "cejas", "Perfilado con hilo": "cejas", "Laminado de cejas": "tinte-cejas", "Henna de cejas": "tinte-cejas", "Tinte de cejas": "tinte-cejas",
    "Maquillaje social": "maquillaje", "Limpieza facial profunda": "facial", "Tratamiento facial hidratante": "mascarilla", "Peeling": "mascarilla", "Masaje relajante": "masaje", "Drenaje linfático": "masaje",
    "Depilación con cera (piernas)": "depilacion", "Brushing": "brushing", "Spa de manos": "spa-manos", "Gift card": null, "": null };
  for (const [name, want] of Object.entries(cases)) check(`"${name}" → ${want}`, clips.defaultClipFor(name) === want, clips.defaultClipFor(name));
  check("effectiveClip: stored id wins over the name", clips.effectiveClip("cejas", "Manicure tradicional") === "cejas");
  check("effectiveClip: none → no clip", clips.effectiveClip("none", "Manicure tradicional") === null);
  check("effectiveClip: unknown stored id → automatic", clips.effectiveClip("borrado", "Manicure tradicional") === "manicura");
  check("clipChoice keeps none / library ids, drops the rest", clips.clipChoice("none") === "none" && clips.clipChoice("maquillaje") === "maquillaje" && clips.clipChoice("../x") === null && clips.clipChoice(3) === null && clips.clipChoice("") === null);
  check("library has ≥ 8 clips with unique ids", clips.CLIPS.length >= 8 && new Set(clips.CLIPS.map((c) => c.id)).size === clips.CLIPS.length);
  for (const id of ["manicura", "unas-gel", "unas-acrilicas", "pedicura", "extension-pestanas", "lifting-pestanas", "cejas", "maquillaje", "facial", "masaje", "depilacion"]) check(`required clip ${id} in the library`, Boolean(clips.clipById(id)));

  console.log("— static clip files");
  const manifest = (await new Client().get("/clips/manifest.json")).data;
  const list = typeof manifest === "string" ? JSON.parse(manifest) : manifest;
  check("manifest lists every library clip", clips.CLIPS.every((c) => list.some((m) => m.id === c.id)));
  check("manifest: every clip has a Pexels source and license", list.every((m) => /^https:\/\/www\.pexels\.com\/video\//.test(m.sourceUrl) && /Pexels License/.test(m.license)));
  for (const c of clips.CLIPS) {
    const res = await Promise.all(["mp4", "webm", "jpg"].map((ext) => fetch(`${BASE}/clips/${c.id}.${ext}`)));
    const sizes = await Promise.all(res.map((r) => r.arrayBuffer().then((b) => b.byteLength)));
    check(`${c.id}: mp4/webm/jpg served, mp4 < 1.5 MB`, res.every((r) => r.status === 200) && res[0].headers.get("content-type")?.includes("video/mp4") && sizes[0] > 10_000 && sizes[0] < 1_500_000 && sizes[2] > 2_000, { status: res.map((r) => r.status), sizes });
  }

  console.log("— schema v8");
  const [col] = await sql("select data_type from information_schema.columns where table_schema = 'bty_saas' and table_name = 'bm_services' and column_name = 'clip'");
  check("bm_services.clip exists", col?.data_type === "text", col);
  const [ver] = await sql("select max(version)::int v from bty_saas.bm_meta");
  check("bm_meta version ≥ 8", ver?.v >= 8, ver);

  console.log("— demo salon (shop 1) gets defaults");
  const legacyServices = await sql("select name from bty_saas.bm_services where shop_id = 1 and active and not deleted");
  const legacy = await publicClips("beauty-mafia-demo");
  check("shop 1 booking page loads", legacy.status === 200, legacy.status);
  check("shop 1: every active service resolved by name", legacyServices.length > 0 && legacyServices.every((r) => legacy.clips[r.name] !== undefined && legacy.clips[r.name] === clips.defaultClipFor(r.name)), { legacy: legacy.clips, names: legacyServices.map((r) => r.name) });

  console.log("— new shop: defaults, then the owner's choice persists");
  const A = await shop("A"), B = await shop("B");
  let list0 = await services(A);
  check("new shop services start automatic (clip null)", list0.length >= 3 && list0.every((s) => s.clip === null), list0.map((s) => [s.name, s.clip]));
  let pub = await publicClips(A.slug);
  check("public page: Manicure tradicional → manicura", pub.clips["Manicure tradicional"] === "manicura", pub.clips);
  check("public page: Esmaltado permanente → unas-gel", pub.clips["Esmaltado permanente"] === "unas-gel", pub.clips);
  check("public page: Diseño de cejas → cejas", pub.clips["Diseño de cejas"] === "cejas", pub.clips);
  const servicio = list0.find((s) => s.name === "Manicure tradicional"), barba = list0.find((s) => s.name === "Diseño de cejas");
  let r = await save(A, servicio, { clip: "spa-manos" });
  check("save Manicure with clip spa-manos", r.status === 200, r.data);
  list0 = await services(A);
  check("admin: Manicure stored spa-manos", list0.find((s) => s.id === servicio.id)?.clip === "spa-manos");
  check("public: Manicure plays spa-manos", (await publicClips(A.slug)).clips["Manicure tradicional"] === "spa-manos");
  r = await save(A, barba, { clip: "none" });
  check("save Barba with Sin clip / usar foto", r.status === 200 && (await services(A)).find((s) => s.id === barba.id)?.clip === "none", r.data);
  check("public: Barba has no clip (photo)", (await publicClips(A.slug)).clips["Diseño de cejas"] === null);
  r = await save(A, barba, { clip: "../../etc/passwd" });
  check("unknown clip value → automatic (null)", r.status === 200 && (await services(A)).find((s) => s.id === barba.id)?.clip === null);
  check("public: Cejas back to automatic", (await publicClips(A.slug)).clips["Diseño de cejas"] === "cejas");
  r = await save(A, servicio, { clip: "" });
  check("empty choice → automatic", (await services(A)).find((s) => s.id === servicio.id)?.clip === null && (await publicClips(A.slug)).clips["Manicure tradicional"] === "manicura");
  r = await save(A, servicio, { name: "Manicure tradicional" }); // a save without the clip field keeps automatic
  check("save without clip field → automatic", r.status === 200 && (await services(A)).find((s) => s.id === servicio.id)?.clip === null);

  r = await A.owner.post("/api/admin", { action: "saveService", name: "Pedicure spa", description: "", price: 8000, duration: 30, active: true });
  check("new service without clip → saved", r.status === 200, r.data);
  r = await A.owner.post("/api/admin", { action: "saveService", name: "Encapsulado especial", description: "", price: 5000, duration: 20, active: true, clip: "maquillaje" });
  r = await A.owner.post("/api/admin", { action: "saveService", name: "Gift card", description: "", price: 5000, duration: 20, active: true });
  const after = await services(A);
  check("new service with chosen clip stored", after.find((s) => s.name === "Encapsulado especial")?.clip === "maquillaje");
  pub = await publicClips(A.slug);
  check("public: Pedicure spa → pedicura (auto)", pub.clips["Pedicure spa"] === "pedicura", pub.clips);
  check("public: Encapsulado especial → maquillaje (chosen)", pub.clips["Encapsulado especial"] === "maquillaje", pub.clips);
  check("public: Gift card → no clip", pub.clips["Gift card"] === null, pub.clips);

  console.log("— isolation");
  r = await save(B, { ...servicio }, { clip: "masaje" });
  check("shop B cannot change shop A's service clip", r.status !== 200 && (await services(A)).find((s) => s.id === servicio.id)?.clip === null, r);
  check("shop B services untouched (automatic)", (await services(B)).every((s) => s.clip === null));
  r = await new Client().post("/api/admin", { action: "saveService", id: servicio.id, name: "Manicure tradicional", price: 1, duration: 30, clip: "masaje" });
  check("signed-out save refused", r.status === 401 || r.status === 403, r.status);

  await db.end();
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log("FAILED:", failures.join(" | ")); process.exit(1); }
}
main().catch((error) => { console.error(error); process.exit(1); });
