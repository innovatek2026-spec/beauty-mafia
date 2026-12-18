"use client";

// Agenda tools shared by the barber app (/profesional) and the owner panel (/admin):
//  - tap an empty slot → "Agendar aquí" (walk-in / phone booking) or "Bloquear" (lunch, trámite…)
//  - "Recordatorios para mañana": one tap opens the barber's WhatsApp with the reminder ready
//  - "Cambiar hora" (availability-aware) + "Avisar por WhatsApp"
//  - Ficha del cliente: visits, private notes, "Agendar de nuevo"
//  - Mis ganancias: day / week / month from bookings marked "Realizada"
import { useEffect, useMemo, useState } from "react";
import { BellRing, CalendarClock, CalendarPlus, Check, Lock, NotebookPen, TrendingUp, UserRound, X } from "lucide-react";
import type { Booking } from "@/lib/types";
import { waMeLink } from "@/lib/phone";
import { cardUrl } from "@/lib/share-card";
import { movedText, reminderText } from "@/lib/wa-text";
import { openWa, price, shortDate } from "./panel-kit";
import { shiftDate } from "./agenda";
import { WhatsAppIcon } from "./whatsapp";
import { CompleteSheet } from "./caja-ui";
import { StampCard, WalletBadge, type StampInfo } from "./stamps";
import type { Product } from "@/lib/types";

export type ServiceLite = { id: number; name: string; price: number; duration: number; /** Own service: the salon service it was copied from. */ baseId?: number | null };
/** Each professional's own approved services (negative ids), by professional id; absent/empty = the salon's. */
export type OwnServices = Record<number, ServiceLite[]>;
export type BarberLite = { id: number; name: string };
/** POSTs one action to the app's endpoint (/api/barber or /api/admin). */
export type Post = <T = Record<string, unknown>>(body: Record<string, unknown>) => Promise<T>;

export type StaffSheet =
  | { kind: "slot"; barberId: number; date: string; time: string }
  | { kind: "book"; barberId: number; name?: string; phone?: string; serviceId?: number | null }
  | { kind: "move"; bookingId: number }
  | { kind: "moved"; booking: Booking }
  | { kind: "client"; phone: string; name: string }
  | { kind: "complete"; bookingId: number };

const firstName = (name: string) => name.replace(/^\(.*?\)\s*/, "").trim().split(/\s+/)[0] || name;
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const DURATIONS = [15, 20, 30, 40, 45, 60, 75, 90, 120];

export function Sheet({ title, onClose, children, icon }: { title: string; onClose: () => void; children: React.ReactNode; icon?: React.ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="ag-sheet-wrap" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="ag-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="ag-sheet-head">
          {icon}
          <strong>{title}</strong>
          <button type="button" className="pk-icon" aria-label="Cerrar" onClick={onClose}><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Day chips (two weeks from today) and the free times of that day for the barber and the service length. */
export function SlotPicker({ post, barberId, duration, ignoreId, today, value, onChange }: {
  post: Post; barberId: number; duration: number; ignoreId?: number; today: string;
  value: { date: string; time: string }; onChange: (v: { date: string; time: string }) => void;
}) {
  const [times, setTimes] = useState<string[] | null>(null);
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState("");
  const days = useMemo(() => Array.from({ length: 21 }, (_, i) => shiftDate(today, i)), [today]);
  const date = value.date || today;
  useEffect(() => {
    let live = true;
    setTimes(null); setError("");
    post<{ closed: boolean; times: string[] }>({ action: "slots", barberId, date, duration, ignoreId })
      .then((r) => { if (live) { setTimes(r.times); setClosed(r.closed); } })
      .catch((e) => { if (live) { setTimes([]); setError(e instanceof Error ? e.message : "No pudimos cargar las horas."); } });
    return () => { live = false; };
  }, [post, barberId, date, duration, ignoreId]);
  return (
    <div className="st-picker">
      <div className="st-days" role="listbox" aria-label="Día">
        {days.map((d) => {
          const v = new Date(`${d}T12:00:00Z`);
          return (
            <button key={d} type="button" role="option" aria-selected={d === date} className={d === date ? "on" : ""} onClick={() => onChange({ date: d, time: "" })}>
              <small>{d === today ? "Hoy" : ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"][v.getUTCDay()]}</small>
              <strong>{v.getUTCDate()}</strong>
            </button>
          );
        })}
      </div>
      {times === null ? <p className="pk-muted st-pad">Buscando horas libres…</p>
        : error ? <p className="pk-error">{error}</p>
        : closed ? <p className="pk-muted st-pad">No atiende este día.</p>
        : times.length === 0 ? <p className="pk-muted st-pad">Sin horas libres este día.</p>
        : (
          <div className="st-times">
            {times.map((t) => <button key={t} type="button" className={t === value.time ? "on" : ""} onClick={() => onChange({ date, time: t })}>{t}</button>)}
          </div>
        )}
    </div>
  );
}

/** "Agendar aquí": a booking added by hand. With a time from the agenda tap, or picked from the free slots. */
function BookForm({ post, services: catalog, ownServices, barbers, barberId: initialBarber, today, date: tapDate, time: tapTime, prefill, onDone }: {
  post: Post; services: ServiceLite[]; ownServices?: OwnServices; barbers?: BarberLite[]; barberId: number; today: string; date?: string; time?: string;
  prefill?: { name?: string; phone?: string; serviceId?: number | null }; onDone: (msg: string) => void;
}) {
  // A professional with her own approved services offers those (her price and duration); else the salon's.
  const listFor = (id: number) => (ownServices?.[id]?.length ? ownServices[id] : catalog);
  const pick = (list: ServiceLite[], wanted?: number | null) => list.find((s) => s.id === wanted) ?? list.find((s) => wanted != null && s.baseId === wanted) ?? list[0];
  const firstService = pick(listFor(initialBarber), prefill?.serviceId);
  const [form, setForm] = useState({ name: prefill?.name ?? "", phone: prefill?.phone ?? "", serviceId: firstService?.id ?? 0, duration: firstService?.duration ?? 30 });
  const [barberId, setBarberIdRaw] = useState(initialBarber);
  const services = listFor(barberId);
  const setBarberId = (id: number) => {
    setBarberIdRaw(id);
    const list = listFor(id);
    if (!list.some((s) => s.id === form.serviceId)) { const s = pick(list, form.serviceId); setForm((f) => ({ ...f, serviceId: s?.id ?? 0, duration: s?.duration ?? f.duration })); }
  };
  const [when, setWhen] = useState({ date: tapDate ?? "", time: tapTime ?? "" });
  const [picking, setPicking] = useState(!tapDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const service = services.find((s) => s.id === form.serviceId);
  const durations = [...new Set([...DURATIONS, form.duration])].sort((a, b) => a - b);
  if (!services.length) return <p className="pk-muted">Primero agrega servicios (pestaña Servicios del panel de la dueña).</p>;
  return (
    <form className="st-form" onSubmit={async (e) => {
      e.preventDefault();
      if (!when.date || !when.time) { setError("Elige el día y la hora."); return; }
      setBusy(true); setError("");
      try {
        await post({ action: "manualBooking", barberId, date: when.date, time: when.time, serviceId: form.serviceId, duration: form.duration, name: form.name, phone: form.phone });
        onDone(`Cita agendada: ${firstName(form.name)} · ${shortDate(when.date)} ${when.time}`);
      } catch (err) { setError(err instanceof Error ? err.message : "No se pudo agendar."); }
      setBusy(false);
    }}>
      {barbers && barbers.length > 1 && (
        <label>Profesional<select value={barberId} onChange={(e) => setBarberId(Number(e.target.value))}>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      )}
      <label>Cliente<input name="clientName" value={form.name} maxLength={100} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Nombre del cliente" required autoFocus={!prefill?.name} /></label>
      <label>WhatsApp <span className="pk-muted">(opcional)</span><input name="clientPhone" type="tel" inputMode="tel" value={form.phone} maxLength={30} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+56 9 1234 5678" /></label>
      <div className="pk-two">
        <label>Servicio<select value={form.serviceId} onChange={(e) => { const s = services.find((x) => x.id === Number(e.target.value)); setForm({ ...form, serviceId: Number(e.target.value), duration: s?.duration ?? form.duration }); }}>
          {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></label>
        <label>Duración<select value={form.duration} onChange={(e) => setForm({ ...form, duration: Number(e.target.value) })}>
          {durations.map((d) => <option key={d} value={d}>{d} min</option>)}
        </select></label>
      </div>
      {!picking && when.date ? (
        <div className="st-when">
          <CalendarClock size={18} aria-hidden="true" />
          <span><b>{shortDate(when.date)} · {when.time}–{hhmm(toMin(when.time) + form.duration)}</b>{service ? <small>{service.name} · {price(service.price)}</small> : null}</span>
          <button type="button" className="pk-link" onClick={() => setPicking(true)}>Cambiar</button>
        </div>
      ) : (
        <SlotPicker post={post} barberId={barberId} duration={form.duration} today={today} value={when} onChange={setWhen} />
      )}
      {error && <p className="pk-error">{error}</p>}
      <button className="pk-btn wide" disabled={busy || !when.time}>{busy ? "Agendando…" : "Agendar cita"}</button>
      <p className="pk-hint st-center">No se puede cruzar con otra cita ni con un bloqueo.</p>
    </form>
  );
}

/** "Bloquear": a partial block of that barber for lunch, a trámite… */
function BlockForm({ post, barberId, date, time, onDone }: { post: Post; barberId: number; date: string; time: string; onDone: (msg: string) => void }) {
  const [reason, setReason] = useState("Almuerzo");
  const [other, setOther] = useState("");
  const [length, setLength] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const end = Math.min(toMin(time) + length, 23 * 60 + 59);
  return (
    <div className="st-form">
      <p className="pk-muted st-label">Motivo</p>
      <div className="st-chips">{["Almuerzo", "Trámite", "Descanso", "Otro"].map((r) => <button key={r} type="button" className={reason === r ? "on" : ""} onClick={() => setReason(r)}>{r}</button>)}</div>
      {reason === "Otro" && <label>¿Qué es?<input value={other} maxLength={120} onChange={(e) => setOther(e.target.value)} placeholder="Ej: médico" /></label>}
      <p className="pk-muted st-label">Cuánto rato</p>
      <div className="st-chips">{[30, 60, 90, 120, 180].map((m) => <button key={m} type="button" className={length === m ? "on" : ""} onClick={() => setLength(m)}>{m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60}` : `${m / 60} h`}</button>)}</div>
      <div className="st-when"><Lock size={18} aria-hidden="true" /><span><b>{shortDate(date)} · {time}–{hhmm(end)}</b><small>Nadie podrá reservar en ese rato</small></span></div>
      {error && <p className="pk-error">{error}</p>}
      <button type="button" className="pk-btn wide" disabled={busy} onClick={async () => {
        setBusy(true); setError("");
        try {
          await post({ action: "addBlock", barberId, startDate: date, endDate: date, startTime: time, endTime: hhmm(end), reason: reason === "Otro" ? other || "Bloqueado" : reason });
          onDone(`Bloqueado ${time}–${hhmm(end)}`);
        } catch (e) { setError(e instanceof Error ? e.message : "No se pudo bloquear."); }
        setBusy(false);
      }}>{busy ? "Guardando…" : `Bloquear ${time}–${hhmm(end)}`}</button>
    </div>
  );
}

function SlotSheet({ sheet, post, services, ownServices, barbers, today, onClose, onDone }: {
  sheet: Extract<StaffSheet, { kind: "slot" }>; post: Post; services: ServiceLite[]; ownServices?: OwnServices; barbers?: BarberLite[]; today: string; onClose: () => void; onDone: (msg: string) => void;
}) {
  const [mode, setMode] = useState<"book" | "block">("book");
  const barber = barbers?.find((b) => b.id === sheet.barberId);
  return (
    <Sheet title={`${shortDate(sheet.date)} · ${sheet.time}${barber ? ` · ${firstName(barber.name)}` : ""}`} onClose={onClose} icon={<CalendarPlus size={18} className="st-accent" aria-hidden="true" />}>
      <div className="pk-seg st-seg">
        <button type="button" className={mode === "book" ? "active" : ""} onClick={() => setMode("book")}>Agendar aquí</button>
        <button type="button" className={mode === "block" ? "active" : ""} onClick={() => setMode("block")}>Bloquear</button>
      </div>
      {mode === "book"
        ? <BookForm post={post} services={services} ownServices={ownServices} barberId={sheet.barberId} today={today} date={sheet.date} time={sheet.time} onDone={onDone} />
        : <BlockForm post={post} barberId={sheet.barberId} date={sheet.date} time={sheet.time} onDone={onDone} />}
    </Sheet>
  );
}

/** The notice for the client after "Cambiar hora" (his WhatsApp chat, text ready). */
export const movedHref = (b: Booking, address: string) =>
  waMeLink(b.phone, movedText({ name: b.name, date: b.date, time: b.time, service: b.serviceName, barber: b.barberName, address, cardUrl: b.code ? cardUrl(b.code) : "" }));

function MoveSheet({ booking, post, barbers, today, onClose, onMoved }: { booking: Booking; post: Post; barbers?: BarberLite[]; today: string; onClose: () => void; onMoved: (b: Booking) => void }) {
  const [barberId, setBarberId] = useState(booking.barberId);
  const [when, setWhen] = useState({ date: booking.date >= today ? booking.date : today, time: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Sheet title={`Cambiar hora · ${firstName(booking.name)}`} onClose={onClose} icon={<CalendarClock size={18} className="st-accent" aria-hidden="true" />}>
      <p className="pk-hint">Ahora: <b>{shortDate(booking.date)} · {booking.time}–{booking.endTime}</b> · {booking.serviceName} ({booking.duration} min)</p>
      {barbers && barbers.length > 1 && (
        <label>Profesional<select value={barberId} onChange={(e) => { setBarberId(Number(e.target.value)); setWhen((w) => ({ ...w, time: "" })); }}>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      )}
      <SlotPicker post={post} barberId={barberId} duration={booking.duration} ignoreId={booking.id} today={today} value={when} onChange={setWhen} />
      {error && <p className="pk-error">{error}</p>}
      <button type="button" className="pk-btn wide" disabled={busy || !when.time} onClick={async () => {
        setBusy(true); setError("");
        try {
          const r = await post<{ booking: Booking }>({ action: "moveBooking", id: booking.id, barberId, date: when.date, time: when.time });
          onMoved(r.booking);
        } catch (e) { setError(e instanceof Error ? e.message : "No se pudo cambiar."); }
        setBusy(false);
      }}>{busy ? "Guardando…" : when.time ? `Mover a ${shortDate(when.date)} ${when.time}` : "Elige la nueva hora"}</button>
    </Sheet>
  );
}

function MovedSheet({ booking, address, onClose }: { booking: Booking; address: string; onClose: () => void }) {
  const href = booking.phone ? movedHref(booking, address) : "";
  return (
    <Sheet title="Hora cambiada" onClose={onClose} icon={<Check size={18} className="st-ok" aria-hidden="true" />}>
      <div className="st-when big"><CalendarClock size={20} aria-hidden="true" /><span><b>{shortDate(booking.date)} · {booking.time}–{booking.endTime}</b><small>{booking.name} · {booking.serviceName} con {booking.barberName}</small></span></div>
      {href ? (<>
        <p className="pk-hint">Avísale a {firstName(booking.name)}: se abre su chat con el mensaje listo (nueva hora, cómo llegar y su tarjeta).</p>
        <button type="button" className="pk-btn wide st-wa" onClick={() => { openWa(href); onClose(); }}><WhatsAppIcon size={18} /> Avisar por WhatsApp</button>
      </>) : <p className="pk-hint">Esta cita no tiene WhatsApp del cliente: avísale por otro medio.</p>}
      <button type="button" className="pk-btn wide ghost" onClick={onClose}>Listo</button>
    </Sheet>
  );
}

type Profile = {
  stamps?: StampInfo; wallet?: boolean;
  /** "Avisar en su Wallet": the client has this shop's loyalty object; last notice; 24 h cap reached. */
  walletPass?: boolean; lastNotice?: { at: string; by: string } | null; noticedToday?: boolean; nextNoticeAt?: string | null; bookUrl?: string;
  key: string; name: string; phone: string; note: string; noteUpdatedAt: string | null; visits: Booking[];
  stats: { done: number; spent: number; cancelled: number; lastVisit: string | null; next: Booking | null; lastServiceId: number | null };
};
const STATUS = { confirmada: "Agendada", realizada: "Realizada", cancelada: "Cancelada", pendiente_pago: "Esperando abono" } as const;

function ClientSheet({ who, post, showBarber, today, onClose, onBookAgain, say }: {
  who: { phone: string; name: string }; post: Post; showBarber: boolean; today: string; onClose: () => void;
  onBookAgain: (p: { name: string; phone: string; serviceId: number | null; barberId: number | null }) => void; say: (t: string) => void;
}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    post<Profile>({ action: "clientProfile", phone: who.phone, name: who.name })
      .then((p) => { setProfile(p); setNote(p.note); })
      .catch((e) => setError(e instanceof Error ? e.message : "No pudimos cargar la ficha."));
  }, [post, who.phone, who.name]);
  const name = profile?.name || who.name;
  // Google Wallet: the client's short save link (prepared when the card opens, so the tap opens it right away).
  const [walletUrl, setWalletUrl] = useState("");
  useEffect(() => {
    if (!profile?.wallet || !profile.phone) return;
    post<{ url: string }>({ action: "walletLink", phone: profile.phone }).then((r) => setWalletUrl(r.url)).catch(() => setWalletUrl(""));
  }, [post, profile?.wallet, profile?.phone]);
  return (
    <Sheet title={name.replace(/^\(.*?\)\s*/, "")} onClose={onClose} icon={<UserRound size={18} className="st-accent" aria-hidden="true" />}>
      {error ? <p className="pk-error">{error}</p> : !profile ? <p className="pk-muted st-pad">Cargando ficha…</p> : (<>
        {profile.phone && (
          <div className="st-contact">
            <button type="button" className="pk-btn small ghost" onClick={() => openWa(waMeLink(profile.phone))}><WhatsAppIcon size={14} /> {profile.phone}</button>
            <a className="pk-btn small ghost" href={`tel:${profile.phone}`}>Llamar</a>
          </div>
        )}
        <div className="st-kpis">
          <div><strong>{profile.stats.done}</strong><small>Visitas</small></div>
          <div><strong>{price(profile.stats.spent)}</strong><small>Gastado</small></div>
          <div><strong>{profile.stats.lastVisit ? shortDate(profile.stats.lastVisit) : "—"}</strong><small>Última</small></div>
        </div>
        <StampCard stamps={profile.stamps ?? null} title="Tarjeta de sellos" compact />
        {walletUrl && (
          <div className="gw-staff">
            <WalletBadge href={walletUrl} onClick={(e) => { e.preventDefault(); openWa(walletUrl); }} note="Ábrelo en el celular del cliente, o envíaselo:" />
            <button type="button" className="pk-btn small ghost" onClick={() => openWa(waMeLink(profile.phone, `Hola ${name.replace(/^\(.*?\)\s*/, "").split(/\s+/)[0]}! Guarda tu tarjeta de sellos en Google Wallet y mira cuánto te falta para tu servicio gratis: ${walletUrl}`))}><WhatsAppIcon size={14} /> Enviar tarjeta por WhatsApp</button>
          </div>
        )}
        {profile.walletPass && profile.phone && <WalletNotice profile={profile} post={post} say={say} onSent={(at, by) => setProfile({ ...profile, lastNotice: { at, by }, noticedToday: true })} />}
        {profile.stats.next && <p className="pk-hint st-next"><CalendarClock size={14} aria-hidden="true" /> Próxima: <b>{shortDate(profile.stats.next.date)} {profile.stats.next.time}</b> · {profile.stats.next.serviceName}</p>}
        <label className="st-note"><span><NotebookPen size={14} aria-hidden="true" /> Notas privadas <small>(solo las ve el equipo)</small></span>
          <textarea className="pk-textarea" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej: le gusta el largo almendra, alérgica al látex, prefiere la tarde" />
        </label>
        <div className="st-row">
          <button type="button" className="pk-btn small ghost" disabled={saving || note === profile.note} onClick={async () => {
            setSaving(true);
            try { await post({ action: "saveClientNote", phone: profile.phone, name: profile.phone ? "" : who.name, note }); setProfile({ ...profile, note }); say("Nota guardada"); }
            catch (e) { say(e instanceof Error ? e.message : "No se pudo guardar."); }
            setSaving(false);
          }}>{saving ? "Guardando…" : "Guardar nota"}</button>
          <button type="button" className="pk-btn small" onClick={() => onBookAgain({ name: profile.name.replace(/^\(.*?\)\s*/, ""), phone: profile.phone, serviceId: profile.stats.lastServiceId, barberId: profile.visits.find((v) => v.status !== "cancelada")?.barberId ?? null })}><CalendarPlus size={15} aria-hidden="true" /> Agendar de nuevo</button>
        </div>
        <h4 className="st-h4">Historial</h4>
        <ul className="st-history">
          {profile.visits.map((v) => (
            <li key={v.id} className={`st-${v.status}`}>
              <span className="st-hd"><b>{shortDate(v.date)}</b><small>{v.time}</small></span>
              <span className="st-hm"><b>{v.serviceName}</b><small>{showBarber ? `${v.barberName} · ` : ""}{v.date > today && v.status === "confirmada" ? "Próxima" : STATUS[v.status]}{v.source === "manual" ? " · en el local" : ""}{profile.stamps && v.status === "realizada" && !v.freeReward && <StampBadge v={v} />}</small></span>
              <span className="st-hp">{price(v.price)}</span>
            </li>
          ))}
        </ul>
      </>)}
    </Sheet>
  );
}

/** Ficha: was this visit's stamp verified with the client's code? */
function StampBadge({ v }: { v: Booking }) {
  if (v.stampCheck === "codigo") return <em className="st-stamp ok" title="El cliente dictó el código correcto">✓ Sello verificado</em>;
  if (v.stampCheck === "anterior") return <em className="st-stamp old" title="Realizada antes de los códigos: su sello se mantiene">Sello (antes del código)</em>;
  return <em className="st-stamp no" title="Realizada sin código: no suma sello">Sin sello</em>;
}

const noticeWhen = (iso: string) => new Date(iso).toLocaleString("es-CL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Santiago" });
/**
 * "Avisar en su Wallet": a short editable message added to the client's Google Wallet card, which shows a
 * notice on their phone (1 per client per 24 h). "Enviar por WhatsApp" sends the same text from the staff's
 * own WhatsApp (wa.me), with no limit.
 */
function WalletNotice({ profile, post, say, onSent }: { profile: Profile; post: Post; say: (t: string) => void; onSent: (at: string, by: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(`¡Te extrañamos! Pasa a cortarte 💅 Reserva aquí: ${profile.bookUrl ?? ""}`.trim());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const blocked = Boolean(profile.noticedToday);
  const first = profile.name.replace(/^\(.*?\)\s*/, "").split(/\s+/)[0] || "cliente";
  return (
    <div className="st-notice">
      {profile.lastNotice && <p className="st-notice-last"><BellRing size={13} aria-hidden="true" /> Último aviso: <b>{noticeWhen(profile.lastNotice.at)}</b>{profile.lastNotice.by ? ` · ${profile.lastNotice.by}` : ""}</p>}
      {!open ? (
        <div className="st-row">
          <button type="button" className={`pk-btn small ${blocked ? "ghost" : ""}`} disabled={blocked} onClick={() => { setError(""); setOpen(true); }}>
            <BellRing size={15} aria-hidden="true" /> {blocked ? "Ya avisaste hoy" : "Avisar en su Wallet"}
          </button>
          {blocked && <button type="button" className="pk-btn small ghost" onClick={() => { setError(""); setOpen(true); }}><WhatsAppIcon size={14} /> Por WhatsApp</button>}
        </div>
      ) : (
        <div className="st-notice-box">
          <label className="st-note"><span><BellRing size={14} aria-hidden="true" /> Aviso a {first} <small>({blocked ? "hoy ya recibió uno en su Wallet" : "le llega como notificación de Google Wallet"})</small></span>
            <textarea className="pk-textarea" rows={3} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} aria-label="Texto del aviso" />
          </label>
          <small className="st-count">{text.trim().length}/300</small>
          {error && <p className="pk-error">{error}</p>}
          {!blocked && (
            <button type="button" className="pk-btn wide" disabled={busy || text.trim().length < 3} onClick={async () => {
              setBusy(true); setError("");
              try {
                const r = await post<{ sentAt: string; by: string }>({ action: "walletNotice", phone: profile.phone, message: text });
                onSent(r.sentAt, r.by); setOpen(false); say(`Aviso enviado al Google Wallet de ${first}`);
              } catch (e) { setError(e instanceof Error ? e.message : "No se pudo enviar el aviso."); }
              setBusy(false);
            }}><BellRing size={16} aria-hidden="true" /> {busy ? "Enviando…" : "Enviar aviso al Wallet"}</button>
          )}
          <div className="st-row">
            <button type="button" className="pk-btn small ghost st-wa-ghost" disabled={text.trim().length < 3} onClick={() => openWa(waMeLink(profile.phone, text.trim()))}><WhatsAppIcon size={14} /> Enviar por WhatsApp</button>
            <button type="button" className="pk-btn small ghost" onClick={() => { setOpen(false); setError(""); }}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** All the tool sheets, driven by one state in the app (barber app or owner panel). */
export function StaffSheets({ sheet, setSheet, post, services, ownServices, barbers, bookings, today, address, after, say, products = [], rewards = [], stampsOn = false }: {
  sheet: StaffSheet | null; setSheet: (s: StaffSheet | null) => void; post: Post; services: ServiceLite[]; ownServices?: OwnServices; barbers?: BarberLite[];
  bookings: Booking[]; today: string; address: string; after: (msg: string) => void; say: (t: string) => void;
  /** Caja: the shop's products, and the phones whose next cut is free (tarjeta de sellos). */
  products?: Product[]; rewards?: string[]; stampsOn?: boolean;
}) {
  if (!sheet) return null;
  const close = () => setSheet(null);
  const done = (msg: string) => { setSheet(null); after(msg); };
  switch (sheet.kind) {
    case "slot":
      return <SlotSheet sheet={sheet} post={post} services={services} ownServices={ownServices} barbers={barbers} today={today} onClose={close} onDone={done} />;
    case "book":
      return (
        <Sheet title={sheet.name ? `Agendar a ${firstName(sheet.name)}` : "Agendar cita"} onClose={close} icon={<CalendarPlus size={18} className="st-accent" aria-hidden="true" />}>
          <BookForm post={post} services={services} ownServices={ownServices} barbers={barbers} barberId={sheet.barberId} today={today} prefill={sheet} onDone={done} />
        </Sheet>
      );
    case "move": {
      const booking = bookings.find((b) => b.id === sheet.bookingId);
      if (!booking) return null;
      return <MoveSheet booking={booking} post={post} barbers={barbers} today={today} onClose={close} onMoved={(b) => { setSheet({ kind: "moved", booking: b }); after("Hora cambiada"); }} />;
    }
    case "moved":
      return <MovedSheet booking={sheet.booking} address={address} onClose={close} />;
    case "complete": {
      const booking = bookings.find((b) => b.id === sheet.bookingId);
      if (!booking) return null;
      return <CompleteSheet booking={booking} post={post} products={products} stampsOn={stampsOn} rewardDue={stampsOn && Boolean(booking.phone) && rewards.includes(booking.phone) && booking.status !== "realizada"} onClose={close} onDone={done} />;
    }
    case "client":
      return <ClientSheet who={sheet} post={post} showBarber={Boolean(barbers)} today={today} onClose={close} say={say}
        onBookAgain={({ barberId, ...p }) => setSheet({ kind: "book", barberId: (barberId && barbers?.some((b) => b.id === barberId) ? barberId : barbers?.[0]?.id) ?? barberId ?? 0, ...p })} />;
  }
}

/** wa.me/<client> with the day-before reminder (date, service, barber, cómo llegar, card link). */
export const rsvpUrl = (b: Booking) => (b.rsvpToken && typeof window !== "undefined" ? `${window.location.origin}/cita/${b.rsvpToken}` : "");
export const reminderHref = (b: Booking, address: string) =>
  waMeLink(b.phone, reminderText({ name: b.name, date: b.date, time: b.time, service: b.serviceName, barber: b.barberName, address, cardUrl: b.code ? cardUrl(b.code) : "", rsvpUrl: rsvpUrl(b) }));

/** "Recordatorios para mañana": tomorrow's bookings with a WhatsApp, one tap each. */
export function Reminders({ bookings, today, address, post, showBarber, onSent }: {
  bookings: Booking[]; today: string; address: string; post: Post; showBarber: boolean; onSent: () => void;
}) {
  const tomorrow = shiftDate(today, 1);
  const list = bookings.filter((b) => b.date === tomorrow && b.status === "confirmada").sort((a, b) => toMin(a.time) - toMin(b.time) || a.barberName.localeCompare(b.barberName));
  const [open, setOpen] = useState(true);
  const [done, setDone] = useState<Set<number>>(new Set());
  if (!list.length) return null;
  const withPhone = list.filter((b) => b.phone);
  const pending = withPhone.filter((b) => !b.reminded && !done.has(b.id)).length;
  return (
    <section className={`st-remind ${pending ? "" : "all"}`} aria-label="Recordatorios para mañana">
      <button type="button" className="st-remind-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <BellRing size={18} aria-hidden="true" />
        <span><b>Recordatorios para mañana</b><small>{pending ? `${pending} por enviar de ${list.length} cita${list.length === 1 ? "" : "s"}` : "Todos enviados ✓"}</small></span>
        <em>{open ? "Ocultar" : "Ver"}</em>
      </button>
      {open && (
        <ul>
          {list.map((b) => {
            const sent = b.reminded || done.has(b.id);
            return (
              <li key={b.id}>
                <span className="st-rt">{b.time}</span>
                <span className="st-rm"><b>{b.name.replace(/^\(.*?\)\s*/, "")}</b><small>{b.serviceName}{showBarber ? ` · ${firstName(b.barberName)}` : ""}</small></span>
                {!b.phone ? <small className="pk-muted">Sin WhatsApp</small>
                  : sent ? <button type="button" className="st-sent" onClick={() => openWa(reminderHref(b, address))}><Check size={14} aria-hidden="true" /> Recordado</button>
                  : <button type="button" className="pk-btn small st-wa" onClick={() => {
                      openWa(reminderHref(b, address));
                      setDone((s) => new Set(s).add(b.id));
                      void post({ action: "markReminded", id: b.id }).then(onSent).catch(() => undefined);
                    }}><WhatsAppIcon size={14} /> Recordar a {firstName(b.name)}</button>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

type Totals = { total: number; count: number };
type Extra = { commission: number; tips: number; products: number };
type Earnings = {
  today: string; day: Totals; week: Totals; month: Totals; prevMonth: Totals; unmarked: number;
  extras: { day: Extra; week: Extra; month: Extra; prevMonth: Extra }; commissionPct: number | null;
  topServices: { name: string; count: number; total: number }[];
  perBarber: { barberId: number; name: string; day: Totals; week: Totals; month: Totals; commissionMonth: number; tipsMonth: number }[];
};
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "Mis ganancias" (barber) / "Ganancias" (owner: per barber + total). From bookings marked "Realizada". */
export function EarningsView({ post, owner, stamp }: { post: Post; owner: boolean; stamp?: unknown }) {
  const [data, setData] = useState<Earnings | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    post<Earnings>({ action: "earnings" }).then(setData).catch((e) => setError(e instanceof Error ? e.message : "No pudimos calcular."));
  }, [post, stamp]);
  if (error) return <p className="pk-error">{error}</p>;
  if (!data) return <p className="pk-loading">Calculando…</p>;
  const month = MONTHS[Number(data.today.slice(5, 7)) - 1];
  const cuts = (n: number) => `${n} ${n === 1 ? "servicio" : "servicios"}`;
  const max = Math.max(1, ...data.topServices.map((t) => t.count));
  return (
    <section className="pk-section st-earn">
      <h3 className="pk-sub"><TrendingUp size={16} aria-hidden="true" /> {owner ? "Ganancias del local" : "Mis ganancias"}</h3>
      <div className="st-earn-cards">
        <div className="hero"><small>Hoy</small><strong>{price(data.day.total)}</strong><span>{cuts(data.day.count)}{owner ? "" : ` · tu comisión ${price(data.extras.day.commission)}`}</span></div>
        <div><small>Esta semana</small><strong>{price(data.week.total)}</strong><span>{cuts(data.week.count)}</span></div>
        <div><small>{month[0].toUpperCase() + month.slice(1)}</small><strong>{price(data.month.total)}</strong><span>{cuts(data.month.count)}</span></div>
      </div>
      {!owner && (
        <div className="st-earn-cards cj-mine">
          <div className="hero"><small>Mi comisión ({data.commissionPct ?? 50} %) · {month}</small><strong>{price(data.extras.month.commission)}</strong><span>Semana {price(data.extras.week.commission)} · + propinas {price(data.extras.month.tips)}</span></div>
          <div><small>Propinas del mes</small><strong>{price(data.extras.month.tips)}</strong><span>Hoy {price(data.extras.day.tips)}</span></div>
          <div><small>Productos vendidos</small><strong>{price(data.extras.month.products)}</strong><span>van al local</span></div>
        </div>
      )}
      {owner && (data.extras.month.products > 0 || data.extras.month.tips > 0) && <p className="pk-hint">Este mes además: productos <b>{price(data.extras.month.products)}</b> · propinas <b>{price(data.extras.month.tips)}</b> · comisiones <b>{price(data.extras.month.commission)}</b> (detalle en «Caja»).</p>}
      <p className="pk-hint">Mes anterior: <b>{price(data.prevMonth.total)}</b> ({cuts(data.prevMonth.count)}). Se suma lo cobrado en cada cita marcada como <b>Realizada</b> (o su precio si no se anotó el pago).</p>
      {data.unmarked > 0 && <div className="pk-banner st-banner">{data.unmarked === 1 ? "Hay 1 cita pasada" : `Hay ${data.unmarked} citas pasadas`} de este mes sin marcar como <b>Realizada</b>: márcalas en la Lista para que se sumen.</div>}
      {owner && data.perBarber.length > 0 && (<>
        <h4 className="st-h4">Por profesional</h4>
        <div className="st-table" role="table">
          <div role="row" className="th"><span>Profesional</span><span>Hoy</span><span>Semana</span><span>Mes</span></div>
          {data.perBarber.map((b) => (
            <div role="row" key={b.barberId}><span>{b.name}<small>{cuts(b.month.count)} · comisión {price(b.commissionMonth)}</small></span><span>{price(b.day.total)}</span><span>{price(b.week.total)}</span><span><b>{price(b.month.total)}</b></span></div>
          ))}
          <div role="row" className="tf"><span>Total</span><span>{price(data.day.total)}</span><span>{price(data.week.total)}</span><span><b>{price(data.month.total)}</b></span></div>
        </div>
      </>)}
      <h4 className="st-h4">Servicios más hechos en {month}</h4>
      {data.topServices.length === 0 ? <p className="pk-muted">Todavía no hay citas realizadas este mes.</p> : (
        <ul className="st-top">
          {data.topServices.map((t) => (
            <li key={t.name}><span><b>{t.name}</b><small>{t.count} · {price(t.total)}</small></span><i style={{ width: `${Math.round((t.count / max) * 100)}%` }} /></li>
          ))}
        </ul>
      )}
    </section>
  );
}
