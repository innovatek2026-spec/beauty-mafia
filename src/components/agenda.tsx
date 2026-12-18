"use client";

// Calendar-style agenda (like a calendar app's day view): hours down the left, bookings as blocks.
// Used by the barber app (/profesional, first tab) and the owner panel (columns per barber).
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, ChevronLeft, ChevronRight, Phone, UserRound, X } from "lucide-react";
import type { Block, Booking, Schedule } from "@/lib/types";
import { BookingList, DAY_NAMES, shortDate } from "./panel-kit";

const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DAY_LETTER = ["D", "L", "M", "X", "J", "V", "S"];
/** Pleasant, saturated colors that read well with white text on the dark panel. */
const PALETTE = ["#2E86DE", "#8E44AD", "#16A085", "#C0392B", "#D35400", "#4B5BC4", "#B03A6F", "#3D8B47", "#A0522D", "#5D6D7E", "#D63384", "#0E7C9B"];

/** Same client → same color (hashed from the phone digits, or the name when there is no phone). */
export function clientColor(b: Pick<Booking, "phone" | "name">) {
  const digits = (b.phone || "").replace(/\D/g, "").slice(-9);
  const key = digits.length >= 6 ? digits : (b.name || "").trim().toLowerCase();
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return PALETTE[(h >>> 0) % PALETTE.length];
}

/** "(Demo) Juan Pérez" → "Juan": for narrow columns and the call button. */
const firstName = (name: string) => name.replace(/^\(.*?\)\s*/, "").trim().split(/\s+/)[0] || name;
/** "(Demo) Juan Pérez" → "Juan P." for the owner's barber columns. */
const shortName = (name: string) => { const w = name.replace(/^\(.*?\)\s*/, "").trim().split(/\s+/); return w.length > 1 ? `${w[0]} ${w[1][0]}.` : w[0] || name; };
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const dateObj = (d: string) => new Date(`${d}T12:00:00Z`);
const dow = (d: string) => dateObj(d).getUTCDay();
export function shiftDate(d: string, days: number) { const v = dateObj(d); v.setUTCDate(v.getUTCDate() + days); return v.toISOString().slice(0, 10); }
const weekStart = (d: string) => shiftDate(d, -((dow(d) + 6) % 7)); // Monday
const longDate = (d: string) => { const v = dateObj(d); return `${DAY_NAMES[v.getUTCDay()]} ${v.getUTCDate()} de ${MONTHS_LONG[v.getUTCMonth()]}`; };

/** Minutes since midnight now in Chile (the shop's clock, whatever the phone's zone). */
function chileNow() {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    return get("hour") * 60 + get("minute");
  } catch { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); }
}

/** Visible hours of a day: the opening hours (10–20 when closed/unknown), widened to fit its bookings. */
function dayRange(schedules: Schedule[], day: string, bookings: Booking[]) {
  let start = 24 * 60, end = 0;
  for (const s of schedules) { const d = s?.[dow(day)]; if (d?.open) { start = Math.min(start, toMin(d.start)); end = Math.max(end, toMin(d.end)); } }
  if (end <= start) { start = 10 * 60; end = 20 * 60; }
  for (const b of bookings) { start = Math.min(start, toMin(b.time)); end = Math.max(end, toMin(b.endTime || b.time) || toMin(b.time) + (b.duration || 30)); }
  return { start: Math.floor(start / 60) * 60, end: Math.min(24 * 60, Math.ceil(end / 60) * 60) };
}

/** Side-by-side lanes for bookings that overlap (e.g. a cancelled one and its replacement). */
function lanes(list: Booking[]) {
  const sorted = [...list].sort((a, b) => toMin(a.time) - toMin(b.time) || a.id - b.id);
  const out = new Map<number, { lane: number; of: number }>();
  let group: Booking[] = [], groupEnd = -1, laneEnds: number[] = [];
  const flush = () => { const of = Math.max(1, laneEnds.length); for (const b of group) out.set(b.id, { lane: out.get(b.id)!.lane, of }); group = []; laneEnds = []; };
  for (const b of sorted) {
    const s = toMin(b.time), e = Math.max(s + 15, toMin(b.endTime || b.time) || s + (b.duration || 30));
    if (s >= groupEnd && group.length) flush();
    let lane = laneEnds.findIndex((x) => x <= s);
    if (lane < 0) { lane = laneEnds.length; laneEnds.push(e); } else laneEnds[lane] = e;
    out.set(b.id, { lane, of: 1 });
    group.push(b); groupEnd = Math.max(groupEnd, e);
  }
  if (group.length) flush();
  return out;
}

type Status = "pendiente" | "confirmada" | "realizada" | "cancelada";
const statusOf = (b: Booking): Status => (b.status === "cancelada" ? "cancelada" : b.status === "realizada" ? "realizada" : b.status === "pendiente_pago" ? "pendiente" : b.barberConfirmed || b.rsvp === "voy" ? "confirmada" : "pendiente");
const STATUS_TEXT: Record<Status, string> = { pendiente: "Pendiente", confirmada: "Confirmada", realizada: "Realizada", cancelada: "Cancelada" };

export type AgendaColumn = { id: number; name: string; schedule: Schedule };

const SLOT_PX = 34; // one 30-minute row

export function Agenda({ bookings, blocks = [], today, columns, onOpen, allowWeek = true, onSlot, ghost }: {
  bookings: Booking[]; blocks?: Block[]; today: string;
  /** One column per barber in the day view (the barber app passes just its own barber). */
  columns: AgendaColumn[];
  onOpen: (b: Booking) => void; allowWeek?: boolean;
  /** Tap on an empty part of a column: that barber, day and time (snapped to 15 minutes). */
  onSlot?: (barberId: number, date: string, time: string) => void;
  /** The slot being booked/blocked (drawn as a dashed box while its sheet is open). */
  ghost?: { barberId: number; date: string; time: string } | null;
}) {
  const [day, setDay] = useState(today);
  const [mode, setMode] = useState<"dia" | "semana">("dia");
  // Realizadas leave the agenda once marked (view only: the rows stay for stamps, clients, caja and earnings,
  // and the slot stays taken for new bookings). "Ver realizadas (N)" shows them again. Default: hidden.
  const [showDone, setShowDone] = useState(false);
  const [now, setNow] = useState(() => chileNow());
  const scroller = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef("");
  useEffect(() => { const t = window.setInterval(() => setNow(chileNow()), 60_000); return () => window.clearInterval(t); }, []);
  const week = useMemo(() => Array.from({ length: 7 }, (_, i) => shiftDate(weekStart(day), i)), [day]);
  const byDay = useMemo(() => { const m = new Map<string, Booking[]>(); for (const b of bookings) { if (b.status === "cancelada") continue; const l = m.get(b.date) ?? []; l.push(b); m.set(b.date, l); } return m; }, [bookings]);
  const busy = (d: string) => (byDay.get(d) ?? []).some((b) => b.status !== "cancelada");
  const schedules = columns.map((c) => c.schedule);
  const week7 = mode === "semana" && allowWeek && columns.length === 1;
  const visibleDays = week7 ? week : [day];
  const range = useMemo(() => {
    const rs = visibleDays.map((d) => dayRange(schedules, d, byDay.get(d) ?? []));
    return { start: Math.min(...rs.map((r) => r.start)), end: Math.max(...rs.map((r) => r.end)) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleDays.join(), bookings, columns]);
  const px = (m: number) => ((m - range.start) / 30) * SLOT_PX;
  const height = px(range.end);
  const showsToday = visibleDays.includes(today);

  // Scroll to the current hour on today (else to the first booking, else the top) when the view changes.
  useEffect(() => {
    const key = `${mode}|${day}|${range.start}`;
    if (!scroller.current || scrolledFor.current === key) return;
    scrolledFor.current = key;
    const first = visibleDays.flatMap((d) => byDay.get(d) ?? []).filter((b) => b.status !== "cancelada").map((b) => toMin(b.time)).sort((a, b) => a - b)[0];
    const target = showsToday && now >= range.start && now <= range.end ? now - 60 : first !== undefined ? first - 30 : range.start;
    scroller.current.scrollTo({ top: Math.max(0, px(target)), behavior: "auto" });
  });

  const colIds = new Set(columns.map((c) => c.id));
  const doneCount = visibleDays.reduce((n, d) => n + (byDay.get(d) ?? []).filter((b) => b.status === "realizada" && colIds.has(b.barberId)).length, 0);
  const step = week7 ? 7 : 1;
  const hours: number[] = [];
  for (let m = range.start; m <= range.end; m += 30) hours.push(m);

  // Columns of the grid: days (week view) or barbers (day view).
  const cols = week7
    ? week.map((d) => ({ key: d, label: `${DAY_LETTER[dow(d)]} ${dateObj(d).getUTCDate()}`, date: d, barberId: columns[0]?.id, schedule: columns[0]?.schedule }))
    : columns.map((c) => ({ key: String(c.id), label: c.name.split(" ")[0], date: day, barberId: c.id, schedule: c.schedule }));
  const multi = cols.length > 1;

  return (
    <div className={`ag ${week7 ? "ag-week" : ""}`}>
      <div className="ag-top">
        <button type="button" className="pk-icon" aria-label={week7 ? "Semana anterior" : "Día anterior"} onClick={() => setDay(shiftDate(day, -step))}><ChevronLeft size={18} /></button>
        <div className="ag-title">
          <strong>{week7 ? `Semana del ${dateObj(week[0]).getUTCDate()} ${MONTHS_LONG[dateObj(week[0]).getUTCMonth()].slice(0, 3)}` : longDate(day)}</strong>
          {!week7 && day === today && <small>Hoy</small>}
        </div>
        <button type="button" className="pk-icon" aria-label={week7 ? "Semana siguiente" : "Día siguiente"} onClick={() => setDay(shiftDate(day, step))}><ChevronRight size={18} /></button>
      </div>
      <div className="ag-bar">
        <button type="button" className={`ag-today ${day === today ? "on" : ""}`} onClick={() => setDay(today)}>Hoy</button>
        {allowWeek && columns.length === 1 && (
          <div className="pk-seg ag-mode">
            <button type="button" className={!week7 ? "active" : ""} onClick={() => setMode("dia")}>Día</button>
            <button type="button" className={week7 ? "active" : ""} onClick={() => setMode("semana")}>Semana</button>
          </div>
        )}
        {doneCount > 0 && (
          <button type="button" className={`ag-done-toggle ${showDone ? "on" : ""}`} aria-pressed={showDone} onClick={() => setShowDone(!showDone)}>
            {showDone ? `Ocultar (${doneCount})` : `Ver realizadas (${doneCount})`}
          </button>
        )}
      </div>
      {!week7 && (
        <div className="ag-strip" role="tablist" aria-label="Días de la semana">
          {week.map((d) => (
            <button key={d} type="button" role="tab" aria-selected={d === day} className={`${d === day ? "on" : ""} ${d === today ? "today" : ""} ${d < today ? "past" : ""}`} onClick={() => setDay(d)}>
              <small>{DAY_LETTER[dow(d)]}</small>
              <strong>{dateObj(d).getUTCDate()}</strong>
              <i className={busy(d) ? "dot" : "nodot"} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
      <div className="ag-scroll" ref={scroller}>
        {(multi || week7) && (
          <div className="ag-heads" style={{ gridTemplateColumns: `44px repeat(${cols.length}, minmax(${week7 ? 0 : 104}px, 1fr))` }}>
            <span />
            {cols.map((c) => <button key={c.key} type="button" className={`ag-head ${c.date === today && week7 ? "today" : ""}`} onClick={() => { if (week7) { setDay(c.date); setMode("dia"); } }}>{c.label}</button>)}
          </div>
        )}
        <div className="ag-grid" style={{ height: height + 12, gridTemplateColumns: `44px repeat(${cols.length}, minmax(${week7 || !multi ? 0 : 104}px, 1fr))` }}>
          <div className="ag-hours">
            {hours.map((m) => <span key={m} style={{ top: px(m) }} className={m % 60 ? "half" : ""}>{m % 60 ? "" : hhmm(m)}</span>)}
          </div>
          {cols.map((c) => {
            const all = (byDay.get(c.date) ?? []).filter((b) => b.barberId === c.barberId);
            const list = showDone ? all : all.filter((b) => b.status !== "realizada");
            const hidden = showDone ? [] : all.filter((b) => b.status === "realizada");
            const lane = lanes(list);
            const dayHours = c.schedule?.[dow(c.date)];
            const closed = !dayHours?.open;
            const dayBlocks = blocks.filter((k) => k.startDate <= c.date && k.endDate >= c.date && (k.barberId === null || k.barberId === c.barberId));
            return (
              <div key={c.key} className={`ag-col ${c.date === today ? "is-today" : ""} ${onSlot ? "tappable" : ""}`}
                onClick={onSlot && c.barberId ? (e) => {
                  if ((e.target as HTMLElement).closest(".ag-ev, .ag-taken")) return;
                  const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
                  const m = Math.min(range.end - 15, Math.max(range.start, range.start + Math.floor(((y / SLOT_PX) * 30) / 15) * 15));
                  onSlot(c.barberId, c.date, hhmm(m));
                } : undefined}>
                {hours.map((m) => <i key={m} className={`ag-line ${m % 60 ? "half" : ""}`} style={{ top: px(m) }} />)}
                {closed ? <div className="ag-off" style={{ top: 0, height }}><span>Libre</span></div> : (<>
                  {toMin(dayHours.start) > range.start && <div className="ag-off" style={{ top: 0, height: px(toMin(dayHours.start)) }} />}
                  {toMin(dayHours.end) < range.end && <div className="ag-off" style={{ top: px(toMin(dayHours.end)), height: height - px(toMin(dayHours.end)) }} />}
                  {dayHours.breaks.map((br, i) => <div key={i} className="ag-off ag-break" style={{ top: px(toMin(br.start)), height: px(toMin(br.end)) - px(toMin(br.start)) }}><span>{week7 ? "" : "Descanso"}</span></div>)}
                </>)}
                {dayBlocks.map((k) => {
                  const s = k.startTime ? toMin(k.startTime) : range.start, e = k.endTime ? toMin(k.endTime) : range.end;
                  return <div key={k.id} className="ag-off ag-blocked" style={{ top: px(Math.max(s, range.start)), height: px(Math.min(e, range.end)) - px(Math.max(s, range.start)) }}><span>{week7 ? "" : k.reason || "Bloqueado"}</span></div>;
                })}
                {hidden.map((b) => {
                  // A hidden Realizada still holds its time: a faint, unlabeled mark that swallows the tap.
                  const s = toMin(b.time), e = Math.max(s + 15, toMin(b.endTime || b.time) || s + (b.duration || 30));
                  return <div key={`t${b.id}`} className="ag-taken" aria-hidden="true" title="Hora ocupada (realizada)" style={{ top: px(s) + 1, height: px(e) - px(s) - 2 }} />;
                })}
                {list.map((b) => {
                  const s = toMin(b.time), e = Math.max(s + 15, toMin(b.endTime || b.time) || s + (b.duration || 30));
                  const st = statusOf(b);
                  const l = lane.get(b.id) ?? { lane: 0, of: 1 };
                  const tall = px(e) - px(s);
                  return (
                    <button key={b.id} type="button" className={`ag-ev st-${st} ${tall < 44 ? "short" : ""} ${b.source === "manual" ? "manual" : ""}`}
                      style={{ top: px(s) + 1, height: tall - 2, left: `calc(${(l.lane / l.of) * 100}% + 2px)`, width: `calc(${100 / l.of}% - 4px)`, ["--c" as string]: clientColor(b) }}
                      onClick={() => onOpen(b)} aria-label={`${b.name}, ${b.serviceName}, ${b.time} a ${b.endTime}, ${STATUS_TEXT[st]}`}>
                      <span className="ag-ev-name">{b.rsvp === "voy" && <b className="ag-voy" title="El cliente confirmó que va">👍</b>}{b.status === "pendiente_pago" && <b className="ag-voy" title="Esperando abono">💳</b>}{st === "confirmada" && b.rsvp !== "voy" && <b className="ag-ok">✓</b>}{st === "pendiente" && <b className="ag-pend" title="Pendiente" />}{week7 ? firstName(b.name) : multi ? shortName(b.name) : b.name}</span>
                      {!week7 && <span className="ag-ev-svc">{b.serviceName}</span>}
                      <span className="ag-ev-time">{week7 ? `${st === "confirmada" ? "✓ " : ""}${b.time}` : `${b.time}–${b.endTime}`}{!week7 && !multi && tall >= 44 && st !== "confirmada" ? ` · ${STATUS_TEXT[st]}` : ""}</span>
                    </button>
                  );
                })}
                {ghost && ghost.barberId === c.barberId && ghost.date === c.date && <div className="ag-ghost" style={{ top: px(toMin(ghost.time)) + 1, height: SLOT_PX - 2 }}><span>{ghost.time}</span></div>}
                {c.date === today && now >= range.start && now <= range.end && <div className="ag-now" style={{ top: px(now) }}><i /></div>}
              </div>
            );
          })}
        </div>
        {!week7 && !multi && !(byDay.get(day) ?? []).some((b) => b.status !== "cancelada" && (showDone || b.status !== "realizada")) && <p className="ag-empty">{doneCount && !showDone ? "Todo realizado ✓" : "Sin reservas este día."}</p>}
      </div>
      <div className="ag-legend"><span><b className="ag-pend" /> Pendiente</span><span><b className="ag-ok">✓</b> Confirmada</span><span>👍 El cliente dijo «Voy»</span><span>Cada cliente, un color</span>{onSlot && <span className="ag-tip">Toca un espacio libre para agendar o bloquear</span>}</div>
    </div>
  );
}

/** The booking's detail (the same card as the list, with "Confirmar por WhatsApp", call, etc.) as a bottom sheet. */
export function BookingSheet({ booking, onClose, children }: { booking: Booking; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const tel = booking.phone ? `tel:${booking.phone.replace(/[^\d+]/g, "")}` : "";
  return (
    <div className="ag-sheet-wrap" role="dialog" aria-modal="true" aria-label={`Reserva de ${booking.name}`} onClick={onClose}>
      <div className="ag-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="ag-sheet-head">
          <span className="ag-swatch" style={{ background: clientColor(booking) }} />
          <strong>{shortDate(booking.date)} · {booking.time}–{booking.endTime}</strong>
          <button type="button" className="pk-icon" aria-label="Cerrar" onClick={onClose}><X size={18} /></button>
        </div>
        {children}
        {tel && <a className="pk-btn small ghost ag-call" href={tel}><Phone size={14} aria-hidden="true" /> Llamar a {firstName(booking.name)}</a>}
      </div>
    </div>
  );
}

/** Convenience: the sheet with the booking list card inside. */
export function BookingDetail({ booking, onClose, address, showBarber, onConfirm, onStatus, onDelete, onMove, onClient, rewards }: {
  booking: Booking; onClose: () => void; address: string; showBarber: boolean; rewards?: string[];
  onConfirm?: (id: number) => void; onStatus: (id: number, status: Booking["status"]) => void; onDelete?: (id: number) => void;
  /** "Cambiar hora" (only for active bookings). */
  onMove?: (b: Booking) => void;
  /** Tap on the client's name / "Ficha del cliente". */
  onClient?: (b: Booking) => void;
}) {
  return (
    <BookingSheet booking={booking} onClose={onClose}>
      <BookingList bookings={[booking]} showBarber={showBarber} address={address} empty="" onConfirm={onConfirm} onStatus={onStatus} onDelete={onDelete} onClient={onClient} rewards={rewards} />
      {(onMove || onClient) && (
        <div className="ag-tools">
          {onMove && booking.status === "confirmada" && <button type="button" className="pk-btn small ghost" onClick={() => onMove(booking)}><CalendarClock size={15} aria-hidden="true" /> Cambiar hora</button>}
          {onClient && <button type="button" className="pk-btn small ghost" onClick={() => onClient(booking)}><UserRound size={15} aria-hidden="true" /> Ficha del cliente</button>}
        </div>
      )}
    </BookingSheet>
  );
}
