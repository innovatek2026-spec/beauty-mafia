"use client";

// Clientes: every client of the shop (owner) or of the barber (his own), with search, filters and sort.
// A tap opens the existing ficha del cliente (StaffSheets › ClientSheet) through the app's own sheet state.
// "Invitar a volver" keeps the existing LostClientsView as a second view of the same tab.
import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, ChevronRight, Download, Search, Stamp, Users, UserX, Wallet } from "lucide-react";
import { price, shortDate } from "./panel-kit";
import { LostClientsView } from "./caja-ui";
import type { Post } from "./staff-tools";

type Row = {
  key: string; phone: string; name: string; visits: number; bookings: number; cancelled: number;
  lastVisit: string | null; daysAway: number | null; next: { date: string; time: string; service: string; barber: string } | null;
  spent: number; barber: string; stamps: number | null; stampsDue: boolean; wallet: boolean;
};
type List = { today: string; lostDays: number; lostBefore: string; stampsEvery: number; wallet: boolean; clients: Row[] };
type Filter = "todos" | "agendados" | "novuelven";
type Sort = "ultima" | "visitas" | "nombre";

const clean = (name: string) => name.replace(/^\(.*?\)\s*/, "").trim() || name;
const first = (name: string) => clean(name).split(/\s+/)[0] || name;
/** "+56912345678" → "+56 9 1234 5678" (other numbers as they are). */
export function prettyPhone(p: string) {
  const m = p.match(/^\+569(\d{4})(\d{4})$/);
  return m ? `+56 9 ${m[1]} ${m[2]}` : p;
}
const fold = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const PAGE = 120;

export function ClientsView({ post, owner, shopName, slug, say, onOpen }: {
  post: Post; owner: boolean; shopName: string; slug: string; say: (t: string) => void;
  onOpen: (c: { phone: string; name: string }) => void;
}) {
  const [view, setView] = useState<"lista" | "invitar">("lista");
  const [data, setData] = useState<List | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("todos");
  const [sort, setSort] = useState<Sort>("ultima");
  const [shown, setShown] = useState(PAGE);
  const [exporting, setExporting] = useState(false);
  const load = useCallback(() => post<List>({ action: "clientList" }).then((d) => { setData(d); setError(""); }).catch((e) => setError(e instanceof Error ? e.message : "No pudimos cargar tus clientes.")), [post]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setShown(PAGE); }, [search, filter, sort]);

  const lost = useCallback((c: Row) => Boolean(data && c.lastVisit && c.lastVisit <= data.lostBefore && !c.next), [data]);
  const counts = useMemo(() => {
    const all = data?.clients ?? [];
    return { todos: all.length, agendados: all.filter((c) => c.next).length, novuelven: all.filter(lost).length };
  }, [data, lost]);
  const list = useMemo(() => {
    if (!data) return [];
    const term = fold(search.trim());
    const digits = search.replace(/\D/g, "");
    let rows = data.clients.filter((c) => filter === "todos" || (filter === "agendados" ? Boolean(c.next) : lost(c)));
    if (term) rows = rows.filter((c) => fold(clean(c.name)).includes(term) || (digits.length >= 3 && c.phone.replace(/\D/g, "").includes(digits)));
    const byName = (a: Row, b: Row) => clean(a.name).localeCompare(clean(b.name), "es");
    const sorted = [...rows];
    if (sort === "nombre") sorted.sort(byName);
    else if (sort === "visitas") sorted.sort((a, b) => b.visits - a.visits || (b.lastVisit ?? "").localeCompare(a.lastVisit ?? "") || byName(a, b));
    else if (filter === "agendados") sorted.sort((a, b) => `${a.next?.date} ${a.next?.time}`.localeCompare(`${b.next?.date} ${b.next?.time}`));
    else sorted.sort((a, b) => (b.lastVisit ?? "").localeCompare(a.lastVisit ?? "") || (b.next ? 1 : 0) - (a.next ? 1 : 0) || byName(a, b));
    return sorted;
  }, [data, search, filter, sort, lost]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const r = await post<{ filename: string; csv: string; count: number }>({ action: "clientsCsv" });
      const url = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url; a.download = r.filename; document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      say(`CSV descargado · ${r.count} cliente${r.count === 1 ? "" : "s"}`);
    } catch (e) { say(e instanceof Error ? e.message : "No se pudo exportar."); }
    setExporting(false);
  };

  return (
    <section className="pk-section cl">
      <div className="pk-seg cl-views">
        <button type="button" className={view === "lista" ? "active" : ""} onClick={() => setView("lista")}><Users size={14} aria-hidden="true" /> {owner ? "Todos los clientes" : "Mis clientes"}</button>
        <button type="button" className={view === "invitar" ? "active" : ""} onClick={() => setView("invitar")}><UserX size={14} aria-hidden="true" /> No vuelven</button>
      </div>
      {view === "invitar" ? <LostClientsView post={post} shopName={shopName} slug={slug} showBarber={owner} say={say} /> : (<>
        <div className="cl-tools">
          <div className="cl-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nombre o teléfono" aria-label="Buscar cliente" enterKeyHint="search" />
          </div>
          <div className="pk-chips" role="tablist" aria-label="Filtrar clientes">
            {([["todos", "Todos"], ["agendados", "Con hora agendada"], ["novuelven", `No vuelven (+${data?.lostDays ?? 30} días)`]] as [Filter, string][]).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={filter === id} className={filter === id ? "active" : ""} onClick={() => setFilter(id)}>{label} <em>{counts[id]}</em></button>
            ))}
          </div>
          <div className="cl-bar">
            <label className="pk-inline pk-sort">Ordenar
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Ordenar clientes">
                <option value="ultima">Última visita</option>
                <option value="visitas">Más visitas</option>
                <option value="nombre">Nombre</option>
              </select>
            </label>
            {owner && <button type="button" className="pk-btn small ghost cl-csv" disabled={exporting || !data?.clients.length} onClick={() => void exportCsv()}><Download size={15} aria-hidden="true" /> {exporting ? "Exportando…" : "Exportar CSV"}</button>}
          </div>
        </div>
        {error ? <p className="pk-error">{error}</p> : !data ? <p className="pk-loading">Cargando clientes…</p> : data.clients.length === 0 ? (
          <p className="pk-muted pk-empty">{owner ? "Todavía no tienes clientes. Aparecen aquí con su primera reserva." : "Todavía no tienes clientes. Aparecen aquí con su primera reserva contigo."}</p>
        ) : list.length === 0 ? <p className="pk-muted pk-empty">Ningún cliente coincide{search.trim() ? ` con «${search.trim()}»` : ""}.</p> : (<>
          <p className="pk-muted cl-count">{list.length} de {data.clients.length} cliente{data.clients.length === 1 ? "" : "s"}{owner ? "" : " (con al menos una reserva contigo)"}</p>
          <ul className="cl-list">
            {list.slice(0, shown).map((c) => (
              <li key={c.key}>
                <button type="button" className="cl-row" onClick={() => onOpen({ phone: c.phone, name: c.name })} aria-label={`Abrir ficha de ${clean(c.name)}`}>
                  <span className="cl-main">
                    <b>{clean(c.name)}</b>
                    <small>{c.phone ? prettyPhone(c.phone) : "Sin teléfono (en el local)"}</small>
                    <small>{c.visits} {c.visits === 1 ? "visita" : "visitas"}{c.lastVisit ? ` · Última: ${shortDate(c.lastVisit)}` : " · Sin visitas realizadas"}{owner && c.barber ? ` · ${first(c.barber)}` : ""}</small>
                    {(c.next || c.stamps !== null || c.wallet || lost(c)) && (
                      <span className="cl-tags">
                        {c.next && <em className="cl-next"><CalendarClock size={12} aria-hidden="true" /> {shortDate(c.next.date)} {c.next.time}</em>}
                        {lost(c) && <em className="cl-lost">{c.daysAway} días sin venir</em>}
                        {c.stamps !== null && <em className={`cl-stamps ${c.stampsDue ? "due" : ""}`}><Stamp size={12} aria-hidden="true" /> {c.stampsDue ? "¡Servicio gratis!" : `${Math.min(c.stamps, data.stampsEvery)}/${data.stampsEvery}`}</em>}
                        {c.wallet && <em className="cl-wallet"><Wallet size={12} aria-hidden="true" /> Wallet</em>}
                      </span>
                    )}
                  </span>
                  <span className="cl-side"><strong>{price(c.spent)}</strong><small>gastado</small><ChevronRight size={16} aria-hidden="true" /></span>
                </button>
              </li>
            ))}
          </ul>
          {list.length > shown && <button type="button" className="pk-btn wide ghost" onClick={() => setShown(shown + PAGE)}>Ver más ({list.length - shown})</button>}
        </>)}
      </>)}
    </section>
  );
}
