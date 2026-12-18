"use client";

// Servicios por profesional: "Mis servicios" in the professional's app (/profesional) and
// "Por aprobar" + each professional's own services in the owner panel (/admin › Servicios).
import { useState } from "react";
import { Check, Clock3, Pencil, Plus, Trash2, Undo2, X } from "lucide-react";
import type { ProService } from "@/lib/pro-services";
import { price } from "./panel-kit";

type Act = (body: Record<string, unknown>, done: string) => Promise<unknown>;
export type CatalogItem = { id: number; name: string; description: string; price: number; duration: number };

const mins = (m: number) => { const h = Math.floor(m / 60); const r = m % 60; return h ? `${h} h${r ? ` ${r} min` : ""}` : `${r} min`; };
const shown = (s: ProService) => s.approved ?? s.pending ?? { name: "", description: "", price: 0, duration: 0 };

function StatusTag({ s }: { s: ProService }) {
  if (s.pending?.action === "delete") return <span className="ps-tag wait"><Clock3 size={12} aria-hidden="true" /> Eliminar · por aprobar</span>;
  if (s.status === "nuevo") return <span className="ps-tag wait"><Clock3 size={12} aria-hidden="true" /> Nuevo · por aprobar</span>;
  if (s.status === "pendiente") return <span className="ps-tag wait"><Clock3 size={12} aria-hidden="true" /> Cambio · por aprobar</span>;
  if (s.status === "rechazado") return <span className="ps-tag no"><X size={12} aria-hidden="true" /> Rechazado</span>;
  return <span className="ps-tag ok"><Check size={12} aria-hidden="true" /> Aprobado</span>;
}

/** "Ahora $X · 45 min → pedido $Y · 60 min" for a waiting change of an approved service. */
function ChangeLine({ s }: { s: ProService }) {
  if (!s.pending || s.pending.action !== "save" || !s.approved) return null;
  const a = s.approved; const p = s.pending;
  const parts: string[] = [];
  if (a.name !== p.name) parts.push(`nombre «${p.name}»`);
  if (a.price !== p.price) parts.push(`${price(a.price)} → ${price(p.price)}`);
  if (a.duration !== p.duration) parts.push(`${mins(a.duration)} → ${mins(p.duration)}`);
  if (a.description !== p.description) parts.push("descripción nueva");
  return parts.length ? <small className="ps-change">Pedido: {parts.join(" · ")}</small> : null;
}

/** The professional's own services (create / edit / delete: each change waits for the owner). */
export function MyServices({ items, catalog, act, say, readOnly }: { items: ProService[]; catalog: CatalogItem[]; act: Act; say: (t: string) => void; readOnly?: boolean }) {
  type Form = { id: number; baseServiceId: number; name: string; description: string; price: string; duration: string };
  const [edit, setEdit] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const approved = items.filter((s) => s.approved).length;
  const open = (s?: ProService) => {
    setError("");
    if (!s) { setEdit({ id: 0, baseServiceId: 0, name: "", description: "", price: "", duration: "60" }); window.scrollTo({ top: 0 }); return; }
    const v = s.pending?.action === "save" ? s.pending : shown(s);
    setEdit({ id: s.id, baseServiceId: s.baseServiceId ?? 0, name: v.name, description: v.description, price: String(v.price), duration: String(v.duration) });
    window.scrollTo({ top: 0 });
  };
  const run = async (body: Record<string, unknown>, done: string) => {
    setBusy(true); setError("");
    try { await act(body, done); setEdit(null); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); }
    setBusy(false);
  };
  if (edit) {
    const current = items.find((s) => s.id === edit.id);
    return (
      <section className="pk-section">
        <div className="pk-edit-head"><h2>{edit.id ? `Editar ${current ? shown(current).name : "servicio"}` : "Nuevo servicio"}</h2><button type="button" className="pk-icon" aria-label="Cerrar" onClick={() => setEdit(null)}><X size={20} /></button></div>
        <div className="pk-card">
          {!edit.id && catalog.length > 0 && (
            <label><span>Partir de un servicio del salón <span className="pk-muted">(opcional)</span></span>
              <select value={edit.baseServiceId} onChange={(e) => {
                const c = catalog.find((x) => x.id === Number(e.target.value));
                setEdit(c ? { ...edit, baseServiceId: c.id, name: c.name, description: c.description, price: String(c.price), duration: String(c.duration) } : { ...edit, baseServiceId: 0 });
              }}>
                <option value={0}>— Servicio propio, desde cero —</option>
                {catalog.map((c) => <option key={c.id} value={c.id}>{c.name} · {price(c.price)} · {mins(c.duration)}</option>)}
              </select>
            </label>
          )}
          <label>Nombre<input name="serviceName" value={edit.name} maxLength={60} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Ej: Uñas acrílicas con diseño" /></label>
          <label><span>Descripción <span className="pk-muted">(opcional)</span></span><input value={edit.description} maxLength={140} onChange={(e) => setEdit({ ...edit, description: e.target.value })} placeholder="Ej: Set completo, largo a elección" /></label>
          <div className="pk-two">
            <label>Mi precio (CLP)<input name="servicePrice" inputMode="numeric" value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value.replace(/\D/g, "") })} placeholder="25000" /></label>
            <label>Duración (min)<input name="serviceDuration" inputMode="numeric" value={edit.duration} onChange={(e) => setEdit({ ...edit, duration: e.target.value.replace(/\D/g, "") })} placeholder="90" /></label>
          </div>
          <p className="pk-hint">El precio y la duración son tuyos. La duración define las horas libres que ven tus clientes. La dueña revisa el servicio antes de publicarlo{current?.approved ? "; mientras tanto tus clientes siguen viendo la versión aprobada" : ""}.</p>
        </div>
        {error && <p className="pk-error">{error}</p>}
        <div className="pk-actions">
          <button type="button" className="pk-btn wide" disabled={busy || readOnly} onClick={() => void run({ action: "saveMyService", id: edit.id, baseServiceId: edit.baseServiceId, name: edit.name, description: edit.description, price: Number(edit.price || "-1"), duration: Number(edit.duration || 0) }, "Enviado a la dueña para aprobar")}>{busy ? "Enviando…" : "Enviar para aprobar"}</button>
          {current && current.pending?.action !== "delete" && (
            <button type="button" className="pk-btn ghost danger" disabled={busy || readOnly} onClick={() => { if (confirm(current.approved ? `¿Pedir que se elimine ${shown(current).name}?` : `¿Borrar ${shown(current).name}?`)) void run({ action: "deleteMyService", id: current.id }, current.approved ? "Pedido enviado: la dueña aprueba la eliminación" : "Servicio borrado"); }}>
              <Trash2 size={16} /> {current.approved ? "Pedir eliminarlo" : "Borrar"}
            </button>
          )}
        </div>
      </section>
    );
  }
  return (
    <section className="pk-section">
      <div className="pk-card ps-intro">
        <strong>Mis servicios</strong>
        <p className="pk-hint">Define tus servicios con tu precio y tu duración. Cada servicio nuevo o cambio lo aprueba la dueña antes de que lo vean tus clientes.</p>
        {approved === 0 && <p className="pk-hint"><b>Mientras no tengas servicios aprobados</b>, tus clientes ven los servicios del salón.</p>}
      </div>
      <div className="pk-list">
        {items.map((s) => {
          const v = shown(s);
          return (
            <article key={s.id} className={`pk-row ps-row ${s.status === "rechazado" ? "inactive" : ""}`}>
              <div className="pk-row-main">
                <strong>{v.name}</strong>
                <small>{price(v.price)} · {mins(v.duration)}</small>
                <StatusTag s={s} />
                <ChangeLine s={s} />
                {s.rejected && !s.pending && <small className="ps-change no">{s.approved ? "Tu último cambio fue rechazado" : "La dueña no lo aprobó"}{s.rejected.note ? `: «${s.rejected.note}»` : "."}</small>}
              </div>
              <div className="pk-row-actions ps-actions">
                {s.pending && !readOnly && <button type="button" className="pk-btn small ghost" onClick={() => { act({ action: "withdrawMyService", id: s.id }, "Solicitud retirada").catch((e) => say(e instanceof Error ? e.message : "Algo falló.")); }}><Undo2 size={14} /> Retirar</button>}
                {s.status === "rechazado" && !readOnly && <button type="button" className="pk-btn small ghost" onClick={() => { act({ action: "dismissMyService", id: s.id }, "Quitado").catch((e) => say(e instanceof Error ? e.message : "Algo falló.")); }}>Quitar</button>}
                {s.pending?.action !== "delete" && <button type="button" className="pk-btn small" disabled={readOnly} onClick={() => open(s)}><Pencil size={14} /> Editar</button>}
              </div>
            </article>
          );
        })}
        {items.length === 0 && <p className="pk-muted pk-empty">Aún no tienes servicios propios.</p>}
      </div>
      <button type="button" className="pk-btn wide" disabled={readOnly} onClick={() => open()}><Plus size={18} /> Agregar servicio</button>
    </section>
  );
}

/** Owner: professionals' requests waiting for approval (Aprobar / Rechazar) and each one's approved services. */
export function ProServicesAdmin({ items, barbers, act, say }: { items: ProService[]; barbers: { id: number; name: string }[]; act: Act; say: (t: string) => void }) {
  const [rejecting, setRejecting] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const name = (id: number) => barbers.find((b) => b.id === id)?.name ?? "Profesional";
  const pending = items.filter((s) => s.pending);
  const fail = (e: unknown) => say(e instanceof Error ? e.message : "Algo falló.");
  const withOwn = barbers.map((b) => ({ ...b, list: items.filter((s) => s.barberId === b.id && s.approved) })).filter((b) => b.list.length);
  return (
    <div className="ps-admin">
      <h3 className="pk-sub" id="por-aprobar">Por aprobar {pending.length > 0 && <span className="ps-count">{pending.length}</span>}</h3>
      {pending.length === 0 ? <p className="pk-muted">No hay solicitudes de tus profesionales.</p> : (
        <div className="pk-list">
          {pending.map((s) => {
            const p = s.pending!;
            return (
              <article key={s.id} className="pk-card ps-request">
                <small className="ps-who">{name(s.barberId)}</small>
                <strong>{p.action === "delete" ? `Eliminar «${p.name}»` : s.approved ? `Cambiar «${s.approved.name}»` : `Nuevo: ${p.name}`}</strong>
                {p.action === "save" && <span className="ps-values">{s.approved && s.approved.name !== p.name ? <>«{p.name}» · </> : null}{price(p.price)} · {mins(p.duration)}{p.description ? ` · ${p.description}` : ""}</span>}
                {p.action === "save" && s.approved && <small className="pk-muted">Hoy: {price(s.approved.price)} · {mins(s.approved.duration)}</small>}
                {rejecting === s.id ? (
                  <div className="ps-reject">
                    <label><span>Motivo <span className="pk-muted">(opcional, lo ve la profesional)</span></span><input value={note} maxLength={140} onChange={(e) => setNote(e.target.value)} placeholder="Ej: el precio debe ser igual al del salón" autoFocus /></label>
                    <div className="ps-buttons">
                      <button type="button" className="pk-btn small ghost" onClick={() => setRejecting(null)}>Volver</button>
                      <button type="button" className="pk-btn small ghost danger" onClick={() => { act({ action: "rejectProService", id: s.id, note }, "Solicitud rechazada").then(() => setRejecting(null)).catch(fail); }}>Rechazar</button>
                    </div>
                  </div>
                ) : (
                  <div className="ps-buttons">
                    <button type="button" className="pk-btn small ghost danger" onClick={() => { setNote(""); setRejecting(s.id); }}><X size={14} /> Rechazar</button>
                    <button type="button" className="pk-btn small" onClick={() => { act({ action: "approveProService", id: s.id }, p.action === "delete" ? "Eliminación aprobada" : "Servicio aprobado · ya se ve al reservar").catch(fail); }}><Check size={14} /> Aprobar</button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
      <h3 className="pk-sub">Servicios de cada profesional</h3>
      <p className="pk-hint">Al reservar con una profesional que tiene servicios propios aprobados, el cliente ve solo esos, con su precio y duración. Las demás ofrecen los servicios del salón (abajo).</p>
      {withOwn.length === 0 ? <p className="pk-muted">Ninguna profesional tiene servicios propios aprobados.</p> : withOwn.map((b) => (
        <div key={b.id} className="pk-card ps-pro">
          <strong>{b.name}</strong>
          {b.list.map((s) => (
            <div key={s.id} className="ps-pro-line">
              <span>{s.approved!.name}</span>
              <small>{price(s.approved!.price)} · {mins(s.approved!.duration)}</small>
              <button type="button" className="pk-icon" aria-label={`Quitar ${s.approved!.name}`} onClick={() => { if (confirm(`¿Quitar ${s.approved!.name} de ${b.name}?`)) act({ action: "removeProService", id: s.id }, "Servicio quitado").catch(fail); }}><Trash2 size={15} /></button>
            </div>
          ))}
        </div>
      ))}
      <h3 className="pk-sub">Servicios del salón</h3>
    </div>
  );
}
