// Servicios por profesional, against a running LOCAL app (scripts/test/run-local.sh).
// A professional creates/edits/deletes her own services from /api/barber; each change waits "pendiente" until the
// owner approves it in /api/admin; the booking page, /api/availability and /api/bookings use only her approved
// services (price and duration), professionals without own services keep the salon's, and shops stay isolated.
//   BASE=… MAIL_OUTBOX=… DATABASE_URL=… node scripts/test/servicios-test.mjs
import { readFileSync, existsSync } from "node:fs";
import pg from "pg";

const BASE = (process.env.BASE || "http://127.0.0.1:3100").replace(/\/$/, "");
const RUN = `sv${Date.now().toString(36)}`;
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
class Client {
  constructor() { this.cookies = {}; }
  async req(method, path, body) {
    const headers = { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(Object.keys(this.cookies).length ? { Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ") } : {}) };
    const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    for (const raw of res.headers.getSetCookie?.() ?? []) { const [pair] = raw.split(";"); const [k, ...v] = pair.split("="); if (v.join("=")) this.cookies[k.trim()] = v.join("="); }
    const type = res.headers.get("content-type") || "";
    return { status: res.status, data: type.includes("json") ? await res.json().catch(() => null) : await res.text() };
  }
  get(p) { return this.req("GET", p); }
  post(p, b) { return this.req("POST", p, b); }
}
const week = Array.from({ length: 7 }, () => ({ open: true, start: "10:00", end: "20:00", breaks: [] }));
async function shop(tag) {
  const owner = new Client();
  const email = `sv-${RUN}-${tag.toLowerCase()}@example.com`;
  const signup = await owner.post("/api/admin/auth", { action: "signup", shopName: `SV ${tag} ${RUN}`, city: "Prueba", email, password: "clave-segura-123", accept: true, whatsapp: tag === "A" ? "+56987650031" : "+56987650032", businessType: "nails" });
  if (signup.status !== 200) throw new Error(`signup ${tag}: ${JSON.stringify(signup.data)}`);
  await owner.post("/api/admin", { action: "verifyEmail", code: mailCode(email, "verificar") });
  const proEmail = `pro-${RUN}-${tag.toLowerCase()}@example.com`;
  for (const [i, name] of ["Uno", "Dos"].entries()) {
    const r = await owner.post("/api/admin", { action: "saveBarber", name: `Pro ${name} ${tag}`, schedule: week, active: true, ...(i === 0 ? { email: proEmail, password: "clave-pro-123" } : {}) });
    if (r.status !== 200) throw new Error(`saveBarber: ${JSON.stringify(r.data)}`);
  }
  const pro = new Client();
  const login = await pro.post("/api/barber/auth", { email: proEmail, password: "clave-pro-123" });
  if (login.status !== 200) throw new Error(`pro login: ${JSON.stringify(login.data)}`);
  const admin = (await owner.get("/api/admin")).data;
  const [uno, dos] = admin.barbers;
  return { tag, owner, pro, slug: signup.data.slug, uno, dos, catalog: admin.services };
}
/** The barbers array of the public booking page (server-rendered payload). */
async function publicBarbers(slug) {
  const page = await new Client().get(`/${slug}/reservar`);
  const html = String(page.data).replace(/\\"/g, '"');
  const at = html.indexOf('"barbers":[');
  if (at < 0) return { status: page.status, barbers: [] };
  let depth = 0, i = at + '"barbers":'.length, start = i;
  for (; i < html.length; i++) { const c = html[i]; if (c === "[" || c === "{") depth++; else if (c === "]" || c === "}") { depth--; if (depth === 0) break; } }
  try { return { status: page.status, barbers: JSON.parse(html.slice(start, i + 1)) }; } catch { return { status: page.status, barbers: [] }; }
}
const nextOpenDay = () => { const d = new Date(Date.now() + 2 * 86400000); return d.toISOString().slice(0, 10); };

async function main() {
  await db.connect();
  const A = await shop("A");
  const B = await shop("B");
  const date = nextOpenDay();

  console.log("— the professional creates a service: it waits for the owner");
  let r = await A.pro.post("/api/barber", { action: "saveMyService", name: "Uñas esculpidas premium", description: "Con diseño", price: 32000, duration: 135, baseServiceId: A.catalog[0].id });
  check("saveMyService ok", r.status === 200, r.data);
  let mine = (await A.pro.get("/api/barber")).data;
  check("her list shows it as nuevo · por aprobar", mine.myServices?.length === 1 && mine.myServices[0].status === "nuevo" && mine.myServices[0].approved === null, mine.myServices);
  check("catalog to copy from comes with the app data", Array.isArray(mine.catalog) && mine.catalog.length === A.catalog.filter((s) => s.active).length);
  check("base service kept", mine.myServices[0].baseServiceId === A.catalog[0].id);
  const own = mine.myServices[0];
  let pub = await publicBarbers(A.slug);
  check("not on the booking page while pending (she keeps the salon's)", pub.status === 200 && pub.barbers.length === 2 && !pub.barbers.find((b) => b.id === A.uno.id)?.services, pub.barbers.map((b) => b.services));
  r = await new Client().get(`/api/availability?shop=${A.slug}&date=${date}&barber=${A.uno.id}&service=-${own.id}`);
  check("availability refuses a pending service", r.status === 404, r.data);
  check("invalid values refused", (await A.pro.post("/api/barber", { action: "saveMyService", name: "X", price: 1000, duration: 30 })).status === 400 && (await A.pro.post("/api/barber", { action: "saveMyService", name: "Válido", price: 1000, duration: 2 })).status === 400);

  console.log("— the owner sees it and approves");
  let admin = (await A.owner.get("/api/admin")).data;
  check("owner data lists it pending", admin.proServices?.filter((s) => s.pending).length === 1 && admin.proServices[0].pending.name === "Uñas esculpidas premium");
  check("other shop's owner cannot approve it", (await B.owner.post("/api/admin", { action: "approveProService", id: own.id })).status === 400);
  check("other shop's owner does not see it", ((await B.owner.get("/api/admin")).data.proServices ?? []).length === 0);
  r = await A.owner.post("/api/admin", { action: "approveProService", id: own.id });
  check("approve ok", r.status === 200, r.data);
  check("approving twice is refused", (await A.owner.post("/api/admin", { action: "approveProService", id: own.id })).status === 400);
  pub = await publicBarbers(A.slug);
  const uno = pub.barbers.find((b) => b.id === A.uno.id);
  const dos = pub.barbers.find((b) => b.id === A.dos.id);
  check("booking page: her approved service only, negative id, her price and duration", uno?.services?.length === 1 && uno.services[0].id === -own.id && uno.services[0].price === 32000 && uno.services[0].duration === 135 && uno.services[0].baseId === A.catalog[0].id, uno?.services);
  check("booking page: the other professional keeps the salon's services", dos && !dos.services);

  console.log("— availability and booking use her duration and price");
  r = await new Client().get(`/api/availability?shop=${A.slug}&date=${date}&barber=${A.uno.id}&service=-${own.id}`);
  const slots = r.data?.slots ?? [];
  check("availability ok", r.status === 200 && slots.length > 0, r.data);
  check("last start leaves 135 min before 20:00", slots.at(-1)?.time <= "17:45" && slots.some((s) => s.time === "17:30"), slots.at(-1));
  r = await new Client().get(`/api/availability?shop=${A.slug}&date=${date}&barber=${A.uno.id}&service=${A.catalog[0].id}`);
  check("salon service refused for a professional with own services", r.status === 404, r.data);
  r = await new Client().get(`/api/availability?shop=${A.slug}&date=${date}&barber=${A.dos.id}&service=-${own.id}`);
  check("her service refused for another professional", r.status === 404, r.data);
  r = await new Client().get(`/api/availability?shop=${A.slug}&date=${date}&barber=${A.dos.id}&service=${A.catalog[0].id}`);
  check("professional without own services: salon service works", r.status === 200, r.data);
  r = await new Client().get(`/api/availability?shop=${B.slug}&date=${date}&barber=${B.uno.id}&service=-${own.id}`);
  check("another shop cannot use her service", r.status === 404 || r.status === 403, r.data);
  r = await new Client().post("/api/bookings", { shop: A.slug, serviceId: -own.id, barberId: A.uno.id, date, time: "10:00", name: "Clienta Prueba", phone: "+56912345678" });
  check("booking ok with her service", r.status === 200 && r.data.price === 32000 && r.data.duration === 135 && r.data.service === "Uñas esculpidas premium", r.data);
  const [row] = await sql("select service_id, barber_service_id, price, duration, end_min - start_min as len from bty_saas.bm_bookings where id = $1", [r.data?.id ?? 0]);
  check("saved with her price/duration, barber_service_id and the base service", row && row.price === 32000 && row.duration === 135 && row.len === 135 && row.barber_service_id === own.id && row.service_id === A.catalog[0].id, row);
  r = await new Client().post("/api/bookings", { shop: A.slug, serviceId: -own.id, barberId: A.uno.id, date, time: "12:00", name: "Otra Clienta", phone: "+56912345679" });
  check("overlap with the 135-min booking refused", r.status === 409, r.data);
  r = await new Client().post("/api/bookings", { shop: A.slug, serviceId: A.catalog[0].id, barberId: A.uno.id, date, time: "16:00", name: "Otra Clienta", phone: "+56912345679" });
  check("booking a salon service with her refused", r.status === 404, r.data);

  console.log("— a change waits; clients keep the approved version");
  r = await A.pro.post("/api/barber", { action: "saveMyService", id: own.id, name: "Uñas esculpidas premium", description: "Con diseño", price: 35000, duration: 120 });
  check("change sent", r.status === 200, r.data);
  mine = (await A.pro.get("/api/barber")).data;
  check("status pendiente with both versions", mine.myServices[0].status === "pendiente" && mine.myServices[0].approved.price === 32000 && mine.myServices[0].pending.price === 35000);
  pub = await publicBarbers(A.slug);
  check("booking page still shows the approved price", pub.barbers.find((b) => b.id === A.uno.id)?.services?.[0]?.price === 32000);
  r = await A.owner.post("/api/admin", { action: "rejectProService", id: own.id, note: "Mantén el precio" });
  check("reject ok", r.status === 200);
  mine = (await A.pro.get("/api/barber")).data;
  check("after reject: approved version stays, she sees the note", mine.myServices[0].status === "aprobado" && mine.myServices[0].approved.price === 32000 && mine.myServices[0].rejected?.note === "Mantén el precio", mine.myServices[0]);
  await A.pro.post("/api/barber", { action: "saveMyService", id: own.id, name: "Uñas esculpidas premium", description: "Con diseño", price: 35000, duration: 120 });
  await A.owner.post("/api/admin", { action: "approveProService", id: own.id });
  pub = await publicBarbers(A.slug);
  check("after approve: new price and duration on the booking page", pub.barbers.find((b) => b.id === A.uno.id)?.services?.[0]?.price === 35000 && pub.barbers.find((b) => b.id === A.uno.id)?.services?.[0]?.duration === 120);
  const [still] = await sql("select price, duration from bty_saas.bm_bookings where barber_service_id = $1", [own.id]);
  check("existing booking keeps its price and duration", still?.price === 32000 && still?.duration === 135, still);

  console.log("— new service rejected, withdraw, delete");
  await A.pro.post("/api/barber", { action: "saveMyService", name: "Servicio rechazable", price: 5000, duration: 30 });
  mine = (await A.pro.get("/api/barber")).data;
  const bad = mine.myServices.find((s) => s.pending?.name === "Servicio rechazable");
  await A.owner.post("/api/admin", { action: "rejectProService", id: bad.id, note: "" });
  mine = (await A.pro.get("/api/barber")).data;
  check("rejected new service shows as rechazado", mine.myServices.find((s) => s.id === bad.id)?.status === "rechazado");
  check("never on the booking page", !(await publicBarbers(A.slug)).barbers.find((b) => b.id === A.uno.id)?.services?.some((s) => s.name === "Servicio rechazable"));
  await A.pro.post("/api/barber", { action: "dismissMyService", id: bad.id });
  check("dismissed from her list", !(await A.pro.get("/api/barber")).data.myServices.some((s) => s.id === bad.id));
  await A.pro.post("/api/barber", { action: "saveMyService", name: "Retirable", price: 5000, duration: 30 });
  const w = (await A.pro.get("/api/barber")).data.myServices.find((s) => s.pending?.name === "Retirable");
  await A.pro.post("/api/barber", { action: "withdrawMyService", id: w.id });
  check("withdrawn new request disappears (owner list too)", !(await A.pro.get("/api/barber")).data.myServices.some((s) => s.id === w.id) && !(await A.owner.get("/api/admin")).data.proServices.some((s) => s.id === w.id));
  check("she cannot touch another professional's service", (await B.pro.post("/api/barber", { action: "deleteMyService", id: own.id })).status === 400);
  r = await A.pro.post("/api/barber", { action: "deleteMyService", id: own.id });
  mine = (await A.pro.get("/api/barber")).data;
  check("delete of an approved service waits", r.status === 200 && mine.myServices[0].pending?.action === "delete" && (await publicBarbers(A.slug)).barbers.find((b) => b.id === A.uno.id)?.services?.length === 1);
  await A.owner.post("/api/admin", { action: "approveProService", id: own.id });
  pub = await publicBarbers(A.slug);
  check("approved delete: she is back on the salon's services", !pub.barbers.find((b) => b.id === A.uno.id)?.services);

  console.log("— staff booking by hand with her own service");
  await A.pro.post("/api/barber", { action: "saveMyService", name: "Esmaltado express", price: 9000, duration: 40 });
  const ex = (await A.owner.get("/api/admin")).data.proServices.find((s) => s.pending?.name === "Esmaltado express");
  await A.owner.post("/api/admin", { action: "approveProService", id: ex.id });
  const app = (await A.pro.get("/api/barber")).data;
  check("her app's agendar list = her own services", app.services.length === 1 && app.services[0].id === -ex.id && app.services[0].price === 9000);
  r = await A.pro.post("/api/barber", { action: "manualBooking", barberId: A.uno.id, date, time: "18:00", serviceId: -ex.id, duration: 40, name: "Walk In" });
  const [m] = await sql("select price, service_name, barber_service_id from bty_saas.bm_bookings where id = $1", [r.data?.id ?? 0]);
  check("manual booking saved with her service", r.status === 200 && m?.price === 9000 && m.service_name === "Esmaltado express" && m.barber_service_id === ex.id, { r: r.data, m });
  r = await A.owner.post("/api/admin", { action: "removeProService", id: ex.id });
  check("owner removes a professional's service at once", r.status === 200 && !(await publicBarbers(A.slug)).barbers.find((b) => b.id === A.uno.id)?.services);

  await db.end();
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log("FAILED:", failures.join(" | ")); process.exit(1); }
}
main().catch(async (error) => { console.error(error); await db.end().catch(() => undefined); process.exit(1); });
