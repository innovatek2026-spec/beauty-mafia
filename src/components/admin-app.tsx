"use client";

import { BUSINESSES, businessById, type BusinessType } from "@/lib/business";
import "../app/panel.css";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Camera, LogOut, Pencil, Plus, Trash2, X } from "lucide-react";
import { api, BlocksEditor, BookingList, price, ScheduleEditor, uploadPhoto } from "./panel-kit";
import { PlanTab, type BillingInfo } from "./plan-tab";
import { formatCLP, plansSummary, PRICES } from "@/lib/plans";
import { LegalLinks } from "./legal";
import type { Barber, Block, Booking, Product, Schedule, Service, Settings, ShopLook } from "@/lib/types";
import { CashView, DepositSettings, InstagramCard, StampsSettings, type DepositInfo } from "./caja-ui";
import { ClientsView } from "./clients-ui";
import { toChileMobile } from "@/lib/phone";
import { CLIP_NONE, CLIPS, clipById, clipSrc, defaultClipFor, effectiveClip } from "@/lib/clips";
import { Agenda, BookingDetail } from "./agenda";
import { EarningsView, Reminders, StaffSheets, type OwnServices, type Post, type StaffSheet } from "./staff-tools";
import { ProServicesAdmin } from "./pro-services-ui";
import type { ProService } from "@/lib/pro-services";
import { LogoSettings, ThemeSettings } from "./brand-settings";
import { FitText } from "./fit-text";
import { ShopBadge } from "./shop-badge";
import type { CSSProperties } from "react";
import { barberAppRequestLink } from "@/lib/platform";

type WaStatus = { configured: boolean; config: { token: boolean; phoneNumberId: boolean; appSecret: boolean; verifyToken: boolean }; webhookUrl: string; verifyToken: string; verifyHint: string; enabled: boolean; greeting: string; defaultGreeting: string; chats: number; openChats: number; lastInbound: string | null };
type Data = { today: string; settings: Settings & { hasPassword: boolean }; superAdmin: boolean; look?: ShopLook; mailReady: boolean; walletReady?: boolean; whatsapp: WaStatus | null; barbers: Barber[]; services: Service[]; blocks: Block[]; bookings: Booking[]; billing: BillingInfo;
  products: Product[]; rewards: string[]; deposit: DepositInfo;
  /** Servicios por profesional: every professional's own services with their approval state. */ proServices?: ProService[] };
type Auth = { loggedIn: boolean; shop: { name: string; slug: string } | null; superAdmin: boolean; mailReady: boolean };
type Tab = "agenda" | "reservas" | "caja" | "ganancias" | "clientes" | "profesionales" | "servicios" | "barberia" | "plan";
const TAB_LABEL: Record<Tab, string> = { agenda: "Agenda", reservas: "Reservas", caja: "Caja", ganancias: "Ganancias", clientes: "Clientes", profesionales: "Profesionales", servicios: "Servicios", barberia: "Salón", plan: "Plan y pago" };

export default function AdminApp({ signup = false }: { signup?: boolean }) {
  const [auth, setAuth] = useState<Auth | null>(null);
  const [mode, setMode] = useState<"login" | "signup">(signup ? "signup" : "login");
  const load = useCallback(() => api<Auth>("/api/admin/auth").then(setAuth).catch(() => setAuth({ loggedIn: false, shop: null, superAdmin: false, mailReady: false })), []);
  useEffect(() => { void load(); }, [load]);
  // Platform admin app / "Ingresar" on /super: after signing in, go back to /super.
  useEffect(() => {
    if (auth?.loggedIn && auth.superAdmin && new URLSearchParams(window.location.search).get("volver") === "super") window.location.replace("/super");
  }, [auth]);
  if (!auth) return <main className="pk"><p className="pk-loading">Cargando…</p></main>;
  if (!auth.loggedIn) return mode === "signup" ? <Signup onDone={load} onLogin={() => setMode("login")} /> : <Login auth={auth} onDone={load} onSignup={() => setMode("signup")} />;
  return <Panel onLogout={load} welcome={signup} />;
}

function Signup({ onDone, onLogin }: { onDone: () => void; onLogin: () => void }) {
  const [form, setForm] = useState({ businessType: "" as BusinessType | "", shopName: "", city: "", whatsapp: "", email: "", password: "", accept: false });
  const biz = form.businessType ? businessById(form.businessType) : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <main className="pk pk-login">
      <form className="pk-card" onSubmit={async (e) => {
        e.preventDefault();
        const whatsapp = toChileMobile(form.whatsapp);
        if (!whatsapp) { setError("Revisa el WhatsApp del salón: debe ser un celular chileno (ej: +56 9 4426 8291)."); return; }
        setBusy(true); setError("");
        try { await api("/api/admin/auth", { action: "signup", ...form, whatsapp }); window.history.replaceState(null, "", "/admin?bienvenida=1"); onDone(); }
        catch (err) { setError(err instanceof Error ? err.message : "No pudimos crear tu salón."); }
        setBusy(false);
      }}>
        <p className="pk-kicker">PRUEBA 3 DÍAS GRATIS</p>
        <h1 className="pk-title">CREA TU SALÓN</h1>
        <fieldset className="pk-biz">
          <legend>¿Qué tipo de negocio tienes?</legend>
          {BUSINESSES.map((b) => (
            <label key={b.id} className={`pk-biz-opt${form.businessType === b.id ? " on" : ""}`}>
              <input type="radio" name="businessType" value={b.id} checked={form.businessType === b.id} onChange={() => setForm({ ...form, businessType: b.id })} required />
              <span><b>{b.name}</b><small>{b.detail}</small></span>
            </label>
          ))}
        </fieldset>
        {biz && <p className="pk-hint">Te dejamos {biz.services.length} servicios de ejemplo para {biz.name.toLowerCase()} con precio y duración ({biz.services.slice(0, 3).map((x) => x.name).join(", ")}…). Los cambias cuando quieras.</p>}
        <label>Nombre del salón<input value={form.shopName} maxLength={60} onChange={(e) => setForm({ ...form, shopName: e.target.value })} placeholder={biz?.example ?? "Ej: Nails by Pepa"} required autoFocus /></label>
        <label>Ciudad<input value={form.city} maxLength={60} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="Ej: Los Ángeles" /></label>
        <label>WhatsApp del salón<input name="whatsapp" type="tel" inputMode="tel" autoComplete="tel" value={form.whatsapp} maxLength={30} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} onBlur={() => { const n = toChileMobile(form.whatsapp); if (n) setForm((f) => ({ ...f, whatsapp: n })); }} placeholder="+56 9 1234 5678" required /></label>
        <p className="pk-hint">Tus clientes te escriben a este número desde tu página. Cada profesional confirma las citas desde su propio WhatsApp con un toque en su app.</p>
        <label>Tu correo<input type="email" autoComplete="email" value={form.email} maxLength={160} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="tu@correo.cl" required /></label>
        <label>Contraseña<input type="password" autoComplete="new-password" value={form.password} minLength={8} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="mínimo 8 caracteres" required /></label>
        <label className="pk-consent"><input type="checkbox" checked={form.accept} onChange={(e) => setForm({ ...form, accept: e.target.checked })} /><span>Acepto los <a href="/terminos-y-condiciones" target="_blank" rel="noopener">Términos y condiciones</a> y la <a href="/politica-de-privacidad" target="_blank" rel="noopener">Política de privacidad</a>, y que después de los 3 días de prueba el salón se suspende si no elijo un plan (ver <a href="/devoluciones" target="_blank" rel="noopener">devoluciones y retracto</a>).</span></label>
        <button className="pk-btn wide" disabled={busy || !form.accept}>{busy ? "Creando…" : "Crear mi salón"}</button>
        <p className="pk-hint">Sin tarjeta. Después eliges un plan (IVA incluido): {plansSummary(formatCLP)}.</p>
        {error && <p className="pk-error">{error}</p>}
        <button type="button" className="pk-link" onClick={onLogin}>Ya tengo un salón: ingresar</button>
        <Link href="/" className="pk-back">← Volver</Link>
      </form>
      <LegalLinks className="pk-legal" />
    </main>
  );
}

function Login({ auth, onDone, onSignup }: { auth: Auth; onDone: () => void; onSignup: () => void }) {
  const [email, setEmail] = useState("");
  const [step, setStep] = useState<"email" | "password" | "code" | "forgot" | "reset">(() => (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("olvide") ? "forgot" : "email"));
  const [newPassword, setNewPassword] = useState("");
  const [info, setInfo] = useState<{ hasPassword: boolean; canCode: boolean; emailHint: string } | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(work: () => Promise<unknown>) {
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : "Algo falló."); }
    setBusy(false);
  }
  const sendCode = () => run(async () => { await api("/api/admin/auth", { action: "send-code", email }); setCode(""); setStep("code"); });
  return (
    <main className="pk pk-login">
      <div className="pk-card">
        <p className="pk-kicker">PANEL DE LA DUEÑA</p>
        <h1 className="pk-title">INGRESAR</h1>
        {step === "email" && (
          <form onSubmit={(e) => { e.preventDefault(); void run(async () => {
            const found = await api<{ hasPassword: boolean; canCode: boolean; emailHint: string }>("/api/admin/auth", { action: "lookup", email });
            setInfo(found);
            if (found.hasPassword) setStep("password");
            else if (found.canCode) { await api("/api/admin/auth", { action: "send-code", email }); setStep("code"); }
            else setError("Este salón no tiene contraseña y el correo no está disponible. Escríbenos.");
          }); }}>
            <label>Correo de la dueña<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
            <button className="pk-btn wide" disabled={busy}>{busy ? "Buscando…" : "Continuar"}</button>
            <button type="button" className="pk-link" onClick={() => { setError(""); setStep("forgot"); }}>¿Olvidaste tu contraseña?</button>
          </form>
        )}
        {step === "password" && (
          <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/admin/auth", { action: "password", email, password }); onDone(); }); }}>
            <p className="pk-hint">{email}</p>
            <label>Contraseña<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus /></label>
            <button className="pk-btn wide" disabled={busy}>Entrar</button>
            {(info?.canCode ?? auth.mailReady) && <button type="button" className="pk-link" disabled={busy} onClick={() => void sendCode()}>Mejor envíame un código por correo</button>}
            <button type="button" className="pk-link" onClick={() => { setError(""); setStep("forgot"); }}>¿Olvidaste tu contraseña?</button>
          </form>
        )}
        {step === "forgot" && (
          <form onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await api<{ emailHint: string }>("/api/admin/auth", { action: "forgot", email }); setInfo((i) => ({ hasPassword: i?.hasPassword ?? true, canCode: true, emailHint: r.emailHint })); setCode(""); setNewPassword(""); setStep("reset"); }); }}>
            <p className="pk-hint">Escribe el correo de la dueña. Si tiene un salón, te enviamos un código para crear una contraseña nueva.</p>
            <label>Correo de la dueña<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
            <button className="pk-btn wide" disabled={busy}>{busy ? "Enviando…" : "Enviarme el código"}</button>
          </form>
        )}
        {step === "reset" && (
          <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/admin/auth", { action: "reset", email, code, password: newPassword }); onDone(); }); }}>
            <p>Si <b>{info?.emailHint || email}</b> tiene un salón, te llegó un código (revisa spam). Vence en 10 minutos.</p>
            <label>Código<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required autoFocus className="pk-code" /></label>
            <label>Nueva contraseña<input type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="mínimo 8 caracteres" required /></label>
            <button className="pk-btn wide" disabled={busy || code.length !== 6 || newPassword.length < 8}>Guardar y entrar</button>
            <button type="button" className="pk-link" disabled={busy} onClick={() => void run(async () => { await api("/api/admin/auth", { action: "forgot", email }); })}>Enviar otro código</button>
          </form>
        )}
        {step === "code" && (
          <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/admin/auth", { action: "verify", email, code }); onDone(); }); }}>
            <p>Revisa tu correo <b>{info?.emailHint || email}</b> (y la carpeta de spam) y escribe el código.</p>
            <label>Código<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required autoFocus className="pk-code" /></label>
            <button className="pk-btn wide" disabled={busy || code.length !== 6}>Entrar</button>
            <button type="button" className="pk-link" disabled={busy} onClick={() => void sendCode()}>Enviar otro código</button>
            {info?.hasPassword && <button type="button" className="pk-link" onClick={() => setStep("password")}>Entrar con contraseña</button>}
          </form>
        )}
        {step !== "email" && <button type="button" className="pk-link" onClick={() => { setStep("email"); setError(""); }}>Usar otro correo</button>}
        {error && <p className="pk-error">{error}</p>}
        <button type="button" className="pk-link" onClick={onSignup}>¿Aún no tienes cuenta? Crea tu salón gratis</button>
        <Link href="/" className="pk-back">← Volver</Link>
      </div>
    </main>
  );
}

function Panel({ onLogout, welcome }: { onLogout: () => void; welcome: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTab] = useState<Tab>(() => (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("pago") ? "plan" : "agenda"));
  const [toast, setToast] = useState("");
  const [loadError, setLoadError] = useState("");
  const [past, setPast] = useState(false);
  const [sheet, setSheet] = useState<StaffSheet | null>(null);
  const post = useCallback<Post>((body) => api("/api/admin", body), []);
  const toastTimer = useRef<number>(0);
  const first = useRef(true);
  const refresh = useCallback(async () => {
    // Back from Mercado Pago (?pago=mp): ask the server to read the subscription now.
    const sync = first.current && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("pago") === "mp";
    first.current = false;
    const query = [past ? "past=1" : "", sync ? "sync=1" : ""].filter(Boolean).join("&");
    try { setData(await api<Data>(`/api/admin${query ? `?${query}` : ""}`)); setLoadError(""); }
    catch (e) { if ((e as { status?: number }).status === 401) onLogout(); else setLoadError(e instanceof Error ? e.message : "No pudimos cargar."); }
  }, [onLogout, past]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { const t = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 60_000); return () => window.clearInterval(t); }, [refresh]);
  const say = (text: string) => { setToast(text); window.clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(""), 2600); };
  const act = useCallback(async (body: Record<string, unknown>, done = "Guardado") => {
    const result = await api<Record<string, unknown>>("/api/admin", body);
    say(done);
    await refresh();
    return result;
  }, [refresh]);
  const safe = (body: Record<string, unknown>, done?: string) => { act(body, done).catch((e) => say(e instanceof Error ? e.message : "Algo falló.")); };
  // WhatsApp is already open on the client's chat (BookingList opens it on the tap): this marks it confirmed.
  const confirmOne = (id: number) => {
    act({ action: "confirmBooking", id }, "Cita confirmada · envía el mensaje en WhatsApp")
      .catch((e) => say(e instanceof Error ? e.message : "Algo falló."));
  };

  if (!data) return <main className="pk"><p className="pk-loading">{loadError || "Cargando…"}</p></main>;
  const link = typeof window !== "undefined" ? `${window.location.origin}/${data.settings.slug}` : `/${data.settings.slug}`;
  const b = data.billing;
  const suspended = !b.exempt && b.status === "suspended";
  const proPending = (data.proServices ?? []).filter((s) => s.pending).length;
  // Agendar a mano: each professional's own approved services (negative ids), by professional.
  const ownServices: OwnServices = {};
  for (const s of data.proServices ?? []) if (s.approved) (ownServices[s.barberId] ??= []).push({ id: -s.id, name: s.approved.name, price: s.approved.price, duration: s.approved.duration, baseId: s.baseServiceId });
  return (
    <main className="pk" style={data.look?.panelVars as CSSProperties | undefined}>
      <header className="pk-header">
        <div className="pk-header-brand">{data.look && <ShopBadge logo={data.look.logo} initials={data.look.initials} name={data.settings.shopName} size={36} />}<div><small>Panel</small><FitText as="strong" lines={2} min={12}>{data.settings.shopName}</FitText></div></div>
        <div className="pk-header-actions">
          {data.superAdmin && <Link href="/super" className="pk-link">Super</Link>}
          <Link href={`/${data.settings.slug}`} target="_blank" className="pk-link">Ver página</Link>
          <button type="button" className="pk-icon" aria-label="Cerrar sesión" onClick={() => void api("/api/admin/auth", { action: "logout" }).then(onLogout)}><LogOut size={18} /></button>
        </div>
      </header>
      {suspended ? (
        <div className="pk-banner danger"><strong>Tu salón está suspendido.</strong> Tus clientes no pueden reservar y tus profesionales no pueden usar su app. <button type="button" className="pk-link" onClick={() => setTab("plan")}>Elige un plan para reactivarla</button></div>
      ) : !b.exempt && b.status === "trial" ? (
        <div className="pk-banner">Prueba gratis: te {b.trialDaysLeft === 1 ? "queda 1 día" : `quedan ${b.trialDaysLeft} días`}. <button type="button" className="pk-link" onClick={() => setTab("plan")}>Ver planes</button></div>
      ) : null}
      {!data.settings.emailVerified && <VerifyEmail data={data} post={post} onDone={() => { say("Correo verificado · tu página ya está publicada"); void refresh(); }} />}
      {(welcome || data.barbers.length === 0) && <Onboarding data={data} link={link} go={setTab} />}
      {proPending > 0 && tab !== "servicios" && <div className="pk-banner ps-banner">{proPending === 1 ? "Una profesional pidió aprobar un servicio." : `Tienes ${proPending} servicios de tus profesionales por aprobar.`} <button type="button" className="pk-link" onClick={() => setTab("servicios")}>Revisar</button></div>}
      <nav className="pk-tabs">
        {(["agenda", "reservas", "caja", "ganancias", "clientes", "profesionales", "servicios", "barberia", "plan"] as Tab[]).map((t) => (
          <button key={t} type="button" className={tab === t ? "active" : ""} onClick={() => { if (t === "agenda") setPast(false); setTab(t); }}>{TAB_LABEL[t]}{t === "servicios" && proPending > 0 && <span className="ps-badge" aria-label={`${proPending} por aprobar`}>{proPending}</span>}</button>
        ))}
      </nav>
      {tab === "agenda" && <AgendaTab data={data} past={past} act={(body, done) => (body.action === "setBookingStatus" && body.status === "realizada" ? setSheet({ kind: "complete", bookingId: Number(body.id) }) : safe(body, done))} onConfirm={confirmOne} setSheet={setSheet} sheet={sheet} refresh={refresh} />}
      {tab === "reservas" && <BookingsTab data={data} past={past} setPast={setPast} act={(body, done) => (body.action === "setBookingStatus" && body.status === "realizada" ? setSheet({ kind: "complete", bookingId: Number(body.id) }) : safe(body, done))} onConfirm={confirmOne} onClient={(b) => setSheet({ kind: "client", phone: b.phone, name: b.name })} />}
      {tab === "caja" && <CashView post={post} products={data.products} barbers={data.barbers.map((x) => ({ id: x.id, name: x.name }))} today={data.today} stamp={data.bookings.filter((x) => x.status === "realizada").length} onChanged={() => void refresh()} say={say} />}
      {tab === "ganancias" && <EarningsView post={post} owner stamp={data.bookings.filter((b) => b.status === "realizada").length} />}
      {tab === "clientes" && <ClientsView post={post} owner shopName={data.settings.shopName} slug={data.settings.slug} say={say} onOpen={(c) => setSheet({ kind: "client", phone: c.phone, name: c.name })} />}
      {tab === "profesionales" && <BarbersTab data={data} act={act} safe={safe} />}
      {tab === "servicios" && <ServicesTab data={data} act={act} safe={safe} say={say} />}
      {tab === "barberia" && <ShopTab data={data} act={act} safe={safe} link={link} onDeleted={onLogout} refresh={refresh} say={say} />}
      {tab === "plan" && <PlanTab data={data} act={act} say={say} />}
      <StaffSheets sheet={sheet} setSheet={setSheet} post={post} services={data.services.filter((s) => s.active)} ownServices={ownServices} barbers={data.barbers.filter((b) => b.active).map((b) => ({ id: b.id, name: b.name }))}
        bookings={data.bookings} today={data.today} address={[data.settings.address, data.settings.city].filter(Boolean).join(", ")} after={(msg) => { say(msg); void refresh(); }} say={say}
        products={data.products} rewards={data.rewards} stampsOn={data.settings.stampsEvery > 0} />
      {toast && <div className="pk-toast" role="status">{toast}</div>}
    </main>
  );
}

/** New shops: the page is published once the owner types the 6-digit code emailed at sign-up. */
function VerifyEmail({ data, post, onDone }: { data: Data; post: Post; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  return (
    <section className="pk-card pk-verify" aria-label="Verifica tu correo">
      <p className="pk-kicker">ÚLTIMO PASO PARA PUBLICAR</p>
      <strong className="pk-verify-title">Verifica tu correo</strong>
      <p className="pk-hint">Te enviamos un código de 6 dígitos a <b>{data.settings.ownerEmail}</b> (revisa también spam). Tu página de reservas se publica apenas lo escribas; mientras tanto puedes dejar todo listo: profesionales, servicios y horarios.</p>
      <form className="pk-verify-form" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError(""); setNote("");
        try { await post({ action: "verifyEmail", code }); onDone(); } catch (err) { setError(err instanceof Error ? err.message : "No se pudo verificar."); }
        setBusy(false);
      }}>
        <input aria-label="Código de 6 dígitos" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="000000" className="pk-code" />
        <button className="pk-btn" disabled={busy || code.length !== 6}>{busy ? "…" : "Verificar"}</button>
      </form>
      <button type="button" className="pk-link" disabled={busy} onClick={async () => {
        setError(""); setNote("");
        try { await post({ action: "sendVerification" }); setNote("Listo: te enviamos un código nuevo."); } catch (err) { setError(err instanceof Error ? err.message : "No se pudo enviar."); }
      }}>Enviar otro código</button>
      {note && <p className="pk-hint" role="status">{note}</p>}
      {error && <p className="pk-error">{error}</p>}
    </section>
  );
}

function Onboarding({ data, link, go }: { data: Data; link: string; go: (t: Tab) => void }) {
  const [copied, setCopied] = useState(false);
  const steps = [
    { done: data.barbers.length > 0, text: "Agrega a tus profesionales (con foto, horario y su acceso a la app)", tab: "profesionales" as Tab },
    { done: data.services.length > 0, text: "Revisa tus servicios y precios", tab: "servicios" as Tab },
    { done: Boolean(data.settings.whatsapp && data.settings.address), text: "Completa la dirección y el WhatsApp del local", tab: "barberia" as Tab },
  ];
  return (
    <section className="pk-card pk-onboarding">
      <strong>Tu página de reservas</strong>
      <div className="pk-wa-copy"><code>{link}</code><button type="button" className="pk-btn small ghost" onClick={() => { void navigator.clipboard?.writeText(link).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1800); }); }}>{copied ? "Copiado" : "Copiar"}</button></div>
      <ul>{steps.map((s) => <li key={s.text} className={s.done ? "done" : ""}><button type="button" className="pk-link" onClick={() => go(s.tab)}>{s.done ? "✓" : "○"} {s.text}</button></li>)}</ul>
      <BarberAppRequest shopName={data.settings.shopName} slug={data.settings.slug} />
    </section>
  );
}

/** "Solicita la app para tus profesionales aquí": opens the platform's WhatsApp (outside the panel/app) with the shop's details. */
function BarberAppRequest({ shopName, slug }: { shopName: string; slug: string }) {
  const href = barberAppRequestLink(shopName, slug);
  if (!href) return null;
  return (
    <div className="pk-app-request" data-testid="barber-app-request">
      <div><strong>App para tus profesionales</strong><small>Agenda, avisos con sonido de cada reserva y confirmación por WhatsApp, en el celular de cada profesional.</small></div>
      <a className="pk-btn wa" href={href} target="_blank" rel="noopener noreferrer">Solicita la app para tus profesionales aquí</a>
    </div>
  );
}

function BookingsTab({ data, past, setPast, act, onConfirm, onClient }: { data: Data; past: boolean; setPast: (v: boolean) => void; act: (b: Record<string, unknown>, done?: string) => void; onConfirm: (id: number) => void; onClient: (b: Booking) => void }) {
  const [view, setView] = useState<"hoy" | "proximas">("hoy");
  const [barber, setBarber] = useState(0);
  const [showCancelled, setShowCancelled] = useState(false);
  // Without "Pasadas" the data starts a week back (for the agenda): the list shows from today.
  let list = data.bookings.filter((b) => (!barber || b.barberId === barber) && (showCancelled || b.status !== "cancelada") && (past || b.date >= data.today));
  if (!past) list = view === "hoy" ? list.filter((b) => b.date === data.today) : list;
  if (past) list = [...list].reverse();
  const todayCount = data.bookings.filter((b) => b.date === data.today && b.status !== "cancelada").length;
  const upcoming = data.bookings.filter((b) => b.status === "confirmada" && b.date >= data.today).length;
  return (
    <section className="pk-section">
      <div className="pk-stats"><div><strong>{past ? "—" : todayCount}</strong><small>Hoy</small></div><div><strong>{past ? "—" : upcoming}</strong><small>Por venir</small></div></div>
      <div className="pk-filters">
        <div className="pk-seg">
          <button type="button" className={!past && view === "hoy" ? "active" : ""} onClick={() => { setPast(false); setView("hoy"); }}>Hoy</button>
          <button type="button" className={!past && view === "proximas" ? "active" : ""} onClick={() => { setPast(false); setView("proximas"); }}>Próximas</button>
          <button type="button" className={past ? "active" : ""} onClick={() => setPast(true)}>Pasadas</button>
        </div>
        <select value={barber} onChange={(e) => setBarber(Number(e.target.value))} aria-label="Profesional">
          <option value={0}>Todas las profesionales</option>
          {data.barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <label className="pk-inline"><input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} /> Ver canceladas</label>
      </div>
      <BookingList bookings={list} showBarber rewards={data.rewards} address={[data.settings.address, data.settings.city].filter(Boolean).join(", ")} onConfirm={onConfirm} onClient={onClient} empty={past ? "No hay reservas pasadas." : view === "hoy" ? "No hay reservas para hoy." : "No hay reservas por venir."}
        onStatus={(id, status) => act({ action: "setBookingStatus", id, status }, status === "cancelada" ? "Cita cancelada" : status === "realizada" ? "Marcada como realizada" : "Cita reactivada")}
        onDelete={(id) => act({ action: "deleteBooking", id }, "Reserva eliminada")} />
    </section>
  );
}

/** Calendar view of the shop: one column per barber (day), or one barber with a week view. */
function AgendaTab({ data, past, act, onConfirm, sheet, setSheet, refresh }: { data: Data; past: boolean; act: (b: Record<string, unknown>, done?: string) => void; onConfirm: (id: number) => void; sheet: StaffSheet | null; setSheet: (s: StaffSheet | null) => void; refresh: () => Promise<void> }) {
  const [barber, setBarber] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);
  if (past) return <p className="pk-loading">Cargando…</p>;
  const withBookings = new Set(data.bookings.map((b) => b.barberId));
  const shown = data.barbers.filter((b) => (barber ? b.id === barber : b.active || withBookings.has(b.id)));
  const opened = openId === null ? undefined : data.bookings.find((b) => b.id === openId);
  const address = [data.settings.address, data.settings.city].filter(Boolean).join(", ");
  const suspended = !data.billing.exempt && data.billing.status === "suspended";
  return (
    <section className="pk-section">
      <Reminders bookings={data.bookings.filter((b) => !barber || b.barberId === barber)} today={data.today} address={address} post={(body) => api("/api/admin", body)} showBarber onSent={() => void refresh()} />
      <div className="pk-filters">
        <select value={barber} onChange={(e) => setBarber(Number(e.target.value))} aria-label="Profesional">
          <option value={0}>Todas las profesionales (columnas)</option>
          {data.barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </div>
      {shown.length === 0 ? <p className="pk-muted pk-empty">Agrega a tus profesionales para ver la agenda.</p> : (
        <Agenda key={barber} bookings={data.bookings} blocks={data.blocks} today={data.today} columns={shown.map((b) => ({ id: b.id, name: b.name, schedule: b.schedule }))} onOpen={(b) => setOpenId(b.id)}
          onSlot={suspended ? undefined : (barberId, date, time) => setSheet({ kind: "slot", barberId, date, time })} ghost={sheet?.kind === "slot" ? sheet : null} />
      )}
      {opened && <BookingDetail booking={opened} onClose={() => setOpenId(null)} address={address} showBarber rewards={data.rewards} onConfirm={onConfirm}
        onStatus={(id, status) => { if (status === "realizada") setOpenId(null); act({ action: "setBookingStatus", id, status }, status === "cancelada" ? "Cita cancelada" : status === "realizada" ? "Marcada como realizada" : "Cita reactivada"); }}
        onDelete={(id) => { setOpenId(null); act({ action: "deleteBooking", id }, "Reserva eliminada"); }}
        onMove={(b) => { setOpenId(null); setSheet({ kind: "move", bookingId: b.id }); }}
        onClient={(b) => { setOpenId(null); setSheet({ kind: "client", phone: b.phone, name: b.name }); }} />}
    </section>
  );
}

function PhotoField({ url, onChange, round }: { url: string; onChange: (v: { id: number; url: string } | null) => void; round?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="pk-photo-field">
      <div className={`pk-photo ${round ? "round" : ""}`}>{url ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={url} alt="" /> : <Camera size={26} />}</div>
      <div>
        <input ref={input} type="file" accept="image/*" disabled={busy} tabIndex={-1} aria-hidden="true"
          style={{ position: "fixed", left: "-9999px", top: 0, width: 1, height: 1, opacity: 0 }}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setBusy(true); setError("");
            try { onChange(await uploadPhoto(file)); } catch (err) { setError(err instanceof Error ? err.message : "No se pudo subir."); }
            setBusy(false);
            e.target.value = "";
          }} />
        <button type="button" className="pk-btn small" disabled={busy} style={{ opacity: busy ? 0.6 : 1 }} onClick={() => input.current?.click()}>
          {busy ? "Subiendo…" : url ? "Cambiar foto" : "Subir foto"}
        </button>
        {url && <button type="button" className="pk-link" onClick={() => onChange(null)}>Quitar</button>}
        {round === undefined && <p className="pk-hint">Ideal: foto de la profesional recortada (PNG sin fondo), de cuerpo hasta la cintura.</p>}
        {error && <p className="pk-error">{error}</p>}
      </div>
    </div>
  );
}

type BarberForm = { id: number; name: string; specialty: string; bio: string; photoId: number | null; photo: string; active: boolean; schedule: Schedule; email: string; phone: string; password: string; hasLogin: boolean; commission: number };
const defaultSchedule = (): Schedule => Array.from({ length: 7 }, (_, i) => ({ open: i !== 0, start: "10:00", end: "20:00", breaks: [] }));

function BarbersTab({ data, act, safe }: { data: Data; act: (b: Record<string, unknown>, done?: string) => Promise<unknown>; safe: (b: Record<string, unknown>, done?: string) => void }) {
  const [edit, setEdit] = useState<BarberForm | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const open = (b?: Barber) => { setError(""); setEdit(b ? { ...b, password: "", schedule: b.schedule.map((d) => ({ ...d, breaks: d.breaks.map((x) => ({ ...x })) })) } : { id: 0, name: "", specialty: "", bio: "", photoId: null, photo: "", active: true, schedule: defaultSchedule(), email: "", phone: "", password: "", hasLogin: false, commission: 50 }); window.scrollTo({ top: 0 }); };
  async function save() {
    if (!edit) return;
    const phone = edit.phone.trim() ? toChileMobile(edit.phone) : "";
    if (phone === null) { setError("Revisa el WhatsApp de la profesional: debe ser un celular chileno (ej: +56 9 1234 5678)."); return; }
    setBusy(true); setError("");
    try { await act({ action: "saveBarber", ...edit, phone }, edit.id ? "Profesional actualizada" : "Profesional agregada"); setEdit(null); }
    catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); }
    setBusy(false);
  }
  const limit = data.billing.barberLimit;
  const activeOthers = (id: number) => data.barbers.filter((b) => b.active && b.id !== id).length;
  const full = Boolean(limit && activeOthers(0) >= limit.max);
  if (edit) {
    const blocks = data.blocks.filter((b) => b.barberId === edit.id);
    const cantActivate = Boolean(limit && activeOthers(edit.id) >= limit.max);
    return (
      <section className="pk-section">
        <div className="pk-edit-head"><h2>{edit.id ? `Editar a ${edit.name}` : "Nueva profesional"}</h2><button type="button" className="pk-icon" aria-label="Cerrar" onClick={() => setEdit(null)}><X size={20} /></button></div>
        <div className="pk-card">
          <PhotoField url={edit.photo} onChange={(v) => setEdit({ ...edit, photoId: v?.id ?? null, photo: v?.url ?? "" })} />
          <label>Nombre<input value={edit.name} maxLength={60} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Ej: Valentina Soto" /></label>
          <label>Especialidad<input value={edit.specialty} maxLength={60} onChange={(e) => setEdit({ ...edit, specialty: e.target.value })} placeholder="Ej: Uñas acrílicas y nail art" /></label>
          <label>Sobre la profesional<textarea className="pk-textarea" rows={2} value={edit.bio} maxLength={280} onChange={(e) => setEdit({ ...edit, bio: e.target.value })} placeholder="Ej: 8 años de experiencia, especialista en uñas acrílicas y diseños." /></label>
          <label>WhatsApp de la profesional <span className="pk-muted">(opcional)</span><input name="barberPhone" type="tel" inputMode="tel" value={edit.phone} maxLength={30} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} placeholder="+56 9 1234 5678" /></label>
          <label>Comisión de la profesional (%)<input inputMode="numeric" value={String(edit.commission)} maxLength={3} onChange={(e) => setEdit({ ...edit, commission: Math.min(100, Number(e.target.value.replace(/\D/g, "")) || 0) })} /></label>
          <p className="pk-hint">Lo que se lleva de cada servicio que cobra (la Caja calcula su parte y la del local).</p>
          <label className="pk-inline"><input type="checkbox" checked={edit.active} disabled={cantActivate && !edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Activo (aparece para reservar)</label>
          {cantActivate && <p className="pk-hint pk-limit">Tu plan {limit?.plan} permite {limit?.max} profesional activa. Para activar más profesionales, cámbiate a un plan <b>Salón</b> (profesionales ilimitadas) en «Plan y pago».</p>}
        </div>
        <h3 className="pk-sub">Horario semanal</h3>
        <div className="pk-card"><ScheduleEditor value={edit.schedule} onChange={(schedule) => setEdit({ ...edit, schedule })} /></div>
        <h3 className="pk-sub">Acceso de la profesional <span className="pk-muted">(opcional)</span></h3>
        <div className="pk-card">
          <p className="pk-hint">Con correo y contraseña, la profesional entra a su app (o a <b>/profesional</b>): ve su agenda, confirma citas y edita su foto, sus datos y su horario.</p>
          <label>Correo<input type="email" value={edit.email} maxLength={160} onChange={(e) => setEdit({ ...edit, email: e.target.value })} placeholder="profesional@correo.cl" /></label>
          <label>{edit.hasLogin ? "Nueva contraseña (deja vacío para no cambiarla)" : "Contraseña"}<input type="text" value={edit.password} maxLength={200} onChange={(e) => setEdit({ ...edit, password: e.target.value })} placeholder="mínimo 6 caracteres" autoComplete="off" /></label>
        </div>
        {error && <p className="pk-error">{error}</p>}
        <div className="pk-actions">
          <button type="button" className="pk-btn wide" disabled={busy} onClick={() => void save()}>{busy ? "Guardando…" : "Guardar"}</button>
          {edit.id > 0 && <button type="button" className="pk-btn ghost danger" onClick={() => { if (confirm(`¿Eliminar a ${edit.name}? Sus reservas pasadas se conservan.`)) act({ action: "deleteBarber", id: edit.id }, "Profesional eliminada").then(() => setEdit(null)).catch((e) => setError(e.message)); }}><Trash2 size={16} /> Eliminar profesional</button>}
        </div>
        {edit.id > 0 && (
          <>
            <h3 className="pk-sub">Días libres y bloqueos de {edit.name.split(" ")[0]}</h3>
            <div className="pk-card">
              <BlocksEditor blocks={blocks} today={data.today} label="Sin bloqueos." onAdd={(b) => act({ action: "addBlock", barberId: edit.id, ...b }, "Bloqueo agregado")} onDelete={(id) => act({ action: "deleteBlock", id }, "Bloqueo quitado")} />
            </div>
          </>
        )}
      </section>
    );
  }
  return (
    <section className="pk-section">
      <div className="pk-list">
        {data.barbers.map((b, i) => (
          <article key={b.id} className={`pk-row ${b.active ? "" : "inactive"}`}>
            <div className="pk-photo small">{b.photo ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={b.photo} alt="" /> : <Camera size={18} />}</div>
            <div className="pk-row-main"><strong>{b.name}</strong><small>{b.specialty || "—"}{!b.active ? " · inactivo" : ""}{b.hasLogin ? " · con acceso" : ""}</small></div>
            <div className="pk-row-actions">
              <button type="button" className="pk-icon" disabled={i === 0} aria-label="Subir" onClick={() => safe({ action: "move", kind: "barber", id: b.id, delta: -1 }, "Orden actualizado")}><ArrowUp size={16} /></button>
              <button type="button" className="pk-icon" disabled={i === data.barbers.length - 1} aria-label="Bajar" onClick={() => safe({ action: "move", kind: "barber", id: b.id, delta: 1 }, "Orden actualizado")}><ArrowDown size={16} /></button>
              <button type="button" className="pk-btn small" onClick={() => open(b)}><Pencil size={14} /> Editar</button>
            </div>
          </article>
        ))}
      </div>
      <div className="pk-card"><BarberAppRequest shopName={data.settings.shopName} slug={data.settings.slug} /></div>
      {full ? (
        <div className="pk-card pk-limit-card">
          <strong>Tu plan {limit?.plan} es para {limit?.max} profesional</strong>
          <p className="pk-hint">Para sumar más profesionales a tu equipo, cámbiate a un plan <b>Salón</b> (profesionales ilimitadas, desde {formatCLP(PRICES.barberia.mensual)} al mes) en «Plan y pago».</p>
          <button type="button" className="pk-btn wide" disabled><Plus size={18} /> Agregar profesional</button>
        </div>
      ) : <button type="button" className="pk-btn wide" onClick={() => open()}><Plus size={18} /> Agregar profesional</button>}
    </section>
  );
}

type ServiceForm = { id: number; name: string; description: string; price: string; duration: string; photoId: number | null; photo: string; caption: string; active: boolean; clip: string };

/** "Clip de referencia": automatic (by the name), one clip of the shared library, or none (the photo shows). */
function ClipPicker({ value, name, photo, onChange }: { value: string; name: string; photo: string; onChange: (v: string) => void }) {
  const auto = defaultClipFor(name);
  const shown = value === CLIP_NONE ? null : value ? clipById(value)?.id ?? null : auto;
  const autoInfo = clipById(auto);
  const tile = (key: string, label: string, poster: string | null, small?: string) => (
    <button key={key} type="button" role="radio" aria-checked={value === key} className={`pk-clip ${value === key ? "on" : ""}`} onClick={() => onChange(key)}>
      <span className="pk-clip-img">{poster ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={poster} alt="" loading="lazy" /> : <Camera size={18} />}</span>
      <span className="pk-clip-name">{label}{small && <small>{small}</small>}</span>
    </button>
  );
  return (
    <div className="pk-clips">
      <div className="pk-clip-preview">
        {shown ? (
          <video key={shown} src={clipSrc(shown).mp4} poster={clipSrc(shown).poster} muted loop playsInline autoPlay preload="auto" aria-label={`Vista previa: ${clipById(shown)?.name}`} />
        ) : photo ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={photo} alt="" /> : <span>Sin clip ni foto: solo se mostrará el nombre.</span>}
        {shown && <b>{clipById(shown)?.label}</b>}
      </div>
      <div className="pk-clip-grid" role="radiogroup" aria-label="Clip de referencia">
        {tile("", "Automático", autoInfo ? clipSrc(autoInfo.id).poster : null, autoInfo ? `Según el nombre: ${autoInfo.name}` : "Sin coincidencia: usa la foto")}
        {CLIPS.map((c) => tile(c.id, c.name, clipSrc(c.id).poster))}
        {tile(CLIP_NONE, "Sin clip / usar foto", photo || null)}
      </div>
    </div>
  );
}
function ServicesTab({ data, act, safe, say }: { data: Data; act: (b: Record<string, unknown>, done?: string) => Promise<unknown>; safe: (b: Record<string, unknown>, done?: string) => void; say: (t: string) => void }) {
  const [edit, setEdit] = useState<ServiceForm | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const open = (s?: Service) => { setError(""); setEdit(s ? { ...s, price: String(s.price), duration: String(s.duration), clip: s.clip ?? "" } : { id: 0, name: "", description: "", price: "", duration: "30", photoId: null, photo: "", caption: "", active: true, clip: "" }); window.scrollTo({ top: 0 }); };
  async function save() {
    if (!edit) return;
    setBusy(true); setError("");
    try { await act({ action: "saveService", ...edit, price: Number(edit.price.replace(/\D/g, "")), duration: Number(edit.duration) }, edit.id ? "Servicio actualizado" : "Servicio agregado"); setEdit(null); }
    catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); }
    setBusy(false);
  }
  if (edit) {
    return (
      <section className="pk-section">
        <div className="pk-edit-head"><h2>{edit.id ? `Editar ${edit.name}` : "Nuevo servicio"}</h2><button type="button" className="pk-icon" aria-label="Cerrar" onClick={() => setEdit(null)}><X size={20} /></button></div>
        <div className="pk-card">
          <label>Nombre<input value={edit.name} maxLength={60} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Ej: Esmaltado permanente" /></label>
          <label>Descripción<input value={edit.description} maxLength={140} onChange={(e) => setEdit({ ...edit, description: e.target.value })} placeholder="Ej: Esmalte gel de larga duración" /></label>
          <div className="pk-two">
            <label>Precio (CLP)<input inputMode="numeric" value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value.replace(/[^\d]/g, "") })} placeholder="10000" /></label>
            <label>Duración (min)<input inputMode="numeric" value={edit.duration} onChange={(e) => setEdit({ ...edit, duration: e.target.value.replace(/\D/g, "") })} placeholder="45" /></label>
          </div>
          <label className="pk-inline"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Activo (aparece para reservar)</label>
          <h3 className="pk-sub">Clip de referencia (se muestra al elegirlo)</h3>
          <p className="pk-hint">Un video corto del servicio que el cliente ve al tocar el servicio. Toca uno para verlo.</p>
          <ClipPicker value={edit.clip} name={edit.name} photo={edit.photo} onChange={(clip) => setEdit({ ...edit, clip })} />
          <h3 className="pk-sub">Foto (si eliges «Sin clip / usar foto»)</h3>
          <PhotoField url={edit.photo} round={false} onChange={(v) => setEdit({ ...edit, photoId: v?.id ?? null, photo: v?.url ?? "" })} />
          <label>Texto sobre el clip o la foto<input value={edit.caption} maxLength={60} onChange={(e) => setEdit({ ...edit, caption: e.target.value })} placeholder={`Ej: ${clipById(effectiveClip(edit.clip || null, edit.name))?.label.toLowerCase().replace(/^./, (c) => c.toUpperCase()) ?? "Degradado a máquina"}`} /></label>
        </div>
        {error && <p className="pk-error">{error}</p>}
        <div className="pk-actions">
          <button type="button" className="pk-btn wide" disabled={busy} onClick={() => void save()}>{busy ? "Guardando…" : "Guardar"}</button>
          {edit.id > 0 && <button type="button" className="pk-btn ghost danger" onClick={() => { if (confirm(`¿Eliminar ${edit.name}?`)) act({ action: "deleteService", id: edit.id }, "Servicio eliminado").then(() => setEdit(null)).catch((e) => setError(e.message)); }}><Trash2 size={16} /> Eliminar servicio</button>}
        </div>
      </section>
    );
  }
  return (
    <section className="pk-section">
      <ProServicesAdmin items={data.proServices ?? []} barbers={data.barbers.filter((b) => b.active).map((b) => ({ id: b.id, name: b.name }))} act={(body, done) => act(body, done)} say={say} />
      <div className="pk-list">
        {data.services.map((s, i) => (
          <article key={s.id} className={`pk-row ${s.active ? "" : "inactive"}`}>
            {(() => { const clip = effectiveClip(s.clip, s.name); const img = clip ? clipSrc(clip).poster : s.photo; return (
              <div className="pk-photo small wide">{img ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={img} alt="" /> : <Camera size={18} />}</div>
            ); })()}
            <div className="pk-row-main"><strong>{s.name}</strong><small>{price(s.price)} · {s.duration} min{!s.active ? " · inactivo" : ""}{(() => { const c = clipById(effectiveClip(s.clip, s.name)); return c ? ` · 🎬 ${c.name}` : ""; })()}</small></div>
            <div className="pk-row-actions">
              <button type="button" className="pk-icon" disabled={i === 0} aria-label="Subir" onClick={() => safe({ action: "move", kind: "service", id: s.id, delta: -1 }, "Orden actualizado")}><ArrowUp size={16} /></button>
              <button type="button" className="pk-icon" disabled={i === data.services.length - 1} aria-label="Bajar" onClick={() => safe({ action: "move", kind: "service", id: s.id, delta: 1 }, "Orden actualizado")}><ArrowDown size={16} /></button>
              <button type="button" className="pk-btn small" onClick={() => open(s)}><Pencil size={14} /> Editar</button>
            </div>
          </article>
        ))}
      </div>
      <button type="button" className="pk-btn wide" onClick={() => open()}><Plus size={18} /> Agregar servicio</button>
    </section>
  );
}

function ShopTab({ data, act, safe, link, onDeleted, refresh, say }: { data: Data; act: (b: Record<string, unknown>, done?: string) => Promise<unknown>; safe: (b: Record<string, unknown>, done?: string) => void; link: string; onDeleted: () => void; refresh: () => Promise<void>; say: (t: string) => void }) {
  const s = data.settings;
  const [confirmSlug, setConfirmSlug] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [form, setForm] = useState({ shopName: s.shopName, tagline: s.tagline, city: s.city, address: s.address, whatsapp: s.whatsapp, instagram: s.instagram, ownerEmail: s.ownerEmail, slotStep: s.slotStep, bookingDays: s.bookingDays, businessType: s.businessType || "salon" });
  // Optional coordinates "lat, lng" (Google Wallet shows the stamp card near the shop; Google decides when).
  const [coords, setCoords] = useState(s.lat != null && s.lng != null ? `${s.lat}, ${s.lng}` : "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const field = (key: keyof typeof form, label: string, extra: Record<string, unknown> = {}) => (
    <label>{label}<input value={String(form[key])} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...extra} /></label>
  );
  return (
    <section className="pk-section">
      <div className="pk-card">
        <p className="pk-hint">Enlace de tu página (compártelo en Instagram y WhatsApp): <a href={link} target="_blank" rel="noopener noreferrer"><b>{link}</b></a></p>
        {field("shopName", "Nombre del salón", { maxLength: 60 })}
        <label>Tipo de negocio<select value={String(form.businessType ?? "salon")} onChange={(e) => setForm({ ...form, businessType: e.target.value })}>{BUSINESSES.map((b) => <option key={b.id} value={b.id}>{b.name} · {b.detail}</option>)}</select></label>
        {field("tagline", "Frase de portada", { maxLength: 120 })}
        <div className="pk-two">{field("city", "Ciudad", { maxLength: 60 })}{field("address", "Dirección", { maxLength: 160, placeholder: "Calle 123" })}</div>
        <label>Coordenadas del local <span className="pk-muted">(opcional)</span><input value={coords} maxLength={60} inputMode="decimal" onChange={(e) => setCoords(e.target.value)} placeholder="-37.4697, -72.3537" /></label>
        <p className="pk-hint">En Google Maps mantén presionado tu local y copia los números que aparecen. Sirven para que la tarjeta de sellos de Google Wallet pueda aparecer cuando el cliente pasa cerca (Google decide si y cuándo la muestra).</p>
        <div className="pk-two">{field("whatsapp", "WhatsApp del salón", { maxLength: 30, inputMode: "tel", type: "tel", placeholder: "+56 9 1234 5678", required: true })}{field("instagram", "Instagram (sin @)", { maxLength: 60 })}</div>
        <p className="pk-hint">Los botones de WhatsApp de tu página abren este número (celular chileno, +56 9…).</p>
        {field("ownerEmail", "Correo de la dueña (para el código de ingreso)", { maxLength: 160, type: "email" })}
        <div className="pk-two">
          <label>Horas cada<select value={form.slotStep} onChange={(e) => setForm({ ...form, slotStep: Number(e.target.value) })}>{[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} min</option>)}</select></label>
          <label>Reservas hasta (días)<input inputMode="numeric" value={String(form.bookingDays)} onChange={(e) => setForm({ ...form, bookingDays: Number(e.target.value.replace(/\D/g, "")) || 0 })} /></label>
        </div>
        {error && <p className="pk-error">{error}</p>}
        <button type="button" className="pk-btn wide" disabled={busy} onClick={async () => { const whatsapp = toChileMobile(form.whatsapp); if (!whatsapp) { setError(form.whatsapp.trim() ? "Revisa el WhatsApp del salón: debe ser un celular chileno (ej: +56 9 4426 8291)." : "Escribe el WhatsApp del salón (ej: +56 9 4426 8291)."); return; } const parts = coords.trim() ? coords.split(/[,;\s]+/).filter(Boolean) : ["", ""]; if (parts.length !== 2) { setError("Revisa las coordenadas: dos números separados por coma (ej: -37.4697, -72.3537)."); return; } setForm((f) => ({ ...f, whatsapp })); setBusy(true); setError(""); try { await act({ action: "saveSettings", ...form, whatsapp, lat: parts[0], lng: parts[1] }, "Datos guardados"); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); } setBusy(false); }}>Guardar datos</button>
      </div>
      <h3 className="pk-sub" id="logo">Logo</h3>
      <LogoSettings shopName={s.shopName} logo={data.look?.logo ?? ""} onChanged={refresh} say={say} />
      <h3 className="pk-sub" id="colores">Colores</h3>
      <ThemeSettings shopName={s.shopName} logo={data.look?.logo ?? ""} saved={{ preset: s.themePreset, accent: s.themeAccent, bg: s.themeBg }} act={act} />
      <h3 className="pk-sub">Pon tu link en Instagram</h3>
      <InstagramCard link={link} instagram={s.instagram} />
      <h3 className="pk-sub">Fidelización</h3>
      <StampsSettings every={s.stampsEvery} act={act} wallet={Boolean(data.walletReady)} />
      <h3 className="pk-sub">Abono al reservar <span className="pk-muted">(opcional)</span></h3>
      <DepositSettings info={data.deposit} act={act} samplePrice={data.services.find((x) => x.active)?.price ?? 10000} />
      <h3 className="pk-sub">Cierres del salón (feriados, vacaciones)</h3>
      <div className="pk-card">
        <BlocksEditor blocks={data.blocks.filter((b) => b.barberId === null)} today={data.today} label="Sin cierres." onAdd={(b) => act({ action: "addBlock", barberId: null, ...b }, "Cierre agregado")} onDelete={(id) => act({ action: "deleteBlock", id }, "Cierre quitado")} />
      </div>
      {/* The central WhatsApp bot only exists when the platform switches it on (WA_BOT_ENABLED); off on the SaaS. */}
      {data.whatsapp && <><h3 className="pk-sub">WhatsApp automático</h3><WhatsAppCard wa={data.whatsapp} act={act} /></>}
      <h3 className="pk-sub">Contraseña del panel</h3>
      <div className="pk-card">
        <p className="pk-hint">{data.mailReady ? "Puedes entrar con el código por correo. Si además creas una contraseña, podrás entrar con ella." : "El panel se abre con esta contraseña."} {s.hasPassword ? "Ya tienes una contraseña." : ""}</p>
        <label>{s.hasPassword ? "Nueva contraseña" : "Contraseña"}<input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="mínimo 8 caracteres" /></label>
        <button type="button" className="pk-btn" disabled={password.length < 8} onClick={() => { safe({ action: "setPassword", password }, "Contraseña guardada"); setPassword(""); }}>Guardar contraseña</button>
      </div>
      {!s.exempt && (
        <>
          <h3 className="pk-sub">Borrar mi salón</h3>
          <div className="pk-card">
            <p className="pk-hint">Se borran para siempre tus profesionales, servicios, fotos y reservas. Si tienes una suscripción activa, cancélala primero en «Plan y pago». Para confirmar escribe <b>{s.slug}</b>.</p>
            <label>Escribe {s.slug}<input value={confirmSlug} onChange={(e) => setConfirmSlug(e.target.value.trim())} autoComplete="off" /></label>
            <button type="button" className="pk-btn ghost danger" disabled={confirmSlug !== s.slug} onClick={() => { if (!confirm("¿Borrar tu salón y todos sus datos? No se puede deshacer.")) return; setDeleteError(""); api("/api/admin", { action: "deleteShop", confirm: confirmSlug }).then(() => { window.location.href = "/"; }).catch((e) => setDeleteError(e instanceof Error ? e.message : "No se pudo borrar.")); }}><Trash2 size={16} /> Borrar mi salón</button>
            {deleteError && <p className="pk-error">{deleteError}</p>}
          </div>
        </>
      )}
    </section>
  );
}

function WhatsAppCard({ wa, act }: { wa: WaStatus | null; act: (b: Record<string, unknown>, done?: string) => Promise<unknown> }) {
  const [enabled, setEnabled] = useState(wa?.enabled ?? true);
  const [greeting, setGreeting] = useState(wa?.greeting ?? "");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  if (!wa) return <div className="pk-card"><p className="pk-hint">No pudimos leer el estado de WhatsApp. Recarga la página.</p></div>;
  const missing = [!wa.config.token && "WA_TOKEN", !wa.config.phoneNumberId && "WA_PHONE_NUMBER_ID", !wa.config.appSecret && "WA_APP_SECRET", !wa.config.verifyToken && "WA_VERIFY_TOKEN"].filter(Boolean) as string[];
  const copy = async (label: string, value: string) => { try { await navigator.clipboard.writeText(value); setCopied(label); window.setTimeout(() => setCopied(""), 1800); } catch { /* no clipboard */ } };
  const save = async (next: { enabled?: boolean; greeting?: string }, done: string) => {
    setBusy(true); setError("");
    try { await act({ action: "saveWhatsapp", enabled: next.enabled ?? enabled, greeting: next.greeting ?? greeting }, done); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); }
    setBusy(false);
  };
  return (
    <div className="pk-card pk-wa">
      <div className="pk-wa-head">
        <span className={`pk-wa-dot ${wa.configured ? (enabled ? "on" : "paused") : "off"}`} aria-hidden="true" />
        <div>
          <strong>{wa.configured ? (enabled ? "Conectado y activo" : "Conectado · bot apagado") : "Falta conectar con Meta"}</strong>
          <small>{wa.configured ? `${wa.chats} chat(s) · ${wa.openChats} con ventana de 24 h abierta${wa.lastInbound ? ` · último mensaje ${new Date(wa.lastInbound).toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short", timeZone: "America/Santiago" })}` : ""}` : `Faltan: ${missing.join(", ")}`}</small>
        </div>
      </div>
      <p className="pk-hint">El bot responde a quien escriba al número de WhatsApp Business: saludo con <b>Agendar cita</b>, <b>Ver ubicaciones</b> y <b>Necesito ayuda</b>. Cuando esa persona reserva, recibe el resumen con el botón <b>✅ Confirmado</b> y, al tocarlo, su tarjeta de cita. Solo escribe dentro de las 24 h desde el último mensaje del cliente.</p>
      <label className="pk-inline pk-wa-toggle"><input type="checkbox" checked={enabled} disabled={busy} onChange={(e) => { setEnabled(e.target.checked); void save({ enabled: e.target.checked }, e.target.checked ? "Bot encendido" : "Bot apagado"); }} /> Bot encendido</label>
      <div className="pk-wa-field">
        <span>URL del webhook (pégala en Meta › WhatsApp › Configuración)</span>
        <div className="pk-wa-copy"><code>{wa.webhookUrl}</code><button type="button" className="pk-btn small ghost" onClick={() => void copy("url", wa.webhookUrl)}>{copied === "url" ? "Copiada" : "Copiar"}</button></div>
      </div>
      <div className="pk-wa-field">
        <span>Token de verificación</span>
        {wa.verifyToken ? (
          <div className="pk-wa-copy"><code>{reveal ? wa.verifyToken : wa.verifyHint}</code>
            <button type="button" className="pk-btn small ghost" onClick={() => setReveal(!reveal)}>{reveal ? "Ocultar" : "Mostrar"}</button>
            <button type="button" className="pk-btn small ghost" onClick={() => void copy("token", wa.verifyToken)}>{copied === "token" ? "Copiado" : "Copiar"}</button></div>
        ) : <div className="pk-wa-copy"><code>sin configurar</code></div>}
      </div>
      <label>Saludo (usa {"{nombre}"} y {"{salon}"}; *texto* va en negrita)
        <textarea className="pk-textarea" rows={5} maxLength={900} value={greeting} onChange={(e) => setGreeting(e.target.value)} />
      </label>
      <div className="pk-wa-actions">
        <button type="button" className="pk-btn" disabled={busy || greeting.trim().length < 2} onClick={() => void save({}, "Saludo guardado")}>Guardar saludo</button>
        {greeting !== wa.defaultGreeting && <button type="button" className="pk-btn ghost" disabled={busy} onClick={() => setGreeting(wa.defaultGreeting)}>Volver al original</button>}
      </div>
      {error && <p className="pk-error">{error}</p>}
    </div>
  );
}
