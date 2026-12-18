"use client";

import "../app/mafia.css";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { CalendarCheck2, Check, Clock3, MapPin, X } from "lucide-react";
import { StampCard, WalletBadge, type StampInfo } from "./stamps";
import { WhatsAppIcon, whatsappLink } from "./whatsapp";
import { cardPath } from "@/lib/share-card";
import type { ShopLook } from "@/lib/types";
import { ShopBadge } from "./shop-badge";

type Cita = {
  id: number; shop: { name: string; slug: string; whatsapp: string; address: string; look?: ShopLook }; barber: string; service: string; price: number;
  date: string; time: string; endTime: string; firstName: string; status: string; rsvp: string | null; code: string;
  deposit: { amount: number; status: string; holdUntil: string | null }; freeReward: boolean; stamps: StampInfo; over: boolean; wallet?: boolean;
  /** Sello verificado: the code the barber sent, while it is usable. */
  stampCode?: { code: string; expiresAt: string } | null;
};

const DAY_WORDS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const longDate = (d: string) => { const v = new Date(`${d}T12:00:00Z`); return `${DAY_WORDS[v.getUTCDay()]} ${v.getUTCDate()} de ${MONTHS[v.getUTCMonth()]}`; };
const money = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;
const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "a. m." : "p. m."}`; };

export default function CitaView({ token, initial, failed }: { token: string; initial: Cita; failed: boolean }) {
  const [cita, setCita] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const reload = useCallback(async (pago = false) => {
    const r = await fetch(`/api/cita?t=${token}${pago ? "&pago=1" : ""}`, { cache: "no-store" });
    if (r.ok) setCita(await r.json());
  }, [token]);
  const waiting = cita.status === "pendiente_pago";
  // Back from Mercado Pago with the payment still processing: look again every few seconds.
  useEffect(() => {
    if (!waiting) return;
    const t = window.setInterval(() => void reload(true), 6000);
    return () => window.clearInterval(t);
  }, [waiting, reload]);
  // Sello verificado: on the day of the appointment the page looks for the barber's code every few seconds
  // (only while it is on screen), so the client sees it as soon as the barber taps "Enviar código".
  const chileToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
  const watchCode = Boolean(cita.stamps) && (cita.status === "confirmada" || cita.status === "realizada") && cita.date === chileToday;
  useEffect(() => {
    if (!watchCode) return;
    const tick = () => { if (document.visibilityState === "visible") void reload(); };
    const t = window.setInterval(tick, 5000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", tick); };
  }, [watchCode, reload]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!cita.stampCode) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [cita.stampCode]);
  const codeLeft = cita.stampCode ? Math.max(0, Math.floor((Date.parse(cita.stampCode.expiresAt) - now) / 1000)) : 0;
  async function answer(value: "voy" | "cancelar") {
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/cita", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, answer: value }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "No se pudo guardar.");
      setAsking(false);
      await reload();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); }
    setBusy(false);
  }
  const wa = whatsappLink(cita.shop.whatsapp, `Hola ${cita.shop.name}, te escribo por mi cita del ${longDate(cita.date)} a las ${cita.time} (Nº ${String(cita.id).padStart(4, "0")}).`);
  const cancelled = cita.status === "cancelada";
  const expired = cancelled && cita.deposit.status === "expired";
  const minutesLeft = cita.deposit.holdUntil ? Math.max(0, Math.ceil((Date.parse(cita.deposit.holdUntil) - Date.now()) / 60000)) : 0;
  return (
    <main className="mf step-done ct" style={cita.shop.look?.vars as CSSProperties | undefined}>
      <header className="ct-head"><Link href={`/${cita.shop.slug}`}>{cita.shop.look && <ShopBadge logo={cita.shop.look.logo} initials={cita.shop.look.initials} name={cita.shop.name} size={30} />}{cita.shop.name}</Link></header>
      <section className="ct-body">
        <p className="ct-kicker">{cita.over ? "TU CITA" : cancelled ? "CITA CANCELADA" : waiting ? "FALTA EL ABONO" : "TU PRÓXIMA CITA"}</p>
        <h1 className="mf-display ct-title">{cita.firstName ? `HOLA, ${cita.firstName.toLocaleUpperCase("es-CL")}` : "TU CITA"}</h1>

        {cita.stampCode && codeLeft > 0 && (
          <div className="ct-code" role="status" aria-live="polite">
            <span className="ct-code-k">Tu código para sumar el sello</span>
            <strong aria-label={`Código ${cita.stampCode.code.split("").join(" ")}`}>{cita.stampCode.code.split("").map((d, i) => <i key={i}>{d}</i>)}</strong>
            <span className="ct-code-h">Díctaselo a tu profesional · vence en {Math.floor(codeLeft / 60)}:{String(codeLeft % 60).padStart(2, "0")}</span>
            <small>Si no estás en el salón ahora, no lo compartas con nadie.</small>
          </div>
        )}
        {waiting && (
          <div className="ct-banner warn" role="status">
            <Clock3 size={18} aria-hidden="true" />
            <span>{failed ? "El pago no se completó. " : "Estamos esperando la confirmación de Mercado Pago. "}Tu hora queda guardada {minutesLeft > 0 ? `${minutesLeft} min más` : "unos minutos"}: paga el abono de <b>{money(cita.deposit.amount)}</b> para confirmarla.</span>
          </div>
        )}
        {waiting && (
          <button type="button" className="ct-btn ct-pay" disabled={busy} onClick={async () => {
            setBusy(true); setError("");
            try {
              const r = await fetch("/api/cita", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, answer: "pagar" }) });
              const data = await r.json().catch(() => ({}));
              if (!r.ok || !data.payUrl) throw new Error(data.error || "No se pudo abrir Mercado Pago.");
              window.location.href = data.payUrl;
            } catch (e) { setError(e instanceof Error ? e.message : "No se pudo abrir Mercado Pago."); setBusy(false); }
          }}>Pagar abono {money(cita.deposit.amount)}</button>
        )}
        {cita.deposit.amount > 0 && cita.deposit.status === "paid" && <div className="ct-banner ok"><Check size={18} aria-hidden="true" /><span>Abono pagado: <b>{money(cita.deposit.amount)}</b>. El resto lo pagas en el local.</span></div>}
        {cita.deposit.status === "paid_late" && <div className="ct-banner warn"><Clock3 size={18} aria-hidden="true" /><span>Tu pago llegó después de que se liberó la hora y alguien más la tomó. Escríbele al salón para coordinar otra hora o la devolución.</span></div>}
        {expired && cita.deposit.status === "expired" && <div className="ct-banner warn"><X size={18} aria-hidden="true" /><span>Pasaron 15 minutos sin el abono y la hora se liberó. Puedes reservar de nuevo.</span></div>}

        <div className={`ct-card ${cancelled ? "off" : ""}`}>
          <div className="ct-when"><strong>{clock(cita.time)}</strong><span>{longDate(cita.date)}</span></div>
          <dl>
            <div><dt>Servicio</dt><dd>{cita.service} · {money(cita.price)}</dd></div>
            <div><dt>Profesional</dt><dd>{cita.barber}</dd></div>
            {cita.shop.address && <div><dt>Dónde</dt><dd><a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cita.shop.address)}`} target="_blank" rel="noopener noreferrer"><MapPin size={14} aria-hidden="true" /> {cita.shop.address}</a></dd></div>}
            <div><dt>Reserva</dt><dd>Nº {String(cita.id).padStart(4, "0")}</dd></div>
          </dl>
          {cita.rsvp === "voy" && !cancelled && <p className="ct-rsvp"><CalendarCheck2 size={16} aria-hidden="true" /> Confirmaste que vienes. ¡Te esperamos!</p>}
        </div>

        {!cita.over && cita.status === "confirmada" && (
          asking ? (
            <div className="ct-confirm">
              <p>¿Seguro que quieres cancelar? La hora queda libre para otro cliente.</p>
              <div className="ct-actions">
                <button type="button" className="ct-btn danger" disabled={busy} onClick={() => void answer("cancelar")}>Sí, cancelar</button>
                <button type="button" className="ct-btn ghost" disabled={busy} onClick={() => setAsking(false)}>No, volver</button>
              </div>
            </div>
          ) : (
            <div className="ct-actions">
              <button type="button" className={`ct-btn ${cita.rsvp === "voy" ? "done" : ""}`} disabled={busy || cita.rsvp === "voy"} onClick={() => void answer("voy")}><Check size={20} aria-hidden="true" /> {cita.rsvp === "voy" ? "Confirmado: voy" : "Voy"}</button>
              <button type="button" className="ct-btn ghost" disabled={busy} onClick={() => setAsking(true)}><X size={18} aria-hidden="true" /> Cancelar</button>
            </div>
          )
        )}
        {cita.over && <p className="ct-note">Esta cita ya pasó: el enlace solo muestra los datos.</p>}
        {error && <p className="mf-error" role="alert">{error}</p>}

        <StampCard stamps={cita.stamps} />
        {cita.wallet && !cancelled && <WalletBadge href={`/api/wallet/save?t=${token}`} />}
        {cita.freeReward && <p className="ct-note">🎁 Este servicio fue gratis con tu tarjeta de sellos.</p>}

        {!cancelled && !waiting && cita.code && (
          <div className="ct-img">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={cardPath(cita.code)} width={1080} height={1350} alt="Tarjeta de tu cita" loading="lazy" />
          </div>
        )}
        <div className="ct-foot">
          {wa && <a className="mf-help" href={wa} target="_blank" rel="noopener noreferrer"><WhatsAppIcon size={18} /> Escribir al salón</a>}
          {(cancelled || cita.over) && <Link className="mf-help" href={`/${cita.shop.slug}/reservar`}>Reservar otra hora</Link>}
        </div>
      </section>
    </main>
  );
}
