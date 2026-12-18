// Sello verificado con código + Agenda sin realizadas, against a running LOCAL app (scripts/test/run-local.sh).
// A random 4-digit code goes to the booker's WhatsApp (fake Graph API) and to the booker's /cita link; only the
// right code makes a Realizada count as a stamp (and lets the free cut be redeemed). "Marcar sin sello" saves
// the Realizada without a stamp. Rules: hashed, 10 min, 5 attempts, single use, resend replaces, 60 s cooldown,
// per-booking cap; shop/barber isolation. Realizadas stay as rows (agenda hides them only in the view) and
// keep their slot taken.
//   BASE=… MAIL_OUTBOX=… WA_SENT=… DATABASE_URL=… node scripts/test/sello-test.mjs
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
  const email = `sv-${RUN}-${tag.toLowerCase()}@example.com`;
  const signup = await owner.post("/api/admin/auth", { action: "signup", shopName: `SV ${tag} ${RUN}`, city: "Prueba", email, password: "clave-segura-123", accept: true, whatsapp: tag === "A" ? "+56987650011" : "+56987650012" });
  if (signup.status !== 200) throw new Error(`signup ${tag}: ${JSON.stringify(signup.data)}`);
  await owner.post("/api/admin", { action: "verifyEmail", code: mailCode(email, "verificar") });
  const bEmail = `sv-barber-${RUN}-${tag.toLowerCase()}@example.com`;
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
const bookingOf = async (s, id) => (await s.owner.get("/api/admin")).data.bookings.find((b) => b.id === id);


const tokenOf = async (s, id) => (await bookingOf(s, id))?.rsvpToken ?? (await s.owner.get("/api/admin?past=1")).data.bookings.find((b) => b.id === id)?.rsvpToken;
const citaCode = async (token) => (await new Client().get(`/api/cita?t=${token}`)).data?.stampCode ?? null;
/** Lets the next send skip the 60 s cooldown (test only: moves the booking's codes 2 minutes back). */
const ageCodes = (id) => sql("update bty_saas.bm_stamp_codes set created_at = created_at - interval '2 minutes' where booking_id = $1", [id]);
const waSent = () => (process.env.WA_SENT && existsSync(process.env.WA_SENT) ? readFileSync(process.env.WA_SENT, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** Sends a code from the barber app and reads it where the client sees it (/cita). */
async function sendAndRead(s, id, client = s.app) {
  const r = await client.post(client === s.app ? "/api/barber" : "/api/admin", { action: "sendStampCode", id });
  const shown = r.status === 200 ? await citaCode(await tokenOf(s, id)) : null;
  return { r, code: shown?.code ?? "" };
}
const stampsOf = async (s, phone) => (await s.app.post("/api/barber", { action: "clientProfile", phone })).data;
const wrongOf = (code) => String((Number(code) + 1) % 10000).padStart(4, "0");

async function main() {
  await db.connect();
  console.log(`Sello verificado · ${BASE} (run ${RUN})`);
  const A = await shop("A");
  const B = await shop("B");
  const today = chileDate(0);
  const P = "+56973330001";

  console.log("— only with the stamp card on and a phone");
  const off = await walkIn(A, today, "06:00", "(Demo) Sello Off", P);
  let r = await A.app.post("/api/barber", { action: "sendStampCode", id: off });
  check("stamps off → send refused", r.status === 400 && /apagada/.test(r.data?.error || ""), r.data);
  await A.owner.post("/api/admin", { action: "saveStamps", every: 3 });
  const noPhone = await walkIn(A, today, "06:30", "(Demo) Sin Fono", "");
  r = await A.app.post("/api/barber", { action: "sendStampCode", id: noPhone });
  check("booking without phone → send refused (márcala sin sello)", r.status === 400 && /sin sello/.test(r.data?.error || ""), r.data);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: noPhone, method: "efectivo" });
  check("no phone: Realizada still saves (never blocks the shop)", r.status === 200 && r.data.stampVerified === false && r.data.stampCheck === null, r.data);

  console.log("— send: WhatsApp (fake Graph) + the booker's /cita link, stored hashed");
  const b1 = await walkIn(A, today, "07:00", "(Demo) Sello Uno", P);
  const waBefore = waSent().length;
  r = await A.app.post("/api/barber", { action: "sendStampCode", id: b1 });
  check("barber sends a code: 200, masked phone, 10 min, 60 s resend, 5 attempts", r.status === 200 && r.data.phone === "+56 9 •••• 0001" && r.data.ttlSeconds === 600 && r.data.resendIn === 60 && r.data.attempts === 5, r.data);
  check("WhatsApp accepted it (Cloud API configured locally with the fake Graph)", r.data?.whatsapp === true && r.data.whatsappMode === "text", r.data);
  const token1 = await tokenOf(A, b1);
  const shown1 = await citaCode(token1);
  check("/cita shows the 4-digit code and its expiry", /^\d{4}$/.test(shown1?.code || "") && Date.parse(shown1.expiresAt) > Date.now() + 9 * 60_000, shown1);
  const msgs = waSent().slice(waBefore);
  check("one WhatsApp message to the booker's number with that code", msgs.length === 1 && msgs[0].body.to === "56973330001" && msgs[0].body.text?.body.includes(`*${shown1?.code}*`), msgs.map((m) => m.body));
  const [row] = await sql("select code_hash, code_box, attempts, channel, wa_status from bty_saas.bm_stamp_codes where booking_id = $1 order by id desc limit 1", [b1]);
  check("stored hashed (salt$hmac), never in clear", row && /^[\w-]+\$[\w-]{40,}$/.test(row.code_hash) && !row.code_hash.includes(shown1.code) && row.code_box && !row.code_box.includes(shown1.code), { hash: row?.code_hash?.length });
  check("channel whatsapp, status accepted", row?.channel === "whatsapp" && row.wa_status === "accepted:text", row);
  r = await A.app.post("/api/barber", { action: "sendStampCode", id: b1 });
  check("resend within 60 s refused (429 with retryIn)", r.status === 429 && r.data?.retryIn > 0 && r.data.retryIn <= 60, r.data);

  console.log("— isolation");
  r = await B.app.post("/api/barber", { action: "sendStampCode", id: b1 });
  check("another shop's barber cannot send a code", r.status === 404 || r.status === 400, r.data);
  r = await B.owner.post("/api/admin", { action: "sendStampCode", id: b1 });
  check("another shop's owner cannot send a code", r.status >= 400, r.data);
  r = await B.app.post("/api/barber", { action: "completeBooking", id: b1, method: "efectivo", stampCode: shown1.code });
  check("another shop cannot use the code", r.status === 400, r.data);
  check("…and that try did not burn an attempt", (await sql("select attempts from bty_saas.bm_stamp_codes where booking_id = $1 order by id desc limit 1", [b1]))[0].attempts === 0);

  console.log("— wrong code, then the right one");
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b1, method: "efectivo", stampCode: wrongOf(shown1.code) });
  let bk = await bookingOf(A, b1);
  check("wrong code refused: 'Te quedan 4 intentos', booking not done", r.status === 400 && /incorrecto.*4 intentos/.test(r.data?.error || "") && bk.status === "confirmada", r.data);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b1, method: "efectivo", stampCode: "12a4" });
  check("malformed code refused", r.status === 400 && /4 dígitos/.test(r.data?.error || ""), r.data);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b1, method: "efectivo", stampCode: shown1.code });
  bk = await bookingOf(A, b1);
  check("right code → Realizada + stamp verified", r.status === 200 && r.data.stampVerified === true && r.data.stampCheck === "codigo" && r.data.stamps?.count === 1 && bk.status === "realizada" && bk.stampOk === true && bk.stampCheck === "codigo", r.data);
  check("code gone from /cita and its readable copy wiped", !(await citaCode(token1)) && (await sql("select code_box, used_at from bty_saas.bm_stamp_codes where booking_id = $1 order by id desc limit 1", [b1]))[0].code_box === null);
  r = await A.app.post("/api/barber", { action: "sendStampCode", id: b1 });
  check("a verified visit needs no new code", r.status === 400 && /ya tiene su sello/.test(r.data?.error || ""), r.data);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b1, method: "transferencia", stampCode: shown1.code });
  check("single use: the same code again is refused", r.status === 400 && /ya se usó/.test(r.data?.error || ""), r.data);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b1, method: "transferencia" });
  bk = await bookingOf(A, b1);
  check("re-recording the payment keeps the verified stamp", r.status === 200 && bk.stampOk === true && bk.payMethod === "transferencia" && (await stampsOf(A, P)).stamps.count === 1, bk);

  console.log("— Marcar sin sello");
  const b2 = await walkIn(A, today, "08:00", "(Demo) Sello Uno", P);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b2, method: "efectivo" });
  bk = await bookingOf(A, b2);
  check("without a code: Realizada, no stamp (sin_sello)", r.status === 200 && r.data.stampVerified === false && bk.status === "realizada" && bk.stampOk === false && bk.stampCheck === "sin_sello", bk);
  check("stamps still 1 (the unverified visit does not count)", (await stampsOf(A, P)).stamps.count === 1);
  const cash = (await A.owner.post("/api/admin", { action: "cashReport", period: "dia" })).data;
  check("Caja still counts the visit without stamp", cash.totals.count >= 3, cash.totals);
  r = await A.app.post("/api/barber", { action: "sendStampCode", id: b2 });
  const late = r.status === 200 ? (await citaCode(await tokenOf(A, b2)))?.code : "";
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b2, method: "efectivo", stampCode: late });
  check("a Realizada without stamp can still be verified later (Editar pago)", r.status === 200 && r.data.stampVerified === true && (await stampsOf(A, P)).stamps.count === 2, r.data);

  console.log("— 5 attempts, expiry, resend replaces");
  const b3 = await walkIn(A, today, "09:00", "(Demo) Sello Tres", "+56973330003");
  let s3 = await sendAndRead(A, b3);
  for (let i = 0; i < 4; i++) await A.app.post("/api/barber", { action: "completeBooking", id: b3, method: "efectivo", stampCode: wrongOf(s3.code) });
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b3, method: "efectivo", stampCode: wrongOf(s3.code) });
  check("5th wrong attempt → no attempts left", r.status === 400 && /Se acabaron los intentos/.test(r.data?.error || ""), r.data);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b3, method: "efectivo", stampCode: s3.code });
  check("after 5 attempts even the right code is refused", r.status === 400 && /Demasiados intentos/.test(r.data?.error || "") && (await bookingOf(A, b3)).status === "confirmada", r.data);
  check("locked code no longer on /cita", !(await citaCode(await tokenOf(A, b3))));
  await ageCodes(b3);
  const old3 = s3.code;
  s3 = await sendAndRead(A, b3);
  check("resend after the cooldown → new code", s3.r.status === 200 && /^\d{4}$/.test(s3.code), s3.r.data);
  await ageCodes(b3);
  const s3b = await sendAndRead(A, b3);
  if (s3b.code !== s3.code) {
    r = await A.app.post("/api/barber", { action: "completeBooking", id: b3, method: "efectivo", stampCode: s3.code });
    check("a resend invalidates the previous code", r.status === 400 && /incorrecto|ya se usó|Envía uno nuevo/.test(r.data?.error || ""), r.data);
  } else check("a resend invalidates the previous code (same digits by chance: replaced row)", (await sql("select count(*)::int n from bty_saas.bm_stamp_codes where booking_id = $1 and replaced_at is not null", [b3]))[0].n >= 2);
  const replaced = await sql("select count(*)::int n from bty_saas.bm_stamp_codes where booking_id = $1 and replaced_at is null and used_at is null", [b3]);
  check("only one open code per booking", replaced[0].n === 1, replaced);
  await sql("update bty_saas.bm_stamp_codes set expires_at = now() - interval '1 second' where booking_id = $1 and replaced_at is null", [b3]);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b3, method: "efectivo", stampCode: s3b.code });
  check("expired code refused ('venció')", r.status === 400 && /venció/.test(r.data?.error || ""), r.data);
  check("expired code not on /cita", !(await citaCode(await tokenOf(A, b3))));
  await ageCodes(b3);
  r = await A.app.post("/api/barber", { action: "sendStampCode", id: b3 });
  await ageCodes(b3);
  r = await A.app.post("/api/barber", { action: "sendStampCode", id: b3 });
  check("5th send in the hour still allowed", r.status === 200, r.data);
  await ageCodes(b3);
  r = await A.app.post("/api/barber", { action: "sendStampCode", id: b3 });
  check("per-booking cap: 6th send in the hour refused", r.status === 429 && /varios códigos/.test(r.data?.error || ""), { status: r.status, data: r.data, old3 });

  console.log("— random codes");
  const codes = [];
  for (let i = 0; i < 4; i++) {
    const id = await walkIn(A, today, `${10 + i}:00`, `(Demo) Azar ${i}`, `+5697333010${i}`);
    codes.push((await sendAndRead(A, id)).code);
  }
  check("codes are 4 digits and not all the same", codes.every((c) => /^\d{4}$/.test(c)) && new Set(codes).size > 1, codes);

  console.log("— free cut needs the code too");
  const b4 = await walkIn(A, today, "15:00", "(Demo) Sello Uno", P);
  const prof = await stampsOf(A, P);
  check("client has 2 verified stamps of 3", prof.stamps.count === 2 && !prof.stamps.due, prof.stamps);
  let s4 = await sendAndRead(A, b4, A.owner);
  r = await A.owner.post("/api/admin", { action: "completeBooking", id: b4, method: "tarjeta", stampCode: s4.code });
  check("owner panel: same flow (send + code) → 3 of 3, free cut due", s4.r.status === 200 && r.status === 200 && r.data.stamps?.count === 3 && r.data.stamps.due === true, r.data);
  const b5 = await walkIn(A, today, "16:00", "(Demo) Sello Uno", P);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b5, method: "efectivo", freeReward: true });
  check("redeeming without the code is refused", r.status === 400 && /canjear el servicio gratis/.test(r.data?.error || ""), r.data);
  s4 = await sendAndRead(A, b5);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: b5, method: "efectivo", freeReward: true, stampCode: s4.code });
  bk = await bookingOf(A, b5);
  check("with the code: free cut redeemed, $0, card back to 0", r.status === 200 && bk.freeReward === true && bk.charged === 0 && r.data.stamps?.count === 0, r.data);

  console.log("— ficha: was each visit verified?");
  const visits = (await A.owner.post("/api/admin", { action: "clientProfile", phone: P })).data.visits;
  const byId = Object.fromEntries(visits.map((v) => [v.id, v.stampCheck]));
  check("owner's ficha shows codigo / sin_sello per visit", byId[b1] === "codigo" && byId[b2] === "codigo" && byId[b4] === "codigo" && visits.find((v) => v.id === off)?.stampCheck !== "codigo", byId);
  const b6 = await walkIn(A, today, "17:00", "(Demo) Sello Seis", "+56973330006");
  await A.app.post("/api/barber", { action: "completeBooking", id: b6, method: "efectivo" });
  check("visit marked sin sello shows as sin_sello", (await A.owner.post("/api/admin", { action: "clientProfile", phone: "+56973330006" })).data.visits[0].stampCheck === "sin_sello");
  r = await A.app.post("/api/barber", { action: "setBookingStatus", id: b1, status: "confirmada" });
  bk = await bookingOf(A, b1);
  check("Reactivar clears the stamp (a new Realizada needs a new code)", r.status === 200 && bk.stampOk === false && bk.stampCheck === null, bk);

  console.log("— agenda: Realizadas hidden only in the view, slot stays taken");
  const all = (await A.app.get("/api/barber")).data.bookings;
  check("Realizadas (with and without stamp) still come in the data", all.some((b) => b.id === b2 && b.status === "realizada") && all.some((b) => b.id === b6 && b.status === "realizada" && b.stampCheck === "sin_sello"), all.filter((b) => [b2, b6].includes(b.id)).map((b) => [b.id, b.status]));
  check("rows not deleted (DB)", (await sql("select count(*)::int n from bty_saas.bm_bookings where id = any($1) and status = 'realizada'", [[b2, b6, b4, b5]]))[0].n === 4);
  const tomorrow = chileDate(1);
  const bt = await walkIn(A, tomorrow, "11:00", "(Demo) Mañana", "+56973330007");
  await A.app.post("/api/barber", { action: "completeBooking", id: bt, method: "efectivo" });
  const av = (await new Client().get(`/api/availability?shop=${A.slug}&barber=${A.barber.id}&service=${A.service.id}&date=${tomorrow}`)).data;
  check("public availability: a Realizada's slot stays unavailable", av.slots?.find((s) => s.time === "11:00")?.available === false && av.slots.some((s) => s.available), av.slots?.find((s) => s.time === "11:00"));
  r = await A.app.post("/api/barber", { action: "manualBooking", barberId: A.barber.id, date: tomorrow, time: "11:00", serviceId: A.service.id, name: "(Demo) Encima", phone: "" });
  check("'Agendar aquí' over a hidden Realizada is refused", r.status === 400 && /cruza/.test(r.data?.error || ""), r.data);
  const html = String((await A.app.get("/profesional")).data);
  check("/profesional page renders", html.includes("<html"), html.slice(0, 80));

  await db.end();
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log("FAILED:\n - " + failures.join("\n - ")); process.exit(1); }
}

main().catch(async (error) => { console.error(error); await db.end().catch(() => undefined); process.exit(1); });
