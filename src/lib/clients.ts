// Clientes: the shop's client registry (owner panel › Clientes, barber app › Clientes) and its CSV export.
// A client is the same key the ficha del cliente, the private notes and the sellos use: the phone ("+569…")
// inside the shop. Walk-ins booked without a phone are grouped by their name (trimmed, lower case, single
// spaces), exactly like the ficha's "nombre:<name>" key; names shorter than 2 letters are skipped.
// Every query is scoped to one shop. For a barber (barberId given) only that barber's bookings are read, so
// the list holds only clients with at least one booking with him, and visits / spent / last / next are his.
// Sellos and Google Wallet are shop-level (one card per client per shop), as everywhere else.
import { q } from "./db";
import { addDays, todayInChile } from "./time";
import type { Settings } from "./types";
import { walletOffered } from "./wallet";

export type ClientRow = {
  key: string; phone: string; name: string;
  visits: number; bookings: number; cancelled: number;
  lastVisit: string | null; daysAway: number | null;
  next: { date: string; time: string; service: string; barber: string } | null;
  spent: number; barber: string;
  /** Sellos since the last free cut (only when the shop's stamp card is on), and whether the next one is free. */
  stamps: number | null; stampsDue: boolean;
  /** The client has a Google Wallet loyalty object for this shop (created when they opened the save link). */
  wallet: boolean;
};

const KEY = "case when b.client_phone <> '' then b.client_phone else 'nombre:' || lower(regexp_replace(trim(b.client_name), '\\s+', ' ', 'g')) end";
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const LOST_DAYS = 30;

export async function clientList(shop: Pick<Settings, "id" | "stampsEvery">, barberId?: number) {
  const today = todayInChile();
  const params: unknown[] = [shop.id, today];
  if (barberId !== undefined) params.push(barberId);
  const mine = barberId !== undefined ? "and b.barber_id = $3::int" : "";
  const rows = await q<Record<string, unknown>>(
    `with s as (
       select booking_id, sum(total)::bigint as t from bm_sales where shop_id = $1 and booking_id is not null group by booking_id
     ), k as (
       select b.*, ${KEY} as ckey, coalesce(s.t, 0) as products from bm_bookings b left join s on s.booking_id = b.id
        where b.shop_id = $1 ${mine} and (b.client_phone <> '' or length(trim(b.client_name)) >= 2)
     ), g as (
       select ckey, max(client_phone) as phone,
              (array_agg(client_name order by day desc, start_min desc, id desc))[1] as name,
              (array_agg(barber_name order by day desc, start_min desc, id desc) filter (where status <> 'cancelada'))[1] as barber,
              count(*)::int as bookings,
              count(*) filter (where status = 'realizada')::int as visits,
              count(*) filter (where status = 'cancelada')::int as cancelled,
              to_char(max(day) filter (where status = 'realizada'), 'YYYY-MM-DD') as last_visit,
              coalesce(sum(coalesce(charged, price) + coalesce(tip, 0) + products) filter (where status = 'realizada'), 0)::bigint as spent,
              (array_agg(to_char(day, 'YYYY-MM-DD') order by day, start_min) filter (where status = 'confirmada' and day >= $2::date))[1] as next_day,
              (array_agg(start_min order by day, start_min) filter (where status = 'confirmada' and day >= $2::date))[1] as next_min,
              (array_agg(service_name order by day, start_min) filter (where status = 'confirmada' and day >= $2::date))[1] as next_service,
              (array_agg(barber_name order by day, start_min) filter (where status = 'confirmada' and day >= $2::date))[1] as next_barber
         from k group by ckey
     ), st as (
       select client_phone, count(*) filter (where status = 'realizada' and stamp_ok and not free_reward and (day + make_interval(mins => start_min)) > coalesce(last_free, '-infinity'::timestamp))::int as n
         from (select client_phone, status, stamp_ok, free_reward, day, start_min,
                      max(case when free_reward and status = 'realizada' then day + make_interval(mins => start_min) end) over (partition by client_phone) as last_free
                 from bm_bookings where shop_id = $1 and client_phone <> '') z
        group by client_phone
     )
     select g.*, st.n as stamps, (w.client_phone is not null) as wallet
       from g
       left join st on st.client_phone = g.phone and g.phone <> ''
       left join bm_wallet_passes w on w.shop_id = $1 and w.client_phone = g.phone and g.phone <> ''
      order by g.last_visit desc nulls last, g.name
      limit 5000`, params);
  const every = shop.stampsEvery > 0 ? shop.stampsEvery : 0;
  const offered = walletOffered(shop);
  const dayMs = (d: string) => Date.parse(`${d}T12:00:00Z`);
  const clients: ClientRow[] = rows.map((r) => {
    const phone = String(r.phone ?? "");
    const lastVisit = r.last_visit ? String(r.last_visit) : null;
    const stamps = every && phone ? Number(r.stamps) || 0 : null;
    return {
      key: String(r.ckey), phone, name: String(r.name ?? ""),
      visits: Number(r.visits) || 0, bookings: Number(r.bookings) || 0, cancelled: Number(r.cancelled) || 0,
      lastVisit, daysAway: lastVisit ? Math.round((dayMs(today) - dayMs(lastVisit)) / 86_400_000) : null,
      next: r.next_day ? { date: String(r.next_day), time: hhmm(Number(r.next_min) || 0), service: String(r.next_service ?? ""), barber: String(r.next_barber ?? "") } : null,
      spent: Number(r.spent) || 0, barber: String(r.barber ?? ""),
      stamps, stampsDue: stamps !== null && stamps >= every,
      wallet: offered && Boolean(r.wallet),
    };
  });
  return { today, lostDays: LOST_DAYS, lostBefore: addDays(today, -LOST_DAYS), stampsEvery: every, wallet: offered, clients };
}

// ——— CSV (owner only) ———
/** "+56912345678" → "56912345678": spreadsheets read a leading "+" as a formula, digits stay a plain value. */
const csvPhone = (p: string) => p.replace(/\D/g, "");
/** Quotes every cell; a cell starting with = + - @ (or a tab/CR) gets a leading apostrophe (CSV injection). */
function cell(value: unknown) {
  let v = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return `"${v.replace(/"/g, '""')}"`;
}
const cleanName = (name: string) => name.replace(/^\(.*?\)\s*/, "").trim() || name;

/** Semicolon-separated with a UTF-8 BOM, which is what Excel in Spanish (Chile) opens straight into columns. */
export async function clientsCsv(shop: Pick<Settings, "id" | "stampsEvery" | "slug">) {
  const data = await clientList(shop);
  const head = ["Nombre", "Teléfono", "Visitas realizadas", "Última visita", "Días sin venir", "Próxima hora", "Servicio próxima hora", "Último profesional", "Total gastado (CLP)", "Reservas canceladas"];
  if (data.stampsEvery) head.push(`Sellos (de ${data.stampsEvery})`);
  if (data.wallet) head.push("Google Wallet");
  const lines = [head.map(cell).join(";")];
  for (const c of data.clients) {
    const row: unknown[] = [cleanName(c.name), csvPhone(c.phone), c.visits, c.lastVisit ?? "", c.daysAway ?? "", c.next ? `${c.next.date} ${c.next.time}` : "", c.next?.service ?? "", c.barber, c.spent, c.cancelled];
    if (data.stampsEvery) row.push(c.stamps ?? "");
    if (data.wallet) row.push(c.wallet ? "Sí" : "No");
    lines.push(row.map(cell).join(";"));
  }
  return { filename: `clientes-${shop.slug}-${data.today}.csv`, count: data.clients.length, csv: `\uFEFF${lines.join("\r\n")}\r\n` };
}
