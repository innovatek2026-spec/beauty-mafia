"use client";

// Caja y comisiones, productos, clientes que no vuelven, sellos, abono (owner settings) and the Instagram card.
// Shared by the owner panel (/admin) and the barber app (/profesional) where it applies.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BadgeCheck, Check, CircleAlert, Link2, RotateCw, ShieldCheck, Stamp, Banknote, CalendarHeart, ChevronLeft, ChevronRight, Copy, Gift, Camera as Instagram, Minus, Package, Plus, Receipt, Send, Trash2, UserX, Wallet } from "lucide-react";
import type { Booking, Product } from "@/lib/types";
import { waMeLink } from "@/lib/phone";
import { comeBackText } from "@/lib/wa-text";
import { depositFor } from "@/lib/deposit-rules";
import { formatCLP } from "@/lib/plans";
import { openWa, price, shortDate } from "./panel-kit";
import { Sheet, type Post } from "./staff-tools";
import { StampCard } from "./stamps";
import { WhatsAppIcon } from "./whatsapp";

const METHODS = [
  { id: "efectivo", label: "Efectivo" },
  { id: "transferencia", label: "Transferencia" },
  { id: "tarjeta", label: "Tarjeta" },
  { id: "otro", label: "Otro" },
] as const;
const TIPS = [0, 1000, 2000, 3000, 5000];
const clean = (name: string) => name.replace(/^\(.*?\)\s*/, "").trim();
const first = (name: string) => clean(name).split(/\s+/)[0] || name;
const digits = (v: string) => Number(v.replace(/\D/g, "")) || 0;

// ——— Sello verificado (inside "Marcar realizada") ———
type CodeSent = { expiresAt: string; resendIn: number; phone: string; whatsapp: boolean; rsvpToken: string; at: number };
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/**
 * The barber taps "Enviar código al WhatsApp del cliente": a random code goes to the phone that booked (and is
 * shown on that booking's /cita link). The person in the chair dictates it; only a correct code adds the stamp.
 */
function StampVerify({ booking, post, sent, setSent, code, setCode, error, setError, inputRef }: {
  booking: Booking; post: Post; sent: CodeSent | null; setSent: (s: CodeSent | null) => void; code: string; setCode: (c: string) => void;
  error: string; setError: (e: string) => void; inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const [sending, setSending] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [waitUntil, setWaitUntil] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const left = sent ? Math.max(0, Math.floor((Date.parse(sent.expiresAt) - now) / 1000)) : 0;
  const resendLeft = Math.max(0, Math.ceil(((sent ? sent.at + sent.resendIn * 1000 : 0) - now) / 1000), Math.ceil((waitUntil - now) / 1000));
  const expired = Boolean(sent) && left === 0;
  async function send() {
    setSending(true); setError("");
    try {
      const r = await post<Omit<CodeSent, "at">>({ action: "sendStampCode", id: booking.id });
      setSent({ ...r, at: Date.now() }); setCode("");
      window.setTimeout(() => inputRef.current?.focus(), 50);
    } catch (e) {
      const retry = Number((e as { retryIn?: number }).retryIn) || 0;
      if (retry) setWaitUntil(Date.now() + retry * 1000);
      setError(errText(e, "No se pudo enviar el código."));
    }
    setSending(false);
  }
  const citaLink = sent?.rsvpToken && typeof window !== "undefined" ? `${window.location.origin}/cita/${sent.rsvpToken}` : "";
  const linkWa = citaLink ? waMeLink(booking.phone, `Hola ${first(booking.name)} 👋 Tu código para sumar el sello está en el link de tu cita: ${citaLink}`) : "";
  return (
    <section className="sv" aria-label="Sello verificado">
      <div className="sv-head">
        <span className="sv-ico"><Stamp size={20} aria-hidden="true" /></span>
        <span><b>¿Suma sello?</b><small>El cliente te dicta el código que le llega al WhatsApp con que reservó.</small></span>
      </div>
      {!sent ? (
        <button type="button" className="sv-send" disabled={sending || resendLeft > 0} onClick={() => void send()}>
          <WhatsAppIcon size={20} /> {sending ? "Enviando…" : resendLeft > 0 ? `Espera ${resendLeft} s` : "Enviar código al WhatsApp del cliente"}
        </button>
      ) : (
        <>
          <p className={`sv-status ${expired ? "off" : ""}`}>
            {expired ? <><CircleAlert size={15} aria-hidden="true" /> El código venció. Envía uno nuevo.</>
              : sent.whatsapp ? <><Check size={15} aria-hidden="true" /> Enviado a <b>{sent.phone}</b> · vence en {mmss(left)}</>
              : <><Link2 size={15} aria-hidden="true" /> Código listo: está en el <b>link de su cita</b> ({sent.phone}) · vence en {mmss(left)}</>}
          </p>
          <label className="sv-field">
            <span>Código que te dicta el cliente</span>
            <input ref={inputRef} className={`sv-code ${error ? "bad" : ""}`} inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" maxLength={4}
              value={code} disabled={expired} placeholder="····" aria-label="Código de 4 dígitos"
              onChange={(e) => { setCode(e.target.value.replace(/\D/g, "").slice(0, 4)); if (error) setError(""); }} />
          </label>
          <div className="sv-row">
            <button type="button" className="pk-btn small ghost" disabled={sending || resendLeft > 0} onClick={() => void send()}>
              <RotateCw size={14} aria-hidden="true" /> {resendLeft > 0 ? `Reenviar en ${resendLeft} s` : "Reenviar código"}
            </button>
            {linkWa && <button type="button" className="pk-btn small ghost" onClick={() => openWa(linkWa)}><WhatsAppIcon size={14} /> Enviarle su link</button>}
          </div>
          {!sent.whatsapp && <p className="pk-hint sv-tip">No salió por WhatsApp automático: pídele que abra el link de su cita (el que recibió al reservar) o envíaselo con «Enviarle su link».</p>}
        </>
      )}
      {error && <p className="pk-error sv-error" role="alert">{error}</p>}
    </section>
  );
}

// ——— Marcar realizada con pago ———
export function CompleteSheet({ booking, post, products, rewardDue, stampsOn, onClose, onDone }: {
  booking: Booking; post: Post; products: Product[]; rewardDue: boolean; stampsOn: boolean; onClose: () => void; onDone: (msg: string) => void;
}) {
  const editing = booking.status === "realizada";
  const [free, setFree] = useState(editing ? Boolean(booking.freeReward) : rewardDue);
  const [method, setMethod] = useState<string>(booking.payMethod ?? "");
  const [charged, setCharged] = useState(String(editing && booking.charged != null ? booking.charged : rewardDue ? 0 : booking.price));
  const [tip, setTip] = useState(editing ? booking.tip ?? 0 : 0);
  const [customTip, setCustomTip] = useState(false);
  const [lines, setLines] = useState<Record<number, number>>({});
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Sello verificado
  const [sent, setSent] = useState<CodeSent | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const codeRef = useRef<HTMLInputElement>(null);
  const verifiedAlready = editing && Boolean(booking.stampOk);
  const askCode = stampsOn && Boolean(booking.phone) && !verifiedAlready;
  const active = products.filter((p) => p.active);
  const productsTotal = Object.entries(lines).reduce((a, [id, qty]) => a + (active.find((p) => p.id === Number(id))?.price ?? 0) * qty, 0);
  const deposit = booking.depositStatus === "paid" ? booking.depositAmount ?? 0 : 0;
  const amount = digits(charged);
  const total = amount + tip + productsTotal;
  const setQty = (id: number, d: number) => setLines((l) => { const n = Math.max(0, (l[id] ?? 0) + d); const next = { ...l }; if (n) next[id] = n; else delete next[id]; return next; });
  const freeNeedsCode = free && !booking.freeReward && !verifiedAlready;
  async function save(withCode: boolean) {
    setBusy(true); setError(""); setCodeError("");
    try {
      const r = await post<{ stampVerified?: boolean; stamps?: { count: number; every: number; due: boolean } | null }>({
        action: "completeBooking", id: booking.id, method, charged: amount, tip, freeReward: free,
        products: Object.entries(lines).map(([productId, qty]) => ({ productId: Number(productId), qty })),
        ...(withCode ? { stampCode: code } : {}),
      });
      const paid = `${price(total)} en ${METHODS.find((m) => m.id === method)?.label.toLowerCase()}`;
      if (free && !booking.freeReward) onDone("Servicio gratis canjeado ✓ · sellos reiniciados");
      else if (withCode && r.stampVerified) onDone(`Código correcto ✓ · sello sumado${r.stamps ? ` (${r.stamps.count} de ${r.stamps.every})` : ""} · ${paid}`);
      else if (askCode) onDone(`Realizada sin sello · ${paid}`);
      else onDone(`Realizada · ${paid}`);
    } catch (e) {
      const msg = errText(e, "No se pudo guardar.");
      if (withCode && /código|intento/i.test(msg)) {
        setCodeError(msg); setCode("");
        if (/venció|ya se usó|Envía uno nuevo|se acabaron|Demasiados/i.test(msg)) setSent((s) => (s ? { ...s, expiresAt: new Date(0).toISOString() } : s));
        else window.setTimeout(() => codeRef.current?.focus(), 50);
      } else setError(msg);
    }
    setBusy(false);
  }
  return (
    <Sheet title={`${editing ? "Editar pago" : "Marcar realizada"} · ${first(booking.name)}`} onClose={onClose} icon={<Receipt size={18} className="st-accent" aria-hidden="true" />}>
      <p className="pk-hint">{booking.serviceName} · {shortDate(booking.date)} {booking.time} · precio {price(booking.price)}</p>
      {stampsOn && verifiedAlready && <p className="sv-done"><BadgeCheck size={16} aria-hidden="true" /> Sello verificado con código</p>}
      {stampsOn && !booking.phone && <p className="sv-nophone"><CircleAlert size={15} aria-hidden="true" /> Sin teléfono: esta visita no suma sello.</p>}
      {askCode && <StampVerify booking={booking} post={post} sent={sent} setSent={setSent} code={code} setCode={setCode} error={codeError} setError={setCodeError} inputRef={codeRef} />}
      {(rewardDue || booking.freeReward) && stampsOn && (
        <label className={`cj-free ${free ? "on" : ""}`}>
          <input type="checkbox" checked={free} onChange={(e) => { setFree(e.target.checked); setCharged(String(e.target.checked ? 0 : booking.price)); }} />
          <Gift size={18} aria-hidden="true" />
          <span><b>Este servicio es gratis</b><small>{freeNeedsCode ? "Tarjeta completa. Para canjearlo, confirma el código del cliente." : "Tarjeta de sellos completa: lo paga el local y la profesional recibe su comisión igual."}</small></span>
        </label>
      )}
      {deposit > 0 && <p className="cj-deposit"><Wallet size={14} aria-hidden="true" /> Abono pagado online: <b>{price(deposit)}</b> (ya está en la cuenta de Mercado Pago del local)</p>}
      <p className="pk-muted st-label">¿Cómo pagó?</p>
      <div className="st-chips cj-methods">{METHODS.map((m) => <button key={m.id} type="button" className={method === m.id ? "on" : ""} onClick={() => setMethod(m.id)}>{m.label}</button>)}</div>
      <div className="pk-two">
        <label>Monto cobrado<input inputMode="numeric" value={charged ? formatCLP(amount) : ""} onChange={(e) => setCharged(e.target.value.replace(/\D/g, ""))} aria-label="Monto cobrado" placeholder="$0" /></label>
        <label>Propina<input inputMode="numeric" value={tip ? formatCLP(tip) : ""} placeholder="$0" onFocus={() => setCustomTip(true)} onChange={(e) => setTip(digits(e.target.value))} aria-label="Propina" /></label>
      </div>
      {!customTip && <div className="st-chips cj-tips">{TIPS.map((t) => <button key={t} type="button" className={tip === t ? "on" : ""} onClick={() => setTip(t)}>{t ? `+${formatCLP(t)}` : "Sin propina"}</button>)}</div>}
      {active.length > 0 && (
        <div className="cj-products">
          <div className="cj-products-head"><span><Package size={15} aria-hidden="true" /> Productos vendidos</span>{!adding && <button type="button" className="pk-link" onClick={() => setAdding(true)}><Plus size={14} aria-hidden="true" /> Agregar</button>}</div>
          {editing && !adding && (booking.productsTotal ?? 0) > 0 && <p className="pk-hint">Antes: {price(booking.productsTotal ?? 0)} en productos (al guardar se reemplaza por lo que elijas aquí).</p>}
          {(adding || Object.keys(lines).length > 0) && (
            <ul>
              {active.map((p) => {
                const qty = lines[p.id] ?? 0;
                if (!adding && !qty) return null;
                const out = p.stock !== null && p.stock <= qty;
                return (
                  <li key={p.id} className={qty ? "on" : ""}>
                    <span><b>{p.name}</b><small>{price(p.price)}{p.stock !== null ? ` · quedan ${p.stock}` : ""}</small></span>
                    <span className="cj-qty">
                      <button type="button" aria-label={`Menos ${p.name}`} disabled={!qty} onClick={() => setQty(p.id, -1)}><Minus size={14} /></button>
                      <b>{qty}</b>
                      <button type="button" aria-label={`Más ${p.name}`} disabled={out} onClick={() => setQty(p.id, 1)}><Plus size={14} /></button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      <div className="cj-total">
        <span>Servicio {price(amount)}{tip ? ` + propina ${price(tip)}` : ""}{productsTotal ? ` + productos ${price(productsTotal)}` : ""}</span>
        <strong>Total {price(total)}</strong>
      </div>
      {error && <p className="pk-error">{error}</p>}
      {askCode ? (
        <div className="sv-actions">
          <button type="button" className="pk-btn wide sv-confirm" disabled={busy || !method || !sent || code.length !== 4} onClick={() => void save(true)}>
            <ShieldCheck size={19} aria-hidden="true" />
            {busy ? "Confirmando…" : !method ? "Elige cómo pagó" : !sent ? "Primero envía el código" : code.length !== 4 ? "Escribe el código" : `Confirmar · ${price(total)}`}
          </button>
          <button type="button" className="pk-btn wide ghost sv-skip" disabled={busy || !method || freeNeedsCode} onClick={() => void save(false)}>
            {editing ? "Guardar sin verificar" : "Marcar sin sello (no coincide / sin teléfono)"}
          </button>
          {freeNeedsCode && <p className="pk-hint sv-tip">El servicio gratis solo se canjea con el código correcto.</p>}
        </div>
      ) : (
        <button type="button" className="pk-btn wide" disabled={busy || !method} onClick={() => void save(false)}>
          {busy ? "Guardando…" : method ? `${stampsOn && !booking.phone && !editing ? "Guardar sin sello" : "Guardar"} · ${price(total)}` : "Elige cómo pagó"}
        </button>
      )}
    </Sheet>
  );
}

// ——— Caja (owner) ———
type Cash = {
  period: "dia" | "semana" | "mes"; from: string; to: string; today: string;
  totals: { count: number; services: number; tips: number; products: number; total: number; commissions: number; local: number; free: number; freeCost: number; freeValue: number; unregistered: number };
  byMethod: { method: string; label: string; amount: number }[];
  perBarber: { barberId: number; name: string; count: number; services: number; tips: number; commission: number; local: number; products: number; free: number }[];
  products: { name: string; qty: number; total: number }[];
  commissions: { barberId: number; name: string; pct: number }[];
};
const addDays = (d: string, n: number) => { const v = new Date(`${d}T12:00:00Z`); v.setUTCDate(v.getUTCDate() + n); return v.toISOString().slice(0, 10); };
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export function CashView({ post, products, barbers, today, stamp, onChanged, say }: {
  post: Post; products: Product[]; barbers: { id: number; name: string }[]; today: string; stamp?: unknown; onChanged: () => void; say: (t: string) => void;
}) {
  const [view, setView] = useState<"cierre" | "comisiones" | "productos">("cierre");
  return (
    <section className="pk-section cj">
      <div className="pk-seg cj-views">
        <button type="button" className={view === "cierre" ? "active" : ""} onClick={() => setView("cierre")}>Cierre</button>
        <button type="button" className={view === "comisiones" ? "active" : ""} onClick={() => setView("comisiones")}>Comisiones</button>
        <button type="button" className={view === "productos" ? "active" : ""} onClick={() => setView("productos")}>Productos</button>
      </div>
      {view === "cierre" && <Closing post={post} products={products} barbers={barbers} today={today} stamp={stamp} onChanged={onChanged} say={say} />}
      {view === "comisiones" && <Commissions post={post} say={say} />}
      {view === "productos" && <Products post={post} products={products} onChanged={onChanged} say={say} />}
    </section>
  );
}

function Closing({ post, products, barbers, today, stamp, onChanged, say }: { post: Post; products: Product[]; barbers: { id: number; name: string }[]; today: string; stamp?: unknown; onChanged: () => void; say: (t: string) => void }) {
  const [period, setPeriod] = useState<"dia" | "semana" | "mes">("dia");
  const [date, setDate] = useState(today);
  const [data, setData] = useState<Cash | null>(null);
  const [error, setError] = useState("");
  const [sale, setSale] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    post<Cash>({ action: "cashReport", period, date }).then((d) => { if (live) setData(d); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "No pudimos calcular la caja."); });
    return () => { live = false; };
  }, [post, period, date, stamp, tick]);
  const step = (dir: number) => setDate((d) => (period === "dia" ? addDays(d, dir) : period === "semana" ? addDays(d, 7 * dir) : `${addDays(`${d.slice(0, 8)}01`, dir > 0 ? 32 : -1).slice(0, 8)}01`));
  const title = !data ? "" : period === "dia" ? (data.from === today ? `Hoy · ${shortDate(data.from)}` : shortDate(data.from)) : period === "semana" ? `Semana ${shortDate(data.from)} – ${shortDate(data.to)}` : `${MONTHS[Number(data.from.slice(5, 7)) - 1]} ${data.from.slice(0, 4)}`;
  const t = data?.totals;
  return (<>
    <div className="cj-period">
      <div className="pk-seg">
        {(["dia", "semana", "mes"] as const).map((p) => <button key={p} type="button" className={period === p ? "active" : ""} onClick={() => { setPeriod(p); setDate(today); }}>{p === "dia" ? "Día" : p === "semana" ? "Semana" : "Mes"}</button>)}
      </div>
      <div className="cj-nav">
        <button type="button" className="pk-icon" aria-label="Anterior" onClick={() => step(-1)}><ChevronLeft size={18} /></button>
        <strong>{title}</strong>
        <button type="button" className="pk-icon" aria-label="Siguiente" disabled={!data || data.to >= today} onClick={() => step(1)}><ChevronRight size={18} /></button>
      </div>
    </div>
    {error ? <p className="pk-error">{error}</p> : !data || !t ? <p className="pk-loading">Calculando…</p> : (<>
      <div className="st-earn-cards cj-cards">
        <div className="hero"><small>{period === "dia" ? "Cierre del día" : "Total cobrado"}</small><strong>{price(t.total)}</strong><span>{t.count} {t.count === 1 ? "servicio" : "servicios"}{t.products ? ` · ${price(t.products)} en productos` : ""}</span></div>
        <div><small>Servicios</small><strong>{price(t.services)}</strong><span>Propinas {price(t.tips)}</span></div>
        <div><small>Parte del local</small><strong>{price(t.local)}</strong><span>Comisiones {price(t.commissions)}</span></div>
      </div>
      {t.unregistered > 0 && <div className="pk-banner st-banner">{t.unregistered === 1 ? "1 cita realizada" : `${t.unregistered} citas realizadas`} sin forma de pago registrada (se cuentan en «Sin registrar»).</div>}
      <h4 className="st-h4"><Banknote size={15} aria-hidden="true" /> Por forma de pago</h4>
      {data.byMethod.length === 0 ? <p className="pk-muted">Sin cobros en este período.</p> : (
        <ul className="cj-methods-list">
          {data.byMethod.map((m) => <li key={m.method}><span>{m.label}</span><b>{price(m.amount)}</b></li>)}
          <li className="tf"><span>Total</span><b>{price(t.total)}</b></li>
        </ul>
      )}
      {t.free > 0 && (
        <p className="cj-freecost"><Gift size={15} aria-hidden="true" /> <span><b>Servicio gratis (sellos)</b>: {t.free} · costo para el local {price(t.freeCost)} <small>(comisión pagada a la profesional sobre el precio normal {price(t.freeValue)})</small></span></p>
      )}
      <h4 className="st-h4">Por profesional</h4>
      {data.perBarber.length === 0 ? <p className="pk-muted">Todavía no hay citas realizadas en este período.</p> : (
        <div className="st-table cj-table" role="table">
          <div role="row" className="th"><span>Profesional</span><span>Total</span><span>Comisión</span><span>Local</span></div>
          {data.perBarber.map((b) => (
            <div role="row" key={b.barberId}>
              <span>{b.name}<small>{b.count} serv.{b.tips ? ` · propinas ${price(b.tips)}` : ""}{b.products ? ` · prod. ${price(b.products)}` : ""}{b.free ? ` · ${b.free} gratis` : ""}</small></span>
              <span>{price(b.services)}</span><span>{price(b.commission)}</span><span><b>{price(b.local)}</b></span>
            </div>
          ))}
          <div role="row" className="tf"><span>Total</span><span>{price(t.services)}</span><span>{price(t.commissions)}</span><span><b>{price(t.services - t.commissions)}</b></span></div>
        </div>
      )}
      <p className="pk-hint">Comisión: % de cada profesional sobre lo cobrado por sus servicios (pestaña «Comisiones»). Las propinas son 100 % de la profesional. Los productos van al local.</p>
      <h4 className="st-h4"><Package size={15} aria-hidden="true" /> Productos vendidos</h4>
      {data.products.length === 0 ? <p className="pk-muted">Sin ventas de productos.</p> : (
        <ul className="cj-methods-list">{data.products.map((p) => <li key={p.name}><span>{p.name} <small>× {p.qty}</small></span><b>{price(p.total)}</b></li>)}</ul>
      )}
      {products.some((p) => p.active) && <button type="button" className="pk-btn small ghost cj-sale-btn" onClick={() => setSale(true)}><Plus size={14} aria-hidden="true" /> Venta suelta de productos</button>}
    </>)}
    {sale && <LooseSale post={post} products={products} barbers={barbers} onClose={() => setSale(false)} onDone={(msg) => { setSale(false); say(msg); setTick((x) => x + 1); onChanged(); }} />}
  </>);
}

function LooseSale({ post, products, barbers, onClose, onDone }: { post: Post; products: Product[]; barbers: { id: number; name: string }[]; onClose: () => void; onDone: (m: string) => void }) {
  const [lines, setLines] = useState<Record<number, number>>({});
  const [method, setMethod] = useState("");
  const [barberId, setBarberId] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = products.filter((p) => p.active);
  const total = Object.entries(lines).reduce((a, [id, qty]) => a + (active.find((p) => p.id === Number(id))?.price ?? 0) * qty, 0);
  return (
    <Sheet title="Venta suelta" onClose={onClose} icon={<Package size={18} className="st-accent" aria-hidden="true" />}>
      <div className="cj-products"><ul>
        {active.map((p) => {
          const qty = lines[p.id] ?? 0;
          return (
            <li key={p.id} className={qty ? "on" : ""}>
              <span><b>{p.name}</b><small>{price(p.price)}{p.stock !== null ? ` · quedan ${p.stock}` : ""}</small></span>
              <span className="cj-qty">
                <button type="button" aria-label={`Menos ${p.name}`} disabled={!qty} onClick={() => setLines((l) => { const n = { ...l }; if (qty > 1) n[p.id] = qty - 1; else delete n[p.id]; return n; })}><Minus size={14} /></button>
                <b>{qty}</b>
                <button type="button" aria-label={`Más ${p.name}`} disabled={p.stock !== null && p.stock <= qty} onClick={() => setLines((l) => ({ ...l, [p.id]: qty + 1 }))}><Plus size={14} /></button>
              </span>
            </li>
          );
        })}
      </ul></div>
      <p className="pk-muted st-label">¿Cómo pagó?</p>
      <div className="st-chips">{METHODS.map((m) => <button key={m.id} type="button" className={method === m.id ? "on" : ""} onClick={() => setMethod(m.id)}>{m.label}</button>)}</div>
      {barbers.length > 0 && <label>Vendió <span className="pk-muted">(opcional)</span><select value={barberId} onChange={(e) => setBarberId(Number(e.target.value))}><option value={0}>El local</option>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
      {error && <p className="pk-error">{error}</p>}
      <button type="button" className="pk-btn wide" disabled={busy || !method || !total} onClick={async () => {
        setBusy(true); setError("");
        try { await post({ action: "looseSale", method, barberId, products: Object.entries(lines).map(([productId, qty]) => ({ productId: Number(productId), qty })) }); onDone(`Venta registrada · ${price(total)}`); }
        catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); }
        setBusy(false);
      }}>{busy ? "Guardando…" : `Registrar venta · ${price(total)}`}</button>
    </Sheet>
  );
}

function Commissions({ post, say }: { post: Post; say: (t: string) => void }) {
  const [rows, setRows] = useState<{ barberId: number; name: string; pct: number }[] | null>(null);
  const [edit, setEdit] = useState<Record<number, string>>({});
  useEffect(() => { post<Cash>({ action: "cashReport", period: "dia" }).then((d) => setRows(d.commissions)).catch(() => setRows([])); }, [post]);
  if (!rows) return <p className="pk-loading">Cargando…</p>;
  if (!rows.length) return <p className="pk-muted pk-empty">Agrega a tus profesionales para definir su comisión.</p>;
  return (
    <div className="pk-card cj-comm">
      <p className="pk-hint">Porcentaje que se lleva cada profesional de lo cobrado por sus servicios. Por defecto 50 %. Se guarda en cada cita al marcarla realizada (cambiarlo no altera lo ya registrado).</p>
      {rows.map((r) => {
        const value = edit[r.barberId] ?? String(r.pct);
        const changed = value !== String(r.pct);
        return (
          <div key={r.barberId} className="cj-comm-row">
            <strong>{r.name}</strong>
            <span className="cj-pct"><input inputMode="numeric" aria-label={`Comisión de ${r.name}`} value={value} maxLength={3} onChange={(e) => setEdit({ ...edit, [r.barberId]: e.target.value.replace(/\D/g, "") })} /><b>%</b></span>
            <button type="button" className="pk-btn small" disabled={!changed || value === ""} onClick={async () => {
              try { await post({ action: "setCommission", barberId: r.barberId, pct: Number(value) }); setRows(rows.map((x) => (x.barberId === r.barberId ? { ...x, pct: Number(value) } : x))); say(`Comisión de ${first(r.name)}: ${value} %`); }
              catch (e) { say(e instanceof Error ? e.message : "No se pudo guardar."); }
            }}>Guardar</button>
          </div>
        );
      })}
    </div>
  );
}

type ProductForm = { id: number; name: string; price: string; stock: string; active: boolean };
function Products({ post, products, onChanged, say }: { post: Post; products: Product[]; onChanged: () => void; say: (t: string) => void }) {
  const [edit, setEdit] = useState<ProductForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    if (!edit) return;
    setBusy(true); setError("");
    try { await post({ action: "saveProduct", id: edit.id, name: edit.name, price: digits(edit.price), stock: edit.stock === "" ? null : Number(edit.stock), active: edit.active }); setEdit(null); say("Producto guardado"); onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); }
    setBusy(false);
  };
  return (<>
    {edit ? (
      <div className="pk-card">
        <label>Nombre<input value={edit.name} maxLength={60} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Ej: Cera mate 100 g" autoFocus /></label>
        <div className="pk-two">
          <label>Precio<input inputMode="numeric" value={edit.price ? formatCLP(digits(edit.price)) : ""} onChange={(e) => setEdit({ ...edit, price: e.target.value.replace(/\D/g, "") })} placeholder="$8.990" /></label>
          <label>Stock <span className="pk-muted">(opcional)</span><input inputMode="numeric" value={edit.stock} onChange={(e) => setEdit({ ...edit, stock: e.target.value.replace(/\D/g, "") })} placeholder="Sin contar" /></label>
        </div>
        <label className="pk-inline"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Activo (aparece al cobrar)</label>
        {error && <p className="pk-error">{error}</p>}
        <div className="pk-actions">
          <button type="button" className="pk-btn wide" disabled={busy} onClick={() => void save()}>{busy ? "Guardando…" : "Guardar producto"}</button>
          <button type="button" className="pk-btn ghost" onClick={() => setEdit(null)}>Cancelar</button>
          {edit.id > 0 && <button type="button" className="pk-btn ghost danger" onClick={async () => { if (!confirm(`¿Eliminar ${edit.name}?`)) return; try { await post({ action: "deleteProduct", id: edit.id }); setEdit(null); say("Producto eliminado"); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo eliminar."); } }}><Trash2 size={15} /> Eliminar</button>}
        </div>
      </div>
    ) : (<>
      <p className="pk-hint">Ceras, aceites, shampoo… Se agregan al marcar una cita como realizada (o en «Venta suelta») y se suman en la Caja aparte de los servicios. Si pones stock, se descuenta solo.</p>
      {products.length === 0 ? <p className="pk-muted pk-empty">Aún no tienes productos.</p> : (
        <div className="pk-list">
          {products.map((p) => (
            <article key={p.id} className={`pk-row ${p.active ? "" : "inactive"}`}>
              <div className="pk-photo small"><Package size={18} /></div>
              <div className="pk-row-main"><strong>{p.name}</strong><small>{price(p.price)} · {p.stock === null ? "sin contar stock" : p.stock === 0 ? "sin stock" : `stock ${p.stock}`}{p.active ? "" : " · inactivo"}</small></div>
              <div className="pk-row-actions"><button type="button" className="pk-btn small" onClick={() => setEdit({ id: p.id, name: p.name, price: String(p.price), stock: p.stock === null ? "" : String(p.stock), active: p.active })}>Editar</button></div>
            </article>
          ))}
        </div>
      )}
      <button type="button" className="pk-btn wide" onClick={() => { setError(""); setEdit({ id: 0, name: "", price: "", stock: "", active: true }); }}><Plus size={18} /> Agregar producto</button>
    </>)}
  </>);
}

// ——— Clientes que no vuelven ———
type Lost = { days: number; today: string; clients: { phone: string; name: string; lastVisit: string; visits: number; service: string; serviceId: number | null; barber: string; barberId: number; invitedAt: string | null; daysAway: number }[] };

export function LostClientsView({ post, shopName, slug, showBarber, say }: { post: Post; shopName: string; slug: string; showBarber: boolean; say: (t: string) => void }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Lost | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => post<Lost>({ action: "lostClients", days }).then(setData).catch((e) => setError(e instanceof Error ? e.message : "No pudimos cargar.")), [post, days]);
  useEffect(() => { setData(null); void load(); }, [load]);
  const link = (c: Lost["clients"][number]) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const params = new URLSearchParams({ tel: c.phone, nombre: clean(c.name) });
    if (c.barberId) params.set("profesional", String(c.barberId));
    if (c.serviceId) params.set("servicio", String(c.serviceId));
    return `${origin}/${slug}/reservar?${params}`;
  };
  return (
    <section className="pk-section">
      <h3 className="pk-sub"><UserX size={16} aria-hidden="true" /> Clientes que no vuelven</h3>
      <p className="pk-hint">Clientes cuya última visita realizada fue hace {days} días o más y que no tienen hora agendada{showBarber ? "" : " (los tuyos: su última visita fue contigo)"}. «Invitar a volver» abre tu WhatsApp con el mensaje y el enlace para reservar listos.</p>
      <div className="pk-seg cj-days">{[30, 45, 60].map((d) => <button key={d} type="button" className={days === d ? "active" : ""} onClick={() => setDays(d)}>+{d} días</button>)}</div>
      {error ? <p className="pk-error">{error}</p> : !data ? <p className="pk-loading">Buscando…</p> : data.clients.length === 0 ? <p className="pk-muted pk-empty">Nadie lleva más de {days} días sin venir. 💪</p> : (
        <ul className="cj-lost">
          {data.clients.map((c) => (
            <li key={c.phone}>
              <span className="cj-lost-main"><b>{clean(c.name)}</b><small>Última: {shortDate(c.lastVisit)} ({c.daysAway} días) · {c.visits} {c.visits === 1 ? "visita" : "visitas"} · {c.service}{showBarber ? ` · ${first(c.barber)}` : ""}</small>
                {c.invitedAt && <em className="cj-invited">✓ Invitado el {new Date(c.invitedAt).toLocaleDateString("es-CL", { day: "numeric", month: "short", timeZone: "America/Santiago" })}</em>}</span>
              <button type="button" className={`pk-btn small ${c.invitedAt ? "ghost" : "st-wa"}`} onClick={() => {
                openWa(waMeLink(c.phone, comeBackText({ name: c.name, shopName, barber: c.barber, link: link(c) })));
                void post({ action: "markInvited", phone: c.phone }).then(() => { say(`Invitación abierta para ${first(c.name)}`); void load(); }).catch(() => undefined);
              }}><WhatsAppIcon size={14} /> {c.invitedAt ? "Invitar otra vez" : "Invitar a volver"}</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ——— Owner settings: sellos, abono, Instagram ———
export function StampsSettings({ every, act, wallet = false }: { every: number; wallet?: boolean; act: (b: Record<string, unknown>, done?: string) => Promise<unknown> }) {
  const [on, setOn] = useState(every > 0);
  const [n, setN] = useState(every > 0 ? every : 10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (value: number, done: string) => { setBusy(true); setError(""); try { await act({ action: "saveStamps", every: value }, done); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); } setBusy(false); };
  return (
    <div className="pk-card cj-setting">
      <div className="cj-setting-head"><CalendarHeart size={20} aria-hidden="true" /><span><b>Tarjeta de sellos</b><small>Premia a tus clientes frecuentes: cada {n} servicios, 1 gratis.</small></span>
        <label className="cj-switch"><input type="checkbox" checked={on} disabled={busy} onChange={(e) => { setOn(e.target.checked); void save(e.target.checked ? n : 0, e.target.checked ? "Tarjeta de sellos activada" : "Tarjeta de sellos apagada"); }} /><i aria-hidden="true" /><span className="sr">Activar</span></label></div>
      {on && (<>
        <p className="pk-muted st-label">Cada cuántos servicios, uno gratis</p>
        <div className="st-chips">{[5, 6, 8, 10, 12].map((x) => <button key={x} type="button" className={n === x ? "on" : ""} disabled={busy} onClick={() => { setN(x); void save(x, `Cada ${x} servicios, 1 gratis`); }}>{x}</button>)}</div>
        <StampCard stamps={{ every: n, count: Math.min(3, n - 1), due: false }} title="Así lo ve tu cliente" compact />
        <p className="pk-hint">Cuenta las visitas realizadas de cada cliente (por su WhatsApp) en todo el salón, con cualquier profesional. Cuando completa la tarjeta, su cita muestra «Este servicio es gratis»; al marcarla realizada como gratis, la tarjeta vuelve a cero. El servicio gratis lo paga el local: la profesional recibe su comisión sobre el precio normal.</p>
        {wallet && <p className="pk-hint">📲 Tus clientes también pueden guardarla en <b>Google Wallet</b> (botón en su confirmación, en el enlace de su cita y en la ficha del cliente). Se actualiza sola con cada servicio y avisa cuando el servicio gratis está listo. Agrega las coordenadas del local arriba para que aparezca al pasar cerca.</p>}
      </>)}
      {error && <p className="pk-error">{error}</p>}
    </div>
  );
}

export type DepositInfo = { connected: boolean; needsReconnect: boolean; nickname: string; live: boolean; connectedAt: string | null; mode: string; value: number; holdMinutes: number; recent: { id: number; name: string; amount: number; status: string; date: string; minutes: number; barber: string }[] };
const DEP_STATUS: Record<string, string> = { pending: "esperando pago", paid: "pagado", expired: "expiró (hora liberada)", paid_late: "pagado tarde: devolver", none: "—" };

export function DepositSettings({ info, act, samplePrice }: { info: DepositInfo; act: (b: Record<string, unknown>, done?: string) => Promise<unknown>; samplePrice: number }) {
  const [token, setToken] = useState("");
  const [mode, setMode] = useState(info.mode);
  const [value, setValue] = useState(String(info.value || (info.mode === "percent" ? 30 : 5000)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (body: Record<string, unknown>, done: string) => { setBusy(true); setError(""); try { await act(body, done); return true; } catch (e) { setError(e instanceof Error ? e.message : "Algo falló."); return false; } finally { setBusy(false); } };
  const example = depositFor(mode === "fixed" || mode === "percent" ? { mode, value: digits(value) } : null, samplePrice);
  return (
    <div className="pk-card cj-setting">
      <div className="cj-setting-head"><Wallet size={20} aria-hidden="true" /><span><b>Abono al reservar</b><small>Opcional. El cliente paga una parte con Mercado Pago al reservar y la plata llega directo a TU cuenta. Nosotros no cobramos comisión.</small></span></div>
      {!info.connected ? (<>
        {info.needsReconnect && <p className="pk-error">Hay que volver a pegar tu Access Token (cambió la clave de cifrado).</p>}
        <ol className="cj-steps">
          <li>Entra a <b>mercadopago.cl/developers</b> › Tus integraciones › crea una aplicación.</li>
          <li>Abre <b>Credenciales de producción</b> y copia el <b>Access Token</b> (empieza con APP_USR-).</li>
          <li>Pégalo aquí. Se guarda cifrado y nunca se muestra de nuevo.</li>
        </ol>
        <label>Access Token de Mercado Pago<input type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value.trim())} placeholder="APP_USR-…" /></label>
        <button type="button" className="pk-btn wide" disabled={busy || token.length < 20} onClick={async () => { if (await run({ action: "connectMp", token }, "Mercado Pago conectado")) setToken(""); }}>{busy ? "Verificando…" : "Conectar mi Mercado Pago"}</button>
      </>) : (<>
        <p className="cj-connected">✓ Conectado a <b>{info.nickname}</b>{info.live ? "" : " (modo prueba)"} <button type="button" className="pk-link" disabled={busy} onClick={() => { if (confirm("¿Desconectar tu Mercado Pago? El abono se apaga.")) void run({ action: "disconnectMp" }, "Mercado Pago desconectado"); }}>Desconectar</button></p>
        <p className="pk-muted st-label">Cobrar abono</p>
        <div className="st-chips">{[["off", "No"], ["fixed", "Monto fijo"], ["percent", "Porcentaje"]].map(([id, label]) => <button key={id} type="button" className={mode === id ? "on" : ""} onClick={() => { setMode(id); setValue(id === "percent" ? "30" : "5000"); }}>{label}</button>)}</div>
        {mode !== "off" && (
          <label>{mode === "fixed" ? "Monto del abono" : "Porcentaje del precio"}
            <input inputMode="numeric" value={mode === "fixed" ? (value ? formatCLP(digits(value)) : "") : value} onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))} placeholder={mode === "fixed" ? "$5.000" : "30"} />
          </label>
        )}
        {mode !== "off" && example > 0 && <p className="pk-hint">Ej: un servicio de {price(samplePrice)} pide {price(example)} de abono. La hora queda apartada {info.holdMinutes} minutos mientras el cliente paga; si no paga, se libera sola.</p>}
        <button type="button" className="pk-btn wide" disabled={busy} onClick={() => void run({ action: "saveDeposit", mode, value: digits(value) }, mode === "off" ? "Abono desactivado" : "Abono guardado")}>{busy ? "Guardando…" : "Guardar abono"}</button>
        {info.recent.length > 0 && (<>
          <h4 className="st-h4">Últimos abonos</h4>
          <ul className="cj-methods-list">{info.recent.map((r) => <li key={r.id}><span>{clean(r.name)} <small>{shortDate(r.date)} · {DEP_STATUS[r.status] ?? r.status}</small></span><b>{price(r.amount)}</b></li>)}</ul>
        </>)}
      </>)}
      {error && <p className="pk-error">{error}</p>}
    </div>
  );
}

export function InstagramCard({ link, instagram }: { link: string; instagram: string }) {
  const [copied, setCopied] = useState(false);
  const steps = useMemo(() => [
    <>Copia tu enlace de reservas (botón de abajo).</>,
    <>En Instagram toca <b>Editar perfil</b> › <b>Enlaces</b> › <b>Agregar enlace externo</b>.</>,
    <>Pega el enlace, ponle de título <b>Reserva tu hora</b> y guarda. Listo: tus seguidores reservan solos.</>,
  ], []);
  return (
    <div className="pk-card cj-ig">
      <div className="cj-setting-head"><Instagram size={20} aria-hidden="true" /><span><b>Pon tu link en Instagram</b><small>{instagram ? `@${instagram}` : "Tu perfil"}: que reserven desde tu biografía.</small></span></div>
      <div className="pk-wa-copy"><code>{link}</code><button type="button" className="pk-btn small" onClick={() => { void navigator.clipboard?.writeText(link).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1800); }); }}><Copy size={14} aria-hidden="true" /> {copied ? "Copiado" : "Copiar"}</button></div>
      <ol className="cj-steps">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      <p className="pk-hint"><Send size={13} aria-hidden="true" /> También sirve para tu estado de WhatsApp y Google Maps.</p>
    </div>
  );
}
