// Super-admin extras, against a running LOCAL app (scripts/test/run-local.sh) with a fake FCM:
//  1. "Nuevo salón 💅" push to the platform owner's phones (Beauty Mafia Admin app): device registration only
//     from a super-admin session, push on every sign-up (channel nuevas_salones_moneda, "moneda" coin sound, the shop's own photo), dead tokens
//     dropped, sign-up never waits for or depends on the push, test push.
//  2. "Eliminar salón" in /super: preview counts, typed confirmation (slug), shop 1 / exempt protected, every
//     row of the shop removed, other shops untouched, active Mercado Pago subscription blocks unless forced, log.
//  3. Owner panel card "Solicita la app para tus profesionales aquí" (wa.me to PLATFORM_WHATSAPP with the shop's data).
//   BASE=… MAIL_OUTBOX=… DATABASE_URL=… FCM_LOG=… SUPER_EMAIL=… SUPER_PASSWORD=… node scripts/test/super-test.mjs
import { readFileSync, existsSync } from "node:fs";
import pg from "pg";
import sharp from "sharp";
import ts from "typescript";

const BASE = (process.env.BASE || "http://127.0.0.1:3100").replace(/\/$/, "");
const FCM_LOG = process.env.FCM_LOG || "";
const RUN = `sp${Date.now().toString(36)}`;
let passed = 0;
const failures = [];
function check(name, condition, info = "") {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.log(`  ✗ ${name}${info !== "" ? ` — ${typeof info === "string" ? info : JSON.stringify(info).slice(0, 400)}` : ""}`); }
}
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const sql = (text, params = []) => db.query(text, params).then((r) => r.rows);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const source = readFileSync(new URL("../../src/lib/platform.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const P = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);

function mailCode(to, word) {
  const file = process.env.MAIL_OUTBOX;
  if (!file || !existsSync(file)) return "";
  const mails = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.to.toLowerCase() === to.toLowerCase() && m.subject.includes(word));
  return mails.length ? (mails[mails.length - 1].subject.match(/\d{6}/) || [""])[0] : "";
}
const fcmMessages = () => (FCM_LOG && existsSync(FCM_LOG) ? readFileSync(FCM_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
async function waitFor(fn, ms = 6000) { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(150); } return fn(); }

class Client {
  constructor() { this.cookies = {}; this.bearer = ""; }
  headers(extra = {}) { return { ...extra, ...(Object.keys(this.cookies).length ? { Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ") } : {}), ...(this.bearer ? { Authorization: `Bearer ${this.bearer}` } : {}) }; }
  keep(res) { for (const raw of res.headers.getSetCookie?.() ?? []) { const [pair] = raw.split(";"); const [k, ...v] = pair.split("="); if (v.join("=")) this.cookies[k.trim()] = v.join("="); } }
  async req(method, path, body) {
    const res = await fetch(BASE + path, { method, headers: this.headers(body !== undefined ? { "Content-Type": "application/json" } : {}), body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    this.keep(res);
    const type = res.headers.get("content-type") || "";
    return { status: res.status, data: type.includes("json") ? await res.json().catch(() => null) : await res.text() };
  }
  get(p) { return this.req("GET", p); }
  post(p, b) { return this.req("POST", p, b); }
  async upload(path, buf, type, name = "logo.png") {
    const form = new FormData();
    form.append("file", new Blob([buf], { type }), name);
    const res = await fetch(BASE + path, { method: "POST", headers: this.headers(), body: form });
    return { status: res.status, data: await res.json().catch(() => null) };
  }
}
const allWeek = Array.from({ length: 7 }, () => ({ open: true, start: "10:00", end: "20:00", breaks: [] }));
const chileDate = (offset) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + offset * 86_400_000));

async function signup(tag, city = "Los Ángeles") {
  const owner = new Client();
  const email = `sp-${RUN}-${tag.toLowerCase()}@example.com`;
  const started = Date.now();
  const r = await owner.post("/api/admin/auth", { action: "signup", shopName: `Súper ${tag} ${RUN}`, city, email, password: "clave-segura-123", accept: true, whatsapp: "+56987650041" });
  const ms = Date.now() - started;
  if (r.status !== 200) throw new Error(`signup ${tag}: ${JSON.stringify(r.data)}`);
  await owner.post("/api/admin", { action: "verifyEmail", code: mailCode(email, "verificar") });
  const admin = (await owner.get("/api/admin")).data;
  return { tag, owner, email, slug: r.data.slug, id: admin.settings.id, name: `Súper ${tag} ${RUN}`, ms };
}
async function fill(shop) {
  const bEmail = `sp-barber-${RUN}-${shop.tag.toLowerCase()}@example.com`;
  await shop.owner.post("/api/admin", { action: "saveBarber", name: `Profesional ${shop.tag}`, schedule: allWeek, email: bEmail, password: "profesional-123", active: true });
  const admin = (await shop.owner.get("/api/admin")).data;
  const barber = admin.barbers[0];
  const service = admin.services[0];
  const date = chileDate(2);
  const avail = await shop.owner.get(`/api/availability?shop=${shop.slug}&barber=${barber.id}&service=${service.id}&date=${date}`);
  const slot = avail.data?.slots?.find((s) => s.available);
  const booking = await new Client().post("/api/bookings", { shop: shop.slug, barberId: barber.id, serviceId: service.id, date, time: slot?.time, name: `Cliente ${shop.tag}`, phone: "+56922220041" });
  await shop.owner.post("/api/admin", { action: "saveClientNote", phone: "+56922220041", note: "prefiere degradado" }).catch(() => null);
  await sql("insert into bty_saas.bm_client_notes (shop_id, client_key, note) values ($1, '+56922220041', 'nota directa') on conflict do nothing", [shop.id]);
  return { ...shop, bEmail, barber, service, booking: booking.data };
}
const COUNT_TABLES = ["bm_barbers", "bm_services", "bm_bookings", "bm_client_notes", "bm_subscriptions", "bm_images", "bm_barber_devices", "bm_products", "bm_sales", "bm_payments", "bm_wallet_passes", "bm_blocks"];
async function rowsOf(shopId) {
  const out = {};
  for (const t of COUNT_TABLES) out[t] = Number((await sql(`select count(*)::int as n from bty_saas.${t} where shop_id = $1`, [shopId]))[0].n);
  out.bm_shops = Number((await sql("select count(*)::int as n from bty_saas.bm_shops where id = $1", [shopId]))[0].n);
  return out;
}

async function main() {
  await db.connect();
  console.log("— owner panel: «Solicita la app para tus profesionales aquí»");
  const text = P.barberAppRequestText("Salón Los Pibes", "los-pibes");
  check("request text has shop name and slug", text === "Hola, soy del salón Salón Los Pibes (los-pibes). Quiero la app para mis profesionales.", text);
  const link = P.barberAppRequestLink("Salón Los Pibes", "los-pibes");
  check("wa.me link to PLATFORM_WHATSAPP (+56940715343) with the text encoded", link.startsWith("https://wa.me/56940715343?text=") && decodeURIComponent(link.split("text=")[1]) === text, link);
  check("special characters are encoded (&, ñ, #)", decodeURIComponent(P.barberAppRequestLink("Peña & Co #1", "pena-co").split("text=")[1]).includes("Peña & Co #1"));
  const adminHtml = String((await new Client().get("/admin")).data);
  const scripts = [...adminHtml.matchAll(/src="(\/_next\/static\/[^"]+\.js)"/g)].map((m) => m[1]);
  let found = false; let external = false;
  for (const src of scripts) { const body = String((await new Client().get(src)).data); if (body.includes("Solicita la app para tus profesionales aquí")) { found = true; external = /Solicita la app para tus profesionales aquí/.test(body) && body.includes("noopener noreferrer"); } }
  check("owner panel bundle has the «Solicita la app para tus profesionales aquí» button", found, scripts.length);
  check("…opened as an external link (target _blank, noopener)", external);

  console.log("— super-admin session and device registration");
  const sup = new Client();
  const login = await sup.post("/api/admin/auth", { action: "password", email: process.env.SUPER_EMAIL, password: process.env.SUPER_PASSWORD });
  check("super-admin logs in", login.status === 200, login.data);
  let r = await sup.get("/api/super");
  check("/api/super reports push ready (fake FCM) and 0 phones", r.status === 200 && r.data.push?.ready === true && r.data.push.devices === 0, r.data?.push);
  check("/api/super has the deletion log list", Array.isArray(r.data?.log));
  await sql("delete from bty_saas.bm_super_devices");

  const A = await signup("A");
  r = await A.owner.post("/api/super", { action: "registerDevice", token: "tok-owner-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
  check("a shop owner cannot register a device for the platform push", r.status === 403, r.status);
  r = await new Client().post("/api/super", { action: "registerDevice", token: "tok-anon-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
  check("anonymous cannot register a device", r.status === 403, r.status);
  r = await sup.post("/api/super", { action: "registerDevice", token: "bad token!" });
  check("invalid token refused", r.status === 400, r.status);
  const TOKEN = `tok-cristian-${RUN}-ABCDEFGHIJKLMNOPQRSTUVWXYZ`;
  r = await sup.post("/api/super", { action: "registerDevice", token: TOKEN, platform: "android" });
  check("super-admin registers his phone", r.status === 200 && r.data.devices === 1 && r.data.push === true, r.data);
  r = await sup.post("/api/super", { action: "registerDevice", token: TOKEN, platform: "android" });
  check("registering the same token again keeps one row", r.status === 200 && r.data.devices === 1, r.data);
  const DEAD = `dead-${RUN}-ABCDEFGHIJKLMNOPQRSTUVWXYZ`;
  await sup.post("/api/super", { action: "registerDevice", token: DEAD });
  const owners = await sql("select count(*)::int as n from bty_saas.bm_super_devices where email = $1", [process.env.SUPER_EMAIL.toLowerCase()]);
  check("devices stored for the super-admin email", Number(owners[0].n) === 2, owners);

  console.log("— «Nuevo salón 💅» push on sign-up");
  const before = fcmMessages().length;
  const N = await signup("Nueva", "Concepción");
  const msg = await waitFor(() => fcmMessages().slice(before).find((m) => m.message?.data?.slug === N.slug));
  check("sign-up sends a push to the registered phone", Boolean(msg), fcmMessages().length - before);
  check("title «Nuevo salón 💅»", msg?.message?.notification?.title === "Nuevo salón 💅", msg?.message?.notification);
  check("body «<shop> · <city> · prueba 3 días»", msg?.message?.notification?.body === `${N.name} · Concepción · prueba 3 días`, msg?.message?.notification?.body);
  check("to the super-admin's token, Firebase project of the service account", msg?.message?.token === TOKEN && msg?.project === "bm-local-test", { t: msg?.message?.token, p: msg?.project });
  check("Android: own channel nuevas_salones_moneda, coin sound «moneda», high priority", msg?.message?.android?.notification?.channel_id === "nuevas_salones_moneda" && msg.message.android.notification.sound === "moneda" && msg.message.android.priority === "high", msg?.message?.android);
  check("a just-created shop has no photo yet → no image in the push (app icon shows)", !msg?.message?.notification?.image && !msg?.message?.android?.notification?.image && !msg?.message?.data?.image, msg?.message?.notification);
  check("data carries kind new_shop + shop id", msg?.message?.data?.kind === "new_shop" && Number(msg.message.data.shopId) === N.id, msg?.message?.data);
  await sleep(500);
  const deadRows = await sql("select count(*)::int as n from bty_saas.bm_super_devices where token = $1", [DEAD]);
  check("a token Firebase reports UNREGISTERED is dropped", Number(deadRows[0].n) === 0, deadRows);
  const noCity = await (async () => { const b = fcmMessages().length; const s = await signup("SinCiudad", ""); const m = await waitFor(() => fcmMessages().slice(b).find((x) => x.message?.data?.slug === s.slug)); return { s, m }; })();
  check("without city: «<shop> · prueba 3 días»", noCity.m?.message?.notification?.body === `${noCity.s.name} · prueba 3 días`, noCity.m?.message?.notification?.body);

  // Slow FCM: the sign-up answers right away (push runs after the response).
  await sup.post("/api/super", { action: "registerDevice", token: `slow-${RUN}-ABCDEFGHIJKLMNOPQRSTUVWXYZ` });
  const S = await signup("Lenta");
  check("sign-up does not wait for a slow push (< 1.8 s with FCM taking 2 s)", S.ms < 1800, S.ms);
  // Push fails for every device: sign-up still works.
  await sql("delete from bty_saas.bm_super_devices");
  await sup.post("/api/super", { action: "registerDevice", token: `dead2-${RUN}-ABCDEFGHIJKLMNOPQRSTUVWXYZ` });
  const F = await signup("Falla");
  check("sign-up works when every push fails", F.id > 0 && F.slug);
  await sleep(500);
  // No devices at all: sign-up works, nothing sent.
  await sql("delete from bty_saas.bm_super_devices");
  const b0 = fcmMessages().length;
  const Z = await signup("SinTelefono");
  await sleep(600);
  check("no phones registered → sign-up works, nothing sent", Z.id > 0 && fcmMessages().length === b0);

  console.log("— the shop's own photo (/super list + push)");
  let ov = await sup.get("/api/super");
  let rowN = ov.data?.shops?.find((x) => x.id === N.id);
  check("/super row of a shop without photo: logo empty (default icon)", rowN && rowN.logo === "", rowN?.logo);
  // Fallback: no logo but a barber photo (the photo its page shows in the hero) → that photo.
  await N.owner.post("/api/admin", { action: "saveBarber", name: `Profesional Foto ${RUN}`, schedule: allWeek, active: true });
  const face = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 120, g: 60, b: 20 } } }).webp().toBuffer();
  const [faceRow] = await sql("insert into bty_saas.bm_images (shop_id, mime, data) values ($1, 'image/webp', $2) returning id", [N.id, face]);
  await sql("update bty_saas.bm_barbers set photo_id = $1 where shop_id = $2", [faceRow.id, N.id]);
  ov = await sup.get("/api/super");
  rowN = ov.data?.shops?.find((x) => x.id === N.id);
  check("no logo → /super row falls back to the page photo (barber photo)", rowN?.logo === `/api/img/${faceRow.id}`, rowN?.logo);
  const pic = await sharp({ create: { width: 600, height: 600, channels: 3, background: { r: 20, g: 120, b: 200 } } }).png().toBuffer();
  const up = await N.owner.upload("/api/admin/logo", pic, "image/png");
  check("the new shop uploads its photo (Admin › Salón › Logo)", up.status === 200 && up.data?.logoId > 0, up.data);
  ov = await sup.get("/api/super");
  rowN = ov.data?.shops?.find((x) => x.id === N.id);
  check("/super row shows the LOGO right away (logo wins over the barber photo)", rowN?.logo === `/api/img/${up.data?.logoId}`, rowN?.logo);
  const pub = await new Client().get(`/${N.slug}`);
  check("…the same image its public page shows", String(pub.data).includes(`/api/img/${up.data?.logoId}`));
  const others = ov.data.shops.filter((x) => x.id !== N.id && x.logo);
  check("other shops' rows don't get this photo", others.every((x) => x.logo !== rowN?.logo));
  const pngRes = await fetch(`${BASE}/api/img/${up.data?.logoId}?png=1`);
  check("photo URL for the push serves a PNG", pngRes.status === 200 && pngRes.headers.get("content-type") === "image/png");

  console.log("— test push");
  r = await A.owner.post("/api/super", { action: "testPush" });
  check("a shop owner cannot send the test push", r.status === 403, r.status);
  await sup.post("/api/super", { action: "registerDevice", token: TOKEN });
  const bt = fcmMessages().length;
  r = await sup.post("/api/super", { action: "testPush" });
  check("super-admin test push reaches FCM", r.status === 200 && r.data.sent === 1 && r.data.devices === 1, r.data);
  const tm = fcmMessages().slice(bt)[0];
  check("test push uses the same channel and sound", tm?.message?.android?.notification?.channel_id === "nuevas_salones_moneda" && tm.message.android.notification.sound === "moneda" && tm.message.data.kind === "test", tm?.message);
  const want = `/api/img/${up.data?.logoId}?png=1`;
  const img = tm?.message?.notification?.image || "";
  check("test push carries the newest shop photo (notification.image + android.image + data.image)", /^https?:\/\/[^/]+\/api\/img\//.test(img) && img.endsWith(want) && tm.message.android.notification.image === img && tm.message.data.image === img, tm?.message?.notification);

  console.log("— Eliminar salón");
  const D = await fill(await signup("Borrar"));
  const K = await fill(await signup("Conservar"));
  check("setup: D has a barber and a booking", D.barber && D.booking?.id, D.booking);
  r = await sup.get(`/api/super?deletePreview=${D.id}`);
  const pv = r.data?.preview;
  check("preview lists what will be deleted", r.status === 200 && pv.counts.barbers === 1 && pv.counts.bookings === 1 && pv.counts.clients === 1 && pv.counts.services === 7 && pv.counts.notes >= 1 && pv.protected === false, pv);
  r = await A.owner.get(`/api/super?deletePreview=${D.id}`);
  check("a shop owner cannot read the preview", r.status === 403, r.status);
  r = await A.owner.post("/api/super", { action: "deleteShop", shopId: D.id, confirm: D.slug });
  check("a shop owner cannot delete shops", r.status === 403, r.status);
  r = await D.owner.post("/api/super", { action: "deleteShop", shopId: D.id, confirm: D.slug });
  check("not even its own shop", r.status === 403, r.status);
  r = await sup.post("/api/super", { action: "deleteShop", shopId: D.id, confirm: "" });
  check("empty confirmation refused", r.status === 400 && /escribe/i.test(r.data?.error || ""), r.data);
  r = await sup.post("/api/super", { action: "deleteShop", shopId: D.id, confirm: K.slug });
  check("another shop's slug refused", r.status === 400, r.data);
  r = await sup.post("/api/super", { action: "deleteShop", shopId: D.id, confirm: D.slug.slice(0, -1) });
  check("partial slug refused", r.status === 400, r.data);
  check("nothing deleted after refused attempts", (await rowsOf(D.id)).bm_shops === 1);
  r = await sup.post("/api/super", { action: "deleteShop", shopId: 1, confirm: "beauty-mafia-demo" });
  check("shop 1 «beauty-mafia-demo» is protected", r.status === 403 && /protegid[oa]/.test(r.data?.error || ""), r.data);
  check("shop 1 still there", (await rowsOf(1)).bm_shops === 1);
  const pv1 = (await sup.get("/api/super?deletePreview=1")).data?.preview;
  check("preview marks shop 1 protected", pv1?.protected === true, pv1);
  r = await sup.post("/api/super", { action: "deleteShop", shopId: 99999999, confirm: "x" });
  check("unknown shop → 404", r.status === 404, r.status);

  const keepBefore = await rowsOf(K.id);
  const barberLoginBefore = await new Client().post("/api/barber/auth", { email: D.bEmail, password: "profesional-123", app: true });
  check("setup: D's barber can sign in before", barberLoginBefore.status === 200, barberLoginBefore.status);
  r = await sup.post("/api/super", { action: "deleteShop", shopId: D.id, confirm: D.slug.toUpperCase() });
  check("super-admin deletes D (slug typed, case ignored)", r.status === 200 && r.data.log > 0, r.data);
  const gone = await rowsOf(D.id);
  check("every row of D removed (shop, barbers, services, bookings, notes, subscription, images…)", Object.values(gone).every((n) => n === 0), gone);
  const codes = await sql("select count(*)::int as n from bty_saas.bm_codes where lower(email) = any($1::text[])", [[D.email, D.bEmail]]);
  check("D's sign-in codes removed", Number(codes[0].n) === 0, codes);
  const keepAfter = await rowsOf(K.id);
  check("other shop K untouched", JSON.stringify(keepBefore) === JSON.stringify(keepAfter), { keepBefore, keepAfter });
  check("shop 1 untouched", (await rowsOf(1)).bm_shops === 1);
  r = await new Client().get(`/api/availability?shop=${D.slug}&barber=${D.barber.id}&service=${D.service.id}&date=${chileDate(2)}`);
  check("D's public booking API no longer answers", r.status === 404 || r.status === 400, r.status);
  r = await D.owner.get("/api/admin");
  check("D's owner session is dead", r.status === 401, r.status);
  r = await new Client().post("/api/barber/auth", { email: D.bEmail, password: "profesional-123", app: true });
  check("D's barber can no longer sign in", r.status === 401 || r.status === 400 || r.status === 404, r.status);
  r = await new Client().post("/api/admin/auth", { action: "lookup", email: D.email });
  check("D's owner email is free again", r.status === 404, r.status);
  r = await sup.get("/api/super");
  const entry = r.data?.log?.find((l) => l.slug === D.slug);
  check("deletion logged (who, shop, counts) and shown in /super", entry && entry.action === "delete_shop" && entry.actor === process.env.SUPER_EMAIL.toLowerCase() && entry.detail?.counts?.bookings === 1 && entry.shopId === D.id, entry);
  check("deleted shop no longer listed", !r.data.shops.some((s) => s.id === D.id));
  r = await sup.post("/api/super", { action: "deleteShop", shopId: D.id, confirm: D.slug });
  check("deleting twice → 404", r.status === 404, r.status);

  console.log("— shop with an active Mercado Pago subscription");
  const M = await signup("ConMP");
  await sql("update bty_saas.bm_subscriptions set mp_preapproval_id = $1, mp_status = 'authorized', plan = 'mensual', paid_until = now() + interval '20 days' where shop_id = $2", [`pre-${RUN}`, M.id]);
  const pm = (await sup.get(`/api/super?deletePreview=${M.id}`)).data?.preview;
  check("preview warns: active MP subscription + paid ahead", pm?.mpActive === true && pm.paidAhead === true && pm.mpStatus === "authorized", pm);
  r = await sup.post("/api/super", { action: "deleteShop", shopId: M.id, confirm: M.slug });
  check("MP subscription can't be cancelled here (no MP token) → kept, 409 asks to force", r.status === 409 && r.data?.mpActive === true, r.data);
  check("shop with MP still there", (await rowsOf(M.id)).bm_shops === 1);
  r = await sup.post("/api/super", { action: "deleteShop", shopId: M.id, confirm: M.slug, forceMp: true });
  check("«Eliminar igual» deletes it", r.status === 200, r.data);
  const mlog = (await sup.get("/api/super")).data?.log?.find((l) => l.slug === M.slug);
  check("log records MP not cancelled (forced)", mlog?.detail?.forcedWithMp === true && mlog.detail.mpCancelled === false && mlog.detail.mpStatus === "authorized", mlog?.detail);

  await db.end();
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log("Failed:\n - " + failures.join("\n - ")); process.exit(1); }
}
main().catch(async (error) => { console.error(error); await db.end().catch(() => undefined); process.exit(1); });
