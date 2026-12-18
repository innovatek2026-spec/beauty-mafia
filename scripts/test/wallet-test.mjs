// Google Wallet (tarjeta de sellos) against a running LOCAL app with the fake Wallet API (mock-wallet.mjs):
// class per shop, object per client, signed save link, PATCH on Realizada/redeem, one "card full" message,
// coordinates → merchantLocations, a Wallet failure never breaks Realizada, and shop isolation.
//   BASE=… MAIL_OUTBOX=… WALLET_MOCK=http://127.0.0.1:3997 WALLET_PUBKEY=<pem> WALLET_ISSUER=… node scripts/test/wallet-test.mjs
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createVerify, createHmac } from "node:crypto";

const BASE = (process.env.BASE || "http://127.0.0.1:3100").replace(/\/$/, "");
const MOCK = (process.env.WALLET_MOCK || "http://127.0.0.1:3997").replace(/\/$/, "");
const PUBKEY = readFileSync(process.env.WALLET_PUBKEY, "utf8");
const ISSUER = process.env.WALLET_ISSUER;
const RUN = `gw${Date.now().toString(36)}`;
let passed = 0;
const failures = [];
function check(name, condition, info = "") {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.log(`  ✗ ${name}${info !== "" ? ` — ${typeof info === "string" ? info : JSON.stringify(info).slice(0, 500)}` : ""}`); }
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
async function shop(tag) {
  const owner = new Client();
  const email = `gw-${RUN}-${tag.toLowerCase()}@example.com`;
  const signup = await owner.post("/api/admin/auth", { action: "signup", shopName: `GW ${tag} ${RUN}`, city: "Prueba", email, password: "clave-segura-123", accept: true, whatsapp: tag === "A" ? "+56987650011" : "+56987650012" });
  if (signup.status !== 200) throw new Error(`signup ${tag}: ${JSON.stringify(signup.data)}`);
  await owner.post("/api/admin", { action: "verifyEmail", code: mailCode(email, "verificar") });
  const bEmail = `gw-barber-${RUN}-${tag.toLowerCase()}@example.com`;
  await owner.post("/api/admin", { action: "saveBarber", name: `Profesional ${tag}`, schedule: allWeek, email: bEmail, password: "profesional-123", active: true });
  const admin = (await owner.get("/api/admin")).data;
  const app = new Client();
  app.bearer = (await new Client().post("/api/barber/auth", { email: bEmail, password: "profesional-123", app: true })).data?.token ?? "";
  return { tag, owner, app, slug: signup.data.slug, shopId: admin.settings.id, settings: admin.settings, barber: admin.barbers[0], service: [...admin.services].sort((a, b) => a.duration - b.duration)[0] };
}
async function walkIn(s, date, time, name, phone) {
  const r = await s.app.post("/api/barber", { action: "manualBooking", barberId: s.barber.id, date, time, serviceId: s.service.id, name, phone });
  if (r.status !== 200) throw new Error(`walk-in ${name}: ${JSON.stringify(r.data)}`);
  return r.data.id;
}
const tokenOf = async (s, id) => (await s.app.get("/api/barber")).data.bookings.find((b) => b.id === id)?.rsvpToken;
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
const state = async () => (await fetch(`${MOCK}/__state`)).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 6000) {
  const until = Date.now() + ms;
  for (;;) { const st = await state(); const v = fn(st); if (v || Date.now() > until) return v; await sleep(200); }
}
function decodeJwt(jwt) {
  const [h, p, sig] = jwt.split(".");
  const valid = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(PUBKEY, Buffer.from(sig, "base64url"));
  return { header: JSON.parse(Buffer.from(h, "base64url")), claims: JSON.parse(Buffer.from(p, "base64url")), valid };
}

// The stamp card banner (heroImage): /api/wallet/hero/<shop>-<filled>-<every>-<rev>-<sig>.png
const HERO_RE = /\/api\/wallet\/hero\/(\d+)-(\d+)-(\d+)-([0-9a-f]{6})-([0-9a-f]{20})\.png$/;
const heroOf = (o) => { const uri = o?.heroImage?.sourceUri?.uri || ""; const m = HERO_RE.exec(uri); return m ? { uri, shop: Number(m[1]), filled: Number(m[2]), every: Number(m[3]), rev: m[4], sig: m[5], text: o.heroImage.contentDescription?.defaultValue?.value || "" } : null; };
async function png(uri) {
  const res = await fetch(uri);
  const buf = Buffer.from(await res.arrayBuffer());
  const isPng = buf.length > 24 && buf.subarray(1, 4).toString() === "PNG";
  return { status: res.status, type: res.headers.get("content-type") || "", cache: res.headers.get("cache-control") || "", buf, w: isPng ? buf.readUInt32BE(16) : 0, h: isPng ? buf.readUInt32BE(20) : 0 };
}

async function main() {
  console.log(`Google Wallet · ${BASE} (run ${RUN})`);
  const A = await shop("A");
  const B = await shop("B");
  const phone = "+56971110001";

  console.log("— off until the shop turns its stamp card on");
  check("owner panel knows Wallet is configured", (await A.owner.get("/api/admin")).data.walletReady === true);
  const a0 = await walkIn(A, chileDate(-12), "11:00", "(Demo) Wallet Uno", phone);
  const tokA0 = await tokenOf(A, a0);
  if (!/^[0-9a-f]{32}$/.test(tokA0 || "")) throw new Error("no token for a0");
  let r = await new Client().get(`/api/wallet/save?t=${tokA0}`);
  check("stamps off → no Wallet (404 page, nothing created)", r.status === 404 && (await state()).classes.length === 0, r.status);
  r = await A.app.post("/api/barber", { action: "walletLink", phone });
  check("stamps off → staff link refused", r.status === 400, r.data);

  await A.owner.post("/api/admin", { action: "saveStamps", every: 3 });
  console.log("— public booking (¡Listo!) and /cita offer the badge");
  const tomorrow = chileDate(1);
  const av = (await new Client().get(`/api/availability?shop=${A.slug}&barber=${A.barber.id}&service=${A.service.id}&date=${tomorrow}`)).data;
  const slot = av.slots.find((s) => s.available)?.time;
  const pub = await new Client().post("/api/bookings", { shop: A.slug, barberId: A.barber.id, serviceId: A.service.id, date: tomorrow, time: slot, name: "(Demo) Wallet Uno", phone });
  check("booking answer: wallet = true with stamps on", pub.status === 200 && pub.data.wallet === true && pub.data.stamps?.every === 3, pub.data);
  const noPhone = await new Client().post("/api/bookings", { shop: A.slug, barberId: A.barber.id, serviceId: A.service.id, date: tomorrow, time: av.slots.filter((s) => s.available)[1]?.time, name: "(Demo) Sin Fono", phone: "" });
  check("booking without phone: no wallet", noPhone.status !== 200 || !noPhone.data.wallet, noPhone.data);
  r = await new Client().get(`/api/cita?t=${pub.data.rsvpToken}`);
  check("/api/cita: wallet = true", r.status === 200 && r.data.wallet === true, r.data);
  const html = (await new Client().get(`/cita/${pub.data.rsvpToken}`)).data;
  check("/cita page renders the official badge", typeof html === "string" && html.includes("es419-add-to-google-wallet.svg") && html.includes(`/api/wallet/save?t=${pub.data.rsvpToken}`));

  console.log("— save link: class per shop, object per client, signed JWT");
  r = await new Client().get(`/api/wallet/save?t=${pub.data.rsvpToken}`);
  check("redirects (303) to pay.google.com/gp/v/save/<jwt>", r.status === 303 && r.location.startsWith("https://pay.google.com/gp/v/save/"), { status: r.status, loc: r.location.slice(0, 60) });
  const jwt = decodeJwt(r.location.split("/save/")[1]);
  const objectId = jwt.claims.payload?.loyaltyObjects?.[0]?.id;
  check("JWT: RS256, signed by the service account key", jwt.header.alg === "RS256" && jwt.valid);
  check("JWT: aud google, typ savetowallet, origins = site", jwt.claims.aud === "google" && jwt.claims.typ === "savetowallet" && jwt.claims.origins?.[0] === BASE && jwt.claims.iss?.includes("@"), jwt.claims);
  check("object id: under the issuer, no phone in it", objectId?.startsWith(`${ISSUER}.bm_s${A.shopId}_c`) && !objectId.includes("7111") && !objectId.includes(phone.slice(1)), objectId);
  let st = await state();
  const classA = st.classes.find((c) => c.id === `${ISSUER}.bm_shop_${A.shopId}`);
  check("class created: shop name, logo, theme color, under review, CL", classA && classA.programName.includes(`GW A ${RUN}`) && classA.issuerName === `GW A ${RUN}` && classA.programLogo?.sourceUri?.uri === `${BASE}/icon.png` && /^#[0-9a-f]{6}$/i.test(classA.hexBackgroundColor) && classA.reviewStatus === "UNDER_REVIEW" && !classA.merchantLocations, classA);
  let objA = st.objects.find((o) => o.id === objectId);
  check("object: class, stamps 0, 'te faltan 3', text '0 de 3', QR = rebook link", objA && objA.classId === classA.id && objA.loyaltyPoints.balance.int === 0 && objA.secondaryLoyaltyPoints.balance.string === "3 servicios" && objA.textModulesData[0].body === "0 de 3 para tu servicio gratis" && objA.barcode.type === "QR_CODE" && objA.barcode.value === `${BASE}/${A.slug}/reservar` && objA.linksModuleData.uris[0].uri === `${BASE}/${A.slug}/reservar` && objA.state === "ACTIVE", objA);
  check("object holds no phone number", !JSON.stringify(objA).includes("71110001"));
  let hero = heroOf(objA);
  check("object heroImage: signed banner url on this site, 0 de 3, this shop", hero && hero.uri.startsWith(`${BASE}/api/wallet/hero/`) && hero.shop === A.shopId && hero.filled === 0 && hero.every === 3 && hero.text.includes("0 de 3") && hero.text.includes(`GW A ${RUN}`), objA?.heroImage);
  check("heroImage url has no phone, name or object id", hero && !hero.uri.includes("7111") && !hero.uri.includes("Wallet") && !hero.uri.includes(objectId.split(".")[1]));
  check("class has a default banner (0 de 3)", heroOf(classA)?.filled === 0 && heroOf(classA)?.every === 3, classA?.heroImage);
  const before = st.calls.length;
  r = await new Client().get(`/api/wallet/save?t=${tokA0}`);
  st = await state();
  const again = st.calls.slice(before);
  check("same client, other booking → same object (insert 409 → PATCH), class not re-sent", r.status === 303 && decodeJwt(r.location.split("/save/")[1]).claims.payload.loyaltyObjects[0].id === objectId && !again.some((c) => c.kind === "loyaltyClass") && again.some((c) => c.method === "PATCH" && c.id === objectId), again.map((c) => `${c.method} ${c.kind}`));
  check("bad token → 404", (await new Client().get("/api/wallet/save?t=0123456789abcdef0123456789abcdef")).status === 404 && (await new Client().get("/api/wallet/save?t=hack")).status === 404);

  console.log("— Realizada / redeem update the pass");
  await A.app.post("/api/barber", { action: "completeBooking", id: a0, method: "efectivo", stampCode: await stampCode(A, a0) });
  objA = await waitFor((s) => { const o = s.objects.find((x) => x.id === objectId); return o?.loyaltyPoints.balance.int === 1 ? o : null; });
  check("Realizada → PATCH stamps 1, '1 de 3'", objA && objA.textModulesData[0].body === "1 de 3 para tu servicio gratis", objA?.loyaltyPoints);
  const a1 = await walkIn(A, chileDate(-11), "11:00", "(Demo) Wallet Uno", phone);
  const a2 = await walkIn(A, chileDate(-10), "11:00", "(Demo) Wallet Uno", phone);
  await A.owner.post("/api/admin", { action: "completeBooking", id: a1, method: "tarjeta", stampCode: await stampCode(A, a1, A.owner) });
  await A.app.post("/api/barber", { action: "completeBooking", id: a2, method: "efectivo", stampCode: await stampCode(A, a2) });
  objA = await waitFor((s) => { const o = s.objects.find((x) => x.id === objectId); return o?.loyaltyPoints.balance.int === 3 && o.messages?.length ? o : null; });
  check("card full → stamps 3, 'Servicio gratis ¡Listo!'", objA && objA.secondaryLoyaltyPoints.balance.string === "¡Listo!" && objA.textModulesData[0].body.includes("gratis"), objA?.secondaryLoyaltyPoints);
  hero = heroOf(objA);
  check("card full → banner 3 de 3 '¡Servicio gratis listo!'", hero?.filled === 3 && hero.every === 3 && hero.text.startsWith("¡Servicio gratis listo!"), objA?.heroImage);
  check("card full → one TEXT_AND_NOTIFY message", objA?.messages?.length === 1 && objA.messages[0].messageType === "TEXT_AND_NOTIFY" && objA.messages[0].body.includes(`GW A ${RUN}`), objA?.messages);
  await A.app.post("/api/barber", { action: "completeBooking", id: a2, method: "transferencia" }); // re-record: same card, no new notice
  await sleep(1200);
  st = await state();
  check("re-recording a Realizada doesn't notify twice", st.objects.find((x) => x.id === objectId).messages.length === 1);
  const a3 = await walkIn(A, chileDate(-5), "11:00", "(Demo) Wallet Uno", phone);
  await A.app.post("/api/barber", { action: "completeBooking", id: a3, method: "efectivo", freeReward: true, stampCode: await stampCode(A, a3) });
  objA = await waitFor((s) => { const o = s.objects.find((x) => x.id === objectId); return o?.loyaltyPoints.balance.int === 0 ? o : null; });
  check("free cut redeemed → card back to 0 de 3", objA && objA.textModulesData[0].body === "0 de 3 para tu servicio gratis", objA?.loyaltyPoints);
  await A.app.post("/api/barber", { action: "setBookingStatus", id: a3, status: "confirmada" });
  objA = await waitFor((s) => { const o = s.objects.find((x) => x.id === objectId); return o?.loyaltyPoints.balance.int === 3 ? o : null; });
  check("undoing the free cut (Reactivar) → back to 3", Boolean(objA));

  console.log("— stamp card banner (heroImage)");
  {
    const now = heroOf((await state()).objects.find((x) => x.id === objectId));
    const patches = (await state()).calls.filter((c) => c.id === objectId && c.method === "PATCH");
    const seen = [...new Set(patches.map((c) => heroOf(c.body)?.filled).filter((n) => n !== undefined))];
    check("every PATCH carried the banner, versioned by stamps (0,1,…,3)", patches.length > 0 && patches.every((c) => heroOf(c.body)) && seen.includes(1) && seen.includes(3) && seen.includes(0), seen);
    const img = await png(now.uri);
    check("banner: 200 PNG 1032x336", img.status === 200 && img.type === "image/png" && img.w === 1032 && img.h === 336, { status: img.status, type: img.type, w: img.w, h: img.h });
    check("banner: public, immutable, cached a year", /public/.test(img.cache) && /immutable/.test(img.cache) && /max-age=31536000/.test(img.cache), img.cache);
    const empty = (await png(now.uri.replace(/-(\d+)-(\d+)-([0-9a-f]{6})-/, "-0-$2-$3-")));
    check("banner: changing the stamps in the url without the key → 404", empty.status === 404, empty.status);
    check("banner: wrong signature → 404", (await png(now.uri.replace(/[0-9a-f]{20}\.png$/, "0".repeat(20) + ".png"))).status === 404);
    check("banner: other shop id with this signature → 404", (await png(now.uri.replace(`/hero/${A.shopId}-`, `/hero/${B.shopId}-`))).status === 404);
    check("banner: junk keys → 404", (await png(`${BASE}/api/wallet/hero/hack.png`)).status === 404 && (await png(`${BASE}/api/wallet/hero/1-9-3-abcdef-${"a".repeat(20)}.png`)).status === 404);
    // Sample images (only when asked): signed like the app does with the local SESSION_SECRET.
    const dir = process.env.HERO_SHOTS;
    if (dir && process.env.HERO_KEY) {
      mkdirSync(dir, { recursive: true });
      const shopId = Number(process.env.HERO_SHOP || A.shopId);
      for (const [f, e] of [[0, 6], [3, 6], [6, 6], [4, 10], [7, 12]]) {
        const body = `${shopId}-${f}-${e}-abcdef`;
        const sig = createHmac("sha256", `hero|${process.env.HERO_KEY}`).update(body).digest("hex").slice(0, 20);
        const shot = await png(`${BASE}/api/wallet/hero/${body}-${sig}.png`);
        if (shot.status === 200) writeFileSync(`${dir}/hero-${f}de${e}.png`, shot.buf);
        console.log(`    sample ${f} de ${e}: ${shot.status}`);
      }
    }
  }

  console.log("— a Wallet failure never breaks Realizada");
  await fetch(`${MOCK}/__fail`, { method: "POST", body: JSON.stringify({ method: "PATCH", kind: "loyaltyObject", status: 500, times: 5 }) });
  const a4 = await walkIn(A, chileDate(-3), "12:00", "(Demo) Wallet Uno", phone);
  r = await A.app.post("/api/barber", { action: "completeBooking", id: a4, method: "efectivo" });
  check("Realizada still 200 while Wallet answers 500", r.status === 200, r.data);
  const listed = (await A.owner.get("/api/admin")).data.bookings.find((b) => b.id === a4);
  check("…and the booking is realizada", listed?.status === "realizada");
  await sleep(800);
  await fetch(`${MOCK}/__fail`, { method: "POST", body: JSON.stringify({ clear: true }) });

  console.log("— coordinates → merchantLocations");
  const base = (await A.owner.get("/api/admin")).data.settings;
  const settingsBody = { action: "saveSettings", shopName: base.shopName, tagline: base.tagline, city: base.city, address: base.address, whatsapp: base.whatsapp, instagram: base.instagram, ownerEmail: base.ownerEmail, slotStep: base.slotStep, bookingDays: base.bookingDays };
  r = await A.owner.post("/api/admin", { ...settingsBody, lat: "-37,4697", lng: "abc" });
  check("bad coordinates refused", r.status === 400, r.data);
  r = await A.owner.post("/api/admin", { ...settingsBody, lat: "-37.4697", lng: "-72.3537" });
  check("coordinates saved", r.status === 200 && (await A.owner.get("/api/admin")).data.settings.lat === -37.4697, r.data);
  // No save link opened: saving the settings alone re-sends the class.
  const classA2 = await waitFor((x) => { const c = x.classes.find((k) => k.id === classA.id); return c?.merchantLocations?.length ? c : null; });
  st = await state();
  check("class updated (PUT) with merchantLocations right after saving the settings", classA2.merchantLocations?.length === 1 && classA2.merchantLocations[0].latitude === -37.4697 && classA2.merchantLocations[0].longitude === -72.3537 && st.calls.some((c) => c.method === "PUT" && c.kind === "loyaltyClass"), classA2.merchantLocations);
  r = await A.owner.post("/api/admin", settingsBody);
  check("an older panel without coordinates keeps them", (await A.owner.get("/api/admin")).data.settings.lng === -72.3537);
  let puts = (await state()).calls.filter((c) => c.method === "PUT" && c.kind === "loyaltyClass").length;
  await A.owner.post("/api/admin", { ...settingsBody, lat: "-37.4697", lng: "-72.3537", tagline: "otra frase" });
  await sleep(1000);
  check("saving without name/coordinate changes doesn't re-send the class", (await state()).calls.filter((c) => c.method === "PUT" && c.kind === "loyaltyClass").length === puts);
  r = await A.owner.post("/api/admin", { ...settingsBody, shopName: `GW A2 ${RUN}` });
  const renamed = await waitFor((x) => { const c = x.classes.find((k) => k.id === classA.id); return c?.issuerName === `GW A2 ${RUN}` ? c : null; });
  check("rename → class re-sent with the new name, coordinates kept", r.status === 200 && renamed && renamed.programName.includes(`GW A2 ${RUN}`) && renamed.merchantLocations?.[0]?.latitude === -37.4697, renamed?.issuerName);
  await fetch(`${MOCK}/__fail`, { method: "POST", body: JSON.stringify({ method: "PUT", kind: "loyaltyClass", status: 500, times: 3 }) });
  r = await A.owner.post("/api/admin", { ...settingsBody, shopName: `GW A ${RUN}`, lat: "-37.47", lng: "-72.35" });
  check("Wallet error on the class → the settings save still succeeds", r.status === 200 && (await A.owner.get("/api/admin")).data.settings.shopName === `GW A ${RUN}`, r.data);
  await sleep(1000);
  await fetch(`${MOCK}/__fail`, { method: "POST", body: JSON.stringify({ clear: true }) });
  await A.owner.post("/api/admin", { ...settingsBody, shopName: `GW A ${RUN}`, lat: "-37.4697", lng: "-72.3537" });
  await waitFor((x) => x.classes.find((k) => k.id === classA.id)?.merchantLocations?.[0]?.longitude === -72.3537);

  console.log("— staff: client card link");
  r = await A.app.post("/api/barber", { action: "clientProfile", phone });
  check("barber's client card: wallet = true", r.status === 200 && r.data.wallet === true, r.data?.wallet);
  r = await A.app.post("/api/barber", { action: "walletLink", phone });
  check("barber gets the short save link of this client", r.status === 200 && /\/api\/wallet\/save\?t=[0-9a-f]{32}$/.test(r.data.url), r.data);
  r = await A.owner.post("/api/admin", { action: "walletLink", phone });
  check("owner gets it too", r.status === 200 && r.data.url.includes("/api/wallet/save?t="), r.data);

  console.log("— isolation");
  await B.owner.post("/api/admin", { action: "saveStamps", every: 5 });
  r = await B.owner.post("/api/admin", { action: "walletLink", phone });
  check("shop B can't get a link for shop A's client", r.status === 400, r.data);
  r = await B.app.post("/api/barber", { action: "walletLink", phone });
  check("shop B's barber neither", r.status === 400, r.data);
  const patchesA = (await state()).calls.filter((c) => c.id === objectId && c.method === "PATCH").length;
  r = await B.app.post("/api/barber", { action: "completeBooking", id: a4, method: "efectivo" });
  check("shop B can't complete shop A's booking", r.status === 400, r.data);
  r = await B.owner.post("/api/admin", { action: "setBookingStatus", id: a4, status: "confirmada" });
  await sleep(800);
  check("…and shop A's pass was not touched", (await state()).calls.filter((c) => c.id === objectId && c.method === "PATCH").length === patchesA && (await A.owner.get("/api/admin")).data.bookings.find((b) => b.id === a4)?.status === "realizada");
  // The same person is also a client of shop B: separate class, separate object.
  const b0 = await walkIn(B, chileDate(-2), "11:00", "(Demo) Wallet Uno", phone);
  r = await new Client().get(`/api/wallet/save?t=${await tokenOf(B, b0)}`);
  const objectB = decodeJwt(r.location.split("/save/")[1] || "x.e30.x").claims?.payload?.loyaltyObjects?.[0]?.id;
  st = await state();
  const objB = st.objects.find((o) => o.id === objectB);
  check("same phone at shop B → its own object in its own class", r.status === 303 && objectB && objectB !== objectId && objB.classId === `${ISSUER}.bm_shop_${B.shopId}` && st.classes.some((c) => c.id === objB.classId && c.programName.includes(`GW B ${RUN}`)), { objectB, cls: objB?.classId });
  await B.app.post("/api/barber", { action: "completeBooking", id: b0, method: "efectivo", stampCode: await stampCode(B, b0) });
  await waitFor((s) => s.objects.find((x) => x.id === objectB)?.loyaltyPoints.balance.int === 1);
  st = await state();
  check("shop B's Realizada moves only shop B's pass (1 de 5); shop A's stays at its count", st.objects.find((x) => x.id === objectB).loyaltyPoints.balance.int === 1 && st.objects.find((x) => x.id === objectB).textModulesData[0].body === "1 de 5 para tu servicio gratis" && st.objects.find((x) => x.id === objectId).loyaltyPoints.balance.int !== 1);
  check("shop B's pass gets its own banner (shop B, 1 de 5)", heroOf(st.objects.find((x) => x.id === objectB))?.shop === B.shopId && heroOf(st.objects.find((x) => x.id === objectB))?.filled === 1 && heroOf(st.objects.find((x) => x.id === objectB))?.every === 5);
  check("every call carried the Bearer token (mock refuses otherwise) and every id is under the issuer", st.calls.filter((c) => c.kind).every((c) => !c.id || c.id.startsWith(`${ISSUER}.`)));

  console.log(`\n${passed} ok, ${failures.length} failed`);
  if (failures.length) { console.log("FAILED:\n - " + failures.join("\n - ")); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
