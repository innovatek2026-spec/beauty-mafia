// Fills shop 1 (the demo salon, slug beauty-mafia-demo) of Beauty Mafia: 4 example professionals with photos
// (AI-generated fictional adult women, public/seed/pro_*.webp, sources in public/seed/SOURCES.md), the general
// "Salón de belleza" catalog plus a few nail/lash/facial services, and a handful of "(Demo)" bookings for the agenda.
// Idempotent: professionals and services are only created when the shop has none; demo bookings are replaced.
// The platform must have run once (the app creates schema bty_saas and shop 1 on its first request).
//
// Usage: DATABASE_URL=... [DEMO_OWNER_PASSWORD=...] [DEMO_STAFF_PASSWORD=...] [DEMO_BOOKINGS=0] [DEMO_PHOTOS=1] node scripts/seed-demo.mjs
// DEMO_PHOTOS=1 re-uploads public/seed/pro_*.webp over the existing demo photos (same image ids).
// Only touches schema bty_saas (never bm_saas or public.bm_*).
import { readFile } from "node:fs/promises";
import { randomBytes, scryptSync } from "node:crypto";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Falta DATABASE_URL");
const local = /@(127\.0\.0\.1|localhost)[:/]/.test(url);
const client = new pg.Client({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false } });
await client.connect();
const S = "bty_saas";
const hash = (password) => { const salt = randomBytes(16); return `s1$${salt.toString("base64")}$${scryptSync(password, salt, 32).toString("base64")}`; };
const dir = new URL("../", import.meta.url);

const [shop] = (await client.query(`select id from ${S}.bm_shops where id = 1`)).rows;
if (!shop) throw new Error("No existe el salón 1: abre el sitio una vez (crea el esquema) y vuelve a correr esto.");

await client.query(`update ${S}.bm_shops set shop_name = 'Beauty Mafia Studio', tagline = 'Uñas, pestañas, maquillaje y faciales en Los Ángeles', city = 'Los Ángeles',
  address = 'Los Ángeles, Biobío', business_type = 'salon', email_verified_at = coalesce(email_verified_at, now()) where id = 1`);
if (process.env.DEMO_OWNER_PASSWORD) await client.query(`update ${S}.bm_shops set owner_password = $1 where id = 1`, [hash(process.env.DEMO_OWNER_PASSWORD)]);

const day = (open) => ({ open, start: "10:00", end: "19:00", breaks: [{ start: "14:00", end: "15:00" }] });
const schedule = JSON.stringify([day(false), day(true), day(true), day(true), day(true), day(true), day(true)]);
const image = async (file) => (await client.query(`insert into ${S}.bm_images (shop_id, mime, data) values (1, 'image/webp', $1) returning id`, [await readFile(new URL(`public/seed/${file}`, dir))])).rows[0].id;

const pros = [
  ["Valentina Soto", "Uñas acrílicas, gel y nail art", "8 años creando uñas que se notan. Especialista en acrílicas y diseños a mano alzada.", "pro_valentina.webp", "valentina.demo@beautymafia.cl"],
  ["Camila Reyes", "Pestañas y cejas", "Lifting, extensiones pelo a pelo y laminado de cejas. Mirada de impacto, siempre natural.", "pro_camila.webp", null],
  ["Antonia Morales", "Maquillaje profesional", "Maquillaje social y de novias. Piel luminosa que dura toda la noche.", "pro_antonia.webp", null],
  ["Fernanda Lagos", "Faciales y tratamientos", "Esteticista. Limpiezas profundas, hidratación y masajes faciales.", "pro_fernanda.webp", null],
];
const hadPros = (await client.query(`select count(*)::int n from ${S}.bm_barbers where shop_id = 1 and not deleted`)).rows[0].n > 0;
if (!hadPros) {
  for (const [i, [name, specialty, bio, file, email]] of pros.entries()) {
    const staffPassword = email && process.env.DEMO_STAFF_PASSWORD ? hash(process.env.DEMO_STAFF_PASSWORD) : null;
    await client.query(`insert into ${S}.bm_barbers (shop_id, name, specialty, bio, photo_id, sort, schedule, email, password_hash) values (1,$1,$2,$3,$4,$5,$6,$7,$8)`,
      [name, specialty, bio, await image(file), i, schedule, staffPassword ? email : null, staffPassword]);
  }
  console.log("Profesionales de ejemplo creadas");
}
if (hadPros && process.env.DEMO_PHOTOS === "1") {
  // Re-process: replaces each demo professional's photo bytes in place (same bm_images id, so links keep working).
  for (const [name, , , file] of pros) {
    const { rowCount } = await client.query(`update ${S}.bm_images i set data = $1, mime = 'image/webp' from ${S}.bm_barbers b where b.shop_id = 1 and b.name = $2 and i.id = b.photo_id and i.shop_id = 1`,
      [await readFile(new URL(`public/seed/${file}`, dir)), name]);
    console.log(`Foto ${name}: ${rowCount ? "actualizada" : "sin foto previa"}`);
  }
}
if (hadPros && process.env.DEMO_STAFF_PASSWORD) {
  await client.query(`update ${S}.bm_barbers set email = 'valentina.demo@beautymafia.cl', password_hash = $1 where shop_id = 1 and name = 'Valentina Soto'`, [hash(process.env.DEMO_STAFF_PASSWORD)]);
}

const services = [
  ["Manicure tradicional", "Limado, cutícula y esmaltado", 10000, 45],
  ["Esmaltado permanente", "Esmalte gel de larga duración", 15000, 60],
  ["Uñas acrílicas (set completo)", "Largo y forma a elección", 25000, 120],
  ["Pedicure spa", "Exfoliación, cutícula y esmaltado", 16000, 60],
  ["Lifting de pestañas", "Curvatura natural, incluye tinte", 20000, 60],
  ["Extensión de pestañas clásicas", "Pelo a pelo", 28000, 120],
  ["Diseño de cejas", "Perfilado con pinza y cera", 8000, 30],
  ["Laminado de cejas", "Cejas peinadas y definidas", 18000, 45],
  ["Maquillaje social", "Para eventos, incluye pestañas en tira", 25000, 60],
  ["Limpieza facial", "Limpieza profunda e hidratación", 25000, 60],
];
if (!(await client.query(`select count(*)::int n from ${S}.bm_services where shop_id = 1 and not deleted`)).rows[0].n) {
  for (const [i, [name, description, price, duration]] of services.entries()) {
    await client.query(`insert into ${S}.bm_services (shop_id, name, description, price, duration, sort) values (1,$1,$2,$3,$4,$5)`, [name, description, price, duration, i]);
  }
  console.log("Servicios de ejemplo creados");
}

// Servicios por profesional: each demo professional gets her own approved services (her price and duration),
// so the booking page shows the difference. Only when she has none yet (DEMO_PRO_SERVICES=0 skips it).
const proServices = {
  "Valentina Soto": [
    ["Uñas acrílicas con diseño", "Set completo, largo y nail art a elección", 28000, 150, "Uñas acrílicas (set completo)"],
    ["Esmaltado permanente", "Esmalte gel, incluye limado y cutícula", 14000, 60, "Esmaltado permanente"],
    ["Kapping gel con nail art", "Refuerzo de uña natural + 2 diseños", 20000, 90, null],
    ["Retiro + esmaltado permanente", "Retiro seguro del esmalte anterior", 18000, 75, null],
  ],
  "Camila Reyes": [
    ["Lifting de pestañas", "Curvatura natural, incluye tinte y nutrición", 22000, 75, "Lifting de pestañas"],
    ["Extensión pelo a pelo", "Efecto natural, 1 pestaña por pelo", 30000, 120, "Extensión de pestañas clásicas"],
    ["Laminado de cejas", "Incluye diseño y tinte", 19000, 50, "Laminado de cejas"],
    ["Diseño de cejas con henna", "Perfilado y relleno con henna", 12000, 40, "Diseño de cejas"],
  ],
  "Antonia Morales": [
    ["Maquillaje social", "Piel luminosa + pestañas en tira", 28000, 75, "Maquillaje social"],
    ["Maquillaje de novia", "Incluye prueba previa", 65000, 120, null],
    ["Maquillaje + peinado sencillo", "Ondas o recogido simple", 38000, 105, null],
  ],
  "Fernanda Lagos": [
    ["Limpieza facial profunda", "Extracción, vapor e hidratación", 27000, 75, "Limpieza facial"],
    ["Hidratación facial con mascarilla", "Para piel seca o deshidratada", 22000, 60, null],
    ["Peeling suave", "Renueva y unifica el tono", 30000, 60, null],
    ["Masaje facial relajante", "Drenaje y relajación", 18000, 45, null],
  ],
};
if (process.env.DEMO_PRO_SERVICES !== "0") {
  const catalog = Object.fromEntries((await client.query(`select id, name from ${S}.bm_services where shop_id = 1 and not deleted`)).rows.map((r) => [r.name, r.id]));
  for (const [proName, list] of Object.entries(proServices)) {
    const [pro] = (await client.query(`select id from ${S}.bm_barbers where shop_id = 1 and name = $1 and not deleted`, [proName])).rows;
    if (!pro) continue;
    const has = (await client.query(`select count(*)::int n from ${S}.bm_barber_services where shop_id = 1 and barber_id = $1 and not deleted`, [pro.id])).rows[0].n;
    if (has) continue;
    for (const [i, [name, description, price, duration, base]] of list.entries()) {
      await client.query(`insert into ${S}.bm_barber_services (shop_id, barber_id, base_service_id, name, description, price, duration, approved_at, sort) values (1,$1,$2,$3,$4,$5,$6,now(),$7)`,
        [pro.id, base ? catalog[base] ?? null : null, name, description, price, duration, i]);
    }
    console.log(`Servicios propios de ${proName}: ${list.length}`);
  }
}

if (process.env.DEMO_BOOKINGS !== "0") {
  await client.query(`delete from ${S}.bm_bookings where shop_id = 1 and client_email = 'demo@beautymafia.test'`);
  const staff = (await client.query(`select id, name from ${S}.bm_barbers where shop_id = 1 and not deleted order by sort, id`)).rows;
  const svc = Object.fromEntries((await client.query(`select id, name, price, duration from ${S}.bm_services where shop_id = 1 and not deleted`)).rows.map((r) => [r.name, r]));
  // Her own approved service of that name first (her price and duration), else the salon's.
  const own = (await client.query(`select id, barber_id, base_service_id, name, price, duration from ${S}.bm_barber_services where shop_id = 1 and not deleted and name is not null`)).rows;
  const serviceFor = (barberId, name) => { const o = own.find((r) => r.barber_id === barberId && r.name === name); return o ? { id: o.base_service_id, own: o.id, name: o.name, price: o.price, duration: o.duration } : svc[name] ? { ...svc[name], own: null } : null; };
  // Next working days in Chile (Monday–Saturday), as offsets from today in America/Santiago.
  const plan = [
    [0, "10:00", "Esmaltado permanente", "Daniela Pérez"], [0, "11:30", "Uñas acrílicas con diseño", "Josefa Muñoz"], [0, "15:00", "Kapping gel con nail art", "Martina Silva"],
    [1, "10:00", "Lifting de pestañas", "Catalina Rojas"], [1, "11:30", "Laminado de cejas", "Fernanda Díaz"], [1, "15:30", "Extensión pelo a pelo", "Isidora Vega"],
    [2, "12:00", "Maquillaje social", "Constanza Torres"], [2, "16:00", "Maquillaje + peinado sencillo", "Javiera Castro"],
    [3, "10:30", "Limpieza facial profunda", "Antonia Fuentes"], [3, "15:00", "Masaje facial relajante", "Sofía Herrera"],
  ];
  const { rows: [{ today }] } = await client.query("select (now() at time zone 'America/Santiago')::date as today");
  const days = []; for (let d = 1; days.length < 3; d++) { const t = new Date(today); t.setDate(t.getDate() + d); if (t.getDay() !== 0) days.push(t.toISOString().slice(0, 10)); }
  let n = 0;
  for (const [i, [staffIdx, time, serviceName, clientName]] of plan.entries()) {
    const b = staff[staffIdx]; const s = b && serviceFor(b.id, serviceName); if (!b || !s) continue;
    const start = Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const dayStr = days[i % days.length];
    try {
      await client.query(`insert into ${S}.bm_bookings (shop_id, barber_id, service_id, barber_name, service_name, price, duration, day, start_min, end_min, client_name, client_phone, client_email, status, barber_service_id)
        values (1,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'demo@beautymafia.test','confirmada',$12)`,
        [b.id, s.id, b.name, s.name, s.price, s.duration, dayStr, start, start + s.duration, `(Demo) ${clientName}`, `+56900001${String(100 + i)}`, s.own]);
      n++;
    } catch (error) { console.log("skip", clientName, error.message.slice(0, 80)); }
  }
  console.log("Reservas demo:", n);
}
console.log((await client.query(`select (select count(*) from ${S}.bm_barbers where shop_id=1 and not deleted) profesionales, (select count(*) from ${S}.bm_services where shop_id=1 and not deleted) servicios, (select count(*) from ${S}.bm_barber_services where shop_id=1 and not deleted) servicios_propios`)).rows[0]);
await client.end();
