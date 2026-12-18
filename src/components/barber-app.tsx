"use client";

import "../app/panel.css";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Camera, LogOut, Settings as Gear } from "lucide-react";
import { api, appMode, BlocksEditor, BookingList, ScheduleEditor, storeAppToken, uploadPhoto } from "./panel-kit";
import type { Barber, Block, Booking, Product, Schedule, ShopLook } from "@/lib/types";
import type { CSSProperties } from "react";
import { ShopBadge } from "./shop-badge";
import { ClientsView } from "./clients-ui";
import { toChileMobile } from "@/lib/phone";
import { Agenda, BookingDetail } from "./agenda";
import { EarningsView, Reminders, StaffSheets, type Post, type ServiceLite, type StaffSheet } from "./staff-tools";
import { MyServices, type CatalogItem } from "./pro-services-ui";
import type { ProService } from "@/lib/pro-services";

type Data = { today: string; shopName: string; shopSlug: string; look?: ShopLook; suspended: boolean; address: string; barber: Barber; blocks: Block[]; bookings: Booking[]; latestId: number; push: boolean; slotStep?: number; services?: ServiceLite[];
  products?: Product[]; rewards?: string[]; stampsEvery?: number;
  /** Mis servicios (own services with their approval state) and the salon's catalog to copy from. */ myServices?: ProService[]; catalog?: CatalogItem[] };

/** Messages to the Android app around the portal (the frame's parent). Only app origins receive them. */
const APP_ORIGINS = ["https://localhost", "http://localhost", "capacitor://localhost"];
function tellApp(message: Record<string, unknown>) {
  if (typeof window === "undefined" || window.parent === window) return;
  for (const origin of APP_ORIGINS) {
    try { window.parent.postMessage({ source: "bm-portal", ...message }, origin); } catch { /* other origin */ }
  }
}

export default function BarberApp() {
  const [logged, setLogged] = useState<boolean | null>(null);
  const check = useCallback(() => api<{ loggedIn: boolean }>("/api/barber/auth").then((r) => setLogged(r.loggedIn)).catch(() => setLogged(false)), []);
  useEffect(() => { void check(); }, [check]);
  if (logged === null) return <main className="pk"><p className="pk-loading">Cargando…</p></main>;
  const out = () => { storeAppToken(""); tellApp({ type: "logout" }); setLogged(false); };
  return logged ? <Portal onLogout={out} /> : <Login onDone={() => setLogged(true)} />;
}

function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<"login" | "forgot" | "reset">("login");
  const [code, setCode] = useState("");
  const [hint, setHint] = useState("");
  const run = async (work: () => Promise<unknown>) => { setBusy(true); setError(""); try { await work(); } catch (err) { setError(err instanceof Error ? err.message : "Algo falló."); } setBusy(false); };
  if (step !== "login") return (
    <main className="pk pk-login">
      <form className="pk-card" onSubmit={(e) => {
        e.preventDefault();
        if (step === "forgot") void run(async () => { const r = await api<{ emailHint: string }>("/api/barber/auth", { action: "forgot", email }); setHint(r.emailHint); setCode(""); setPassword(""); setStep("reset"); });
        else void run(async () => { const r = await api<{ token?: string }>("/api/barber/auth", { action: "reset", email, code, password, app: appMode() }); if (r.token) storeAppToken(r.token); onDone(); });
      }}>
        <p className="pk-kicker">APP DE LA PROFESIONAL</p>
        <h1 className="pk-title">NUEVA CONTRASEÑA</h1>
        {step === "forgot" ? (<>
          <p className="pk-hint">Escribe el correo con el que entras a la app. Te enviamos un código para crear una contraseña nueva.</p>
          <label>Correo<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
          <button className="pk-btn wide" disabled={busy}>{busy ? "Enviando…" : "Enviarme el código"}</button>
        </>) : (<>
          <p className="pk-hint">Si <b>{hint || email}</b> tiene acceso, te llegó un código (revisa spam). Vence en 10 minutos.</p>
          <label>Código<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required autoFocus className="pk-code" /></label>
          <label>Nueva contraseña<input type="password" autoComplete="new-password" minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="mínimo 6 caracteres" required /></label>
          <button className="pk-btn wide" disabled={busy || code.length !== 6 || password.length < 6}>Guardar y entrar</button>
        </>)}
        {error && <p className="pk-error">{error}</p>}
        <button type="button" className="pk-link" onClick={() => { setStep("login"); setError(""); }}>← Volver a entrar</button>
      </form>
    </main>
  );
  return (
    <main className="pk pk-login">
      <form className="pk-card" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError("");
        try {
          const r = await api<{ token?: string }>("/api/barber/auth", { email, password, app: appMode() });
          if (r.token) storeAppToken(r.token);
          onDone();
        } catch (err) { setError(err instanceof Error ? err.message : "No pudimos entrar."); }
        setBusy(false);
      }}>
        <p className="pk-kicker">APP DE LA PROFESIONAL</p>
        <h1 className="pk-title">MI AGENDA</h1>
        <label>Correo<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Contraseña<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        <button className="pk-btn wide" disabled={busy}>Entrar</button>
        <button type="button" className="pk-link" onClick={() => { setError(""); setStep("forgot"); }}>¿Olvidaste tu contraseña?</button>
        <p className="pk-hint">Tu acceso lo crea la dueña del salón en su panel (Profesionales › Acceso de la profesional).</p>
        {error && <p className="pk-error">{error}</p>}
        {appMode() ? <button type="button" className="pk-link" onClick={() => tellApp({ type: "openSettings" })}>Ajustes de la app</button> : <Link href="/" className="pk-back">← Volver</Link>}
      </form>
    </main>
  );
}

type Tab = "agenda" | "lista" | "ganancias" | "clientes" | "servicios" | "horario" | "perfil";

function Portal({ onLogout }: { onLogout: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTab] = useState<Tab>("agenda");
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [toast, setToast] = useState("");
  const told = useRef(false);
  const refresh = useCallback(async () => {
    try {
      const d = await api<Data>("/api/barber");
      setData(d);
      setSchedule((s) => s ?? d.barber.schedule);
      if (!told.current && appMode()) {
        told.current = true;
        try { tellApp({ type: "session", token: window.localStorage.getItem("bm_barber_token") ?? "", latestId: d.latestId }); } catch { /* storage blocked */ }
      }
    } catch (e) { if ((e as { status?: number }).status === 401) onLogout(); }
  }, [onLogout]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { const t = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 30_000); return () => window.clearInterval(t); }, [refresh]);
  // Back to the app (e.g. after tapping a "Nueva reserva" notification) or a nudge from the app shell: reload now.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    const onMessage = (e: MessageEvent) => { const m = e.data as { source?: string; type?: string } | null; if (m && m.source === "bm-app" && (m.type === "refresh" || m.type === "push")) void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("message", onMessage);
    return () => { document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", onVisible); window.removeEventListener("message", onMessage); };
  }, [refresh]);
  const [openId, setOpenId] = useState<number | null>(null);
  const [sheet, setSheet] = useState<StaffSheet | null>(null);
  const post = useCallback<Post>((body) => api("/api/barber", body), []);
  const say = (t: string) => { setToast(t); window.setTimeout(() => setToast(""), 3200); };
  const act = async (body: Record<string, unknown>, done: string) => { const r = await api<Record<string, unknown>>("/api/barber", body); say(done); await refresh(); return r; };
  const safe = (body: Record<string, unknown>, done: string) => { act(body, done).catch((e) => say(e instanceof Error ? e.message : "Algo falló.")); };
  // WhatsApp is already open on the client's chat (BookingList opens it on the tap): this marks it confirmed.
  const confirmOne = (id: number) => {
    act({ action: "confirmBooking", id }, "Cita confirmada · envía el mensaje en WhatsApp")
      .catch((e) => say(e instanceof Error ? e.message : "Algo falló."));
  };
  if (!data || !schedule) return <main className="pk"><p className="pk-loading">Cargando…</p></main>;
  // The agenda also shows the last two weeks; the list and the counters only what is still to come.
  const active = data.bookings.filter((b) => b.status !== "cancelada" && b.date >= data.today);
  const opened = openId === null ? undefined : data.bookings.find((b) => b.id === openId);
  const onStatus = (id: number, status: Booking["status"]) => status === "realizada" ? (setOpenId(null), setSheet({ kind: "complete", bookingId: id })) : safe({ action: "setBookingStatus", id, status }, status === "cancelada" ? "Cita cancelada" : "Cita reactivada");
  const pending = active.filter((b) => b.status === "confirmada" && !b.barberConfirmed).length;
  const myPending = (data.myServices ?? []).filter((s) => s.pending).length;
  return (
    <main className="pk" style={data.look?.panelVars as CSSProperties | undefined}>
      <header className="pk-header">
        <div className="pk-header-brand">{data.look && <ShopBadge logo={data.look.logo} initials={data.look.initials} name={data.shopName} size={36} />}<div><small>{data.shopName}</small><strong>Hola, {data.barber.name.split(" ")[0]}</strong></div></div>
        <div className="pk-header-actions">
          {appMode() && <button type="button" className="pk-icon" aria-label="Ajustes de la app" onClick={() => tellApp({ type: "openSettings" })}><Gear size={18} /></button>}
          <button type="button" className="pk-icon" aria-label="Cerrar sesión" onClick={() => void api("/api/barber/auth", { action: "logout" }).finally(onLogout)}><LogOut size={18} /></button>
        </div>
      </header>
      {data.suspended && <div className="pk-banner danger"><strong>El salón tiene el plan suspendido.</strong> Puedes ver tu agenda, pero los cambios están bloqueados hasta que la dueña elija un plan.</div>}
      <nav className="pk-tabs">
        <button type="button" className={tab === "agenda" ? "active" : ""} onClick={() => setTab("agenda")}>Agenda</button>
        <button type="button" className={tab === "lista" ? "active" : ""} onClick={() => setTab("lista")}>Lista{pending ? ` (${pending})` : ""}</button>
        <button type="button" className={tab === "ganancias" ? "active" : ""} onClick={() => setTab("ganancias")}>Ganancias</button>
        <button type="button" className={tab === "clientes" ? "active" : ""} onClick={() => setTab("clientes")}>Clientes</button>
        <button type="button" className={tab === "servicios" ? "active" : ""} onClick={() => setTab("servicios")}>Servicios{myPending ? ` (${myPending})` : ""}</button>
        <button type="button" className={tab === "horario" ? "active" : ""} onClick={() => setTab("horario")}>Horario</button>
        <button type="button" className={tab === "perfil" ? "active" : ""} onClick={() => setTab("perfil")}>Perfil</button>
      </nav>
      {tab === "agenda" && (<>
        <Reminders bookings={data.bookings} today={data.today} address={data.address} post={post} showBarber={false} onSent={() => void refresh()} />
        <Agenda bookings={data.bookings} blocks={data.blocks} today={data.today} columns={[{ id: data.barber.id, name: data.barber.name, schedule: data.barber.schedule }]} onOpen={(b) => setOpenId(b.id)}
          onSlot={data.suspended ? undefined : (barberId, date, time) => setSheet({ kind: "slot", barberId, date, time })} ghost={sheet?.kind === "slot" ? sheet : null} />
      </>)}
      {tab === "ganancias" && <EarningsView post={post} owner={false} stamp={data.bookings.length + data.bookings.filter((b) => b.status === "realizada").length} />}
      {tab === "clientes" && <ClientsView post={post} owner={false} shopName={data.shopName} slug={data.shopSlug} say={say} onOpen={(c) => setSheet({ kind: "client", phone: c.phone, name: c.name })} />}
      {tab === "lista" && (
        <section className="pk-section">
          <div className="pk-stats"><div><strong>{active.filter((b) => b.date === data.today).length}</strong><small>Hoy</small></div><div><strong>{pending}</strong><small>Por confirmar</small></div><div><strong>{active.filter((b) => b.status === "confirmada").length}</strong><small>Por venir</small></div></div>
          <BookingList bookings={active} showBarber={false} address={data.address} rewards={data.rewards} empty="No tienes reservas por venir." onConfirm={confirmOne} onStatus={onStatus} onClient={(b) => setSheet({ kind: "client", phone: b.phone, name: b.name })} />
        </section>
      )}
      {tab === "horario" && (
        <section className="pk-section">
          <h3 className="pk-sub">Horario semanal (días, horas y descansos)</h3>
          <div className="pk-card">
            <ScheduleEditor value={schedule} onChange={setSchedule} />
            <button type="button" className="pk-btn wide" onClick={() => safe({ action: "saveSchedule", schedule }, "Horario guardado")}>Guardar horario</button>
          </div>
          <h3 className="pk-sub">Días libres y bloqueos</h3>
          <div className="pk-card">
            <BlocksEditor blocks={data.blocks.filter((b) => b.barberId === data.barber.id)} today={data.today} label="Sin bloqueos." onAdd={async (b) => { await act({ action: "addBlock", ...b }, "Bloqueo agregado"); }} onDelete={async (id) => { await act({ action: "deleteBlock", id }, "Bloqueo quitado"); }} />
          </div>
        </section>
      )}
      {tab === "servicios" && <MyServices items={data.myServices ?? []} catalog={data.catalog ?? []} act={act} say={say} readOnly={data.suspended} />}
      {tab === "perfil" && <Profile data={data} act={act} say={say} />}
      {opened && <BookingDetail booking={opened} onClose={() => setOpenId(null)} address={data.address} showBarber={false} rewards={data.rewards} onConfirm={confirmOne} onStatus={onStatus}
        onMove={data.suspended ? undefined : (b) => { setOpenId(null); setSheet({ kind: "move", bookingId: b.id }); }}
        onClient={(b) => { setOpenId(null); setSheet({ kind: "client", phone: b.phone, name: b.name }); }} />}
      <StaffSheets sheet={sheet} setSheet={setSheet} post={post} services={data.services ?? []} bookings={data.bookings} today={data.today} address={data.address}
        after={(msg) => { say(msg); void refresh(); }} say={say} products={data.products} rewards={data.rewards} stampsOn={(data.stampsEvery ?? 0) > 0} />
      {toast && <div className="pk-toast" role="status">{toast}</div>}
    </main>
  );
}

function Profile({ data, act, say }: { data: Data; act: (body: Record<string, unknown>, done: string) => Promise<unknown>; say: (t: string) => void }) {
  const b = data.barber;
  const [form, setForm] = useState({ name: b.name, specialty: b.specialty, bio: b.bio, phone: b.phone ?? "", photoId: b.photoId as number | null, photo: b.photo });
  const [password, setPassword] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <section className="pk-section">
      <div className="pk-card">
        <div className="pk-profile-photo">
          <div className="pk-photo">{form.photo ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={form.photo} alt="" /> : <Camera size={26} />}</div>
          <input ref={fileRef} type="file" accept="image/*" disabled={busy} tabIndex={-1} aria-hidden="true"
            style={{ position: "fixed", left: "-9999px", top: 0, width: 1, height: 1, opacity: 0 }}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setBusy(true); setError("");
              try { const up = await uploadPhoto(file, "/api/barber/upload"); setForm((f) => ({ ...f, photoId: up.id, photo: up.url })); } catch (err) { setError(err instanceof Error ? err.message : "No se pudo subir."); }
              setBusy(false);
              e.target.value = "";
            }} />
          <button type="button" className="pk-btn small" disabled={busy} style={{ opacity: busy ? 0.6 : 1 }} onClick={() => fileRef.current?.click()}>
            {busy ? "Subiendo…" : form.photo ? "Cambiar foto" : "Subir foto"}
          </button>
        </div>
        <p className="pk-hint">Ideal: foto recortada (PNG sin fondo), de la cintura hacia arriba. Es la que ven tus clientes al reservar y en su tarjeta.</p>
        <label>Nombre<input value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label>Especialidad<input value={form.specialty} maxLength={60} onChange={(e) => setForm({ ...form, specialty: e.target.value })} placeholder="Ej: Uñas acrílicas y nail art" /></label>
        <label>Mi WhatsApp <span className="pk-muted">(opcional)</span><input name="phone" type="tel" inputMode="tel" value={form.phone} maxLength={30} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+56 9 1234 5678" /></label>
        <p className="pk-hint">Las confirmaciones salen de tu propio WhatsApp: al tocar «Confirmar por WhatsApp» se abre el chat del cliente con el mensaje listo.</p>
        <label>Sobre mí<textarea className="pk-textarea" rows={3} value={form.bio} maxLength={280} onChange={(e) => setForm({ ...form, bio: e.target.value })} placeholder="Ej: 8 años de experiencia, especialista en uñas acrílicas y diseños." /></label>
        {error && <p className="pk-error">{error}</p>}
        <button type="button" className="pk-btn wide" disabled={busy} onClick={() => { const phone = form.phone.trim() ? toChileMobile(form.phone) : ""; if (phone === null) { setError("Revisa tu WhatsApp: debe ser un celular chileno (ej: +56 9 1234 5678)."); return; } setError(""); setForm((f) => ({ ...f, phone })); act({ action: "saveProfile", name: form.name, specialty: form.specialty, bio: form.bio, phone, photoId: form.photoId }, "Perfil guardado").catch((e) => setError(e instanceof Error ? e.message : "No se pudo guardar.")); }}>Guardar perfil</button>
      </div>
      <h3 className="pk-sub">Cambiar mi contraseña</h3>
      <div className="pk-card">
        <label>Nueva contraseña<input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="mínimo 6 caracteres" /></label>
        <button type="button" className="pk-btn" disabled={password.length < 6} onClick={() => { act({ action: "setPassword", password }, "Contraseña cambiada").catch((e) => say(e instanceof Error ? e.message : "Algo falló.")); setPassword(""); }}>Guardar</button>
      </div>
      <p className="pk-hint">Tu página de reservas: <a href={`/${data.shopSlug}`} target="_blank" rel="noopener noreferrer">/{data.shopSlug}</a></p>
    </section>
  );
}
