"use client";

// Pieces shared by the owner panel (/admin) and the barber portal (/profesional).
import { useState } from "react";
import { CheckCircle2, Download, Plus, Send, Trash2 } from "lucide-react";
import { cardPath, cardUrl, openLink, preloadCard, shareCard } from "@/lib/share-card";
import type { Block, Booking, DayHours, Schedule } from "@/lib/types";
import { barberConfirmText, confirmWaLink } from "@/lib/wa-text";
import { waMeLink } from "@/lib/phone";
import { WhatsAppIcon } from "./whatsapp";

export const DAY_NAMES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export const price = (v: number) => `$${Math.round(v).toLocaleString("es-CL")}`;
export function shortDate(date: string) {
  const v = new Date(`${date}T12:00:00Z`);
  return `${DAY_NAMES[v.getUTCDay()].slice(0, 3)} ${v.getUTCDate()} ${MONTHS[v.getUTCMonth()]}`;
}

// Inside the Android app the barber portal runs in a frame: the session travels as a Bearer token.
const TOKEN_KEY = "bm_barber_token";
export const appMode = () => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("app") === "1";
export function appToken() { try { return appMode() ? window.localStorage.getItem(TOKEN_KEY) ?? "" : ""; } catch { return ""; } }
export function storeAppToken(token: string) { try { if (token) window.localStorage.setItem(TOKEN_KEY, token); else window.localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ } }
export const authHeader = (): Record<string, string> => { const token = appToken(); return token ? { Authorization: `Bearer ${token}` } : {}; };

export async function api<T = Record<string, unknown>>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, body === undefined ? { cache: "no-store", headers: authHeader() } : { method: "POST", headers: { "Content-Type": "application/json", ...authHeader() }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || "Algo falló. Inténtalo de nuevo."), { status: response.status, retryIn: Number(data.retryIn) || 0 });
  return data as T;
}

export async function decodeImage(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try { return await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions); } catch {}
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("No pudimos leer esa imagen. Prueba con una foto JPG o PNG."));
      img.src = url;
    });
  } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
}

/** Longest side kept for uploaded photos: sharp on 3x phone screens (a full-height portrait needs ~1600 px). */
export const PHOTO_MAX_SIDE = 2000;
const PHOTO_MAX_BYTES = 3_300_000;

/** Draws a photo at a smaller size in halving steps with high-quality smoothing (one big jump aliases edges and hair). */
function scaledCanvas(source: CanvasImageSource, width: number, height: number, targetW: number, targetH: number) {
  let canvas = document.createElement("canvas");
  let w = width, h = height;
  canvas.width = w; canvas.height = h;
  let ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.drawImage(source, 0, 0, w, h);
  while (w / 2 >= targetW && h / 2 >= targetH) {
    const next = document.createElement("canvas");
    next.width = Math.round(w / 2); next.height = Math.round(h / 2);
    const nctx = next.getContext("2d");
    if (!nctx) break;
    nctx.imageSmoothingEnabled = true; nctx.imageSmoothingQuality = "high";
    nctx.drawImage(canvas, 0, 0, next.width, next.height);
    canvas = next; ctx = nctx; w = next.width; h = next.height;
  }
  if (w !== targetW || h !== targetH) {
    const out = document.createElement("canvas");
    out.width = targetW; out.height = targetH;
    const octx = out.getContext("2d");
    if (octx) { octx.imageSmoothingEnabled = true; octx.imageSmoothingQuality = "high"; octx.drawImage(canvas, 0, 0, targetW, targetH); return out; }
  }
  return canvas;
}

/** Resizes a photo in the browser only when it is bigger than PHOTO_MAX_SIDE (keeping transparency for PNG/WEBP cut-outs) and uploads it. */
export async function uploadPhoto(file: File, endpoint = "/api/admin/upload"): Promise<{ id: number; url: string }> {
  const bitmap = await decodeImage(file);
  const bw = bitmap.width, bh = bitmap.height;
  const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bw, bh));
  const transparent = file.type === "image/png" || file.type === "image/webp";
  let blob: Blob | null = null;
  // Always re-encoded (drops EXIF/GPS metadata), at high quality; lower only if the file would be too heavy.
  {
    const canvas = scaledCanvas(bitmap, bw, bh, Math.round(bw * scale), Math.round(bh * scale));
    const type = transparent ? "image/webp" : "image/jpeg";
    for (const quality of [0.93, 0.88, 0.8, 0.7]) {
      blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
      if (!blob || blob.size <= PHOTO_MAX_BYTES) break;
    }
    if (!blob || !["image/webp", "image/jpeg", "image/png"].includes(blob.type)) blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  }
  if ("close" in bitmap) (bitmap as ImageBitmap).close();
  if (!blob) throw new Error("No pudimos leer esa imagen.");
  const form = new FormData();
  form.append("file", blob, `foto.${blob.type.split("/")[1]}`);
  const response = await fetch(endpoint, { method: "POST", body: form, headers: authHeader() });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "No pudimos subir la foto.");
  return data;
}

export function ScheduleEditor({ value, onChange }: { value: Schedule; onChange: (next: Schedule) => void }) {
  const set = (i: number, patch: Partial<DayHours>) => onChange(value.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  return (
    <div className="pk-schedule">
      {[1, 2, 3, 4, 5, 6, 0].map((i) => {
        const day = value[i];
        return (
          <div key={i} className={`pk-day ${day.open ? "" : "off"}`}>
            <label className="pk-day-name"><input type="checkbox" checked={day.open} onChange={(e) => set(i, { open: e.target.checked })} /> {DAY_NAMES[i]}</label>
            {day.open ? (
              <div className="pk-day-hours">
                <span className="pk-range"><input type="time" value={day.start} onChange={(e) => set(i, { start: e.target.value })} aria-label={`${DAY_NAMES[i]} desde`} /> a <input type="time" value={day.end} onChange={(e) => set(i, { end: e.target.value })} aria-label={`${DAY_NAMES[i]} hasta`} /></span>
                {day.breaks.map((b, k) => (
                  <span key={k} className="pk-range pk-break">Descanso <input type="time" value={b.start} onChange={(e) => set(i, { breaks: day.breaks.map((x, n) => (n === k ? { ...x, start: e.target.value } : x)) })} aria-label="Descanso desde" /> a <input type="time" value={b.end} onChange={(e) => set(i, { breaks: day.breaks.map((x, n) => (n === k ? { ...x, end: e.target.value } : x)) })} aria-label="Descanso hasta" />
                    <button type="button" className="pk-icon" onClick={() => set(i, { breaks: day.breaks.filter((_, n) => n !== k) })} aria-label="Quitar descanso"><Trash2 size={15} /></button>
                  </span>
                ))}
                {day.breaks.length < 3 && <button type="button" className="pk-link" onClick={() => set(i, { breaks: [...day.breaks, { start: "14:00", end: "15:00" }] })}><Plus size={14} /> Descanso</button>}
              </div>
            ) : <span className="pk-muted">Libre</span>}
          </div>
        );
      })}
      <button type="button" className="pk-link" onClick={() => { const mon = value[1]; onChange(value.map((d, i) => (i >= 2 && i <= 6 ? { ...mon, breaks: mon.breaks.map((b) => ({ ...b })) } : d))); }}>Copiar el lunes a martes–sábado</button>
    </div>
  );
}

export function BlocksEditor({ blocks, onAdd, onDelete, today, label }: { blocks: Block[]; onAdd: (b: { startDate: string; endDate: string; startTime: string; endTime: string; reason: string }) => Promise<unknown>; onDelete: (id: number) => Promise<unknown>; today: string; label: string }) {
  const [form, setForm] = useState({ startDate: today, endDate: today, allDay: true, startTime: "14:00", endTime: "16:00", reason: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function add() {
    setBusy(true); setError("");
    try {
      await onAdd({ startDate: form.startDate, endDate: form.allDay ? form.endDate : form.startDate, startTime: form.allDay ? "" : form.startTime, endTime: form.allDay ? "" : form.endTime, reason: form.reason });
      setForm((f) => ({ ...f, reason: "" }));
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); }
    setBusy(false);
  }
  return (
    <div className="pk-blocks">
      {blocks.length === 0 ? <p className="pk-muted">{label}</p> : (
        <ul>
          {blocks.map((b) => (
            <li key={b.id}>
              <span><b>{b.startDate === b.endDate ? shortDate(b.startDate) : `${shortDate(b.startDate)} → ${shortDate(b.endDate)}`}</b> {b.startTime ? `${b.startTime}–${b.endTime}` : "todo el día"}{b.reason ? ` · ${b.reason}` : ""}</span>
              <button type="button" className="pk-icon" onClick={() => void onDelete(b.id)} aria-label="Quitar bloqueo"><Trash2 size={16} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="pk-block-form">
        <label>Desde <input type="date" min={today} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value, endDate: e.target.value > form.endDate ? e.target.value : form.endDate })} /></label>
        {form.allDay ? <label>Hasta <input type="date" min={form.startDate} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></label> : (
          <label>Horas <span className="pk-range"><input type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} /> a <input type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} /></span></label>
        )}
        <label className="pk-inline"><input type="checkbox" checked={form.allDay} onChange={(e) => setForm({ ...form, allDay: e.target.checked })} /> Todo el día</label>
        <label>Motivo <input value={form.reason} maxLength={120} placeholder="Vacaciones, trámite…" onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
        <button type="button" className="pk-btn" disabled={busy} onClick={() => void add()}>Agregar bloqueo</button>
        {error && <p className="pk-error">{error}</p>}
      </div>
    </div>
  );
}

/** The confirmation text ("Listo… ✅ Confirmado", with "🗺️ Cómo llegar" when the shop has an address). */
export const confirmationText = (b: Booking, address: string) => barberConfirmText({ name: b.name, date: b.date, time: b.time, service: b.serviceName, barber: b.barberName, address });

/** wa.me/<client> with the confirmation text and the link to the card of the appointment. */
export const confirmHref = (b: Booking, address: string) => confirmWaLink(b.phone, confirmationText(b, address), b.code ? cardUrl(b.code) : "");

/**
 * Opens a WhatsApp link in the phone's own WhatsApp. Inside the Android app the portal runs in a frame whose
 * links cannot leave it, so the app shell opens it (Capacitor AppLauncher → Android intent → WhatsApp).
 * Call it straight from the tap (browsers only open new windows right after a tap).
 */
export function openWa(href: string) {
  if (!href) return;
  if (appMode() && window.parent !== window) { window.parent.postMessage({ source: "bm-portal", type: "openExternal", url: href }, "*"); return; }
  openLink(href);
}

/** After confirming: send it again (straight to the client's chat), or the card as an image (share sheet). */
export function SendConfirmation({ booking, address }: { booking: Booking; address: string }) {
  const [note, setNote] = useState("");
  const first = booking.name.trim().split(/\s+/)[0] || booking.name;
  const message = confirmationText(booking, address);
  /** The card as an image, through the share sheet (pick the client's chat yourself). */
  async function shareImage() {
    setNote("");
    const result = await shareCard(booking.code, message);
    if (result === "retry") setNote("Imagen lista: toca de nuevo para enviarla.");
    if (result === "fallback") openWa(confirmHref(booking, address));
  }
  return (
    <div className="pk-send">
      <button type="button" className="pk-btn small ghost pk-send-btn" onClick={() => { setNote(""); openWa(confirmHref(booking, address)); }}><Send size={14} aria-hidden="true" /> Reenviar por WhatsApp</button>
      <button type="button" className="pk-link" onPointerDown={() => void preloadCard(booking.code)} onClick={() => void shareImage()}>Enviar con imagen</button>
      <a className="pk-send-dl" href={cardPath(booking.code)} download={`cita-${first.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "")}-${booking.date}.png`}><Download size={14} aria-hidden="true" /> Descargar imagen</a>
      {note && <small className="pk-send-note" role="status">{note}</small>}
    </div>
  );
}

const STATUS_LABEL = { confirmada: "Confirmada", realizada: "Realizada", cancelada: "Cancelada", pendiente_pago: "Esperando abono" } as const;
const PAY = { efectivo: "efectivo", transferencia: "transferencia", tarjeta: "tarjeta", otro: "otro medio" } as const;
/**
 * onConfirm marks the booking confirmed (server). The "Confirmar por WhatsApp" tap first opens the confirming
 * person's own WhatsApp on the client's chat with the text ready to send: the platform itself sends nothing.
 */
export function BookingList({ bookings, onStatus, onDelete, onConfirm, onClient, showBarber, empty, address = "", rewards = [] }: { bookings: Booking[]; onStatus: (id: number, status: Booking["status"]) => void; onDelete?: (id: number) => void; onConfirm?: (id: number) => void; onClient?: (b: Booking) => void; showBarber: boolean; empty: string; address?: string;
  /** Phones whose next cut is free (tarjeta de sellos). */ rewards?: string[] }) {
  if (!bookings.length) return <p className="pk-muted pk-empty">{empty}</p>;
  const days = [...new Set(bookings.map((b) => b.date))];
  return (
    <div className="pk-bookings">
      {days.map((day) => (
        <div key={day} className="pk-booking-day">
          <h3>{shortDate(day)}</h3>
          {bookings.filter((b) => b.date === day).map((b) => (
            <article key={b.id} className={`pk-booking st-${b.status}`}>
              <div className="pk-booking-time"><strong>{b.time}</strong><small>{b.endTime}</small></div>
              <div className="pk-booking-main">
                {onClient ? <button type="button" className="pk-client" onClick={() => onClient(b)} aria-label={`Ficha de ${b.name}`}>{b.name}</button> : <strong>{b.name}</strong>}
                <span>{b.source === "manual" ? "En el local · " : ""}{b.serviceName} · {price(b.price)}{showBarber ? ` · ${b.barberName}` : ""}</span>
                {b.phone && <a href={waMeLink(b.phone) || undefined} target="_blank" rel="noopener noreferrer" onClick={(e) => { const href = waMeLink(b.phone); if (href) { e.preventDefault(); openWa(href); } }}>{b.phone}</a>}
                <em className={`pk-status st-${b.status}`}>{STATUS_LABEL[b.status]} · Nº {String(b.id).padStart(4, "0")}</em>
                {b.status === "confirmada" && (b.barberConfirmed
                  ? <em className="pk-wa-ok"><CheckCircle2 size={13} aria-hidden="true" /> Confirmada{b.confirmChannel === "whatsapp" ? " · enviada por WhatsApp" : ""}</em>
                  : <em className="pk-pending">Pendiente de confirmar</em>)}
                {b.waConfirmed && b.status === "confirmada" && <em className="pk-wa-ok">✅ El cliente confirmó por WhatsApp</em>}
                {b.rsvp === "voy" && b.status === "confirmada" && <em className="pk-wa-ok pk-voy">👍 El cliente confirmó que va</em>}
                {b.rsvp === "cancelo" && b.status === "cancelada" && <em className="pk-pending">Canceló el cliente desde su enlace</em>}
                {b.status === "pendiente_pago" && <em className="pk-pending">Esperando abono de {price(b.depositAmount ?? 0)} · se libera sola si no paga en 15 min</em>}
                {(b.depositStatus === "paid" || b.depositStatus === "paid_late") && <em className="pk-wa-ok">💳 Abono pagado {price(b.depositAmount ?? 0)}{b.depositStatus === "paid_late" ? " (llegó tarde: revisar)" : ""}</em>}
                {b.status === "confirmada" && b.phone && rewards.includes(b.phone) && <em className="pk-gift">🎁 Este servicio es gratis (sellos)</em>}
                {b.status === "realizada" && (b.payMethod
                  ? <em className="pk-paid">{b.freeReward ? "🎁 Gratis (sellos) · " : ""}Pagó {price(b.charged ?? b.price)} en {PAY[b.payMethod]}{b.tip ? ` · propina ${price(b.tip)}` : ""}{b.productsTotal ? ` · productos ${price(b.productsTotal)}` : ""}</em>
                  : <em className="pk-muted pk-paid">Sin pago registrado</em>)}
                {b.status === "confirmada" && b.code && b.phone && (b.barberConfirmed || !onConfirm) && <SendConfirmation booking={b} address={address} />}
              </div>
              <div className="pk-booking-actions">
                {b.status === "confirmada" && onConfirm && !b.barberConfirmed && b.phone && <button type="button" className="pk-btn small pk-confirm" data-wa={confirmHref(b, address)} onClick={() => { openWa(confirmHref(b, address)); onConfirm(b.id); }}><WhatsAppIcon size={15} /> Confirmar por WhatsApp</button>}
                {b.status === "confirmada" && <button type="button" className={`pk-btn small ${onConfirm && !b.barberConfirmed ? "ghost" : ""}`} onClick={() => onStatus(b.id, "realizada")}>Realizada</button>}
                {b.status === "confirmada" && <button type="button" className="pk-btn small ghost" onClick={() => { if (confirm(`¿Cancelar la cita de ${b.name}?`)) onStatus(b.id, "cancelada"); }}>Cancelar</button>}
                {b.status === "realizada" && <button type="button" className="pk-btn small ghost" onClick={() => onStatus(b.id, "realizada")}>{b.payMethod ? "Editar pago" : "Anotar pago"}</button>}
                {b.status === "pendiente_pago" && <button type="button" className="pk-btn small ghost" onClick={() => { if (confirm(`¿Confirmar la cita de ${b.name} sin el abono?`)) onStatus(b.id, "confirmada"); }}>Confirmar sin abono</button>}
                {b.status === "pendiente_pago" && <button type="button" className="pk-btn small ghost" onClick={() => { if (confirm(`¿Cancelar la cita de ${b.name}?`)) onStatus(b.id, "cancelada"); }}>Cancelar</button>}
                {(b.status === "realizada" || b.status === "cancelada") && <button type="button" className="pk-btn small ghost" onClick={() => { if (b.status !== "realizada" || confirm("¿Reactivar? Se borra el pago y los productos anotados.")) onStatus(b.id, "confirmada"); }}>Reactivar</button>}
                {onDelete && b.status === "cancelada" && <button type="button" className="pk-icon" aria-label="Eliminar" onClick={() => { if (confirm("¿Eliminar esta reserva para siempre?")) onDelete(b.id); }}><Trash2 size={16} /></button>}
              </div>
            </article>
          ))}
        </div>
      ))}
    </div>
  );
}
