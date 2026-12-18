"use client";

import { useState } from "react";
import type { BillingInfo } from "@/lib/billing";
import { formatCLP, planById, type PlanId } from "@/lib/plans";

export type { BillingInfo };

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("es-CL", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Santiago" }) : "—");
const STATUS: Record<string, string> = { trial: "Prueba gratis", active: "Activa", suspended: "Suspendida" };
const MP_STATUS: Record<string, string> = { pending: "esperando que agregues tu tarjeta", authorized: "activa (cobro automático)", paused: "pausada", cancelled: "cancelada" };

/** Admin › Plan y pago: trial / paid status and the Mercado Pago subscription (3 plans). */
export function PlanTab({ data, act, say }: { data: { billing: BillingInfo; settings: { ownerEmail: string } }; act: (body: Record<string, unknown>, done?: string) => Promise<Record<string, unknown>>; say: (text: string) => void }) {
  const b = data.billing;
  const [plan, setPlan] = useState<PlanId>((planById(b.plan)?.id as PlanId) ?? "mensual");
  const [payer, setPayer] = useState(b.mp?.payerEmail || data.settings.ownerEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (b.exempt) {
    return (
      <section className="pk-section">
        <div className="pk-card"><strong>Cuenta de demostración</strong><p className="pk-hint">Este salón no paga plan.</p></div>
      </section>
    );
  }
  const activeMp = b.mp?.status === "authorized";
  async function checkout() {
    setBusy(true); setError("");
    try {
      const result = await act({ action: "checkout", plan, payerEmail: payer }, "Abriendo Mercado Pago…");
      if (typeof result.url === "string") window.location.href = result.url;
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos abrir Mercado Pago."); }
    setBusy(false);
  }
  return (
    <section className="pk-section">
      <div className="pk-card pk-plan-status">
        <div className={`pk-plan-pill st-${b.status}`}>{STATUS[b.status] ?? b.status}</div>
        {b.status === "trial" && <p>Tu prueba gratis termina el <b>{fmt(b.trialEndsAt)}</b> ({b.trialDaysLeft === 1 ? "queda 1 día" : `quedan ${b.trialDaysLeft} días`}). Si no eliges un plan, tu página deja de recibir reservas.</p>}
        {b.status === "active" && <p>Plan {planById(b.plan)?.label ?? ""} pagado hasta el <b>{fmt(b.paidUntil)}</b>{b.nextChargeAt ? ` · próximo cobro ${fmt(b.nextChargeAt)}` : ""}.</p>}
        {b.status === "suspended" && <p>Tu salón está suspendido: elige un plan para volver a recibir reservas al instante.</p>}
        {b.mp && <p className="pk-hint">Suscripción de Mercado Pago: {MP_STATUS[b.mp.status ?? ""] ?? b.mp.status}{b.mp.payerEmail ? ` · ${b.mp.payerEmail}` : ""}</p>}
        {b.lastPayment && <p className="pk-hint">Último pago: {formatCLP(b.lastPayment.amount)} · {b.lastPayment.status === "approved" ? "aprobado" : b.lastPayment.status === "rejected" ? "rechazado" : b.lastPayment.status} · {fmt(b.lastPayment.paidAt)}</p>}
        {b.mp && <button type="button" className="pk-link" disabled={busy} onClick={() => { setBusy(true); act({ action: "syncBilling" }, "Estado actualizado").catch((e) => say(e instanceof Error ? e.message : "Algo falló.")).finally(() => setBusy(false)); }}>Actualizar estado del pago</button>}
      </div>
      {!activeMp ? (
        <>
          <h3 className="pk-sub">Elige tu plan</h3>
          <div className="pk-plans">
            {b.plans.map((p) => (
              <label key={p.id} className={`pk-plan ${plan === p.id ? "on" : ""}`}>
                <input type="radio" name="plan" checked={plan === p.id} onChange={() => setPlan(p.id)} />
                <strong>{p.label}</strong>
                <span className="pk-plan-price">{formatCLP(p.price)}</span>
                <small>{p.every}{p.months > 1 ? ` · ${formatCLP(Math.round(p.price / p.months))}/mes` : ""}{p.maxBarbers ? ` · ${p.maxBarbers} profesional` : ""}</small>
              </label>
            ))}
          </div>
          <div className="pk-card">
            <label>Correo de tu cuenta de Mercado Pago<input type="email" value={payer} onChange={(e) => setPayer(e.target.value)} maxLength={160} /></label>
            <button type="button" className="pk-btn wide" disabled={busy || !b.paymentsReady} onClick={() => void checkout()}>{busy ? "Abriendo…" : `Pagar ${formatCLP(planById(plan)?.price ?? 0)} con Mercado Pago`}</button>
            {!b.paymentsReady && <p className="pk-hint">Los pagos en línea aún no están activos. Escríbenos para activar tu plan por transferencia.</p>}
            {planById(plan)?.maxBarbers && <p className="pk-hint">Los planes Individual son para 1 profesional activa. Si después sumas profesionales, cámbiate a un plan Salón.</p>}
            <p className="pk-hint">Pagas con tarjeta en Mercado Pago y se renueva solo {planById(plan)?.every}. Lo que pagues se suma después de tu prueba gratis. Puedes cancelar cuando quieras desde aquí.</p>
            {error && <p className="pk-error">{error}</p>}
          </div>
        </>
      ) : (
        <div className="pk-card">
          <p className="pk-hint">Para cambiar de plan, cancela la suscripción actual y elige el nuevo. Lo ya pagado sigue activo hasta el {fmt(b.paidUntil)}.</p>
          <button type="button" className="pk-btn ghost danger" disabled={busy} onClick={() => { if (!confirm("¿Cancelar tu suscripción? Lo ya pagado sigue activo hasta el fin del periodo.")) return; setBusy(true); act({ action: "cancelSubscription" }, "Suscripción cancelada").catch((e) => say(e instanceof Error ? e.message : "Algo falló.")).finally(() => setBusy(false)); }}>Cancelar suscripción</button>
        </div>
      )}
    </section>
  );
}
