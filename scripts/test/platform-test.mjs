// Barber Mafia /super → Beauty Mafia: /api/platform/shops (preview, delete, log) behind PLATFORM_ADMIN_SECRET,
// against a running LOCAL app (scripts/test/run-local.sh). Same deletion rules as Beauty Mafia's own /super:
// typed confirmation, shop 1 / exempt protected, Mercado Pago subscription cancelled first (409 unless forced),
// every row of the local removed (no trace in any table with shop_id), others untouched, entry in bm_admin_log.
//   BASE=… MAIL_OUTBOX=… DATABASE_URL=… PLATFORM_ADMIN_SECRET=… [MP_MOCK=…] node scripts/test/platform-test.mjs
import { readFileSync, existsSync } from "node:fs";
import pg from "pg";

const BASE = (process.env.BASE || "http://127.0.0.1:3100").replace(/\/$/, "");
const SECRET = process.env.PLATFORM_ADMIN_SECRET || "";
const MP_MOCK = process.env.MP_MOCK || "";
const MP_TOKEN = process.env.MP_ACCESS_TOKEN || "";
const RUN = `pf${Date.now().toString(36)}`;
let passed = 0;
const failures = [];
function check(name, condition, info = "") {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.log(`  ✗ ${name}${info !== "" ? ` — ${typeof info === "string" ? info : JSON.stringify(info).slice(0, 400)}` : ""}`); }
}
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const sql = (text, params = []) => db.query(text, params).then((r) => r.rows);

function mailCode(to, word) {
  const file = process.env.MAIL_OUTBOX;
  if (!file || !existsSync(file)) return "";
  const mails = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.to.toLowerCase() === to.toLowerCase() && m.subject.includes(word));
  return mails.length ? (mails[mails.length - 1].subject.match(/\d{6}/) || [""])[0] : "";
}
async function call(method, path, body, auth = SECRET) {
  const res = await fetch(BASE + path, { method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(auth !== null ? { Authorization: `Bearer ${auth}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}
class Client {
  constructor() { this.cookies = {}; }
  headers(extra = {}) { return { ...extra, ...(Object.keys(this.cookies).length ? { Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ") } : {}) }; }
  keep(res) { for (const raw of res.headers.getSetCookie?.() ?? []) { const [pair] = raw.split(";"); const [k, ...v] = pair.split("="); if (v.join("=")) this.cookies[k.trim()] = v.join("="); } }
  async req(method, path, body) {
    const res = await fetch(BASE + path, { method, headers: this.headers(body !== undefined ? { "Content-Type": "application/json" } : {}), body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    this.keep(res);
    return { status: res.status, data: (res.headers.get("content-type") || "").includes("json") ? await res.json().catch(() => null) : await res.text() };
  }
  get(p) { return this.req("GET", p); }
  post(p, b) { return this.req("POST", p, b); }
}
const allWeek = Array.from({ length: 7 }, () => ({ open: true, start: "10:00", end: "20:00", breaks: [] }));
const chileDate = (offset) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + offset * 86_400_000));

async function signup(tag) {
  const owner = new Client();
  const email = `pf-${RUN}-${tag.toLowerCase()}@example.com`;
  const r = await owner.post("/api/admin/auth", { action: "signup", shopName: `Plataforma ${tag} ${RUN}`, city: "Los Ángeles", email, password: "clave-segura-123", accept: true, whatsapp: "+56987650042" });
  if (r.status !== 200) throw new Error(`signup ${tag}: ${JSON.stringify(r.data)}`);
  await owner.post("/api/admin", { action: "verifyEmail", code: mailCode(email, "verificar") });
  const admin = (await owner.get("/api/admin")).data;
  const bEmail = `pf-pro-${RUN}-${tag.toLowerCase()}@example.com`;
  await owner.post("/api/admin", { action: "saveBarber", name: `Profesional ${tag}`, schedule: allWeek, email: bEmail, password: "profesional-123", active: true });
  const fresh = (await owner.get("/api/admin")).data;
  const barber = fresh.barbers[0]; const service = fresh.services[0];
  const date = chileDate(2);
  const slot = (await owner.get(`/api/availability?shop=${r.data.slug}&barber=${barber.id}&service=${service.id}&date=${date}`)).data?.slots?.find((s) => s.available);
  const booking = await new Client().post("/api/bookings", { shop: r.data.slug, barberId: barber.id, serviceId: service.id, date, time: slot?.time, name: `Cliente ${tag}`, phone: "+56922220042" });
  // Her own service (Servicios por profesional), so bm_barber_services also has a row of this local.
  await sql("insert into bty_saas.bm_barber_services (shop_id, barber_id, name, price, duration, approved_at) values ($1, $2, 'Uñas QA', 15000, 60, now())", [admin.settings.id, barber.id]);
  await sql("insert into bty_saas.bm_client_notes (shop_id, client_key, note) values ($1, '+56922220042', 'nota QA') on conflict do nothing", [admin.settings.id]);
  return { tag, owner, email, bEmail, slug: r.data.slug, id: admin.settings.id, name: `Plataforma ${tag} ${RUN}`, booking: booking.data };
}
/** Every table of bty_saas with a shop_id column (except the log, which outlives the shop), + bm_shops itself. */
async function traceOf(shopId) {
  const tables = (await sql("select table_name from information_schema.columns where table_schema = 'bty_saas' and column_name = 'shop_id' and table_name <> 'bm_admin_log' order by 1")).map((r) => r.table_name);
  const out = {};
  for (const t of tables) out[t] = Number((await sql(`select count(*)::int as n from bty_saas.${t} where shop_id = $1`, [shopId]))[0].n);
  out.bm_shops = Number((await sql("select count(*)::int as n from bty_saas.bm_shops where id = $1", [shopId]))[0].n);
  return out;
}

async function main() {
  await db.connect();
  check("setup: PLATFORM_ADMIN_SECRET given to the test", SECRET.length >= 32);
  console.log("— access");
  const D = await signup("Borrar");
  const K = await signup("Conservar");
  check("setup: D has a booking", D.booking?.id > 0, D.booking);
  let r = await call("GET", `/api/platform/shops?preview=${D.id}`, undefined, null);
  check("no Authorization → 401", r.status === 401, r);
  r = await call("GET", `/api/platform/shops?preview=${D.id}`, undefined, `${SECRET}x`);
  check("wrong secret → 401", r.status === 401, r);
  r = await call("POST", "/api/platform/shops", { action: "deleteShop", shopId: D.id, confirm: D.slug }, "short");
  check("wrong secret cannot delete", r.status === 401 && (await traceOf(D.id)).bm_shops === 1, r);
  const owner = await D.owner.get(`/api/platform/shops?preview=${D.id}`);
  check("an owner's session cookie is not enough", owner.status === 401, owner.status);

  console.log("— preview");
  r = await call("GET", `/api/platform/shops?preview=${D.id}`);
  const pv = r.data?.preview;
  check("preview with the secret lists what will be deleted", r.status === 200 && pv?.slug === D.slug && pv.counts.barbers === 1 && pv.counts.bookings === 1 && pv.protected === false, r.data);
  r = await call("GET", "/api/platform/shops?preview=1");
  check("demo local (shop 1) marked protected", r.data?.preview?.protected === true && r.data.preview.slug === "beauty-mafia-demo", r.data);
  r = await call("GET", "/api/platform/shops?preview=99999999");
  check("unknown local → 404", r.status === 404, r.status);

  console.log("— refused deletions");
  r = await call("POST", "/api/platform/shops", { action: "deleteShop", shopId: D.id, confirm: "", actor: "cristian.chavarria26@gmail.com" });
  check("empty confirmation refused", r.status === 400 && /escribe/i.test(r.data?.error || ""), r.data);
  r = await call("POST", "/api/platform/shops", { action: "deleteShop", shopId: D.id, confirm: K.slug });
  check("another local's slug refused", r.status === 400, r.data);
  r = await call("POST", "/api/platform/shops", { action: "deleteShop", shopId: 1, confirm: "beauty-mafia-demo" });
  check("demo local cannot be deleted (403)", r.status === 403 && /protegid/.test(r.data?.error || ""), r.data);
  await sql("update bty_saas.bm_shops set exempt = true where id = $1", [K.id]);
  r = await call("POST", "/api/platform/shops", { action: "deleteShop", shopId: K.id, confirm: K.slug });
  check("any exempt local cannot be deleted (403)", r.status === 403, r.data);
  await sql("update bty_saas.bm_shops set exempt = false where id = $1", [K.id]);
  r = await call("POST", "/api/platform/shops", { action: "nope" });
  check("unknown action refused", r.status === 400, r.data);
  check("nothing deleted after refused attempts", (await traceOf(D.id)).bm_shops === 1 && (await traceOf(1)).bm_shops === 1 && (await traceOf(K.id)).bm_shops === 1);

  console.log("— delete");
  const keepBefore = await traceOf(K.id);
  const before = await traceOf(D.id);
  check("setup: D has rows in several tables (incl. own services)", before.bm_barbers === 1 && before.bm_bookings === 1 && before.bm_barber_services === 1 && before.bm_subscriptions === 1, before);
  r = await call("POST", "/api/platform/shops", { action: "deleteShop", shopId: D.id, confirm: D.slug.toUpperCase(), actor: "Cristian.Chavarria26@gmail.com" });
  check("deleted with the secret + typed slug", r.status === 200 && r.data?.log > 0 && r.data.mpCancelled === false, r.data);
  const after = await traceOf(D.id);
  check("no trace left in any bty_saas table with shop_id", Object.values(after).every((n) => n === 0), after);
  const codes = await sql("select count(*)::int as n from bty_saas.bm_codes where lower(email) = any($1::text[])", [[D.email, D.bEmail]]);
  check("sign-in codes of the owner and her professional removed", Number(codes[0].n) === 0, codes);
  check("other local untouched", JSON.stringify(keepBefore) === JSON.stringify(await traceOf(K.id)));
  check("demo local untouched", (await traceOf(1)).bm_shops === 1);
  r = await D.owner.get("/api/admin");
  check("D's owner session is dead", r.status === 401, r.status);
  r = await call("GET", "/api/platform/shops?log=5");
  const entry = r.data?.log?.find((l) => l.slug === D.slug);
  check("logged in Beauty's bm_admin_log with who (via Barber Mafia /super)", entry?.action === "delete_shop" && entry.actor === "cristian.chavarria26@gmail.com · Barber Mafia /super" && entry.shopId === D.id && entry.detail?.counts?.bookings === 1, entry);
  r = await call("POST", "/api/platform/shops", { action: "deleteShop", shopId: D.id, confirm: D.slug });
  check("deleting twice → 404", r.status === 404, r.status);

  console.log("— Mercado Pago subscription");
  const M = await signup("ConMP");
  let preId = `pre-${RUN}`;
  if (MP_MOCK) {
    const created = await fetch(`${MP_MOCK}/preapproval`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${MP_TOKEN}` }, body: JSON.stringify({ status: "authorized", external_reference: `bty-shop-${M.id}-mensual-1` }) }).then((x) => x.json());
    preId = created.id;
  }
  await sql("update bty_saas.bm_subscriptions set mp_preapproval_id = $1, mp_status = 'authorized', plan = 'mensual', paid_until = now() + interval '20 days' where shop_id = $2", [preId, M.id]);
  r = await call("GET", `/api/platform/shops?preview=${M.id}`);
  check("preview warns: active MP subscription + paid ahead", r.data?.preview?.mpActive === true && r.data.preview.paidAhead === true, r.data);
  if (MP_MOCK) {
    r = await call("POST", "/api/platform/shops", { action: "deleteShop", shopId: M.id, confirm: M.slug, actor: "cristian.chavarria26@gmail.com" });
    check("MP subscription cancelled first, then deleted", r.status === 200 && r.data.mpCancelled === true, r.data);
    const mp = await fetch(`${MP_MOCK}/preapproval/${preId}`, { headers: { Authorization: `Bearer ${MP_TOKEN}` } }).then((x) => x.json());
    check("…Mercado Pago now has it cancelled", mp.status === "cancelled", mp);
  } else {
    r = await call("POST", "/api/platform/shops", { action: "deleteShop", shopId: M.id, confirm: M.slug });
    check("MP can't be cancelled here (no token) → 409, kept", r.status === 409 && r.data?.mpActive === true && (await traceOf(M.id)).bm_shops === 1, r.data);
    r = await call("POST", "/api/platform/shops", { action: "deleteShop", shopId: M.id, confirm: M.slug, forceMp: true });
    check("«Eliminar igual» deletes it", r.status === 200, r.data);
    const mlog = (await call("GET", "/api/platform/shops?log=5")).data?.log?.find((l) => l.slug === M.slug);
    check("log records MP not cancelled (forced)", mlog?.detail?.forcedWithMp === true && mlog.detail.mpCancelled === false, mlog?.detail);
  }
  check("M leaves no trace", Object.values(await traceOf(M.id)).every((n) => n === 0));
  // Clean up K (the kept local) so the local DB ends like it started.
  r = await call("POST", "/api/platform/shops", { action: "deleteShop", shopId: K.id, confirm: K.slug });
  check("cleanup K", r.status === 200, r.data);

  await db.end();
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log("Failed:\n - " + failures.join("\n - ")); process.exit(1); }
}
main().catch(async (error) => { console.error(error); await db.end().catch(() => undefined); process.exit(1); });
