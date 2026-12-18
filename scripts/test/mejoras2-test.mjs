// Tests of "mejoras 2" (2026-12-16) against a running LOCAL app (scripts/test/run-local.sh):
// caja y comisiones, productos, clientes que no vuelven, tarjeta de sellos, confirmar asistencia (/cita),
// abono con el Mercado Pago de cada salón (fake MP: scripts/test/mock-mp.mjs) and the Individual plans,
// each with shop isolation (shop B can never read or change shop A's data).
//   BASE=… MAIL_OUTBOX=… MP_MOCK=http://127.0.0.1:3998 DATABASE_URL=… node scripts/test/mejoras2-test.mjs
import { readFileSync, existsSync } from "node:fs";
import pg from "pg";

const BASE = (process.env.BASE || "http://127.0.0.1:3100").replace(/\/$/, "");
const MP = (process.env.MP_MOCK || "http://127.0.0.1:3998").replace(/\/$/, "");
const RUN = `m2${Date.now().toString(36)}`;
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
  constructor() { this.cookies = {}; this.bearer = ""; }
  async req(method, path, body) {
    const headers = { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(Object.keys(this.cookies).length ? { Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ") } : {}), ...(this.bearer ? { Authorization: `Bearer ${this.bearer}` } : {}) };
    const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    for (const raw of res.headers.getSetCookie?.() ?? []) { const [pair] = raw.split(";"); const [k, ...v] = pair.split("="); if (v.join("=")) this.cookies[k.trim()] = v.join("="); }
    const type = res.headers.get("content-type") || "";
    return { status: res.status, data: type.includes("json") ? await res.json().catch(() => null) : await res.text() };
  }
  get(p) { return this.req("GET", p); }
  post(p, b) { return this.req("POST", p, b); }
}
const day = (open) => ({ open, start: "10:00", end: "20:00", breaks: [] });
const allWeek = Array.from({ length: 7 }, () => day(true));
function chileDate(offset) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  const d = new Date(`${parts.year}-${parts.month}-${parts.day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

async function shop(tag) {
  const owner = new Client();
  const email = `m2-${RUN}-${tag.toLowerCase()}@example.com`;
  const signup = await owner.post("/api/admin/auth", { action: "signup", shopName: `M2 ${tag} ${RUN}`, city: "Prueba", email, password: "clave-segura-123", accept: true, whatsapp: tag === "A" ? "+56987650001" : "+56987650002" });
  if (signup.status !== 200) throw new Error(`signup ${tag}: ${JSON.stringify(signup.data)}`);
  await owner.post("/api/admin", { action: "verifyEmail", code: mailCode(email, "verificar") });
  const bEmail = `m2-barber-${RUN}-${tag.toLowerCase()}@example.com`;
  await owner.post("/api/admin", { action: "saveBarber", name: `Profesional ${tag}`, schedule: allWeek, email: bEmail, password: "profesional-123", active: true });
  const admin = (await owner.get("/api/admin")).data;
  const app = new Client();
  app.bearer = (await new Client().post("/api/barber/auth", { email: bEmail, password: "profesional-123", app: true })).data?.token ?? "";
  return { tag, owner, app, slug: signup.data.slug, shopId: admin.settings.id, barber: admin.barbers[0], service: [...admin.services].sort((a, b) => a.duration - b.duration)[0], services: admin.services };
}

async function walkIn(s, date, time, name, phone = "", client = s.app) {
  const r = await client.post(client === s.app ? "/api/barber" : "/api/admin", { action: "manualBooking", barberId: s.barber.id, date, time, serviceId: s.service.id, name, phone });
  if (r.status !== 200) throw new Error(`walk-in ${name}: ${JSON.stringify(r.data)}`);
  return r.data.id;
}
/** Sello verificado: the barber/owner sends the code and the test reads it where the client sees it (/cita). */
async function stampCode(s, id, staff = s.app) {
  const path = staff === s.app ? "/api/barber" : "/api/admin";
  const r = await staff.post(path, { action: "sendStampCode", id });
  if (r.status !== 200) throw new Error(`sendStampCode ${id}: ${JSON.stringify(r.data)}`);
  const all = [...(await s.owner.get("/api/admin")).data.bookings, ...((await s.owner.get("/api/admin?past=1")).data.bookings ?? [])];
  const token = all.find((b) => b.id === id)?.rsvpToken;
  const code = (await new Client().get(`/api/cita?t=${token}`)).data?.stampCode?.code;
  if (!code) throw new Error(`no code on /cita for ${id}`);
  return code;
}
const bookingOf = async (s, id) => (await s.owner.get("/api/admin")).data.bookings.find((b) => b.id === id);

async function main() {
  await db.connect();
  console.log(`Mejoras 2 · ${BASE} (run ${RUN})`);
  const A = await shop("A");
  const B = await shop("B");
  const today = chileDate(0);
  const price = A.service.price;

  console.log("— caja: marcar realizada con pago");
  const b1 = await walkIn(A, today, "06:00", "(Demo) Caja Uno", "+56970000001");
  let r = await A.app.post("/api/barber", { action: "completeBooking", id: b1, method: "bitcoin" });
  check("unknown payment method refused", r.status === 400, r.data);
  r = await B.app.post("/api/barber", { action: "completeBooking", id: b1, method: "efectivo" });
  check("another shop's barber cannot complete it", r.status === 400, r.data);
  r = await B.owner.post("/api/admin", { action: "completeBooking", id: b1, method: "efectivo" });
  check("another shop's owner cannot complete it", r.status === 400, r.data);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b1, method: "efectivo", tip: 2000 });
  let bk = await bookingOf(A, b1);
  check("barber marks Realizada with Efectivo, default amount = service price, tip", r.status === 200 && bk.status === "realizada" && bk.payMethod === "efectivo" && bk.charged === price && bk.tip === 2000, { r: r.data, bk });

  console.log("— productos");
  r = await A.owner.post("/api/admin", { action: "saveProduct", name: "Cera mate", price: 8000, stock: 2 });
  check("owner adds a product with stock", r.status === 200, r.data);
  let adminA = (await A.owner.get("/api/admin")).data;
  const cera = adminA.products.find((p) => p.name === "Cera mate");
  check("product listed for its shop", cera && cera.stock === 2, adminA.products);
  check("product not visible to another shop", !(await B.owner.get("/api/admin")).data.products.some((p) => p.id === cera?.id));
  const barberGet = (await A.app.get("/api/barber")).data;
  check("barber app gets the active products", barberGet.products?.some((p) => p.id === cera?.id), barberGet.products);
  r = await B.owner.post("/api/admin", { action: "saveProduct", id: cera.id, name: "hack", price: 1 });
  check("another shop cannot edit the product", r.status === 400, r.data);
  const b2 = await walkIn(A, today, "06:30", "(Demo) Caja Dos", "+56970000002");
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b2, method: "tarjeta", products: [{ productId: cera.id, qty: 3 }] });
  check("selling more than the stock is refused", r.status === 400 && /Solo quedan 2/.test(r.data?.error || ""), r.data);
  const b2b = await walkIn(B, today, "06:30", "Cliente B", "+56970000099");
  r = await B.app.post("/api/barber", { action: "completeBooking", id: b2b, method: "efectivo", products: [{ productId: cera.id, qty: 1 }] });
  check("another shop cannot sell this shop's product", r.status === 400 && /no existe/.test(r.data?.error || ""), r.data);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b2, method: "tarjeta", charged: price - 1000, products: [{ productId: cera.id, qty: 1 }] });
  adminA = (await A.owner.get("/api/admin")).data;
  check("sale with booking: edited amount, product added, stock 2 → 1", r.status === 200 && r.data.productsTotal === 8000 && adminA.products.find((p) => p.id === cera.id).stock === 1 && adminA.bookings.find((b) => b.id === b2).productsTotal === 8000, { r: r.data });

  console.log("— caja: cierre del día");
  let cash = (await A.owner.post("/api/admin", { action: "cashReport", period: "dia" })).data;
  const expectTotal = price + 2000 + (price - 1000) + 8000;
  check("cierre: totals (services, tips, products, total)", cash.totals.services === 2 * price - 1000 && cash.totals.tips === 2000 && cash.totals.products === 8000 && cash.totals.total === expectTotal, cash.totals);
  const m = Object.fromEntries(cash.byMethod.map((x) => [x.method, x.amount]));
  check("cierre: totals by payment method", m.efectivo === price + 2000 && m.tarjeta === price - 1000 + 8000, cash.byMethod);
  const pb = cash.perBarber.find((x) => x.barberId === A.barber.id);
  check("cierre: per barber commission 50 % and local share", pb && pb.commission === Math.round(price / 2) + Math.round((price - 1000) / 2) && pb.local === pb.services - pb.commission && pb.products === 8000, pb);
  check("cierre: products sold listed", cash.products.some((p) => p.name === "Cera mate" && p.qty === 1 && p.total === 8000), cash.products);
  const cashB = (await B.owner.post("/api/admin", { action: "cashReport", period: "dia" })).data;
  check("another shop's cierre has none of it", !cashB.perBarber.some((x) => x.barberId === A.barber.id) && cashB.totals.products === 0, cashB.totals);
  r = await A.app.post("/api/barber", { action: "cashReport", period: "dia" });
  check("barbers cannot read the shop's caja", r.status === 400, r.data);
  for (const p of ["semana", "mes"]) {
    const c = (await A.owner.post("/api/admin", { action: "cashReport", period: p })).data;
    check(`cierre ${p}: includes today`, c.period === p && c.totals.total >= expectTotal && c.from <= today && c.to >= today, { from: c.from, to: c.to, t: c.totals.total });
  }

  console.log("— comisiones");
  r = await B.owner.post("/api/admin", { action: "setCommission", barberId: A.barber.id, pct: 90 });
  check("another shop cannot set this barber's commission", r.status === 400, r.data);
  r = await A.owner.post("/api/admin", { action: "setCommission", barberId: A.barber.id, pct: 101 });
  check("commission over 100 % refused", r.status === 400, r.data);
  r = await A.owner.post("/api/admin", { action: "setCommission", barberId: A.barber.id, pct: 60 });
  const b3 = await walkIn(A, today, "07:00", "(Demo) Caja Tres");
  await A.app.post("/api/barber", { action: "completeBooking", id: b3, method: "transferencia" });
  cash = (await A.owner.post("/api/admin", { action: "cashReport", period: "dia" })).data;
  const pb2 = cash.perBarber.find((x) => x.barberId === A.barber.id);
  check("new commission applies to new services, earlier ones keep 50 %", r.status === 200 && pb2.commission === pb.commission + Math.round(price * 0.6), { before: pb.commission, after: pb2.commission });
  const earn = (await A.app.post("/api/barber", { action: "earnings" })).data;
  check("barber's Ganancias: charged amounts, his commission and tips", earn.day.total === 3 * price - 1000 && earn.extras.day.commission === pb2.commission && earn.extras.day.tips === 2000 && earn.commissionPct === 60, { day: earn.day, extras: earn.extras.day });
  const ownerEarn = (await A.owner.post("/api/admin", { action: "earnings" })).data;
  check("owner's Ganancias use the charged amount", ownerEarn.day.total === 3 * price - 1000, ownerEarn.day);

  console.log("— reactivar deshace el pago");
  r = await A.app.post("/api/barber", { action: "setBookingStatus", id: b2, status: "confirmada" });
  adminA = (await A.owner.get("/api/admin")).data;
  bk = adminA.bookings.find((b) => b.id === b2);
  check("Reactivar: payment cleared and product stock back (1 → 2)", r.status === 200 && bk.payMethod === null && bk.charged === null && bk.productsTotal === 0 && adminA.products.find((p) => p.id === cera.id).stock === 2, bk);
  r = await A.owner.post("/api/admin", { action: "looseSale", method: "efectivo", products: [{ productId: cera.id, qty: 2 }] });
  adminA = (await A.owner.get("/api/admin")).data;
  check("venta suelta (owner): stock 2 → 0", r.status === 200 && r.data.total === 16000 && adminA.products.find((p) => p.id === cera.id).stock === 0, r.data);
  r = await B.owner.post("/api/admin", { action: "looseSale", method: "efectivo", products: [{ productId: cera.id, qty: 1 }] });
  check("another shop cannot sell it loose", r.status === 400, r.data);

  console.log("— clientes que no vuelven");
  const lostPhone = "+56970000111";
  const old = await walkIn(A, chileDate(-40), "11:00", "(Demo) Perdido Cuarenta", lostPhone);
  await A.app.post("/api/barber", { action: "completeBooking", id: old, method: "efectivo" });
  let lost = (await A.app.post("/api/barber", { action: "lostClients", days: 30 })).data;
  check("+30 días: client whose last visit was 40 days ago is listed (barber's own)", lost.clients?.some((c) => c.phone === lostPhone && c.daysAway === 40), lost);
  lost = (await A.owner.post("/api/admin", { action: "lostClients", days: 45 })).data;
  check("+45 días: not listed", !lost.clients.some((c) => c.phone === lostPhone), lost.clients.map((c) => c.phone));
  lost = (await B.owner.post("/api/admin", { action: "lostClients", days: 30 })).data;
  check("another shop does not see the client", !lost.clients.some((c) => c.phone === lostPhone));
  r = await B.owner.post("/api/admin", { action: "markInvited", phone: lostPhone });
  check("another shop cannot mark the invitation", r.status === 400, r.data);
  r = await A.app.post("/api/barber", { action: "markInvited", phone: lostPhone });
  lost = (await A.owner.post("/api/admin", { action: "lostClients", days: 30 })).data;
  check("'Invitar a volver' remembers the date", r.status === 200 && lost.clients.find((c) => c.phone === lostPhone)?.invitedAt, lost.clients.find((c) => c.phone === lostPhone));
  await walkIn(A, chileDate(3), "12:00", "(Demo) Perdido Cuarenta", lostPhone);
  lost = (await A.owner.post("/api/admin", { action: "lostClients", days: 30 })).data;
  check("a client with a booking ahead is not 'lost'", !lost.clients.some((c) => c.phone === lostPhone));

  console.log("— tarjeta de sellos");
  check("stamps off by default", (await B.owner.get("/api/admin")).data.settings.stampsEvery === 0);
  r = await A.owner.post("/api/admin", { action: "saveStamps", every: 1 });
  check("'every 1' refused", r.status === 400, r.data);
  r = await A.owner.post("/api/admin", { action: "saveStamps", every: 2 });
  check("owner turns stamps on (every 2)", r.status === 200 && (await A.owner.get("/api/admin")).data.settings.stampsEvery === 2, r.data);
  const sp = "+56970000222";
  const s1 = await walkIn(A, chileDate(-10), "11:00", "(Demo) Sellos", sp);
  const c1 = await stampCode(A, s1);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: s1, method: "efectivo", freeReward: true, stampCode: c1 });
  check("free cut refused before the card is full", r.status === 400 && /todavía no tiene/.test(r.data?.error || ""), r.data);
  await A.app.post("/api/barber", { action: "completeBooking", id: s1, method: "efectivo", stampCode: c1 }); // refused try rolled back: the code is still good
  const s2 = await walkIn(A, chileDate(-5), "11:00", "(Demo) Sellos", sp);
  await A.owner.post("/api/admin", { action: "completeBooking", id: s2, method: "efectivo", stampCode: await stampCode(A, s2, A.owner) });
  adminA = (await A.owner.get("/api/admin")).data;
  check("after 2 realizadas the client's next cut is free (rewards list)", adminA.rewards.includes(sp), adminA.rewards);
  check("another shop's rewards don't include the client", !(await B.owner.get("/api/admin")).data.rewards.includes(sp));
  let prof = (await A.app.post("/api/barber", { action: "clientProfile", phone: sp })).data;
  check("ficha del cliente shows the stamps (2 of 2, due)", prof.stamps?.count === 2 && prof.stamps.due === true, prof.stamps);
  const s3 = await walkIn(A, today, "07:30", "(Demo) Sellos", sp);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: s3, method: "efectivo", freeReward: true, stampCode: await stampCode(A, s3) });
  bk = await bookingOf(A, s3);
  check("redeeming: charged $0, marked free", r.status === 200 && bk.charged === 0 && bk.freeReward === true, bk);
  prof = (await A.app.post("/api/barber", { action: "clientProfile", phone: sp })).data;
  check("the card resets after the free cut", prof.stamps?.count === 0 && !prof.stamps.due && !(await A.owner.get("/api/admin")).data.rewards.includes(sp), prof.stamps);
  cash = (await A.owner.post("/api/admin", { action: "cashReport", period: "dia" })).data;
  check("Caja: 'Servicio gratis (sellos)' cost to the local = barber's commission on the regular price", cash.totals.free === 1 && cash.totals.freeCost === Math.round(price * 0.6) && cash.totals.freeValue === price, cash.totals);
  const pb3 = cash.perBarber.find((x) => x.barberId === A.barber.id);
  // Today: b1 at 50 %, b3 and the free cut s3 at 60 % of the REGULAR price (b2 was reactivated, so it no longer counts).
  check("the barber still earns his commission on the free cut", pb3.commission === Math.round(price * 0.5) + 2 * Math.round(price * 0.6) && pb3.free === 1 && pb3.local === pb3.services - pb3.commission, pb3);
  const tomorrow = chileDate(1);
  const av = (await new Client().get(`/api/availability?shop=${A.slug}&barber=${A.barber.id}&service=${A.service.id}&date=${tomorrow}`)).data;
  const freeSlots = av.slots.filter((s) => s.available).map((s) => s.time);
  r = await new Client().post("/api/bookings", { shop: A.slug, barberId: A.barber.id, serviceId: A.service.id, date: tomorrow, time: freeSlots[0], name: "(Demo) Sellos", phone: sp });
  check("public booking answer shows the client's stamps", r.status === 200 && r.data.stamps?.every === 2 && r.data.stamps.count === 0 && /^[0-9a-f]{32}$/.test(r.data.rsvpToken), r.data);
  const pub = r.data;

  console.log("— confirmar asistencia (/cita)");
  r = await new Client().get(`/api/cita?t=${pub.rsvpToken}`);
  check("client's link shows the booking", r.status === 200 && r.data.id === pub.id && r.data.status === "confirmada" && r.data.stamps?.every === 2 && !("phone" in r.data), r.data);
  check("bad token → 404", (await new Client().get("/api/cita?t=0123456789abcdef0123456789abcdef")).status === 404);
  const page = await new Client().get(`/cita/${pub.rsvpToken}`);
  check("/cita page renders with Voy / Cancelar", page.status === 200 && String(page.data).includes("Voy") && String(page.data).includes("Cancelar"));
  const staffBk = (await A.app.get("/api/barber")).data.bookings.find((b) => b.id === pub.id);
  check("the reminder can carry the link (staff gets the booking's token)", staffBk?.rsvpToken === pub.rsvpToken);
  r = await new Client().post("/api/cita", { token: pub.rsvpToken, answer: "voy" });
  check("'Voy' marks it confirmed by the client (badge in the agenda)", r.status === 200 && (await bookingOf(A, pub.id)).rsvp === "voy", r.data);
  r = await new Client().post("/api/cita", { token: pub.rsvpToken, answer: "cancelar" });
  bk = await bookingOf(A, pub.id);
  const av2 = (await new Client().get(`/api/availability?shop=${A.slug}&barber=${A.barber.id}&service=${A.service.id}&date=${tomorrow}`)).data;
  check("'Cancelar' cancels and frees the slot", r.status === 200 && bk.status === "cancelada" && bk.rsvp === "cancelo" && av2.slots.find((s) => s.time === freeSlots[0])?.available, bk);
  r = await new Client().post("/api/cita", { token: pub.rsvpToken, answer: "voy" });
  check("a cancelled booking cannot be answered again", r.status === 400, r.data);
  const pastTok = (await A.app.get("/api/barber")).data.bookings.find((b) => b.id === s2)?.rsvpToken;
  r = await new Client().post("/api/cita", { token: pastTok, answer: "cancelar" });
  check("the link expires after the appointment", r.status === 400 && /ya pasó/.test(r.data?.error || ""), r.data);

  console.log("— abono con el Mercado Pago del salón (mock)");
  const tokenA = `APP_USR-${"a".repeat(24)}-${RUN}`;
  const tokenB = `APP_USR-${"b".repeat(24)}-${RUN}`;
  r = await A.owner.post("/api/admin", { action: "saveDeposit", mode: "fixed", value: 5000 });
  check("deposit cannot be enabled before connecting Mercado Pago", r.status === 400 && /conecta/.test(r.data?.error || ""), r.data);
  r = await A.owner.post("/api/admin", { action: "connectMp", token: `APP_USR-bad${"x".repeat(24)}` });
  check("a token Mercado Pago refuses is not saved", r.status === 400, r.data);
  r = await A.owner.post("/api/admin", { action: "connectMp", token: tokenA });
  check("owner connects his own Mercado Pago", r.status === 200 && r.data.nickname, r.data);
  await B.owner.post("/api/admin", { action: "connectMp", token: tokenB });
  const rawA = await A.owner.get("/api/admin");
  check("the token never comes back to the browser", rawA.data.deposit.connected && !JSON.stringify(rawA.data).includes(tokenA) && !JSON.stringify(rawA.data).includes("mp_token"), rawA.data.deposit);
  const [stored] = await sql("select mp_token_enc from bty_saas.bm_shops where id = $1", [A.shopId]);
  check("stored encrypted (AES-GCM, not the plain token)", stored.mp_token_enc?.startsWith("v1.") && !stored.mp_token_enc.includes(tokenA));
  r = await A.owner.post("/api/admin", { action: "saveDeposit", mode: "percent", value: 2 });
  check("percent under 5 refused", r.status === 400, r.data);
  r = await A.owner.post("/api/admin", { action: "saveDeposit", mode: "fixed", value: 5000 });
  check("deposit enabled: fixed $5.000", r.status === 200, r.data);
  const d2 = chileDate(4);
  const av3 = (await new Client().get(`/api/availability?shop=${A.slug}&barber=${A.barber.id}&service=${A.service.id}&date=${d2}`)).data.slots.filter((s) => s.available).map((s) => s.time);
  const deposit = Math.min(5000, price);
  r = await new Client().post("/api/bookings", { shop: A.slug, barberId: A.barber.id, serviceId: A.service.id, date: d2, time: av3[0], name: "(Demo) Abono Uno", phone: "+56970000333" });
  const dep1 = r.data;
  check("booking with deposit → Mercado Pago link, pending payment", r.status === 200 && /mock\.mercadopago\.test\/checkout/.test(dep1.payUrl || "") && dep1.deposit === deposit, r.data);
  const last = await (await fetch(`${MP}/_last`)).json();
  check("preference created with the SHOP's token, its amount, reference and 15-min expiry", last.external_reference === `bm-dep-${dep1.id}` && last.items?.[0]?.unit_price === deposit && last.items[0].currency_id === "CLP" && last.expires === true && Date.parse(last.expiration_date_to) > Date.now() + 10 * 60_000 && last.back_urls?.success?.includes(`/cita/${dep1.rsvpToken}?pago=mp`), last);
  bk = await bookingOf(A, dep1.id);
  check("booking is 'pendiente_pago' and holds the slot", bk.status === "pendiente_pago" && bk.depositStatus === "pending" && !(await new Client().get(`/api/availability?shop=${A.slug}&barber=${A.barber.id}&service=${A.service.id}&date=${d2}`)).data.slots.find((s) => s.time === av3[0]).available, bk);
  check("public settings advertise the deposit", /mode\\?"\s*:\s*\\?"fixed/.test(String((await new Client().get(`/${A.slug}/reservar`)).data)));
  r = await new Client().post("/api/cita", { token: dep1.rsvpToken, answer: "pagar" });
  check("client page: 'Pagar abono' opens a new checkout while the hold lasts", r.status === 200 && /mock\.mercadopago\.test\/checkout/.test(r.data?.payUrl || ""), r.data);
  await fetch(`${MP}/_pay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ external_reference: `bm-dep-${dep1.id}`, amount: deposit, token: tokenB }) });
  r = await new Client().get(`/api/cita?t=${dep1.rsvpToken}&pago=1`);
  check("a payment collected by ANOTHER account does not confirm it", r.data.status === "pendiente_pago", r.data);
  await fetch(`${MP}/_pay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ external_reference: `bm-dep-${dep1.id}`, amount: deposit - 1, token: tokenA }) });
  r = await new Client().get(`/api/cita?t=${dep1.rsvpToken}&pago=1`);
  check("a payment for less than the deposit does not confirm it", r.data.status === "pendiente_pago", r.data);
  await fetch(`${MP}/_pay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ external_reference: `bm-dep-${dep1.id}`, amount: deposit, token: tokenA }) });
  r = await new Client().get(`/api/cita?t=${dep1.rsvpToken}&pago=1`);
  check("back from Mercado Pago: approved payment confirms the booking", r.data.status === "confirmada" && r.data.deposit.status === "paid", r.data);
  r = await new Client().req("DELETE", "/api/bookings", { code: dep1.code });
  check("a booking with a paid deposit cannot be undone online", r.status === 404, r.data);

  r = await new Client().post("/api/bookings", { shop: A.slug, barberId: A.barber.id, serviceId: A.service.id, date: d2, time: av3[2], name: "(Demo) Abono Dos", phone: "+56970000334" });
  const dep2 = r.data;
  const pay2 = await (await fetch(`${MP}/_pay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ external_reference: `bm-dep-${dep2.id}`, amount: deposit, token: tokenA }) })).json();
  r = await new Client().post(`/api/mp/deposit?shop=${B.slug}`, { type: "payment", data: { id: String(pay2.id) } });
  check("webhook on ANOTHER shop's URL cannot confirm it", r.status === 200 && r.data.handled === false && (await bookingOf(A, dep2.id)).status === "pendiente_pago", r.data);
  r = await new Client().post(`/api/mp/deposit?shop=${A.slug}`, { type: "payment", data: { id: String(pay2.id) } });
  check("webhook (re-read with the shop's token) confirms it", r.status === 200 && r.data.handled === true && (await bookingOf(A, dep2.id)).depositStatus === "paid", r.data);

  r = await new Client().post("/api/bookings", { shop: A.slug, barberId: A.barber.id, serviceId: A.service.id, date: d2, time: av3[4], name: "(Demo) Abono Tres", phone: "+56970000335" });
  const dep3 = r.data;
  await sql("update bty_saas.bm_bookings set hold_until = now() - interval '1 minute' where id = $1", [dep3.id]);
  const av4 = (await new Client().get(`/api/availability?shop=${A.slug}&barber=${A.barber.id}&service=${A.service.id}&date=${d2}`)).data;
  bk = await bookingOf(A, dep3.id);
  check("unpaid after 15 minutes: hold expires and the slot is free again", av4.slots.find((s) => s.time === av3[4])?.available && bk.status === "cancelada" && bk.depositStatus === "expired", bk);
  r = await new Client().post("/api/cita", { token: dep3.rsvpToken, answer: "pagar" });
  check("no new checkout once the hold expired", r.status === 400, r.data);
  await fetch(`${MP}/_pay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ external_reference: `bm-dep-${dep3.id}`, amount: deposit, token: tokenA }) });
  r = await new Client().get(`/api/cita?t=${dep3.rsvpToken}&pago=1`);
  check("paid late but the slot is still free → confirmed again", r.data.status === "confirmada" && r.data.deposit.status === "paid", r.data);
  r = await new Client().post("/api/bookings", { shop: A.slug, barberId: A.barber.id, serviceId: A.service.id, date: d2, time: av3[6], name: "(Demo) Abono Cuatro", phone: "+56970000336" });
  const dep4 = r.data;
  await sql("update bty_saas.bm_bookings set hold_until = now() - interval '1 minute' where id = $1", [dep4.id]);
  await A.owner.post("/api/admin", { action: "saveDeposit", mode: "off", value: 0 });
  await new Client().get(`/api/availability?shop=${A.slug}&barber=${A.barber.id}&service=${A.service.id}&date=${d2}`);
  r = await new Client().post("/api/bookings", { shop: A.slug, barberId: A.barber.id, serviceId: A.service.id, date: d2, time: av3[6], name: "Otro cliente", phone: "+56970000337" });
  check("someone else takes the freed slot", r.status === 200 && !r.data.payUrl, r.data);
  await fetch(`${MP}/_pay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ external_reference: `bm-dep-${dep4.id}`, amount: deposit, token: tokenA }) });
  r = await new Client().get(`/api/cita?t=${dep4.rsvpToken}&pago=1`);
  check("paid late and the slot was taken → flagged 'paid_late' (refund), no double booking", r.data.status === "cancelada" && r.data.deposit.status === "paid_late", r.data);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: dep1.id, method: "efectivo" });
  cash = (await A.owner.post("/api/admin", { action: "cashReport", period: "mes", date: d2 })).data;
  const mm = Object.fromEntries(cash.byMethod.map((x) => [x.method, x.amount]));
  check("Caja splits a paid deposit (Mercado Pago) from the rest paid in the shop", r.status === 200 && mm.mercadopago >= deposit, cash.byMethod);
  r = await A.owner.post("/api/admin", { action: "disconnectMp" });
  const afterOff = (await A.owner.get("/api/admin")).data;
  check("disconnecting removes the token and switches the deposit off", r.status === 200 && !afterOff.deposit.connected && afterOff.settings.depositMode === "off", afterOff.deposit);
  check("deposits disabled by default for other shops", (await B.owner.get("/api/admin")).data.settings.depositMode === "off");

  console.log("— plan Individual (1 profesional)");
  const billing = (await A.owner.get("/api/admin")).data.billing;
  const ind = billing.plans.filter((p) => p.tier === "individual");
  const bar = billing.plans.filter((p) => p.tier === "barberia");
  check("6 plans: Individual 19.990/99.990/179.990 and Salón 39.990/149.990/269.990", ind.map((p) => p.price).join() === "19990,99990,179990" && bar.map((p) => p.price).join() === "39990,149990,269990" && ind.every((p) => p.maxBarbers === 1) && bar.every((p) => !p.maxBarbers), billing.plans);
  r = await A.owner.post("/api/admin", { action: "checkout", plan: "individual", payerEmail: "x@example.com" });
  check("Individual checkout allowed with 1 active barber (then MP: off locally)", r.status !== 409, r.data);
  await A.owner.post("/api/admin", { action: "saveBarber", name: "Segundo A", schedule: allWeek, active: true });
  r = await A.owner.post("/api/admin", { action: "checkout", plan: "individual_anual", payerEmail: "x@example.com" });
  check("Individual checkout refused with 2 active barbers", r.status === 409 && /Individual/.test(r.data?.error || ""), r.data);
  // Every Individual period (Mensual, Semestral, Anual) allows ONE active barber; Salón plans are unlimited.
  for (const planId of ["individual", "individual_semestral", "individual_anual"]) {
    await sql("update bty_saas.bm_subscriptions set plan = $2, paid_until = now() + interval '30 days', manual_status = true where shop_id = $1", [B.shopId, planId]);
    await sql("update bty_saas.bm_shops set plan_status = 'active' where id = $1", [B.shopId]);
    await sql("update bty_saas.bm_barbers set active = false where shop_id = $1 and id <> $2", [B.shopId, B.barber.id]);
    const bill = (await B.owner.get("/api/admin")).data.billing;
    check(`${planId}: panel gets the 1-barber limit (hides 'Agregar profesional')`, bill.barberLimit?.max === 1, bill.barberLimit);
    r = await B.owner.post("/api/admin", { action: "saveBarber", name: `Extra ${planId}`, schedule: allWeek, active: true });
    check(`${planId}: a 2nd ACTIVE barber is refused`, r.status === 400 && /Individual/.test(r.data?.error || "") && /Salón/.test(r.data?.error || ""), r.data);
    r = await B.owner.post("/api/admin", { action: "saveBarber", name: `Inactivo ${planId}`, schedule: allWeek, active: false });
    check(`${planId}: an inactive 2nd barber is allowed`, r.status === 200, r.data);
    const inactive = (await B.owner.get("/api/admin")).data.barbers.find((x) => x.name === `Inactivo ${planId}`);
    r = await B.owner.post("/api/admin", { action: "saveBarber", ...inactive, password: "", active: true });
    check(`${planId}: activating that 2nd barber is refused`, r.status === 400, r.data);
    r = await B.owner.post("/api/admin", { action: "saveBarber", ...B.barber, password: "", active: true });
    check(`${planId}: editing the one active barber still works`, r.status === 200, r.data);
  }
  for (const planId of ["mensual", "semestral", "anual"]) {
    await sql("update bty_saas.bm_subscriptions set plan = $2 where shop_id = $1", [B.shopId, planId]);
    const bill = (await B.owner.get("/api/admin")).data.billing;
    r = await B.owner.post("/api/admin", { action: "saveBarber", name: `Equipo ${planId}`, schedule: allWeek, active: true });
    check(`Salón ${planId}: no barber limit (2nd+ active barber allowed)`, bill.barberLimit === null && r.status === 200, { limit: bill.barberLimit, r: r.data });
  }

  console.log("— limpieza");
  for (const s of [A, B]) {
    await sql("update bty_saas.bm_subscriptions set mp_status = null where shop_id = $1", [s.shopId]);
    r = await s.owner.post("/api/admin", { action: "deleteShop", confirm: s.slug });
    check(`shop ${s.tag} (with sales and products) can be deleted`, r.status === 200, r.data);
  }
  await db.end();
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log("FAILED:", failures); process.exit(1); }
}

main().catch(async (error) => { console.error(error); await db.end().catch(() => undefined); process.exit(1); });
