// Clientes (registry) + "Avisar en su Wallet", against a running LOCAL app with the fake Wallet API (mock-wallet.mjs).
// Registry: owner sees every client of the shop, a barber only clients with a booking with him, walk-ins grouped by
// name, visits/spent/last/next/sellos/Wallet, CSV for the owner only (BOM, ;, injection-safe), shop isolation.
// Wallet notice: only with a pass of this shop, TEXT_AND_NOTIFY addMessage, 1 per client per 24 h (also under
// concurrent taps), log of who sent it, friendly error on a Wallet failure (slot released), isolation.
//   BASE=… MAIL_OUTBOX=… WALLET_MOCK=http://127.0.0.1:3997 node scripts/test/clientes-test.mjs
import { readFileSync, existsSync } from "node:fs";

const BASE = (process.env.BASE || "http://127.0.0.1:3100").replace(/\/$/, "");
const MOCK = (process.env.WALLET_MOCK || "http://127.0.0.1:3997").replace(/\/$/, "");
const RUN = `cl${Date.now().toString(36)}`;
let passed = 0;
const failures = [];
function check(name, condition, info = "") {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.log(`  ✗ ${name}${info !== "" ? ` — ${typeof info === "string" ? info : JSON.stringify(info).slice(0, 600)}` : ""}`); }
}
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
    return { status: res.status, location: res.headers.get("location") || "", data: type.includes("json") ? await res.json().catch(() => null) : await res.text() };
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
async function barberLogin(email) {
  const c = new Client();
  c.bearer = (await new Client().post("/api/barber/auth", { email, password: "profesional-123", app: true })).data?.token ?? "";
  return c;
}
async function shop(tag, barbers = 1) {
  const owner = new Client();
  const email = `cl-${RUN}-${tag.toLowerCase()}@example.com`;
  const signup = await owner.post("/api/admin/auth", { action: "signup", shopName: `CL ${tag} ${RUN}`, city: "Prueba", email, password: "clave-segura-123", accept: true, whatsapp: tag === "A" ? "+56987650021" : "+56987650022" });
  if (signup.status !== 200) throw new Error(`signup ${tag}: ${JSON.stringify(signup.data)}`);
  await owner.post("/api/admin", { action: "verifyEmail", code: mailCode(email, "verificar") });
  const emails = [];
  for (let i = 1; i <= barbers; i++) {
    const bEmail = `cl-barber${i}-${RUN}-${tag.toLowerCase()}@example.com`;
    const r = await owner.post("/api/admin", { action: "saveBarber", name: `Profesional${i} ${tag}`, schedule: allWeek, email: bEmail, password: "profesional-123", active: true });
    if (r.status !== 200) throw new Error(`barber ${tag}${i}: ${JSON.stringify(r.data)}`);
    emails.push(bEmail);
  }
  const admin = (await owner.get("/api/admin")).data;
  const apps = [];
  for (const e of emails) apps.push(await barberLogin(e));
  return { tag, owner, apps, slug: signup.data.slug, shopId: admin.settings.id, barbers: admin.barbers, service: [...admin.services].sort((a, b) => a.duration - b.duration)[0] };
}
async function book(s, barberIdx, date, time, name, phone) {
  const r = await s.owner.post("/api/admin", { action: "manualBooking", barberId: s.barbers[barberIdx].id, date, time, serviceId: s.service.id, name, phone });
  if (r.status !== 200) throw new Error(`booking ${name}: ${JSON.stringify(r.data)}`);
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
/** Realizada from the owner panel; with withCode the client's stamp is verified (stamps must be on). */
const done = async (s, id, extra = {}, withCode = false) => {
  const r = await s.owner.post("/api/admin", { action: "completeBooking", id, method: "efectivo", ...extra, ...(withCode ? { stampCode: await stampCode(s, id, s.owner) } : {}) });
  if (r.status !== 200) throw new Error(`complete ${id}: ${JSON.stringify(r.data)}`);
};
const tokenOf = async (s, id) => (await s.owner.get("/api/admin")).data.bookings.find((b) => b.id === id)?.rsvpToken
  ?? (await s.owner.get("/api/admin?past=1")).data.bookings.find((b) => b.id === id)?.rsvpToken;
const state = async () => (await fetch(`${MOCK}/__state`)).json();
const messagesOf = async (objectId) => (await state()).objects.find((o) => o.id === objectId)?.messages ?? [];
const list = async (c, path) => (await c.post(path, { action: "clientList" }));
const find = (rows, phoneOrName) => rows.find((r) => r.phone === phoneOrName || r.name.toLowerCase().includes(String(phoneOrName).toLowerCase()));

async function main() {
  console.log(`Clientes + Avisar en su Wallet · ${BASE} (run ${RUN})`);
  const A = await shop("A", 2);
  const B = await shop("B", 1);
  const P1 = "+56972220001", P2 = "+56972220002", P4 = "+56972220004";
  const price = A.service.price;

  // A: P1 two visits with barber 1 (one with tip + a product) and a booking ahead with barber 2.
  //    P2 one visit 40 days ago with barber 2 (no vuelve). Walk-in "Juan Sin Fono" twice with barber 1 (no phone,
  //    names written differently). P4 one visit with barber 1. A client whose name starts with "=" (CSV injection).
  await A.owner.post("/api/admin", { action: "saveProduct", name: "Cera", price: 5000, stock: null });
  const cera = (await A.owner.get("/api/admin")).data.products[0];
  const p1a = await book(A, 0, chileDate(-20), "11:00", "(Demo) Pedro Uno", P1);
  const p1b = await book(A, 0, chileDate(-6), "11:00", "(Demo) Pedro Uno", P1);
  // Stamps on while the visits are done, so they are verified with the client's code (only those count).
  await A.owner.post("/api/admin", { action: "saveStamps", every: 5 });
  await done(A, p1a, {}, true);
  await done(A, p1b, { charged: 9000, tip: 1000, products: [{ productId: cera.id, qty: 1 }] }, true);
  const p1next = await book(A, 1, chileDate(3), "15:30", "(Demo) Pedro Uno", P1);
  const p2a = await book(A, 1, chileDate(-40), "12:00", "(Demo) Pablo Dos", P2);
  await done(A, p2a, {}, true);
  const w1 = await book(A, 0, chileDate(-15), "13:00", "Juan Sin Fono", "");
  const w2 = await book(A, 0, chileDate(-2), "13:00", "  juan   sin fono ", "");
  await done(A, w1); await done(A, w2);
  const p4a = await book(A, 0, chileDate(-4), "16:00", "(Demo) Paula Cuatro", P4);
  await done(A, p4a, {}, true);
  await A.owner.post("/api/admin", { action: "saveStamps", every: 0 });
  await book(A, 1, chileDate(-1), "17:00", "=HYPERLINK(\"http://x\")", "+56972220009");
  // B: the same phone P1 is also a client of shop B (one booking ahead).
  await book(B, 0, chileDate(2), "11:00", "(Demo) Pedro En B", P1);

  console.log("— owner: every client of the shop");
  let r = await list(A.owner, "/api/admin");
  check("owner clientList 200", r.status === 200 && Array.isArray(r.data?.clients), r.data);
  let rows = r.data.clients;
  const c1 = find(rows, P1), c2 = find(rows, P2), cw = rows.filter((x) => !x.phone && x.name.toLowerCase().includes("juan"));
  check("5 clients: P1, P2, P4, the walk-in and the =name client", rows.length === 5, rows.map((x) => x.name));
  check("P1: 2 visits, last visit, next booking with barber 2", c1 && c1.visits === 2 && c1.lastVisit === chileDate(-6) && c1.next?.date === chileDate(3) && c1.next?.time === "15:30" && c1.next?.barber === A.barbers[1].name, c1);
  check("P1: spent = price + 9000 + tip 1000 + product 5000 (Caja amounts)", c1?.spent === price + 9000 + 1000 + 5000, { spent: c1?.spent, price });
  check("P2: no vuelve (40 days, nothing ahead)", c2 && c2.daysAway === 40 && !c2.next && c2.lastVisit <= r.data.lostBefore, c2);
  check("walk-ins without phone grouped by name (one row, 2 visits)", cw.length === 1 && cw[0].visits === 2 && cw[0].key === "nombre:juan sin fono", cw);
  check("stamps off → no sellos, no Wallet", rows.every((x) => x.stamps === null && x.wallet === false) && r.data.stampsEvery === 0);
  check("shop B's client is not in shop A's list", !rows.some((x) => x.name.includes("En B")));
  await A.owner.post("/api/admin", { action: "saveStamps", every: 5 });
  rows = (await list(A.owner, "/api/admin")).data.clients;
  check("stamps on (5) → P1 2 sellos, walk-in none", find(rows, P1)?.stamps === 2 && rows.find((x) => !x.phone && x.visits === 2)?.stamps === null);

  console.log("— barber: only his own clients");
  r = await list(A.apps[0], "/api/barber");
  const b1rows = r.data?.clients ?? [];
  check("barber 1: P1, P4 and the walk-in (not P2, not the =name client)", r.status === 200 && b1rows.length === 3 && find(b1rows, P1) && find(b1rows, P4) && !find(b1rows, P2), b1rows.map((x) => x.name));
  check("barber 1: P1 counts his 2 visits, no booking ahead with him", find(b1rows, P1)?.visits === 2 && find(b1rows, P1)?.next === null, find(b1rows, P1));
  r = await list(A.apps[1], "/api/barber");
  const b2rows = r.data?.clients ?? [];
  check("barber 2: P1 (booking ahead with him), P2 and the =name client; no walk-in", b2rows.length === 3 && find(b2rows, P1)?.next?.date === chileDate(3) && find(b2rows, P1)?.visits === 0 && find(b2rows, P2) && !b2rows.some((x) => !x.phone), b2rows.map((x) => x.name));
  r = await list(B.apps[0], "/api/barber");
  check("shop B's barber: only shop B's client", r.data?.clients?.length === 1 && r.data.clients[0].name.includes("En B"), r.data?.clients?.map((x) => x.name));
  r = await list(B.owner, "/api/admin");
  check("shop B's owner: only shop B's client (same phone, B's data only)", r.data?.clients?.length === 1 && r.data.clients[0].phone === P1 && r.data.clients[0].visits === 0 && r.data.clients[0].spent === 0, r.data?.clients);
  check("signed out → 401 (owner and barber)", (await list(new Client(), "/api/admin")).status === 401 && (await list(new Client(), "/api/barber")).status === 401);

  console.log("— CSV (owner only)");
  r = await A.owner.post("/api/admin", { action: "clientsCsv" });
  const csv = r.data?.csv ?? "";
  const lines = csv.replace(/^\uFEFF/, "").trim().split("\r\n");
  check("owner gets a CSV: BOM, ; separated, header + 5 rows", r.status === 200 && csv.startsWith("\uFEFF") && lines.length === 6 && lines[0].startsWith('"Nombre";"Teléfono";"Visitas realizadas"') && r.data.filename.endsWith(".csv"), lines[0]);
  check("CSV: P1 row with digits phone, 2 visits, spent", lines.some((l) => l.startsWith('"Pedro Uno";"56972220001";"2";') && l.includes(`"${price + 15000}"`)), lines.find((l) => l.includes("Pedro")));
  check("CSV: sellos column when the card is on", lines[0].includes('"Sellos (de 5)"'));
  check("CSV: a name starting with = is neutralised", lines.some((l) => l.startsWith(`"'=HYPERLINK(""http://x"")"`)), lines.find((l) => l.includes("HYPERLINK")));
  r = await A.apps[0].post("/api/barber", { action: "clientsCsv" });
  check("barber can't export CSV", r.status === 400 && !r.data?.csv, r.data);
  r = await B.owner.post("/api/admin", { action: "clientsCsv" });
  check("shop B's CSV holds none of shop A's clients", r.status === 200 && !r.data.csv.includes("Pablo") && !r.data.csv.includes("Juan") && r.data.csv.includes("Pedro En B"));

  console.log("— Avisar en su Wallet");
  r = await A.owner.post("/api/admin", { action: "clientProfile", phone: P1 });
  check("ficha: no Wallet object yet → walletPass false, bookUrl = /<slug>/reservar", r.status === 200 && r.data.walletPass === false && r.data.lastNotice === null && r.data.bookUrl === `${BASE}/${A.slug}/reservar`, r.data);
  r = await A.owner.post("/api/admin", { action: "walletNotice", phone: P1, message: "Hola" });
  check("notice without a pass → refused", r.status === 400 && /todavía no tiene/.test(r.data?.error), r.data);
  // The client saves the card (creates the loyalty object for shop A).
  for (const id of [p1a, p2a, p4a]) { const res = await new Client().get(`/api/wallet/save?t=${await tokenOf(A, id)}`); if (res.status !== 303) throw new Error(`save ${id}: ${res.status}`); }
  const objP1 = (await state()).objects.find((o) => o.classId?.endsWith(`_shop_${A.shopId}`) && o.accountName === "Pedro")?.id;
  rows = (await list(A.owner, "/api/admin")).data.clients;
  check("list shows Wallet for P1, P2, P4 only", find(rows, P1)?.wallet && find(rows, P2)?.wallet && find(rows, P4)?.wallet && rows.filter((x) => x.wallet).length === 3);
  r = await A.owner.post("/api/admin", { action: "clientProfile", phone: P1 });
  check("ficha: walletPass true, no last notice", r.data?.walletPass === true && r.data.lastNotice === null && r.data.noticedToday === false, r.data);
  r = await A.owner.post("/api/admin", { action: "walletNotice", phone: P1, message: "" });
  check("empty message refused", r.status === 400);
  r = await A.owner.post("/api/admin", { action: "walletNotice", phone: P1, message: "x".repeat(301) });
  check("message over 300 chars refused", r.status === 400);
  const text = `¡Te extrañamos! Pasa a cortarte 💅 Reserva aquí: ${BASE}/${A.slug}/reservar`;
  r = await A.owner.post("/api/admin", { action: "walletNotice", phone: P1, message: text });
  check("owner sends the notice → 200", r.status === 200 && r.data.ok && r.data.by === "Dueña", r.data);
  let msgs = await messagesOf(objP1);
  check("addMessage on the client's object: TEXT_AND_NOTIFY, body = text, header = shop name", msgs.length === 1 && msgs[0].messageType === "TEXT_AND_NOTIFY" && msgs[0].body === text && msgs[0].header === `CL A ${RUN}` && /^aviso_\d+$/.test(msgs[0].id), msgs);
  r = await A.owner.post("/api/admin", { action: "walletNotice", phone: P1, message: "Otra vez" });
  check("second notice within 24 h → 429 'Ya avisaste hoy'", r.status === 429 && /Ya avisaste hoy/.test(r.data?.error), r.data);
  r = await A.apps[0].post("/api/barber", { action: "walletNotice", phone: P1, message: "De la profesional" });
  check("the cap is per client (the barber gets 429 too)", r.status === 429, r.data);
  check("…and Google got only one message", (await messagesOf(objP1)).length === 1);
  r = await A.apps[0].post("/api/barber", { action: "clientProfile", phone: P1 });
  check("ficha (barber): last notice + who + noticedToday", r.data?.walletPass === true && r.data.noticedToday === true && r.data.lastNotice?.by === "Dueña" && !Number.isNaN(Date.parse(r.data.lastNotice.at)) && Date.parse(r.data.nextNoticeAt) - Date.parse(r.data.lastNotice.at) === 24 * 3600 * 1000, r.data);

  console.log("— a Wallet failure: friendly error, slot released");
  const objP2 = (await state()).objects.find((o) => o.classId?.endsWith(`_shop_${A.shopId}`) && o.accountName === "Pablo")?.id;
  await fetch(`${MOCK}/__fail`, { method: "POST", body: JSON.stringify({ method: "POST", kind: "loyaltyObject", extra: "addMessage", status: 500, times: 1 }) });
  r = await A.apps[1].post("/api/barber", { action: "walletNotice", phone: P2, message: "Te extrañamos" });
  check("Wallet 500 → 502 with a friendly text (no technical detail)", r.status === 502 && /no respondió/.test(r.data?.error) && !/500|loyalty/i.test(r.data?.error), r.data);
  r = await A.apps[1].post("/api/barber", { action: "clientProfile", phone: P2 });
  check("…failed send doesn't count: no last notice, not blocked", r.data?.lastNotice === null && r.data.noticedToday === false, r.data);
  await fetch(`${MOCK}/__fail`, { method: "POST", body: JSON.stringify({ method: "POST", kind: "loyaltyObject", extra: "addMessage", status: 429, times: 1 }) });
  r = await A.apps[1].post("/api/barber", { action: "walletNotice", phone: P2, message: "Te extrañamos" });
  check("Google quota (429) → friendly text", r.status === 502 && /no acepta más avisos/.test(r.data?.error), r.data);
  r = await A.apps[1].post("/api/barber", { action: "walletNotice", phone: P2, message: "Te extrañamos" });
  check("retry works → 200, logged with the barber's name", r.status === 200 && r.data.by === A.barbers[1].name, r.data);
  r = await A.owner.post("/api/admin", { action: "clientProfile", phone: P2 });
  check("ficha (owner): last notice by barber 2", r.data?.lastNotice?.by === A.barbers[1].name && r.data.noticedToday === true, r.data?.lastNotice);
  check("P2's object got exactly one message", (await messagesOf(objP2)).length === 1);
  r = await A.apps[0].post("/api/barber", { action: "walletNotice", phone: P4, message: "Hola" });
  // (P4 is barber 1's client; P2 is not.)
  check("barber 1 can notify his client P4", r.status === 200, r.data);

  console.log("— concurrency, isolation, Wallet off");
  // A fresh client of A with a pass: three taps at once → one notice.
  const p5 = "+56972220005";
  const p5a = await book(A, 0, chileDate(-3), "18:00", "(Demo) Pia Cinco", p5);
  await done(A, p5a);
  await new Client().get(`/api/wallet/save?t=${await tokenOf(A, p5a)}`);
  const objP5 = (await state()).objects.find((o) => o.classId?.endsWith(`_shop_${A.shopId}`) && o.accountName === "Pia")?.id;
  // The local PGlite harness runs every connection on ONE backend, so parallel transactions interleave and break
  // (not a property of the app). Locally the taps go one after another; DB_CONCURRENT=1 (a real Postgres) fires
  // them at once to exercise the advisory-lock claim.
  const tap = () => A.owner.post("/api/admin", { action: "walletNotice", phone: p5, message: "Hola Pia" });
  const many = process.env.DB_CONCURRENT === "1" ? await Promise.all([tap(), tap(), tap()]) : [await tap(), await tap(), await tap()];
  check(`3 taps${process.env.DB_CONCURRENT === "1" ? " at once" : ""} → exactly one 200, the rest 429`, many.filter((x) => x.status === 200).length === 1 && many.filter((x) => x.status === 429).length === 2, many.map((x) => x.status));
  check("…one message at Google", (await messagesOf(objP5)).length === 1);
  r = await A.apps[0].post("/api/barber", { action: "walletNotice", phone: P2, message: "No es mío" });
  check("barber 1 can't notify P2 (not his client)", r.status === 400 && /no encontrado/i.test(r.data?.error), r.data);
  r = await A.apps[0].post("/api/barber", { action: "clientProfile", phone: P2 });
  check("…and his ficha of P2 doesn't offer it", r.data?.walletPass === false, r.data?.walletPass);
  await B.owner.post("/api/admin", { action: "saveStamps", every: 4 });
  const p1Before = (await messagesOf(objP1)).length;
  r = await B.owner.post("/api/admin", { action: "walletNotice", phone: P1, message: "Desde B" });
  check("shop B can't notify shop A's pass of the same phone", r.status === 400 && /todavía no tiene/.test(r.data?.error), r.data);
  r = await B.apps[0].post("/api/barber", { action: "walletNotice", phone: P2, message: "Desde B" });
  check("shop B's barber can't notify shop A's client", r.status === 400, r.data);
  r = await B.owner.post("/api/admin", { action: "clientProfile", phone: P1 });
  check("shop B's ficha of that phone: no walletPass, no A notices", r.data?.walletPass === false && r.data.lastNotice === null, r.data);
  check("shop A's object untouched by B", (await messagesOf(objP1)).length === p1Before);
  await A.owner.post("/api/admin", { action: "saveStamps", every: 0 });
  r = await A.owner.post("/api/admin", { action: "walletNotice", phone: P4, message: "Hola" });
  check("stamps off → Wallet off → notice refused", r.status === 400 && /no está activa/.test(r.data?.error), r.data);
  r = await A.owner.post("/api/admin", { action: "clientProfile", phone: P4 });
  check("stamps off → ficha has no walletPass", r.data?.walletPass === false);
  rows = (await list(A.owner, "/api/admin")).data.clients;
  check("stamps off → list without sellos and Wallet", rows.every((x) => x.stamps === null && !x.wallet));
  await A.owner.post("/api/admin", { action: "saveStamps", every: 5 });
  void p1next; void w2;

  console.log(`\n${passed} ok, ${failures.length} failed`);
  if (failures.length) { console.log("FAILED:\n - " + failures.join("\n - ")); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
