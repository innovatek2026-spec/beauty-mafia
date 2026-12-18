// Multi-tenant isolation + smoke test, over HTTP, against a running app (local `next start` or a preview).
// It signs up two test shops (A and B), gives each a barber with a login, a booking and a block, then checks
// that A (owner and barber) can neither read nor change anything of B, and the reverse; that the public API
// refuses mixing one shop's barbers/services with another's; the booking → barber confirm flow; and finally
// deletes both test shops.
//
//   BASE=http://127.0.0.1:3100 node scripts/test/isolation-test.mjs
// Optional:
//   SUPER_EMAIL / SUPER_PASSWORD  owner login of the exempt demo shop → also tests /super and suspension
//   MAIL_OUTBOX / CRON_SECRET     (local only) emails written to a file instead of sent (codes for email
//                                 verification and password resets) and the cron secret → tests those flows
//   WA_SENT                       (local only) path of the mock Graph API log (scripts/whatsapp-test/mock_graph.py):
//                                 checks the platform sends NOTHING through the central bot (WA_BOT_ENABLED off)
import { readFileSync, existsSync } from "node:fs";

const BASE = (process.env.BASE || "http://127.0.0.1:3100").replace(/\/$/, "");
const RUN = Date.now().toString(36);
let passed = 0;
const failures = [];
function check(name, condition, info = "") {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.log(`  ✗ ${name}${info ? ` — ${typeof info === "string" ? info : JSON.stringify(info).slice(0, 300)}` : ""}`); }
}

/** Last 6-digit code emailed to `to` whose subject contains `word` (local MAIL_OUTBOX). */
function mailCode(to, word) {
  const file = process.env.MAIL_OUTBOX;
  if (!file || !existsSync(file)) return "";
  const mails = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.to.toLowerCase() === to.toLowerCase() && m.subject.includes(word));
  return mails.length ? (mails[mails.length - 1].subject.match(/\d{6}/) || [""])[0] : "";
}

class Client {
  constructor(name) { this.name = name; this.cookies = {}; this.bearer = ""; }
  cookieHeader() { return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; "); }
  async req(method, path, body, extra = {}) {
    const headers = { ...(body !== undefined && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...(this.cookieHeader() ? { Cookie: this.cookieHeader() } : {}), ...(this.bearer ? { Authorization: `Bearer ${this.bearer}` } : {}), ...extra };
    const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body), redirect: "manual" });
    for (const raw of res.headers.getSetCookie?.() ?? []) {
      const [pair] = raw.split(";");
      const [k, ...v] = pair.split("=");
      const value = v.join("=");
      if (!value || /max-age=0|expires=thu, 01 jan 1970/i.test(raw)) delete this.cookies[k.trim()]; else this.cookies[k.trim()] = value;
    }
    const type = res.headers.get("content-type") || "";
    const data = type.includes("json") ? await res.json().catch(() => null) : await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  get(path) { return this.req("GET", path); }
  post(path, body) { return this.req("POST", path, body); }
}

const day = (open) => ({ open, start: "10:00", end: "20:00", breaks: [] });
const allWeek = [day(true), day(true), day(true), day(true), day(true), day(true), day(true)];
function chileDate(offset) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  const d = new Date(`${parts.year}-${parts.month}-${parts.day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
// A tiny valid PNG (1x1) for upload tests.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function setupShop(tag) {
  const owner = new Client(`owner${tag}`);
  const email = `test-${RUN}-${tag.toLowerCase()}@example.com`;
  const base = { action: "signup", shopName: `Test ${tag} ${RUN}`, city: "Prueba", email, password: "clave-segura-123", accept: true };
  let bad = await owner.post("/api/admin/auth", base);
  check(`${tag}: sign-up without the shop's WhatsApp is refused`, bad.status === 400 && /WhatsApp/.test(bad.data?.error || ""), bad.data);
  bad = await owner.post("/api/admin/auth", { ...base, whatsapp: "+1 415 555 0100" });
  check(`${tag}: sign-up with a non-Chilean-mobile WhatsApp is refused`, bad.status === 400 && /celular chileno/.test(bad.data?.error || ""), bad.data);
  const shopPhone = tag === "A" ? "9 8765 4321" : "56 9 1111-2222";
  const signup = await owner.post("/api/admin/auth", { ...base, whatsapp: shopPhone });
  check(`${tag}: sign-up creates the shop`, signup.status === 200 && signup.data?.slug, signup.data);
  const slug = signup.data?.slug;
  if (process.env.MAIL_OUTBOX) {
    check(`${tag}: sign-up asks to verify the email (code sent)`, signup.data?.verify === true && signup.data?.verifySent === true, signup.data);
    const hidden = await new Client("anon").get(`/${slug}`);
    check(`${tag}: unverified shop page is not published yet`, hidden.status === 200 && String(hidden.data).includes("todavía no está publicada"), hidden.status);
    const pre = await owner.get("/api/admin");
    check(`${tag}: panel says email not verified`, pre.data?.settings?.emailVerified === false, pre.data?.settings?.emailVerified);
    const wrong = await owner.post("/api/admin", { action: "verifyEmail", code: "000000" === mailCode(email, "verificar") ? "111111" : "000000" });
    check(`${tag}: wrong verification code refused`, wrong.status === 401, wrong.data);
    const ok = await owner.post("/api/admin", { action: "verifyEmail", code: mailCode(email, "verificar") });
    check(`${tag}: emailed code verifies the email`, ok.status === 200 && ok.data?.verified === true, ok.data);
  }
  let admin = await owner.get("/api/admin");
  const shopWa = tag === "A" ? "+56987654321" : "+56911112222";
  check(`${tag}: shop WhatsApp saved normalized (${shopWa})`, admin.data?.settings?.whatsapp === shopWa, admin.data?.settings?.whatsapp);
  check(`${tag}: no central WhatsApp bot settings in the panel`, admin.data?.whatsapp === null, admin.data?.whatsapp);
  check(`${tag}: owner panel loads its own shop`, admin.status === 200 && admin.data.settings.slug === slug, admin.data);
  check(`${tag}: new shop is on a 3-day trial`, admin.data?.billing?.status === "trial" && admin.data.billing.trialDaysLeft >= 2 && admin.data.billing.trialDaysLeft <= 3, admin.data?.billing);
  check(`${tag}: new shop starts with its own default services`, admin.data?.services?.length === 7, admin.data?.services?.length); // "Salón de belleza" catalog (no businessType sent)
  // photo
  const form = new FormData();
  form.append("file", new Blob([PNG], { type: "image/png" }), "foto.png");
  const up = await owner.req("POST", "/api/admin/upload", form);
  check(`${tag}: owner uploads a photo`, up.status === 200 && up.data?.id, up.data);
  const barberEmail = `barber-${RUN}-${tag.toLowerCase()}@example.com`;
  const badBarber = await owner.post("/api/admin", { action: "saveBarber", name: `Profesional ${tag}`, schedule: allWeek, phone: "12345" });
  check(`${tag}: barber WhatsApp must be a Chilean mobile`, badBarber.status === 400 && /celular chileno/.test(badBarber.data?.error || ""), badBarber.data);
  const saveBarber = await owner.post("/api/admin", { action: "saveBarber", name: `Profesional ${tag}`, specialty: "Fades", bio: "Bio", photoId: up.data?.id, schedule: allWeek, email: barberEmail, password: "profesional-123", active: true, phone: "+56 9 4000 000" + (tag === "A" ? "1" : "2") });
  check(`${tag}: owner adds a barber with login`, saveBarber.status === 200, saveBarber.data);
  admin = await owner.get("/api/admin");
  const barber = admin.data.barbers[0];
  const service = admin.data.services[0];
  check(`${tag}: barber saved with own photo`, barber && barber.photoId === up.data?.id, barber);
  check(`${tag}: barber WhatsApp saved normalized`, barber?.phone === `+5694000000${tag === "A" ? "1" : "2"}`, barber?.phone);
  const block = await owner.post("/api/admin", { action: "addBlock", barberId: barber.id, startDate: chileDate(20), endDate: chileDate(20), reason: `vacaciones ${tag}` });
  check(`${tag}: owner adds a block`, block.status === 200, block.data);
  // public booking
  const date = chileDate(2);
  const avail = await owner.get(`/api/availability?shop=${slug}&barber=${barber.id}&service=${service.id}&date=${date}`);
  const slot = avail.data?.slots?.find((s) => s.available);
  check(`${tag}: availability for own barber/service`, avail.status === 200 && slot, avail.data);
  const booking = await new Client("client").post("/api/bookings", { shop: slug, barberId: barber.id, serviceId: service.id, date, time: slot?.time, name: `Cliente ${tag}`, phone: tag === "A" ? "+56922222222" : "+56933333333" });
  check(`${tag}: client books on the shop's page`, booking.status === 200 && booking.data?.code, booking.data);
  admin = await owner.get("/api/admin");
  const myBooking = admin.data.bookings.find((b) => b.id === booking.data?.id);
  check(`${tag}: owner sees the booking, pending barber confirmation`, myBooking && !myBooking.barberConfirmed, myBooking);
  const blocks = admin.data.blocks.filter((b) => b.barberId === barber.id);
  // barber login
  const barberClient = new Client(`barber${tag}`);
  const login = await barberClient.post("/api/barber/auth", { email: barberEmail, password: "profesional-123", app: true });
  check(`${tag}: barber logs in (app mode returns a token)`, login.status === 200 && typeof login.data?.token === "string", login.data);
  const appClient = new Client(`app${tag}`);
  appClient.bearer = login.data?.token || "";
  return { tag, owner, slug, email, barber, service, booking: booking.data, block: blocks[0], barberClient, appClient, photoId: up.data?.id, date };
}

async function main() {
  console.log(`Testing ${BASE} (run ${RUN})`);
  const anon = new Client("anon");
  const health = await anon.get("/api/health");
  check("health: platform schema ready", health.status === 200 && health.data?.ok && health.data.schema === "bty_saas", health.data);
  const landing = await anon.get("/");
  check("landing page with 'Prueba 3 días gratis'", landing.status === 200 && String(landing.data).includes("Prueba 3 días gratis"));
  const html = String(landing.data).replace(/<!-- -->/g, "");
  check("landing: 'Ver demo en vivo' → /beauty-mafia-demo", html.includes("Ver demo en vivo") && html.includes('href="/beauty-mafia-demo"'));
  check("landing: the six business types", ["Salón de belleza", "Nail Studio", "Beauty Studio", "Centro de estética", "Brow Studio", "Lash &amp; Brow Studio"].every((t) => html.includes(t)));
  check("landing: FAQ section and 'IVA incluido'", html.includes("PREGUNTAS FRECUENTES") && html.includes("Precios finales, IVA incluido"));
  // Prices from Cristian (2026-12-16): Individual 19.990 / 99.990 / 179.990, Salón 39.990 / 149.990 / 269.990.
  check("landing: both plan tiers with their prices", ["$19.990", "$99.990", "$179.990", "$39.990", "$149.990", "$269.990"].every((p) => html.includes(p)) && html.includes("Profesionales ilimitadas") && html.includes("1 profesional"));
  check("landing: savings vs. the same tier's monthly (Individual $19.950 / $59.890, Salón $89.950 / $209.890) and 'Más conveniente'",
    html.includes("Más conveniente") && ["Ahorras $19.950 (17%)", "Ahorras $59.890 (25%)", "Ahorras $89.950 (37%)", "Ahorras $209.890 (44%)"].every((t) => html.includes(t)), ["$19.950", "$59.890", "$89.950", "$209.890"].map((t) => html.includes(t)));
  check("landing: WhatsApp contact buttons (wa.me/56940715343 with text)", html.includes("https://wa.me/56940715343?text=Hola%2C%20quiero%20saber"));
  const video = await fetch(`${BASE}/clips/manicura.jpg`, { method: "HEAD" });
  check("landing business poster served", video.status === 200);
  const demo = await anon.get("/beauty-mafia-demo");
  check("demo shop page (/beauty-mafia-demo) renders", demo.status === 200 && String(demo.data).includes("Agendar cita"), demo.status);
  const legacy = await anon.get("/reservar?tel=%2B56912345678&nombre=Ana");
  check("old /reservar redirects to /beauty-mafia-demo/reservar keeping the query", [307, 308].includes(legacy.status) && (legacy.headers.get("location") || "").includes("/beauty-mafia-demo/reservar?tel=%2B56912345678&nombre=Ana"), legacy.headers.get("location"));
  const demoBook = await anon.get("/beauty-mafia-demo/reservar");
  check("demo booking page renders", demoBook.status === 200);
  check("unknown shop slug → 404", (await anon.get(`/no-existe-${RUN}`)).status === 404);

  const A = await setupShop("A");
  const B = await setupShop("B");
  console.log("— business type at sign-up (Beauty Mafia)");
  {
    const c = new Client();
    const em = `biz-${RUN}@example.com`;
    const bad = await c.post("/api/admin/auth", { action: "signup", shopName: `Biz bad ${RUN}`, city: "Prueba", email: em, password: "clave-segura-123", accept: true, whatsapp: "+56987654321", businessType: "barberia" });
    check("unknown business type refused", bad.status === 400, bad.data);
    const okr = await c.post("/api/admin/auth", { action: "signup", shopName: `Lash ${RUN}`, city: "Prueba", email: em, password: "clave-segura-123", accept: true, whatsapp: "+56987654321", businessType: "lash_brow" });
    check("lash & brow studio created", okr.status === 200 && okr.data?.slug, okr.data);
    const ad = await c.get("/api/admin");
    const names = (ad.data?.services ?? []).map((x) => x.name);
    check("lash & brow catalog seeded (7, with volumen ruso)", names.length === 7 && names.includes("Extensión volumen ruso"), names);
    check("business type stored", ad.data?.settings?.businessType === "lash_brow", ad.data?.settings?.businessType);
    check("lash & brow tagline", ad.data?.settings?.tagline === "Pestañas y cejas de impacto", ad.data?.settings?.tagline);
  }
  check("A and B got different slugs", A.slug && B.slug && A.slug !== B.slug);

  console.log("— owner isolation");
  for (const [me, other] of [[A, B], [B, A]]) {
    const t = `${me.tag}→${other.tag}`;
    const mine = await me.owner.get("/api/admin");
    check(`${t}: owner panel lists no barber of the other shop`, !mine.data.barbers.some((b) => b.id === other.barber.id));
    check(`${t}: owner panel lists no service of the other shop`, !mine.data.services.some((s) => s.id === other.service.id));
    check(`${t}: owner panel lists no booking of the other shop`, !mine.data.bookings.some((b) => b.id === other.booking.id));
    check(`${t}: owner panel lists no block of the other shop`, !mine.data.blocks.some((b) => b.id === other.block?.id));
    let r = await me.owner.post("/api/admin", { action: "saveBarber", id: other.barber.id, name: "Hackeado", schedule: allWeek });
    check(`${t}: cannot edit the other shop's barber`, r.status === 400, r.data);
    r = await me.owner.post("/api/admin", { action: "saveService", id: other.service.id, name: "Hackeado", price: 1, duration: 30 });
    check(`${t}: cannot edit the other shop's service`, r.status === 400, r.data);
    await me.owner.post("/api/admin", { action: "deleteService", id: other.service.id });
    await me.owner.post("/api/admin", { action: "deleteBarber", id: other.barber.id, force: true });
    await me.owner.post("/api/admin", { action: "deleteBlock", id: other.block?.id });
    await me.owner.post("/api/admin", { action: "move", kind: "barber", id: other.barber.id, delta: 1 });
    r = await me.owner.post("/api/admin", { action: "setBookingStatus", id: other.booking.id, status: "cancelada" });
    check(`${t}: cannot cancel the other shop's booking`, r.status === 400, r.data);
    r = await me.owner.post("/api/admin", { action: "confirmBooking", id: other.booking.id });
    check(`${t}: cannot confirm the other shop's booking`, r.status === 400, r.data);
    await me.owner.post("/api/admin", { action: "deleteBooking", id: other.booking.id });
    r = await me.owner.post("/api/admin", { action: "addBlock", barberId: other.barber.id, startDate: chileDate(5), reason: "x" });
    check(`${t}: cannot block the other shop's barber`, r.status === 400, r.data);
    r = await me.owner.post("/api/admin", { action: "saveBarber", name: "Con foto ajena", photoId: other.photoId, schedule: allWeek });
    const after = await me.owner.get("/api/admin");
    const created = after.data.barbers.find((b) => b.name === "Con foto ajena");
    check(`${t}: cannot use the other shop's photo`, created && created.photoId === null, created);
    if (created) await me.owner.post("/api/admin", { action: "deleteBarber", id: created.id, force: true });
    const theirs = await other.owner.get("/api/admin");
    check(`${t}: other shop's barber untouched`, theirs.data.barbers.some((b) => b.id === other.barber.id && b.name === `Profesional ${other.tag}`), theirs.data.barbers);
    check(`${t}: other shop's service untouched`, theirs.data.services.some((s) => s.id === other.service.id && s.name !== "Hackeado"));
    check(`${t}: other shop's booking untouched`, theirs.data.bookings.some((b) => b.id === other.booking.id && b.status === "confirmada" && !b.barberConfirmed));
    check(`${t}: other shop's block untouched`, theirs.data.blocks.some((b) => b.id === other.block?.id));
    r = await me.owner.post("/api/admin", { action: "saveSettings", shopName: "Nombre Robado", whatsapp: "+56987654321", ownerEmail: other.email, slotStep: 30, bookingDays: 30 });
    check(`${t}: cannot take the other owner's email`, r.status === 400, r.data);
    r = await me.owner.get("/api/super");
    check(`${t}: shop owner has no access to /api/super`, r.status === 403, r.status);
  }

  console.log("— public API isolation");
  {
    let r = await anon.get(`/api/availability?shop=${A.slug}&barber=${B.barber.id}&service=${A.service.id}&date=${A.date}`);
    check("availability: shop A + barber of B → 404", r.status === 404, r.data);
    r = await anon.get(`/api/availability?shop=${A.slug}&barber=${A.barber.id}&service=${B.service.id}&date=${A.date}`);
    check("availability: shop A + service of B → 404", r.status === 404, r.data);
    r = await anon.post("/api/bookings", { shop: A.slug, barberId: B.barber.id, serviceId: B.service.id, date: A.date, time: "12:00", name: "Mezcla", phone: "+56944444444" });
    check("booking: shop A with B's barber → 404", r.status === 404, r.data);
    r = await anon.post("/api/bookings", { shop: A.slug, barberId: A.barber.id, serviceId: B.service.id, date: A.date, time: "12:00", name: "Mezcla", phone: "+56944444444" });
    check("booking: shop A with B's service → 404", r.status === 404, r.data);
    r = await anon.post("/api/bookings", { barberId: A.barber.id, serviceId: A.service.id, date: A.date, time: "12:00", name: "Sin tienda", phone: "+56944444444" });
    check("booking without a shop → 404", r.status === 404, r.data);
    const pageA = await anon.get(`/${A.slug}`);
    check("shop A page shows A's barber, not B's", pageA.status === 200 && String(pageA.data).includes(`PROFESIONAL`) && !String(pageA.data).includes(`Test B ${RUN}`));
    const card = await fetch(`${BASE}/api/card/${A.booking.code}.png`);
    check("booking card PNG renders", card.status === 200 && (card.headers.get("content-type") || "").includes("image/png"), card.status);
  }

  console.log("— barber isolation (cookie and app token)");
  for (const [me, other] of [[A, B], [B, A]]) {
    for (const client of [me.barberClient, me.appClient]) {
      const t = `${me.tag}→${other.tag} (${client === me.appClient ? "Bearer" : "cookie"})`;
      const mine = await client.get("/api/barber");
      check(`${t}: barber app loads own data`, mine.status === 200 && mine.data.barber.id === me.barber.id && mine.data.shopSlug === me.slug, mine.data);
      check(`${t}: barber sees only own bookings`, mine.data.bookings.every((b) => b.barberId === me.barber.id) && !mine.data.bookings.some((b) => b.id === other.booking.id));
      let r = await client.post("/api/barber", { action: "confirmBooking", id: other.booking.id });
      check(`${t}: cannot confirm the other shop's booking`, r.status === 400, r.data);
      r = await client.post("/api/barber", { action: "setBookingStatus", id: other.booking.id, status: "cancelada" });
      check(`${t}: cannot cancel the other shop's booking`, r.status === 400, r.data);
      await client.post("/api/barber", { action: "deleteBlock", id: other.block?.id });
      r = await client.post("/api/barber", { action: "saveProfile", name: `Profesional ${me.tag}`, specialty: "Fades", bio: "Bio", photoId: other.photoId });
      const again = await client.get("/api/barber");
      check(`${t}: cannot take the other shop's photo`, again.data.barber.photoId === me.photoId, again.data.barber);
      const poll = await client.get("/api/barber/poll?after=1");
      check(`${t}: poll returns only own bookings`, poll.status === 200 && poll.data.bookings.every((b) => b.id !== other.booking.id), poll.data);
    }
    const theirs = await other.owner.get("/api/admin");
    check(`${me.tag}→${other.tag}: other shop's block still there after barber attempts`, theirs.data.blocks.some((b) => b.id === other.block?.id));
  }
  {
    const r = await new Client("forged").req("GET", "/api/barber", undefined, { Authorization: "Bearer abc.def" });
    check("forged barber token → 401", r.status === 401);
  }

  console.log("— barber profile, schedule and confirm flow");
  {
    let r = await A.appClient.post("/api/barber", { action: "saveProfile", name: "Profesional A Editado", specialty: "Navaja", bio: "Nueva bio", photoId: A.photoId });
    check("barber edits own name/specialty/info", r.status === 200, r.data);
    const sched = allWeek.map((d, i) => (i === 1 ? { open: true, start: "11:00", end: "19:00", breaks: [{ start: "14:00", end: "15:00" }] } : d));
    r = await A.appClient.post("/api/barber", { action: "saveSchedule", schedule: sched });
    const me = await A.appClient.get("/api/barber");
    check("barber edits own schedule (hours, days, breaks)", r.status === 200 && me.data.barber.schedule[1].start === "11:00" && me.data.barber.schedule[1].breaks.length === 1, me.data.barber.schedule[1]);
    check("barber's new name shows to the owner", (await A.owner.get("/api/admin")).data.barbers.some((b) => b.name === "Profesional A Editado"));
    r = await A.appClient.post("/api/barber", { action: "addBlock", startDate: chileDate(30), reason: "día libre" });
    check("barber adds own day off", r.status === 200, r.data);
    // The barber's own WhatsApp, edited in his app (the owner set it first).
    r = await A.appClient.post("/api/barber", { action: "saveProfile", name: "Profesional A Editado", specialty: "Navaja", bio: "Nueva bio", photoId: A.photoId, phone: "9 7777 6666" });
    check("barber edits own WhatsApp (normalized +569…)", r.status === 200 && (await A.appClient.get("/api/barber")).data.barber.phone === "+56977776666", r.data);
    r = await A.appClient.post("/api/barber", { action: "saveProfile", name: "Profesional A Editado", phone: "abc" });
    check("barber's invalid WhatsApp is refused", r.status === 400, r.data);
    r = await A.appClient.post("/api/barber", { action: "saveProfile", name: "Profesional A Editado", specialty: "Navaja", bio: "Nueva bio", photoId: A.photoId });
    check("older app without the phone field keeps the saved WhatsApp", r.status === 200 && (await A.appClient.get("/api/barber")).data.barber.phone === "+56977776666", r.data);
    check("owner sees the barber's WhatsApp", (await A.owner.get("/api/admin")).data.barbers.some((b) => b.phone === "+56977776666"));
    // The shop's page: WhatsApp buttons use the shop's own number.
    const page = await anon.get(`/${A.slug}`);
    check("shop page WhatsApp buttons open the shop's number (wa.me/56987654321)", page.status === 200 && String(page.data).includes("https://wa.me/56987654321?text="), page.status);
    check("shop page never shows the barber's private number", !String(page.data).includes("56977776666"));
    const sentBefore = process.env.WA_SENT && existsSync(process.env.WA_SENT) ? readFileSync(process.env.WA_SENT, "utf8").split("\n").filter(Boolean).length : 0;
    r = await A.appClient.post("/api/barber", { action: "confirmBooking", id: A.booking.id });
    check("barber confirms own booking", r.status === 200 && r.data.ok, r.data);
    check("confirm returns the 'Listo… ✅ Confirmado' text", typeof r.data?.message === "string" && r.data.message.startsWith("Listo *Cliente*") && r.data.message.includes("✅ *Confirmado*"), r.data?.message);
    check("no central bot: nothing sent by the platform (reason own_whatsapp)", r.data?.sent === false && r.data.reason === "own_whatsapp", r.data);
    const link = String(r.data?.waLink || "");
    const linkText = link.includes("?text=") ? decodeURIComponent(link.split("?text=")[1]) : "";
    check("confirm link = wa.me/<client 56922222222>?text=<confirmation + card link>", link.startsWith("https://wa.me/56922222222?text=") && linkText.startsWith(r.data.message) && linkText.endsWith(`/api/card/${A.booking.code}.png`), link.slice(0, 120));
    if (process.env.WA_SENT) {
      await new Promise((res) => setTimeout(res, 400));
      const after = existsSync(process.env.WA_SENT) ? readFileSync(process.env.WA_SENT, "utf8").split("\n").filter(Boolean).length : 0;
      check("WhatsApp Cloud API never called (booking + confirm)", after === sentBefore && after === 0, { before: sentBefore, after });
    }
    const admin = await A.owner.get("/api/admin");
    const bk = admin.data.bookings.find((b) => b.id === A.booking.id);
    check("owner sees the booking as confirmed by the barber", bk?.barberConfirmed === true && bk.confirmChannel === "app", bk);
    r = await B.owner.post("/api/admin", { action: "confirmBooking", id: B.booking.id });
    check("owner can also confirm a booking of their shop (wa.me link to the client)", r.status === 200 && r.data.ok && String(r.data.waLink).startsWith("https://wa.me/56933333333?text="), r.data);
    r = await anon.post("/api/whatsapp", { entry: [] });
    check("central bot webhook is off (404)", r.status === 404, r.status);
  }

  await toolsAndSecurity(A, B, anon);

  console.log("— billing");
  {
    // MP_TEST_PAYER: a real Mercado Pago Chile account email (the pending checkout is cancelled when the test shop is deleted).
    const payer = process.env.MP_TEST_PAYER || "comprador@example.com";
    const r = await A.owner.post("/api/admin", { action: "checkout", plan: "mensual", payerEmail: payer });
    check("checkout answers (Mercado Pago link; 'pagos no configurados' when MP is off; 'correo rechazado' for a fake payer)",
      (r.status === 200 && /^https:\/\/(www\.)?mercadopago\./.test(r.data?.url || "")) || r.status === 503 || (!process.env.MP_TEST_PAYER && r.status === 400 && /rechazó ese correo/.test(r.data?.error || "")), r.data);
    if (r.status === 200) {
      const billing = (await A.owner.get("/api/admin")).data.billing;
      check("pending Mercado Pago subscription recorded for shop A", billing.mp?.status === "pending" && billing.mp.plan === "mensual", billing.mp);
    }
    if (r.status === 200) console.log(`    MP checkout created: ${r.data.url.split("?")[0]}…`);
    if (r.status === 200 && process.env.MP_MOCK) {
      // PLATFORM_MP=1 run: the subscription sent to the fake Mercado Pago (Salón Mensual).
      const sent = await (await fetch(`${process.env.MP_MOCK}/_last_preapproval`)).json();
      check("MP subscription: Beauty reference, Salón Mensual $39.990 CLP monthly, back to /admin?pago=mp",
        /^bty-shop-\d+-mensual-\d+$/.test(sent?.external_reference || "") && sent.auto_recurring?.transaction_amount === 39990 && sent.auto_recurring?.currency_id === "CLP"
          && sent.auto_recurring?.frequency === 1 && sent.auto_recurring?.frequency_type === "months" && /\/admin\?pago=mp$/.test(sent.back_url || "") && /^Beauty Mafia Salón Mensual · /.test(sent.reason || "") && sent.status === "pending", sent);
      const ind = await A.owner.post("/api/admin", { action: "checkout", plan: "individual_anual", payerEmail: payer });
      const sent2 = await (await fetch(`${process.env.MP_MOCK}/_last_preapproval`)).json();
      check("MP subscription: Individual Anual $179.990 every 12 months (or refused when shop A has >1 active professional)",
        (ind.status === 200 && sent2.auto_recurring?.transaction_amount === 179990 && sent2.auto_recurring?.frequency === 12) || ind.status === 409, { status: ind.status, sent2 });
      const sync = await A.owner.post("/api/admin", { action: "syncBilling" });
      check("MP sync of the pending subscription answers 200 (ref matches the shop)", sync.status === 200, sync.data);
    }
    const bad = await A.owner.post("/api/admin", { action: "checkout", plan: "gratis", payerEmail: "comprador@example.com" });
    check("checkout refuses an unknown plan", bad.status === 400 || bad.status === 503, bad.data);
  }
  if (process.env.SUPER_EMAIL && process.env.SUPER_PASSWORD) {
    const sup = new Client("super");
    const login = await sup.post("/api/admin/auth", { action: "password", email: process.env.SUPER_EMAIL, password: process.env.SUPER_PASSWORD });
    check("super-admin logs in", login.status === 200, login.data);
    let r = await sup.get("/api/super");
    check("super-admin sees every shop", r.status === 200 && r.data.shops.some((s) => s.slug === A.slug) && r.data.shops.some((s) => s.slug === B.slug), r.status);
    const shopA = r.data?.shops?.find((s) => s.slug === A.slug);
    r = await sup.post("/api/super", { action: "setStatus", shopId: shopA?.id, status: "suspended" });
    check("super-admin suspends shop A", r.status === 200, r.data);
    const page = await anon.get(`/${A.slug}`);
    check("suspended shop page says it is not taking bookings", page.status === 200 && String(page.data).includes("no está recibiendo reservas"));
    const book = await anon.post("/api/bookings", { shop: A.slug, barberId: A.barber.id, serviceId: A.service.id, date: A.date, time: "13:00", name: "Suspendido", phone: "+56955555555" });
    check("suspended shop refuses bookings (403)", book.status === 403, book.data);
    const barberDenied = await A.appClient.post("/api/barber", { action: "saveSchedule", schedule: allWeek });
    check("suspended shop: barber app changes blocked (403)", barberDenied.status === 403, barberDenied.data);
    check("shop B still takes bookings", (await anon.get(`/api/availability?shop=${B.slug}&barber=${B.barber.id}&service=${B.service.id}&date=${B.date}`)).status === 200);
    r = await sup.post("/api/super", { action: "markPaid", shopId: shopA?.id, plan: "mensual" });
    const afterPaid = await A.owner.get("/api/admin");
    check("transfer marked in /super → shop A active, paid ~1 month", r.status === 200 && afterPaid.data.billing.status === "active" && afterPaid.data.billing.paidUntil, afterPaid.data.billing);
    const totals = await sup.get("/api/super");
    check("/super totals: this month and all-time include the transfer", totals.status === 200 && totals.data.receivedMonth >= 29990 && totals.data.receivedAllTime >= totals.data.receivedMonth && totals.data.paymentsCount >= 1, { m: totals.data.receivedMonth, all: totals.data.receivedAllTime, n: totals.data.paymentsCount });
    r = await sup.post("/api/super", { action: "extendTrial", shopId: shopA?.id, days: 3 });
    check("super-admin extends a trial", r.status === 200, r.data);
  } else {
    console.log("  (super-admin checks skipped: SUPER_EMAIL/SUPER_PASSWORD not set)");
  }

  console.log("— cleanup");
  for (const shop of [A, B]) {
    const r = await shop.owner.post("/api/admin", { action: "deleteShop", confirm: shop.slug });
    check(`${shop.tag}: owner deletes the test shop`, r.status === 200, r.data);
    check(`${shop.tag}: deleted shop page is gone (404)`, (await anon.get(`/${shop.slug}`)).status === 404);
    check(`${shop.tag}: deleted barber can no longer use the app`, (await shop.appClient.get("/api/barber")).status === 401);
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log("Failed:\n - " + failures.join("\n - ")); process.exit(1); }
}

// ——— Agenda tools (walk-ins, blocks, move, reminders, client card, earnings) and security (lockout, resets) ———
async function toolsAndSecurity(A, B, anon) {
  console.log("— agenda tools");
  const bar = (r) => r.data?.bookings ?? [];
  let me = await A.appClient.get("/api/barber");
  check("barber app gets the shop's services (for walk-ins)", Array.isArray(me.data?.services) && me.data.services.some((s) => s.id === A.service.id), me.data?.services);
  const d3 = chileDate(3);
  let r = await A.appClient.post("/api/barber", { action: "manualBooking", date: d3, time: "11:00", serviceId: A.service.id, name: "Walk In Sin Fono", phone: "" });
  check("barber adds a walk-in by hand (no phone)", r.status === 200 && r.data?.id, r.data);
  const walkId = r.data?.id;
  me = await A.appClient.get("/api/barber");
  const walk = bar(me).find((b) => b.id === walkId);
  check("walk-in shows in the agenda as manual and already confirmed", walk && walk.source === "manual" && walk.barberConfirmed === true && walk.phone === "", walk);
  r = await A.appClient.post("/api/barber", { action: "manualBooking", date: d3, time: "11:15", serviceId: A.service.id, name: "Choque", phone: "" });
  check("manual booking over another booking is refused", r.status === 400 && /cruza/.test(r.data?.error || ""), r.data);
  r = await A.appClient.post("/api/barber", { action: "addBlock", startDate: d3, endDate: d3, startTime: "15:00", endTime: "16:00", reason: "Almuerzo" });
  check("barber blocks a slot (lunch)", r.status === 200, r.data);
  r = await A.appClient.post("/api/barber", { action: "manualBooking", date: d3, time: "15:30", serviceId: A.service.id, name: "En almuerzo", phone: "" });
  check("manual booking inside a block is refused", r.status === 400 && /bloqueado/.test(r.data?.error || ""), r.data);
  r = await A.appClient.post("/api/barber", { action: "manualBooking", date: chileDate(20), time: "12:00", serviceId: A.service.id, name: "En vacaciones", phone: "" });
  check("manual booking on a blocked day is refused", r.status === 400 && /bloqueado/.test(r.data?.error || ""), r.data);
  r = await A.appClient.post("/api/barber", { action: "manualBooking", date: d3, time: "12:00", serviceId: A.service.id, name: "Mal fono", phone: "123" });
  check("manual booking with a bad phone is refused", r.status === 400, r.data);
  r = await A.owner.post("/api/admin", { action: "manualBooking", barberId: B.barber.id, date: d3, time: "12:00", serviceId: A.service.id, name: "Ajeno", phone: "" });
  check("owner cannot add a booking to another shop's barber", r.status === 400, r.data);
  r = await A.owner.post("/api/admin", { action: "manualBooking", barberId: A.barber.id, date: d3, time: "12:00", serviceId: B.service.id, name: "Servicio ajeno", phone: "" });
  check("owner cannot use another shop's service", r.status === 400, r.data);
  r = await A.owner.post("/api/admin", { action: "manualBooking", barberId: A.barber.id, date: d3, time: "17:00", serviceId: A.service.id, duration: 45, name: "Por columna", phone: "+56 9 5555 4444" });
  check("owner adds a booking by hand in a barber's column (custom duration)", r.status === 200, r.data);
  let slots = await A.appClient.post("/api/barber", { action: "slots", date: d3, duration: 30 });
  check("slots skip bookings and blocks", slots.status === 200 && !slots.data.times.includes("11:00") && !slots.data.times.includes("15:00") && !slots.data.times.includes("15:30") && slots.data.times.includes("12:00"), slots.data);
  r = await B.owner.post("/api/admin", { action: "slots", barberId: A.barber.id, date: d3, duration: 30 });
  check("owner cannot read another shop's barber slots", r.status === 400, r.data);

  console.log("— move booking");
  const d4 = chileDate(4);
  slots = await A.appClient.post("/api/barber", { action: "slots", date: d4, duration: A.service.duration, ignoreId: A.booking.id });
  const newTime = slots.data?.times?.[2];
  r = await A.appClient.post("/api/barber", { action: "moveBooking", id: A.booking.id, date: d4, time: newTime });
  check("barber moves a booking to a free slot", r.status === 200 && r.data?.booking?.date === d4 && r.data.booking.time === newTime, r.data);
  r = await A.appClient.post("/api/barber", { action: "moveBooking", id: A.booking.id, date: d3, time: "11:00" });
  check("moving onto another booking is refused", r.status === 400, r.data);
  r = await A.appClient.post("/api/barber", { action: "moveBooking", id: A.booking.id, date: d3, time: "15:00" });
  check("moving into a block is refused", r.status === 400, r.data);
  r = await B.appClient.post("/api/barber", { action: "moveBooking", id: A.booking.id, date: d4, time: "12:00" });
  check("another shop's barber cannot move it", r.status === 400, r.data);
  r = await B.owner.post("/api/admin", { action: "moveBooking", id: A.booking.id, date: d4, time: "12:00" });
  check("another shop's owner cannot move it", r.status === 400, r.data);
  const cardAfterMove = await fetch(`${BASE}/api/card/${A.booking.code}.png`);
  check("card still renders after the move", cardAfterMove.status === 200);

  console.log("— reminders");
  const tomorrow = chileDate(1);
  r = await A.appClient.post("/api/barber", { action: "manualBooking", date: tomorrow, time: "18:00", serviceId: A.service.id, name: "Mañana Cliente", phone: "+56966666666" });
  const tmId = r.data?.id;
  check("booking for tomorrow (to remind)", r.status === 200, r.data);
  r = await anon.get("/api/reminders/cron");
  check("reminders cron refuses calls without the secret", r.status === 401, r.status);
  if (process.env.CRON_SECRET) {
    r = await anon.req("GET", "/api/reminders/cron", undefined, { Authorization: `Bearer ${process.env.CRON_SECRET}` });
    check("reminders cron finds barbers with bookings tomorrow", r.status === 200 && r.data?.ok && r.data.barbers >= 1, r.data);
    r = await anon.req("GET", "/api/reminders/cron", undefined, { Authorization: `Bearer ${process.env.CRON_SECRET}` });
    check("reminders cron nudges each barber once per day", r.status === 200 && r.data?.barbers === 0, r.data);
  }
  r = await B.owner.post("/api/admin", { action: "markReminded", id: tmId });
  check("another shop cannot mark the reminder", r.status === 400, r.data);
  r = await A.appClient.post("/api/barber", { action: "markReminded", id: tmId });
  me = await A.appClient.get("/api/barber");
  check("barber marks the reminder as sent", r.status === 200 && bar(me).find((b) => b.id === tmId)?.reminded === true, r.data);
  r = await A.appClient.post("/api/barber", { action: "moveBooking", id: tmId, date: d4, time: slots.data?.times?.[6] });
  me = await A.appClient.get("/api/barber");
  check("moving a booking clears its reminder", r.status === 200 && bar(me).find((b) => b.id === tmId)?.reminded === false, r.data);

  console.log("— client card");
  r = await A.appClient.post("/api/barber", { action: "clientProfile", phone: "+56922222222" });
  check("client card: visits by phone within the shop", r.status === 200 && r.data.visits.some((v) => v.id === A.booking.id), r.data);
  r = await A.appClient.post("/api/barber", { action: "saveClientNote", phone: "+56922222222", note: "Degradado bajo con el 1" });
  check("barber saves a private note", r.status === 200, r.data);
  r = await A.owner.post("/api/admin", { action: "clientProfile", phone: "9 2222 2222" });
  check("owner sees the same note (phone in any format)", r.status === 200 && r.data.note === "Degradado bajo con el 1", r.data?.note);
  r = await B.appClient.post("/api/barber", { action: "clientProfile", phone: "+56922222222" });
  check("another shop sees no visits and no note of that client", r.status === 200 && r.data.visits.length === 0 && r.data.note === "", r.data);
  r = await B.owner.post("/api/admin", { action: "saveClientNote", phone: "+56922222222", note: "hack" });
  check("another shop cannot write a note about a client it never had", r.status === 400, r.data);
  r = await A.appClient.post("/api/barber", { action: "clientProfile", name: "walk in  sin fono" });
  check("walk-in without phone found by name", r.status === 200 && r.data.visits.some((v) => v.id === walkId), r.data);

  console.log("— earnings");
  r = await A.appClient.post("/api/barber", { action: "manualBooking", date: chileDate(0), time: "06:00", serviceId: A.service.id, name: "Temprano", phone: "" });
  const doneId = r.data?.id;
  await A.appClient.post("/api/barber", { action: "setBookingStatus", id: doneId, status: "realizada" });
  r = await A.appClient.post("/api/barber", { action: "earnings" });
  check("Mis ganancias: today counts the booking marked Realizada", r.status === 200 && r.data.day.total === A.service.price && r.data.day.count === 1 && r.data.month.total >= A.service.price, r.data);
  check("Mis ganancias: top services", r.data?.topServices?.[0]?.count >= 1, r.data?.topServices);
  r = await A.owner.post("/api/admin", { action: "earnings" });
  check("owner earnings per barber + total", r.status === 200 && r.data.perBarber.some((p) => p.barberId === A.barber.id && p.day.total === A.service.price) && r.data.day.total === A.service.price, r.data);
  r = await B.owner.post("/api/admin", { action: "earnings" });
  check("another shop's earnings do not include it", r.status === 200 && r.data.day.total === 0, r.data?.day);

  console.log("— security: password resets and lockout");
  if (process.env.MAIL_OUTBOX) {
    const fresh = new Client("reset");
    r = await fresh.post("/api/admin/auth", { action: "forgot", email: A.email });
    check("owner: '¿Olvidaste tu contraseña?' sends a code", r.status === 200 && r.data?.sent, r.data);
    r = await fresh.post("/api/admin/auth", { action: "forgot", email: `nadie-${RUN}@example.com` });
    check("owner: unknown email gets the same answer", r.status === 200 && r.data?.sent, r.data);
    const code = mailCode(A.email, "contraseña");
    r = await fresh.post("/api/admin/auth", { action: "reset", email: A.email, code: code === "000000" ? "111111" : "000000", password: "nueva-clave-456" });
    check("owner: wrong reset code refused", r.status === 401, r.data);
    r = await fresh.post("/api/admin/auth", { action: "reset", email: A.email, code, password: "corta" });
    check("owner: short new password refused", r.status === 400, r.data);
    r = await fresh.post("/api/admin/auth", { action: "reset", email: A.email, code, password: "nueva-clave-456" });
    check("owner: reset with the emailed code sets the password and signs in", r.status === 200 && (await fresh.get("/api/admin")).status === 200, r.data);
    r = await fresh.post("/api/admin/auth", { action: "reset", email: A.email, code, password: "otra-clave-789" });
    check("owner: a reset code works only once", r.status === 401, r.data);
    r = await new Client("login").post("/api/admin/auth", { action: "password", email: A.email, password: "nueva-clave-456" });
    check("owner: logs in with the new password", r.status === 200, r.data);
    const barberEmail = `barber-${RUN}-a@example.com`;
    r = await new Client("b").post("/api/barber/auth", { action: "forgot", email: barberEmail });
    const bcode = mailCode(barberEmail, "contraseña");
    check("barber: '¿Olvidaste tu contraseña?' sends a code", r.status === 200 && bcode.length === 6, r.data);
    const bc = new Client("b2");
    r = await bc.post("/api/barber/auth", { action: "reset", email: barberEmail, code: bcode, password: "profesional-456" });
    check("barber: reset signs in", r.status === 200 && (await bc.get("/api/barber")).status === 200, r.data);
    r = await new Client("b3").post("/api/barber/auth", { email: barberEmail, password: "profesional-456" });
    check("barber: logs in with the new password", r.status === 200, r.data);
  }
  const attacker = { "X-Forwarded-For": `203.0.113.${Math.floor(Math.random() * 200) + 1}` };
  const atk = new Client("attacker");
  const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await atk.req("POST", "/api/admin/auth", { action: "password", email: B.email, password: `mala-${i}` }, attacker)).status);
  check("owner: 4 wrong passwords → 401, the 5th locks (429)", statuses.slice(0, 4).every((s) => s === 401) && statuses[4] === 429, statuses);
  r = await atk.req("POST", "/api/admin/auth", { action: "password", email: B.email, password: "clave-segura-123" }, attacker);
  check("owner: locked even with the right password (15 min)", r.status === 429 && /15 minutos|minutos/.test(r.data?.error || ""), r.data);
  r = await new Client("other-ip").req("POST", "/api/admin/auth", { action: "password", email: B.email, password: "clave-segura-123" }, { "X-Forwarded-For": "198.51.100.7" });
  check("owner: the lock is per IP (the real owner elsewhere still gets in)", r.status === 200, r.data);
  const bstat = [];
  for (let i = 0; i < 5; i++) bstat.push((await atk.req("POST", "/api/barber/auth", { email: `barber-${RUN}-b@example.com`, password: `mala-${i}` }, attacker)).status);
  r = await atk.req("POST", "/api/barber/auth", { email: `barber-${RUN}-b@example.com`, password: "profesional-123" }, attacker);
  check("barber: 5 wrong passwords lock the account for that IP", bstat[4] === 429 && r.status === 429, { bstat, last: r.status });
  const cstat = [];
  const attacker2 = { "X-Forwarded-For": "192.0.2.55" };
  for (let i = 0; i < 5; i++) cstat.push((await atk.req("POST", "/api/admin/auth", { action: "verify", email: B.email, code: String(100000 + i) }, attacker2)).status);
  check("owner login codes are locked out too (4×401 then 429)", cstat.slice(0, 4).every((s) => s === 401) && cstat[4] === 429, cstat);
}

main().catch((error) => { console.error(error); process.exit(1); });
