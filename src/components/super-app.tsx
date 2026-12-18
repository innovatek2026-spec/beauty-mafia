"use client";

import "../app/panel.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { api } from "./panel-kit";
import { formatCLP, PLANS } from "@/lib/plans";

type Shop = {
  id: number; slug: string; name: string; ownerEmail: string; city: string; whatsapp: string; status: string; exempt: boolean; createdAt: string | null; manual: boolean;
  trialEndsAt: string | null; paidUntil: string | null; plan: string | null; mpStatus: string | null; nextChargeAt: string | null; barbers: number; bookings: number;
  lastPayment: { amount: number; status: string; paid_at: string; source: string; plan: string | null } | null; mrr: number;
  /** The shop's logo, else its page photo (first barber photo), "" = none yet (default icon). */ logo?: string;
};
type LogEntry = { id: number; at: string; actor: string; action: string; shopId: number | null; slug: string; name: string; detail: Record<string, unknown> };
type Data = {
  push?: { ready: boolean; devices: number }; log?: LogEntry[];
  shops: Shop[]; mrr: number; mrrText: string; received30d: number; receivedMonth?: number; receivedAllTime?: number; paymentsCount?: number; paymentsReady: boolean;
};
type Filter = "all" | "trial" | "active" | "suspended" | "exempt";
type Sort = "recent" | "name" | "paid" | "trial" | "mrr";

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("es-CL", { day: "2-digit", month: "short", year: "2-digit", timeZone: "America/Santiago" }) : "—");
const STATUS: Record<string, string> = { trial: "Prueba", active: "Activa", suspended: "Suspendida" };
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Todas" }, { id: "trial", label: "En prueba" }, { id: "active", label: "Activas" }, { id: "suspended", label: "Suspendidas" }, { id: "exempt", label: "Exentas" },
];
const time = (iso: string | null) => (iso ? new Date(iso).getTime() : 0);
const norm = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** /super: every shop, its plan and payments; manual status, trial extension, transfer received. Made for the phone (360 px and up). */
export default function SuperApp() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("recent");
  const load = useCallback(() => {
    setLoading(true);
    return api<Data>("/api/super")
      .then((d) => { setData(d); setError(""); setUpdatedAt(new Date()); })
      .catch((e) => setError(e instanceof Error ? e.message : "No pudimos cargar."))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Fresh numbers when the app or tab comes back to the front.
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [load]);
  // Quiet refresh every minute while visible: a shop that just uploaded its photo shows it without a pull.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void api<Data>("/api/super").then((d) => { setData(d); setUpdatedAt(new Date()); }).catch(() => undefined);
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);
  const pull = usePullToRefresh(load);
  const native = useAdminPush(Boolean(data));
  const act = (body: Record<string, unknown>, done: string) => api("/api/super", body).then(() => { setToast(done); window.setTimeout(() => setToast(""), 2500); return load(); }).catch((e) => setToast(e instanceof Error ? e.message : "Algo falló."));

  const shops = useMemo(() => {
    if (!data) return [];
    const words = norm(search.trim()).split(/\s+/).filter(Boolean);
    const list = data.shops.filter((s) => {
      if (filter === "exempt" ? !s.exempt : filter !== "all" && (s.exempt || s.status !== filter)) return false;
      if (!words.length) return true;
      const hay = norm(`${s.name} ${s.slug} ${s.ownerEmail} ${s.city} ${s.id}`);
      return words.every((w) => hay.includes(w));
    });
    const by: Record<Sort, (a: Shop, b: Shop) => number> = {
      recent: (a, b) => time(b.createdAt) - time(a.createdAt) || b.id - a.id,
      name: (a, b) => a.name.localeCompare(b.name, "es"),
      paid: (a, b) => (time(a.paidUntil) || Infinity) - (time(b.paidUntil) || Infinity),
      trial: (a, b) => (time(a.trialEndsAt) || Infinity) - (time(b.trialEndsAt) || Infinity),
      mrr: (a, b) => b.mrr - a.mrr,
    };
    return [...list].sort(by[sort]);
  }, [data, search, filter, sort]);

  if (error && !data) {
    return (
      <main className="pk pk-login">
        <div className="pk-card">
          <p className="pk-kicker">PLATAFORMA</p>
          <h1 className="pk-title">Panel de la plataforma</h1>
          <p className="pk-error">{error}</p>
          <p className="pk-hint" style={{ marginTop: 12 }}>Ingresa con el correo del administrador de la plataforma: te llega un código de 6 dígitos al correo. Al terminar vuelves aquí.</p>
          <Link href="/admin?volver=super" className="pk-btn wide">Ingresar</Link>
          <button type="button" className="pk-link" onClick={() => void load()}>Reintentar</button>
        </div>
      </main>
    );
  }
  if (!data) return <main className="pk"><p className="pk-loading">Cargando…</p></main>;
  const count = (s: string) => data.shops.filter((x) => x.status === s && !x.exempt).length;
  const counts: Record<Filter, number> = { all: data.shops.length, trial: count("trial"), active: count("active"), suspended: count("suspended"), exempt: data.shops.filter((x) => x.exempt).length };
  return (
    <main className="pk pk-super">
      <div className="pk-pull" style={{ height: pull.offset, opacity: pull.offset ? 1 : 0 }} aria-hidden="true">
        <span className={pull.ready || loading ? "spin" : ""}>↻</span> {loading ? "Actualizando…" : pull.ready ? "Suelta para actualizar" : "Desliza para actualizar"}
      </div>
      <header className="pk-header">
        <div><small>Plataforma</small><strong>Super-admin</strong></div>
        <div className="pk-header-actions">
          <button type="button" className="pk-icon" onClick={() => void load()} disabled={loading} aria-label="Actualizar" title="Actualizar"><span className={loading ? "spin" : ""}>↻</span></button>
          <Link href="/admin" className="pk-link">Mi panel</Link>
        </div>
      </header>
      <section className="pk-section">
        <div className="pk-stats pk-super-stats">
          <div><strong>{data.shops.length}</strong><small>Salones</small></div>
          <div><strong>{counts.trial}</strong><small>En prueba</small></div>
          <div><strong>{counts.active}</strong><small>Activas</small></div>
          <div><strong>{counts.suspended}</strong><small>Suspendidas</small></div>
          <div className="money"><strong>{data.mrrText}</strong><small>MRR</small></div>
          <div className="money"><strong>{formatCLP(data.received30d)}</strong><small>Cobrado 30 días</small></div>
          {data.receivedMonth !== undefined && <div className="money"><strong>{formatCLP(data.receivedMonth)}</strong><small>Cobrado este mes</small></div>}
          {data.receivedAllTime !== undefined && <div className="money"><strong>{formatCLP(data.receivedAllTime)}</strong><small>Cobrado histórico{data.paymentsCount ? ` · ${data.paymentsCount} pago(s)` : ""}</small></div>}
        </div>
        {!data.paymentsReady && <p className="pk-banner">Mercado Pago no está configurado en este ambiente (falta MP_ACCESS_TOKEN).</p>}
        {error && <p className="pk-error" style={{ marginBottom: 12 }}>{error}</p>}

        <div className="pk-super-tools">
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar nombre, enlace, correo o ciudad" aria-label="Buscar salón" enterKeyHint="search" />
          <div className="pk-chips" role="tablist" aria-label="Estado">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? "active" : ""} onClick={() => setFilter(f.id)}>{f.label} <em>{counts[f.id]}</em></button>
            ))}
          </div>
          <label className="pk-inline pk-sort">Ordenar
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="recent">Más recientes</option>
              <option value="name">Nombre</option>
              <option value="paid">Pagado hasta (vence antes)</option>
              <option value="trial">Fin de prueba (vence antes)</option>
              <option value="mrr">MRR (mayor primero)</option>
            </select>
          </label>
          <p className="pk-muted">{shops.length} de {data.shops.length} salón(s){updatedAt ? ` · actualizado ${updatedAt.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", timeZone: "America/Santiago" })}` : ""}</p>
        </div>

        <div className="pk-list">
          {shops.map((s) => <ShopRow key={s.id} shop={s} act={act} reload={load} say={(t) => { setToast(t); window.setTimeout(() => setToast(""), 3500); }} />)}
          {!shops.length && <p className="pk-muted pk-empty">Ningún salón coincide.</p>}
        </div>
        <PushCard push={data.push} native={native} say={(t) => { setToast(t); window.setTimeout(() => setToast(""), 3500); }} reload={load} />
        {data.log && data.log.length > 0 && (
          <details className="pk-card">
            <summary>Registro de eliminaciones ({data.log.length})</summary>
            <ul className="pk-log">
              {data.log.map((l) => (
                <li key={l.id}><b>{l.name}</b> (/{l.slug}, #{l.shopId}) · {new Date(l.at).toLocaleString("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} · {l.actor}
                  {l.detail?.mpCancelled ? " · suscripción MP cancelada" : ""}{l.detail?.forcedWithMp ? " · ⚠ MP no se pudo cancelar" : ""}</li>
              ))}
            </ul>
          </details>
        )}
        {/* Barber Mafia's "copy shop 1 from the old app" does not exist in Beauty Mafia. */}
      </section>
      {toast && <div className="pk-toast" role="status">{toast}</div>}
    </main>
  );
}

/** One line of the shop's billing state, shown while the row is closed. */
function summary(s: Shop) {
  if (s.exempt) return "Exenta de pago";
  const now = Date.now();
  if (s.status === "trial") {
    const end = time(s.trialEndsAt);
    if (!end) return "En prueba";
    const days = Math.ceil((end - now) / 86_400_000);
    return days >= 0 ? `Prueba hasta ${fmt(s.trialEndsAt)} (${days === 0 ? "hoy" : `${days} día(s)`})` : `Prueba vencida el ${fmt(s.trialEndsAt)}`;
  }
  const parts = [s.paidUntil ? `Pagado hasta ${fmt(s.paidUntil)}` : "Sin pagos", s.plan ? `plan ${s.plan}` : ""];
  return parts.filter(Boolean).join(" · ");
}

function ShopRow({ shop: s, act, reload, say }: { shop: Shop; act: (body: Record<string, unknown>, done: string) => Promise<unknown>; reload: () => Promise<unknown>; say: (t: string) => void }) {
  const [plan, setPlan] = useState(s.plan || "mensual");
  const [days, setDays] = useState("7");
  const wa = s.whatsapp.replace(/\D/g, "");
  return (
    <details className={`pk-card pk-super-row st-${s.status}`}>
      <summary className="pk-super-head">
        <ShopPhoto logo={s.logo ?? ""} name={s.name} />
        <div className="pk-super-title">
          <strong>{s.name}</strong>
          <small>#{s.id} · /{s.slug}{s.city ? ` · ${s.city}` : ""}</small>
          <small className="pk-super-line">{summary(s)}{s.lastPayment ? ` · último pago ${formatCLP(Number(s.lastPayment.amount))}` : ""}</small>
        </div>
        <span className={`pk-plan-pill st-${s.status}`}>{s.exempt ? "Exenta" : STATUS[s.status] ?? s.status}{s.manual && !s.exempt ? " · manual" : ""}</span>
      </summary>
      <div className="pk-super-body">
        <dl className="pk-super-facts">
          <div><dt>Dueña</dt><dd><a href={`mailto:${s.ownerEmail}`}>{s.ownerEmail}</a></dd></div>
          {wa && <div><dt>WhatsApp</dt><dd><a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer">+{wa}</a></dd></div>}
          <div><dt>Página</dt><dd><a href={`/${s.slug}`} target="_blank" rel="noopener noreferrer">/{s.slug}</a></dd></div>
          <div><dt>Creada</dt><dd>{fmt(s.createdAt)}</dd></div>
          <div><dt>Equipo</dt><dd>{s.barbers} profesional(s) · {s.bookings} reserva(s)</dd></div>
          {!s.exempt && (
            <>
              <div><dt>Prueba hasta</dt><dd>{fmt(s.trialEndsAt)}</dd></div>
              <div><dt>Pagado hasta</dt><dd>{fmt(s.paidUntil)}</dd></div>
              <div><dt>Plan</dt><dd>{s.plan ?? "—"}{s.mrr ? ` · MRR ${formatCLP(s.mrr)}` : ""}</dd></div>
              <div><dt>Mercado Pago</dt><dd>{s.mpStatus ?? "—"}{s.nextChargeAt ? ` · próximo cobro ${fmt(s.nextChargeAt)}` : ""}</dd></div>
              <div><dt>Último pago</dt><dd>{s.lastPayment ? `${formatCLP(Number(s.lastPayment.amount))} · ${s.lastPayment.status} · ${s.lastPayment.source} · ${fmt(s.lastPayment.paid_at)}` : "—"}</dd></div>
            </>
          )}
        </dl>
        {!s.exempt && (
          <div className="pk-super-actions">
            <label>Estado
              <select defaultValue="" onChange={(e) => { if (e.target.value) void act({ action: "setStatus", shopId: s.id, status: e.target.value }, "Estado cambiado"); e.target.value = ""; }}>
                <option value="">Cambiar estado…</option>
                <option value="auto">Automático (según pagos)</option>
                <option value="active">Activa (manual)</option>
                <option value="trial">Prueba (manual)</option>
                <option value="suspended">Suspendida (manual)</option>
              </select>
            </label>
            <div className="pk-super-act">
              <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, "").slice(0, 2))} aria-label="Días de prueba" />
              <span>días</span>
              <button type="button" className="pk-btn small ghost" onClick={() => void act({ action: "extendTrial", shopId: s.id, days: Number(days) }, "Prueba extendida")}>Extender prueba</button>
            </div>
            <div className="pk-super-act">
              <select value={plan} onChange={(e) => setPlan(e.target.value)} aria-label="Plan">{PLANS.map((p) => <option key={p.id} value={p.id}>{p.label} {formatCLP(p.price)}</option>)}</select>
              <button type="button" className="pk-btn small" onClick={() => { if (confirm(`¿Registrar transferencia del plan ${plan} para ${s.name}?`)) void act({ action: "markPaid", shopId: s.id, plan }, "Pago registrado"); }}>Registrar transferencia</button>
            </div>
          </div>
        )}
        {s.exempt || s.id === 1 ? <p className="pk-protected">🔒 Salón protegido: no se puede eliminar.</p> : <DeleteShop shop={s} reload={reload} say={say} />}
      </div>
    </details>
  );
}

type Preview = { id: number; slug: string; name: string; mpActive: boolean; mpStatus: string | null; paidAhead: boolean; paidUntil: string | null; plan: string | null;
  counts: { barbers: number; services: number; bookings: number; clients: number; notes: number; walletPasses: number; payments: number; products: number; images: number } };

/** "Eliminar salón": loads what would be deleted, asks to type the slug, warns about a paid plan / MP subscription. */
function DeleteShop({ shop: s, reload, say }: { shop: Shop; reload: () => Promise<unknown>; say: (t: string) => void }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needForce, setNeedForce] = useState(false);
  const norm2 = (t: string) => norm(t).trim();
  const matches = typed.trim() !== "" && (norm2(typed) === norm2(s.slug) || norm2(typed) === norm2(s.name));
  async function start() {
    setOpen(true); setError(""); setTyped(""); setNeedForce(false);
    try { setPreview((await api<{ preview: Preview }>(`/api/super?deletePreview=${s.id}`)).preview); } catch (e) { setError(e instanceof Error ? e.message : "No pudimos cargar."); }
  }
  async function run(force: boolean) {
    setBusy(true); setError("");
    try {
      const r = await api<{ mpCancelled?: boolean }>("/api/super", { action: "deleteShop", shopId: s.id, confirm: typed, forceMp: force });
      say(`Salón «${s.name}» eliminada${r.mpCancelled ? " · suscripción de Mercado Pago cancelada" : ""}`);
      setOpen(false);
      await reload();
    } catch (e) {
      if ((e as { status?: number }).status === 409) setNeedForce(true);
      setError(e instanceof Error ? e.message : "No se pudo eliminar.");
    }
    setBusy(false);
  }
  if (!open) return <div className="pk-danger-zone"><button type="button" className="pk-btn small danger" onClick={() => void start()}>Eliminar salón</button></div>;
  const c = preview?.counts;
  const paid = preview ? preview.mpActive || preview.paidAhead : s.mpStatus === "authorized";
  return (
    <div className="pk-danger-zone" role="group" aria-label={`Eliminar ${s.name}`}>
      <strong>Eliminar «{s.name}» para siempre</strong>
      <p className="pk-hint">Se borran el salón y todos sus datos. No se puede deshacer.</p>
      {c ? (
        <ul>
          <li>{c.barbers} profesional(s), {c.services} servicio(s), {c.products} producto(s)</li>
          <li>{c.bookings} reserva(s) de {c.clients} cliente(s), {c.notes} nota(s) de clientes</li>
          <li>{c.payments} pago(s) registrados, {c.images} imagen(es), {c.walletPasses} tarjeta(s) Wallet</li>
          <li>Accesos de la dueña y de sus profesionales (dejan de funcionar)</li>
        </ul>
      ) : !error && <p className="pk-muted">Cargando…</p>}
      {paid && (
        <p className="pk-danger-warn">⚠ Tiene un plan pagado{preview?.paidUntil && preview.paidAhead ? ` hasta ${fmt(preview.paidUntil)}` : ""}{preview?.mpActive ? ` y una suscripción de Mercado Pago (${preview.mpStatus}). Se cancelará en Mercado Pago antes de borrar.` : "."} Lo ya pagado no se reembolsa automáticamente.</p>
      )}
      <label><span>Escribe <b>{s.slug}</b> para confirmar</span>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={s.slug} aria-label="Confirmar enlace del salón" />
      </label>
      {error && <p className="pk-error">{error}</p>}
      <div className="pk-super-act">
        <button type="button" className="pk-btn small ghost" disabled={busy} onClick={() => setOpen(false)}>Cancelar</button>
        <button type="button" className="pk-btn small danger" disabled={!matches || busy || !preview} onClick={() => void run(false)}>{busy ? "Eliminando…" : "Eliminar definitivamente"}</button>
      </div>
      {needForce && <button type="button" className="pk-btn small danger" disabled={!matches || busy} onClick={() => void run(true)}>Eliminar igual (la suscripción de MP podría seguir activa)</button>}
    </div>
  );
}

/** The shop's own photo (same image as its public page); the platform icon until the shop uploads one. */
function ShopPhoto({ logo, name }: { logo: string; name: string }) {
  const [broken, setBroken] = useState(false);
  const src = logo && !broken ? logo : "/icon.png";
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={`pk-super-photo${src === "/icon.png" ? " is-default" : ""}`} src={src} alt={src === "/icon.png" ? "" : `Foto de ${name}`} width={44} height={44} loading="lazy" decoding="async" onError={() => setBroken(true)} />;
}

type NativePush = { available: boolean; state: "idle" | "asking" | "on" | "denied" | "error"; detail: string };

/**
 * Inside the Beauty Mafia Admin app (Capacitor, plugins injected into this page): creates the "nuevas_salones"
 * channel (high importance, "venta" sound), asks for permission, registers with Firebase and sends the token
 * to /api/super. In a normal browser it does nothing.
 */
function useAdminPush(signedIn: boolean): NativePush {
  const [status, setStatus] = useState<NativePush>({ available: false, state: "idle", detail: "" });
  const started = useRef(false);
  useEffect(() => {
    if (!signedIn || started.current || typeof window === "undefined") return;
    type Plugin = Record<string, (...args: unknown[]) => Promise<unknown>> & { addListener: (event: string, cb: (v: unknown) => void) => unknown };
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, Plugin> } }).Capacitor;
    const push = cap?.Plugins?.PushNotifications;
    const local = cap?.Plugins?.LocalNotifications;
    // "BMPush/1" in the user agent = this APK was built with Firebase (without it register() must not run).
    if (!cap?.isNativePlatform?.() || !push || !/BMPush\/1/.test(navigator.userAgent)) return;
    started.current = true;
    setStatus({ available: true, state: "asking", detail: "" });
    // Admin 1.3+ carries res/raw/moneda.ogg: its own channel with the coin sound (the server sends to it). 1.2 has
    // only venta.ogg: keep its old channel (Firebase falls back to it, the manifest default, for 1.2).
    const appVersion = Number((navigator.userAgent.match(/BarberMafiaAdmin\/(\d+\.\d+)/) || [])[1] || 0);
    const coin = appVersion >= 1.3;
    const channel = coin
      ? { id: "nuevas_salones_moneda", name: "Nuevos salones (sonido de moneda)", description: "Aviso con sonido de moneda cada vez que un salón se registra", importance: 4, visibility: 1, vibration: true, sound: "moneda.ogg", lights: true, lightColor: "#E9A1B8" }
      : { id: "nuevas_salones", name: "Nuevos salones (sonido de venta)", description: "Aviso con sonido cada vez que un salón se registra", importance: 5, visibility: 1, vibration: true, sound: "venta.ogg", lights: true, lightColor: "#E9A1B8" };
    const make = local?.createChannel ? local : push.createChannel ? push : null;
    push.addListener("registration", (t) => {
      const token = (t as { value?: string })?.value ?? "";
      try { localStorage.setItem("bmAdminPushToken", token); } catch {}
      api("/api/super", { action: "registerDevice", token, platform: "android" })
        .then(() => setStatus({ available: true, state: "on", detail: "" }))
        .catch((e) => setStatus({ available: true, state: "error", detail: e instanceof Error ? e.message : "No se pudo guardar el teléfono." }));
    });
    push.addListener("registrationError", (e) => setStatus({ available: true, state: "error", detail: String((e as { error?: string })?.error ?? "Firebase no respondió") }));
    // In the foreground Android does not show the push itself: show it as a local notification on the same channel.
    push.addListener("pushNotificationReceived", (n) => {
      const msg = n as { title?: string; body?: string; data?: Record<string, string> };
      const title = msg.title || msg.data?.title || "Nuevo salón 💅";
      const body = msg.body || msg.data?.body || "";
      if (local?.schedule) void local.schedule({ notifications: [{ id: Math.floor(Date.now() % 2_000_000_000), title, body, autoCancel: true, channelId: channel.id, sound: channel.sound }] }).catch(() => undefined);
    });
    void (async () => {
      try {
        if (make) await make.createChannel(channel).catch(() => undefined);
        let perm = (await push.checkPermissions()) as { receive?: string };
        if (perm.receive !== "granted") perm = (await push.requestPermissions()) as { receive?: string };
        if (perm.receive !== "granted") { setStatus({ available: true, state: "denied", detail: "" }); return; }
        if (local?.requestPermissions) await local.requestPermissions().catch(() => undefined);
        await push.register();
      } catch (e) {
        setStatus({ available: true, state: "error", detail: e instanceof Error ? e.message : "No se pudo activar." });
      }
    })();
  }, [signedIn]);
  return status;
}

/** "Avisos de nuevos salones": state of this phone and a test button. */
function PushCard({ push, native, say, reload }: { push?: { ready: boolean; devices: number }; native: NativePush; say: (t: string) => void; reload: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  if (!push) return null;
  const phone = native.available
    ? native.state === "on" ? "Este teléfono recibe los avisos ✓" : native.state === "denied" ? "Permiso de notificaciones negado: actívalo en Ajustes › Apps › Beauty Mafia Admin › Notificaciones." : native.state === "error" ? `No se pudo activar en este teléfono (${native.detail}).` : "Activando avisos en este teléfono…"
    : "Ábrelo desde la app Beauty Mafia Admin (1.1 o superior) para recibir los avisos en tu celular.";
  return (
    <section className="pk-card pk-push-card" aria-label="Avisos de nuevos salones">
      <strong>Avisos de nuevos salones 💅</strong>
      <p className="pk-hint">Cada vez que un salón se registra y empieza su prueba de 3 días te llega una notificación con sonido de venta.</p>
      <p className="pk-muted">{phone}</p>
      <p className="pk-muted">{push.ready ? `${push.devices} teléfono(s) registrado(s).` : "Push no configurado en este ambiente (falta FIREBASE_SERVICE_ACCOUNT)."}</p>
      {push.ready && push.devices > 0 && (
        <div className="pk-row-inline">
          <button type="button" className="pk-btn small ghost" disabled={busy} onClick={async () => {
            setBusy(true);
            try { const r = await api<{ sent: number; devices: number }>("/api/super", { action: "testPush" }); say(`Aviso de prueba enviado a ${r.sent} de ${r.devices} teléfono(s)`); await reload(); }
            catch (e) { say(e instanceof Error ? e.message : "No se pudo enviar."); }
            setBusy(false);
          }}>Enviar aviso de prueba</button>
        </div>
      )}
    </section>
  );
}

/** Pull down from the top of the page to reload (phone browsers and the Android admin app). */
function usePullToRefresh(onRefresh: () => Promise<unknown>) {
  const [offset, setOffset] = useState(0);
  const start = useRef<number | null>(null);
  const busy = useRef(false);
  const offsetRef = useRef(0);
  useEffect(() => {
    const THRESHOLD = 70;
    const set = (value: number) => { offsetRef.current = value; setOffset(value); };
    const down = (e: TouchEvent) => { start.current = window.scrollY <= 0 && !busy.current ? e.touches[0].clientY : null; };
    const move = (e: TouchEvent) => {
      if (start.current === null) return;
      const dy = e.touches[0].clientY - start.current;
      if (dy <= 0 || window.scrollY > 0) { if (offsetRef.current) set(0); return; }
      set(Math.min(110, dy * 0.5));
    };
    const up = () => {
      if (start.current === null) return;
      start.current = null;
      if (offsetRef.current >= THRESHOLD) {
        busy.current = true;
        set(48);
        void onRefresh().finally(() => { busy.current = false; set(0); });
      } else set(0);
    };
    window.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", up);
    window.addEventListener("touchcancel", up);
    return () => {
      window.removeEventListener("touchstart", down);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", up);
      window.removeEventListener("touchcancel", up);
    };
  }, [onRefresh]);
  return { offset, ready: offset >= 70 };
}
