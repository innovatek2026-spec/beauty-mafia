import type { PoolClient } from "pg";

// Beauty Mafia's multi-tenant tables, in their own Postgres schema (bty_saas). The database is shared with Barber
// Mafia (schema bm_saas and the old public.bm_* tables), which this code never reads or writes. On the first run it
// creates shop 1, the demo salon (slug beauty-mafia-demo, exempt from billing); scripts/seed-demo.mjs fills its
// professionals, services and photos. Everything here is idempotent: it runs once per server instance, under an advisory lock.
export const SCHEMA = "bty_saas";
export const DEMO_SHOP_ID = 1;
export const DEMO_SLUG = "beauty-mafia-demo";
/** Bump when TABLES changes: instances skip the whole migration while the database already has this version. */
export const SCHEMA_VERSION = 11;
/** New rows start above this id, so ids copied from the old app never collide with platform rows. */
const ID_FLOOR = 100000;

const TABLES = `
create table if not exists bm_shops (
  id serial primary key,
  slug text not null unique,
  shop_name text not null,
  tagline text not null default '',
  city text not null default '',
  address text not null default '',
  whatsapp text not null default '',
  instagram text not null default '',
  owner_email text not null,
  owner_password text,
  slot_step int not null default 30,
  booking_days int not null default 30,
  wa_enabled boolean not null default true,
  wa_greeting text not null default '',
  -- Later: each shop's own WhatsApp number. Null = the platform's bot number serves the shop.
  wa_phone_number_id text,
  plan_status text not null default 'trial' check (plan_status in ('trial', 'active', 'suspended')),
  exempt boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists bm_shops_owner_email on bm_shops (lower(owner_email));

create table if not exists bm_images (
  id bigserial primary key,
  shop_id int not null references bm_shops(id) on delete cascade,
  mime text not null,
  data bytea not null,
  created_at timestamptz not null default now()
);
create index if not exists bm_images_shop on bm_images (shop_id);

create table if not exists bm_barbers (
  id serial primary key,
  shop_id int not null references bm_shops(id) on delete cascade,
  name text not null,
  specialty text not null default '',
  bio text not null default '',
  photo_id bigint references bm_images(id) on delete set null,
  sort int not null default 0,
  active boolean not null default true,
  deleted boolean not null default false,
  schedule jsonb not null,
  email text,
  password_hash text,
  created_at timestamptz not null default now()
);
create index if not exists bm_barbers_shop on bm_barbers (shop_id);
-- A barber email belongs to one barber on the whole platform: the email alone finds the barber and their shop.
create unique index if not exists bm_barbers_email on bm_barbers (lower(email)) where email is not null and email <> '' and not deleted;
-- v2: the barber's own WhatsApp (optional, "+569…"). Confirmations go out from the barber's phone, never from the platform.
alter table bm_barbers add column if not exists phone text not null default '';

create table if not exists bm_services (
  id serial primary key,
  shop_id int not null references bm_shops(id) on delete cascade,
  name text not null,
  description text not null default '',
  price int not null,
  duration int not null,
  photo_id bigint references bm_images(id) on delete set null,
  caption text not null default '',
  sort int not null default 0,
  active boolean not null default true,
  deleted boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists bm_services_shop on bm_services (shop_id);

create table if not exists bm_blocks (
  id serial primary key,
  shop_id int not null references bm_shops(id) on delete cascade,
  barber_id int references bm_barbers(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  start_time text,
  end_time text,
  reason text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists bm_blocks_shop on bm_blocks (shop_id);

create table if not exists bm_bookings (
  id serial primary key,
  shop_id int not null references bm_shops(id) on delete cascade,
  barber_id int not null references bm_barbers(id) on delete cascade,
  service_id int references bm_services(id) on delete set null,
  barber_name text not null,
  service_name text not null,
  price int not null,
  duration int not null,
  day date not null,
  start_min int not null,
  end_min int not null,
  client_name text not null,
  client_phone text not null,
  client_email text not null default '',
  status text not null default 'confirmada' check (status in ('confirmada', 'realizada', 'cancelada')),
  code text not null default substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
  wa_confirmed_at timestamptz,
  barber_confirmed_at timestamptz,
  confirm_sent_at timestamptz,
  confirm_channel text,
  created_at timestamptz not null default now(),
  constraint bm_no_double_booking exclude using gist (barber_id with =, day with =, int4range(start_min, end_min) with &&) where (status <> 'cancelada')
);
create index if not exists bm_bookings_shop_day on bm_bookings (shop_id, day);
create unique index if not exists bm_bookings_code on bm_bookings (code);

create table if not exists bm_codes (
  id serial primary key,
  email text not null,
  purpose text not null default 'owner',
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  used boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists bm_codes_email on bm_codes (lower(email));

create table if not exists bm_wa_chats (
  wa_id text primary key,
  shop_id int references bm_shops(id) on delete set null,
  name text not null default '',
  last_inbound_at timestamptz,
  paused_until timestamptz,
  state text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists bm_wa_events (
  id bigserial primary key,
  shop_id int,
  wa_id text not null default '',
  direction text not null,
  kind text not null default '',
  msg_id text,
  detail text not null default '',
  created_at timestamptz not null default now()
);
create unique index if not exists bm_wa_events_msg on bm_wa_events (msg_id) where msg_id is not null;
create index if not exists bm_wa_events_at on bm_wa_events (created_at);

create table if not exists bm_subscriptions (
  shop_id int primary key references bm_shops(id) on delete cascade,
  manual_status boolean not null default false,
  trial_ends_at timestamptz,
  paid_until timestamptz,
  plan text,
  mp_preapproval_id text unique,
  mp_status text,
  mp_plan text,
  payer_email text,
  authorized_at timestamptz,
  cancelled_at timestamptz,
  next_charge_at timestamptz,
  checked_at timestamptz,
  updated_at timestamptz not null default now()
);
create table if not exists bm_payments (
  id serial primary key,
  shop_id int not null references bm_shops(id) on delete cascade,
  source text not null,
  mp_ref text unique,
  plan text,
  amount int not null,
  status text not null,
  paid_at timestamptz not null default now(),
  period_until timestamptz,
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists bm_payments_shop on bm_payments (shop_id, paid_at desc);

create table if not exists bm_barber_devices (
  id serial primary key,
  shop_id int not null references bm_shops(id) on delete cascade,
  barber_id int not null references bm_barbers(id) on delete cascade,
  token text not null unique,
  platform text not null default 'android',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- v3: the owner's email is verified with an emailed code before the shop's page is published.
-- Adding the column with a default marks every shop that already exists as verified; new shops start null.
alter table bm_shops add column if not exists email_verified_at timestamptz default now();
alter table bm_shops alter column email_verified_at drop default;
-- v3: bookings the barber/owner adds by hand (walk-ins), the reminder sent the day before, and moves.
alter table bm_bookings add column if not exists source text not null default 'online';
alter table bm_bookings add column if not exists reminded_at timestamptz;
alter table bm_bookings add column if not exists moved_at timestamptz;
create index if not exists bm_bookings_shop_phone on bm_bookings (shop_id, client_phone);
-- v3: the evening "tienes N citas mañana" push goes out once per barber and day.
alter table bm_barbers add column if not exists reminder_push_on date;
-- v3: private notes about a client (per shop; key = phone "+569…", or "nombre:<name>" without phone).
create table if not exists bm_client_notes (
  shop_id int not null references bm_shops(id) on delete cascade,
  client_key text not null,
  note text not null default '',
  updated_at timestamptz not null default now(),
  primary key (shop_id, client_key)
);
-- v3: failed sign-in / code attempts (5 failures → 15 minutes locked, per account + IP).
create table if not exists bm_auth_failures (
  id bigserial primary key,
  scope text not null,
  ident text not null,
  ip text not null default '',
  at timestamptz not null default now()
);
create index if not exists bm_auth_failures_key on bm_auth_failures (scope, ident, at);

-- v4: caja y comisiones. When a booking is marked "Realizada": how it was paid, what was charged (default the
-- service price), the tip, and the barber's commission % at that moment (so changing it later keeps history).
alter table bm_barbers add column if not exists commission int not null default 50;
alter table bm_bookings add column if not exists pay_method text;
alter table bm_bookings add column if not exists charged int;
alter table bm_bookings add column if not exists tip int not null default 0;
alter table bm_bookings add column if not exists commission_pct int;
alter table bm_bookings add column if not exists done_at timestamptz;
-- v4: tarjeta de sellos ("cada N servicios, 1 gratis"; 0 = off). free_reward = this visit was the free one.
alter table bm_shops add column if not exists stamps_every int not null default 0;
alter table bm_bookings add column if not exists free_reward boolean not null default false;
-- v4: abono al reservar, paid with Mercado Pago straight into the shop's own account (token AES-GCM, lib/secret-box).
alter table bm_shops add column if not exists deposit_mode text not null default 'off';
alter table bm_shops add column if not exists deposit_value int not null default 0;
alter table bm_shops add column if not exists mp_token_enc text;
alter table bm_shops add column if not exists mp_user_id text not null default '';
alter table bm_shops add column if not exists mp_nickname text not null default '';
alter table bm_shops add column if not exists mp_live boolean not null default true;
alter table bm_shops add column if not exists mp_connected_at timestamptz;
alter table bm_bookings add column if not exists deposit_amount int not null default 0;
alter table bm_bookings add column if not exists deposit_status text not null default 'none';
alter table bm_bookings add column if not exists hold_until timestamptz;
alter table bm_bookings add column if not exists mp_payment_id text;
alter table bm_bookings drop constraint if exists bm_bookings_status_check;
alter table bm_bookings add constraint bm_bookings_status_check check (status in ('confirmada', 'realizada', 'cancelada', 'pendiente_pago'));
-- v4: confirmar asistencia (client's own link: "Voy" / "Cancelar"), separate from the card code.
alter table bm_bookings add column if not exists rsvp_token text;
update bm_bookings set rsvp_token = substr(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 1, 32) where rsvp_token is null;
alter table bm_bookings alter column rsvp_token set default substr(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 1, 32);
create unique index if not exists bm_bookings_rsvp on bm_bookings (rsvp_token);
alter table bm_bookings add column if not exists rsvp text;
alter table bm_bookings add column if not exists rsvp_at timestamptz;
-- v4: "Invitar a volver" (clientes que no vuelven), remembered per client next to the private note.
alter table bm_client_notes add column if not exists invited_at timestamptz;
-- v4: venta de productos (simple list with optional stock; sales linked to a booking or loose in Caja).
create table if not exists bm_products (
  id serial primary key,
  shop_id int not null references bm_shops(id) on delete cascade,
  name text not null,
  price int not null,
  stock int,
  sort int not null default 0,
  active boolean not null default true,
  deleted boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists bm_products_shop on bm_products (shop_id);
create table if not exists bm_sales (
  id serial primary key,
  shop_id int not null references bm_shops(id) on delete cascade,
  booking_id int references bm_bookings(id) on delete cascade,
  barber_id int references bm_barbers(id) on delete set null,
  product_id int references bm_products(id) on delete set null,
  name text not null,
  unit_price int not null,
  qty int not null,
  total int not null,
  pay_method text not null default 'efectivo',
  day date not null,
  created_at timestamptz not null default now()
);
create index if not exists bm_sales_shop_day on bm_sales (shop_id, day);
-- v5: Google Wallet (tarjeta de sellos). The shop's optional coordinates (merchantLocations on its loyalty class)
-- and a signature of the class as last sent to Google (only re-sent when it changes).
alter table bm_shops add column if not exists lat double precision;
alter table bm_shops add column if not exists lng double precision;
alter table bm_shops add column if not exists wallet_class_sig text;
-- v5: one Wallet loyalty object per client per shop (object_id has no phone or name in it). notified_cycle =
-- how many free cuts the client had when the "card full" message was last sent (one notice per full card).
create table if not exists bm_wallet_passes (
  shop_id int not null references bm_shops(id) on delete cascade,
  client_phone text not null,
  object_id text not null unique,
  notified_cycle int not null default -1,
  synced_points int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (shop_id, client_phone)
);
-- v6: "Avisar en su Wallet" (ficha del cliente). A message written by the staff, added to the client's loyalty
-- object with messageType TEXT_AND_NOTIFY. Our own cap is 1 per client per 24 h (rows sent, or sending for
-- under 2 minutes). Also the log of who sent it (owner or barber id and name) and when. Failed sends stay as
-- status failed with a short reason and do not count toward the cap.
create table if not exists bm_wallet_notices (
  id serial primary key,
  shop_id int not null references bm_shops(id) on delete cascade,
  client_phone text not null,
  object_id text not null default '',
  message text not null,
  sent_by text not null,
  sent_by_id int,
  sent_by_name text not null default '',
  status text not null default 'sending',
  error text,
  sent_at timestamptz not null default now()
);
create index if not exists bm_wallet_notices_client on bm_wallet_notices (shop_id, client_phone, sent_at desc);
-- v7: sello verificado con código. A stamp counts only for a Realizada with stamp_ok = true: the client dictated
-- the random code sent to the booker's WhatsApp (or shown on the booker's /cita link). Realizadas done before v7
-- keep their stamps (stamp_ok = true, stamp_check 'anterior'). stamp_check: 'codigo' verified, 'sin_sello'
-- marked without stamp, 'anterior' before v7, null = not applicable (stamps off / no phone / not done).
alter table bm_bookings add column if not exists stamp_ok boolean;
alter table bm_bookings add column if not exists stamp_check text;
alter table bm_bookings add column if not exists stamp_verified_at timestamptz;
update bm_bookings set stamp_ok = true, stamp_check = coalesce(stamp_check, 'anterior') where stamp_ok is null and status = 'realizada';
update bm_bookings set stamp_ok = false where stamp_ok is null;
alter table bm_bookings alter column stamp_ok set default false;
alter table bm_bookings alter column stamp_ok set not null;
-- v7: the codes. code_hash = salt + HMAC-SHA256 (server key) of the code; code_box = the same code sealed with
-- AES-GCM only so the booker's /cita page can show it, wiped when the code is used, replaced, expired or locked.
-- 10 minutes, 5 attempts, single use; a new code replaces the previous one (replaced_at).
create table if not exists bm_stamp_codes (
  id serial primary key,
  shop_id int not null references bm_shops(id) on delete cascade,
  booking_id int not null references bm_bookings(id) on delete cascade,
  client_phone text not null,
  code_hash text not null,
  code_box text,
  attempts int not null default 0,
  channel text not null default 'cita',
  wa_status text,
  wa_error text,
  sent_by text not null,
  sent_by_id int,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  replaced_at timestamptz
);
create index if not exists bm_stamp_codes_booking on bm_stamp_codes (booking_id, id desc);
create index if not exists bm_stamp_codes_shop on bm_stamp_codes (shop_id, created_at desc);
create index if not exists bm_stamp_codes_phone on bm_stamp_codes (client_phone, created_at desc);
-- v8: clip de referencia per service (biblioteca de clips, static files in public/clips). null = automatic by the
-- service name (src/lib/clips.ts defaultClipFor), 'none' = no clip (the photo shows), otherwise a library clip id.
alter table bm_services add column if not exists clip text;
-- v9: colores y logo por salón (all null = the original orange look and the scissors/initials badge).
-- theme_preset = a palette id (src/lib/theme.ts), theme_accent/theme_bg = "#rrggbb" (checked for contrast on save),
-- logo_id = a square 512 px WEBP in bm_images (made by /api/admin/logo).
alter table bm_shops add column if not exists theme_preset text;
alter table bm_shops add column if not exists theme_accent text;
alter table bm_shops add column if not exists theme_bg text;
alter table bm_shops add column if not exists logo_id bigint references bm_images(id) on delete set null;
-- v10: the platform owner's phones (Beauty Mafia Admin app) for the "Nuevo salón" push. Registered only from a
-- super-admin session (/api/super); email = the super-admin email at registration time.
create table if not exists bm_super_devices (
  id serial primary key,
  email text not null,
  token text not null unique,
  platform text not null default 'android',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- v10: what the platform owner did from /super that cannot be undone (e.g. a shop deleted). No foreign key, so
-- the entry outlives the shop it names.
create table if not exists bm_admin_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  shop_id int,
  shop_slug text not null default '',
  shop_name text not null default '',
  detail jsonb not null default '{}'::jsonb
);
create index if not exists bm_admin_log_at on bm_admin_log (at desc);
-- Beauty Mafia: kind of business chosen at sign-up (src/lib/business.ts), shapes the default services and copy.
alter table bm_shops add column if not exists business_type text not null default 'salon';
-- v11: Servicios por profesional. Each professional keeps her own services (name, price, duration). The approved
-- version (name/price/duration, null name = never approved) is what clients see; a change waits in pending_* until
-- the owner approves it (pending_action 'save' or 'delete'). A rejected new service keeps rejected_at so she sees it.
create table if not exists bm_barber_services (
  id serial primary key,
  shop_id int not null references bm_shops(id) on delete cascade,
  barber_id int not null references bm_barbers(id) on delete cascade,
  base_service_id int references bm_services(id) on delete set null,
  name text,
  description text not null default '',
  price int,
  duration int,
  approved_at timestamptz,
  pending_action text check (pending_action in ('save', 'delete')),
  pending_name text,
  pending_description text,
  pending_price int,
  pending_duration int,
  pending_at timestamptz,
  rejected_at timestamptz,
  rejected_note text not null default '',
  sort int not null default 0,
  deleted boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists bm_barber_services_shop on bm_barber_services (shop_id, barber_id);
alter table bm_bookings add column if not exists barber_service_id int
`;

const RLS = ["bm_shops", "bm_images", "bm_barbers", "bm_services", "bm_blocks", "bm_bookings", "bm_codes", "bm_wa_chats", "bm_wa_events", "bm_subscriptions", "bm_payments", "bm_barber_devices", "bm_client_notes", "bm_auth_failures", "bm_products", "bm_sales", "bm_wallet_passes", "bm_wallet_notices", "bm_stamp_codes", "bm_super_devices", "bm_admin_log", "bm_barber_services"];

/** Shop 1: the platform's demo salon (exempt). Its professionals, services and photos come from scripts/seed-demo.mjs. */
async function createDemoShop(client: PoolClient) {
  await client.query(`insert into bm_shops (id, slug, shop_name, tagline, city, owner_email, plan_status, exempt, business_type)
    values (1, '${DEMO_SLUG}', 'Beauty Mafia Studio', 'Uñas, pestañas y cejas en Los Ángeles', 'Los Ángeles', 'cristian.chavarria26@gmail.com', 'active', true, 'salon') on conflict (id) do nothing`);
}

async function bumpSequences(client: PoolClient) {
  for (const table of ["bm_shops", "bm_images", "bm_barbers", "bm_services", "bm_blocks", "bm_bookings", "bm_payments", "bm_products", "bm_sales"]) {
    const floor = table === "bm_shops" || table === "bm_payments" ? 1 : ID_FLOOR;
    await client.query(`select setval(pg_get_serial_sequence('${table}', 'id'), greatest(coalesce((select max(id) from ${table}), 1), ${floor}))`);
  }
}

/** Every platform table, for qualifying SQL (see db.ts). */
export const PLATFORM_TABLES = RLS;

/**
 * Runs as ONE transaction (works through Supabase's transaction pooler, where session settings and
 * session-level locks do not stick to one connection): a transaction-scoped advisory lock serialises
 * concurrent cold starts, SET LOCAL points unqualified DDL at the platform schema.
 */
export async function migrate(client: PoolClient) {
  // Fast path (two quick reads): the schema is already at this version.
  const meta = await client.query(`select to_regclass('${SCHEMA}.bm_meta') is not null as ok`);
  if (meta.rows[0]?.ok) {
    const current = await client.query(`select coalesce(max(version), 0) as v from ${SCHEMA}.bm_meta`);
    if (Number(current.rows[0]?.v) >= SCHEMA_VERSION) return;
  }
  await client.query("begin");
  try {
    await client.query("select pg_advisory_xact_lock(7270117)");
    await client.query("create extension if not exists btree_gist");
    await client.query(`create schema if not exists ${SCHEMA}`);
    await client.query(`set local search_path to ${SCHEMA}, public, extensions`);
    // Statements one by one (some drivers refuse several commands with parameters).
    for (const statement of TABLES.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)) await client.query(statement);
    const { rows } = await client.query("select 1 from bm_shops where id = 1");
    if (!rows.length) {
      await createDemoShop(client);
      await bumpSequences(client);
    }
    await client.query("update bm_shops set email_verified_at = now() where exempt and email_verified_at is null");
    await client.query(`insert into bm_subscriptions (shop_id, manual_status, trial_ends_at) select id, true, null from bm_shops where exempt on conflict (shop_id) do nothing`);
    for (const table of RLS) await client.query(`alter table ${table} enable row level security`);
    await client.query("create table if not exists bm_meta (version int primary key, applied_at timestamptz not null default now())");
    await client.query("alter table bm_meta enable row level security");
    await client.query("insert into bm_meta (version) values ($1) on conflict do nothing", [SCHEMA_VERSION]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

/** Barber Mafia's "copy shop 1 from the old app" does not apply here: Beauty Mafia never had a single-shop app. */
export async function resyncLegacyShop(_client: PoolClient) {
  return { ok: false as const, error: "Beauty Mafia no tiene una app anterior que copiar." };
}
