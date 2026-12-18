"use client";

import "../app/mafia.css";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type TouchEvent } from "react";
import Link from "next/link";
import { ArrowRight, Check, Download, Store } from "lucide-react";
import { FloatingWhatsApp, WhatsAppIcon, whatsappLink } from "./whatsapp";
import { cardPath, cardUrl, openLink, preloadCard, shareCard } from "@/lib/share-card";
import type { PublicBarber, PublicService, PublicSettings } from "@/lib/types";
import { LegalLinks, LegalNotice } from "@/components/legal";
import { StampCard, WalletBadge, type StampInfo } from "./stamps";
import { depositFor, HOLD_MINUTES } from "@/lib/deposit-rules";
import { clipById, clipSrc } from "@/lib/clips";
import { FitText } from "./fit-text";
import { ShopBadge } from "./shop-badge";

type Step = "barber" | "service" | "date" | "review" | "done";
type Slot = { time: string; available: boolean };
type Confirmation = { id: number; code: string; rsvpToken?: string; barber: string; service: string; price: number; duration: number; date: string; time: string; payUrl?: string; deposit?: number; stamps?: StampInfo; wallet?: boolean };
type Props = { settings: PublicSettings; services: PublicService[]; barbers: PublicBarber[]; today: string; closedDays: string[]; preset: { barberId: number; serviceId: number; phone?: string; name?: string } };

const STEP_NUMBER: Record<Step, number> = { barber: 1, service: 2, date: 3, review: 4, done: 4 };
const WEEKDAYS = ["DOM", "LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB"];
const DAY_WORDS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

const addDays = (date: string, days: number) => { const v = new Date(`${date}T12:00:00Z`); v.setUTCDate(v.getUTCDate() + days); return v.toISOString().slice(0, 10); };
const formatPrice = (value: number) => `$${Math.round(value).toLocaleString("es-CL")}`;
const dateParts = (date: string) => { const v = new Date(`${date}T12:00:00Z`); return { weekday: v.getUTCDay(), day: v.getUTCDate(), month: v.getUTCMonth() }; };
const longDate = (date: string) => { const { weekday, day, month } = dateParts(date); return `${DAY_WORDS[weekday]} ${day} de ${MONTHS[month]}`; };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const duration = (minutes: number) => { const h = Math.floor(minutes / 60); const r = minutes % 60; return h ? `${h} h${r ? ` ${r} min` : ""}` : `${r} min`; };
const clock12 = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return { clock: `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")}`, half: h < 12 ? "A. M." : "P. M.", short: h < 12 ? "a. m." : "p. m." };
};
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";
const upper = (text: string) => text.toLocaleUpperCase("es-CL");

function Display({ as: Tag = "h1", children, className = "" }: { as?: "h1" | "h2" | "p"; children: React.ReactNode; className?: string }) {
  return <Tag className={`mf-display ${className}`}>{children}</Tag>;
}

function Progress({ step }: { step: Step }) {
  const current = STEP_NUMBER[step];
  return (
    <div className="mf-progress" aria-label={`Paso ${current} de 4`}>
      <b>PASO {current}/4</b>
      <div aria-hidden="true">{[1, 2, 3, 4].map((i) => <i key={i} className={i <= current ? "on" : ""} />)}</div>
    </div>
  );
}

function BarberPhoto({ barber, className = "" }: { barber: PublicBarber; className?: string }) {
  if (!barber.photo) return <div className={`mf-photo-empty ${className}`} aria-hidden="true">{upper(barber.name).slice(0, 1)}</div>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={className} src={barber.photo} alt={`Profesional ${barber.name}`} width={600} height={900} />;
}

function Chip({ barber, label, onChange }: { barber: PublicBarber; label: string; onChange: () => void }) {
  return (
    <div className="mf-chip">
      <div className="mf-chip-photo"><BarberPhoto barber={barber} /></div>
      <div className="mf-chip-text"><small>{label}</small><FitText as="strong" lines={1} min={15}>{upper(firstName(barber.name))}</FitText></div>
      <button type="button" onClick={onChange}>Cambiar</button>
    </div>
  );
}

/** prefers-reduced-motion: reduce → show the clip's poster instead of the moving video. */
function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!media) return;
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  return reduced;
}

/** The selected service's reference clip (muted loop) — loads and plays only while its card is open. */
function ServiceClip({ clip, selected, reduced }: { clip: string; selected: boolean; reduced: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const src = clipSrc(clip);
  useEffect(() => {
    const video = ref.current;
    if (!video || failed || reduced) return;
    if (selected) {
      video.muted = true;
      if (video.preload !== "auto") { video.preload = "auto"; video.load(); }
      const playing = video.play();
      if (playing) playing.catch(() => undefined); // autoplay refused (data saver): the poster stays
    } else video.pause();
  }, [selected, failed, reduced]);
  // eslint-disable-next-line @next/next/no-img-element
  if (failed || reduced) return <img src={src.poster} alt="" width={900} height={500} />;
  return (
    <video ref={ref} className="mf-service-clip" poster={src.poster} muted loop playsInline autoPlay={selected} preload="none" width={900} height={500}
      aria-hidden="true" disablePictureInPicture disableRemotePlayback onError={() => setFailed(true)}>
      <source src={src.webm} type="video/webm" onError={() => undefined} />
      <source src={src.mp4} type="video/mp4" onError={() => setFailed(true)} />
    </video>
  );
}

function CtaButton({ children, disabled, onClick, busy, done }: { children: React.ReactNode; disabled?: boolean; onClick?: () => void; busy?: boolean; done?: boolean }) {
  return (
    <button type="button" className={`mf-cta ${busy ? "is-busy" : ""} ${done ? "is-done" : ""}`} disabled={disabled} onClick={onClick}>
      <span>{children}</span>
      {!done && <ArrowRight size={26} strokeWidth={2.2} aria-hidden="true" />}
    </button>
  );
}

export default function Booking({ settings, services, barbers, today, closedDays, preset }: Props) {
  const shopName = settings.shopName;
  const reducedMotion = useReducedMotion();
  const presetIndex = Math.max(0, barbers.findIndex((b) => b.id === preset.barberId));
  const [step, setStep] = useState<Step>("barber");
  const [index, setIndex] = useState(presetIndex);
  const [direction, setDirection] = useState<1 | -1>(1);
  // Each professional offers her own approved services (her price and duration) or, when she has none, the salon's.
  const servicesOf = useCallback((b: PublicBarber | undefined) => (b?.services?.length ? b.services : services), [services]);
  const matchService = (list: PublicService[], wanted: number | null) => (wanted ? list.find((s) => s.id === wanted) ?? list.find((s) => s.baseId === wanted) ?? null : null);
  const [serviceId, setServiceId] = useState<number | null>(() => matchService(servicesOf(barbers[presetIndex]), preset.serviceId || null)?.id ?? null);
  // The salon service the client came for (?servicio=), to keep it when she switches professional.
  const wantedBase = useRef<number | null>(preset.serviceId || null);
  const [shareNote, setShareNote] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [closed, setClosed] = useState(false);
  const [slotError, setSlotError] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState<"idle" | "sending" | "ok">("idle");
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [flash, setFlash] = useState(false);
  const [splash, setSplash] = useState(true);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const daysRef = useRef<HTMLDivElement>(null);

  const barber = barbers[index] ?? barbers[0];
  const offered = servicesOf(barber);
  const ownList = Boolean(barber?.services?.length);
  const service = offered.find((s) => s.id === serviceId) ?? null;
  const brandWords = shopName.trim().split(/\s+/);
  const ghostWord = upper(brandWords[brandWords.length - 1] ?? "");
  const helpLink = whatsappLink(settings.whatsapp, `Hola ${shopName}, necesito ayuda para agendar una cita.`);

  useEffect(() => {
    const timer = window.setTimeout(() => setSplash(false), window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1300);
    return () => window.clearTimeout(timer);
  }, []);

  // Remember the client's details on this phone for next time.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("bm_client") || "null");
      if (saved) { setName(saved.name || ""); setPhone(saved.phone || ""); setEmail(saved.email || ""); }
    } catch { /* nothing saved */ }
    // Opened from the WhatsApp bot: the booking goes to that WhatsApp number (and its profile name).
    if (preset.phone && /^\+?\d{8,15}$/.test(preset.phone.replace(/[\s-]/g, ""))) {
      setPhone(preset.phone.replace(/[\s-]/g, ""));
      if (preset.name) setName(preset.name);
    }
  }, [preset.phone, preset.name]);

  const go = useCallback((next: Step) => {
    setError("");
    setStep(next);
    window.scrollTo({ top: 0 });
    if (next !== "done") window.history.pushState({ mfStep: next }, "");
  }, []);
  useEffect(() => {
    window.history.replaceState({ mfStep: "barber" }, "");
    const onPop = (event: PopStateEvent) => {
      const target = (event.state?.mfStep as Step | undefined) ?? "barber";
      setStep((current) => (current === "done" ? current : target));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const days = useMemo(() => Array.from({ length: Math.min(settings.bookingDays + 1, 60) }, (_, i) => addDays(today, i)), [today, settings.bookingDays]);
  const workDays = barber?.workDays;
  const dayClosed = useCallback((day: string) => closedDays.includes(day) || !workDays?.[dateParts(day).weekday], [closedDays, workDays]);
  const firstOpen = useMemo(() => days.find((d) => !dayClosed(d)) ?? today, [days, dayClosed, today]);
  const currentDate = date && !dayClosed(date) ? date : firstOpen;

  useEffect(() => {
    if (step !== "date" || !barber || !service) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ shop: settings.slug, date: currentDate, barber: String(barber.id), service: String(service.id) });
    fetch(`/api/availability?${params}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "No pudimos consultar los horarios.");
        setSlots(data.slots);
        setClosed(Boolean(data.closed));
        setTime((current) => (data.slots.some((s: Slot) => s.time === current && s.available) ? current : ""));
      })
      .catch((err: Error) => { if (err.name !== "AbortError") setSlotError(err.message || "No pudimos consultar los horarios."); });
    return () => controller.abort();
  }, [step, currentDate, barber, service, settings.slug]);

  const openLine = useMemo(() => {
    const order = [1, 2, 3, 4, 5, 6, 0];
    const open = order.filter((d) => workDays?.[d]);
    if (!open.length) return "";
    if (open.length === 7) return "Abrimos todos los días";
    const words = open.map((d) => DAY_WORDS[d]);
    const contiguous = open.every((d, i) => i === 0 || order.indexOf(d) === order.indexOf(open[i - 1]) + 1);
    return contiguous && open.length > 2 ? `Abrimos de ${words[0]} a ${words[words.length - 1]}` : `Abrimos ${words.join(", ")}`;
  }, [workDays]);

  function pickBarber(next: number) {
    if (next === index || next < 0 || next >= barbers.length) return;
    setDirection(next > index ? 1 : -1);
    setIndex(next);
    // Another professional, maybe other services: keep the choice only when she offers it too.
    const list = servicesOf(barbers[next]);
    if (serviceId !== null && !list.some((s) => s.id === serviceId)) setServiceId(matchService(list, wantedBase.current)?.id ?? null);
    setTime("");
    setSlots(null);
  }
  function onTouchStart(event: TouchEvent) { touch.current = { x: event.touches[0].clientX, y: event.touches[0].clientY }; }
  function onTouchEnd(event: TouchEvent) {
    const start = touch.current;
    touch.current = null;
    if (!start) return;
    const dx = event.changedTouches[0].clientX - start.x;
    const dy = event.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) pickBarber(index + (dx < 0 ? 1 : -1));
  }
  function pickDay(day: string) {
    if (day === currentDate) return;
    setDate(day);
    setTime("");
    setSlots(null);
    setSlotError("");
  }
  useEffect(() => {
    if (step !== "date") return;
    daysRef.current?.querySelector<HTMLElement>(".mf-day.selected")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [step, currentDate]);

  const phoneDigits = phone.replace(/\D/g, "");
  const nameOk = name.trim().split(/\s+/).filter((w) => w.length >= 2).length >= 2;
  const detailsOk = nameOk && phoneDigits.length >= 8 && phoneDigits.length <= 15 && (!email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));

  async function confirm() {
    if (!barber || !service || !time) return;
    if (!detailsOk) {
      setError(!nameOk ? "Escribe tu nombre y apellido." : phoneDigits.length < 8 ? "Escribe tu número de WhatsApp." : "Revisa tu correo.");
      return;
    }
    setSending("sending");
    setError("");
    try {
      const response = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shop: settings.slug, serviceId: service.id, barberId: barber.id, date: currentDate, time, name, phone, email }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) {
          setSlots(null);
          setTime("");
          setSending("idle");
          setError(data.error || "Esa hora se acaba de ocupar. Elige otra.");
          go("date");
          return;
        }
        throw new Error(data.error || "No pudimos guardar tu reserva.");
      }
      try { localStorage.setItem("bm_client", JSON.stringify({ name: name.trim(), phone: phone.trim(), email: email.trim() })); } catch { /* private mode */ }
      // Abono: the slot is held 15 minutes while the client pays in Mercado Pago (the shop's own account).
      if ((data as Confirmation).payUrl) { setSending("ok"); window.location.href = (data as Confirmation).payUrl!; return; }
      setConfirmation(data as Confirmation);
      if ((data as Confirmation).code) void preloadCard((data as Confirmation).code);
      setSending("ok");
      window.setTimeout(() => { setFlash(true); window.scrollTo({ top: 0 }); }, 650);
      window.setTimeout(() => setStep("done"), 1500);
      window.setTimeout(() => setFlash(false), 2300);
    } catch (err) {
      setSending("idle");
      setError(err instanceof Error ? err.message : "Ocurrió un error. Inténtalo nuevamente.");
    }
  }

  if (!barber || (services.length === 0 && !barbers.some((b) => b.services?.length))) {
    return (
      <main className="mf" style={settings.look.vars as CSSProperties}>
        <Header shopName={shopName} look={settings.look} home={`/${settings.slug}`} step="barber" onHome={() => undefined} onBookings={() => undefined} />
        <section className="mf-empty"><Display>{shopName}</Display><p>Aún no hay horas disponibles para reservar en línea.</p>{helpLink && <a className="mf-help" href={helpLink} target="_blank" rel="noopener noreferrer"><WhatsAppIcon size={18} /> <i /> Escríbenos por WhatsApp</a>}</section>
      </main>
    );
  }

  const chosen = clock12(time || "10:00");
  const depositNow = service ? depositFor(settings.deposit, service.price) : 0;
  const reference = confirmation ? String(confirmation.id).padStart(4, "0") : "";
  const waText = confirmation
    ? [
        `Hola ${shopName}! Agendé una cita 💅`,
        `Nombre: ${name.trim()}`,
        `Profesional: ${confirmation.barber}`,
        `Servicio: ${confirmation.service} (${duration(confirmation.duration)})`,
        `Día: ${capital(longDate(confirmation.date))}`,
        `Hora: ${confirmation.time}`,
        `Precio: ${formatPrice(confirmation.price)}`,
        `Reserva Nº ${reference}`,
      ].join("\n")
    : "";
  async function sendBooking() {
    if (!confirmation) return;
    setShareNote("");
    const result = confirmation.code ? await shareCard(confirmation.code, waText) : "fallback";
    if (result === "retry") setShareNote("La imagen ya está lista: toca de nuevo para enviarla.");
    if (result !== "fallback") return;
    const href = whatsappLink(settings.whatsapp, confirmation.code ? `${waText}\nMi cita: ${cardUrl(confirmation.code)}` : waText);
    if (href) openLink(href);
    else setShareNote("Guarda la imagen y envíala por WhatsApp al salón.");
  }

  return (
    <main className={`mf step-${step}`} style={settings.look.vars as CSSProperties}>
      {splash && (
        <div className="mf-splash" aria-hidden="true">
          <div>
            <strong>{upper(brandWords.slice(0, -1).join(" ") || shopName)}</strong>
            {brandWords.length > 1 && <em>{ghostWord}</em>}
            <i />
            <small>SALÓN · {upper(settings.city || "")}</small>
          </div>
        </div>
      )}
      <Header shopName={shopName} look={settings.look} home={`/${settings.slug}`} step={step} onHome={() => go("barber")} onBookings={() => go(serviceId ? "date" : "service")} />

      {step === "barber" && (
        <section className="mf-barber" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} aria-label="Elige tu profesional">
          <div className="mf-stage">
            <div className="mf-glow" aria-hidden="true" />
            <div className="mf-ghost" aria-hidden="true">{ghostWord}</div>
            <div className="mf-name" key={`n-${barber.id}`} style={{ "--dir": direction } as CSSProperties}>
              <FitText className="mf-name-big" vertical min={28} hidden within=".mf-stage">{upper(firstName(barber.name))}</FitText>
              {barber.name.trim() !== firstName(barber.name) && <span className="mf-fullname">{barber.name.trim()}</span>}
              <span className="mf-role">{barber.specialty || "Profesional"}</span>
              <i aria-hidden="true" />
            </div>
            <div className="mf-hero-photo" key={`p-${barber.id}`} style={{ "--dir": direction } as CSSProperties}>
              <BarberPhoto barber={barber} />
            </div>
            <p className="mf-sr">Profesional {index + 1} de {barbers.length}: {barber.name}{barber.specialty ? `, ${barber.specialty}` : ""}</p>
          </div>
          <div className="mf-barber-bottom">
            <Display as="h1" className="mf-title-barber">ELIGE TU PROFESIONAL</Display>
            <div className="mf-numbers" role="tablist" aria-label="Profesionales">
              {barbers.map((item, i) => (
                <button key={item.id} type="button" role="tab" aria-selected={i === index} aria-label={`${i + 1}: ${item.name}`} className={i === index ? "active" : ""} onClick={() => pickBarber(i)}>{i + 1}</button>
              ))}
            </div>
            <CtaButton onClick={() => go("service")}>Agendar cita</CtaButton>
            {helpLink && <a className="mf-help" href={helpLink} target="_blank" rel="noopener noreferrer"><WhatsAppIcon size={18} /> <i aria-hidden="true" /> Ayuda por WhatsApp</a>}
          </div>
        </section>
      )}

      {step === "service" && (
        <section className="mf-step mf-anim" aria-label="Elige tu servicio">
          <Progress step={step} />
          <Chip barber={barber} label="Tu profesional" onChange={() => go("barber")} />
          <Display as="h1">ELIGE TU SERVICIO</Display>
          {ownList && <p className="mf-own-note">Servicios, precios y duración de {firstName(barber.name)}</p>}
          <div className="mf-services" role="radiogroup" aria-label={ownList ? `Servicios de ${barber.name}` : "Servicios"}>
            {offered.length === 0 && <p className="mf-msg">Esta profesional aún no tiene servicios para reservar en línea.</p>}
            {offered.map((item, i) => {
              const selected = item.id === serviceId;
              const clipInfo = clipById(item.clip);
              return (
                <div key={item.id} className={`mf-service ${selected ? "selected" : ""}`} style={{ "--i": i } as CSSProperties}>
                  <button type="button" role="radio" aria-checked={selected} onClick={() => { setServiceId(item.id); wantedBase.current = item.id > 0 ? item.id : item.baseId ?? null; setTime(""); setSlots(null); }}>
                    <span className="mf-radio" aria-hidden="true" />
                    <span className="mf-service-text"><strong>{upper(item.name)}</strong>{item.description && <small>{item.description}</small>}</span>
                    <span className="mf-service-price"><strong>{formatPrice(item.price)}</strong><small>{duration(item.duration)}</small></span>
                  </button>
                  {(clipInfo || item.photo) && (
                    <div className={`mf-service-photo ${clipInfo ? "has-clip" : ""}`} aria-hidden={!selected}>
                      <div>
                        {clipInfo
                          ? <ServiceClip clip={clipInfo.id} selected={selected} reduced={reducedMotion} />
                          : /* eslint-disable-next-line @next/next/no-img-element */ <img src={item.photo} alt="" width={900} height={500} />}
                        {(item.caption || clipInfo) && <span><i />{upper(item.caption || clipInfo?.label || "")}</span>}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="mf-bottom">
            <CtaButton disabled={!service} onClick={() => go("date")}>{service ? <>Continuar · {formatPrice(service.price)}</> : "Continuar"}</CtaButton>
          </div>
        </section>
      )}

      {step === "date" && service && (
        <section className="mf-step mf-anim" aria-label="¿Cuándo vienes?">
          <Progress step={step} />
          <Chip barber={barber} label={`${service.name} · ${duration(service.duration)}`} onChange={() => go("barber")} />
          <Display as="h1">¿CUÁNDO VIENES?</Display>
          <div className="mf-month"><b>{upper(MONTHS[dateParts(currentDate).month])}</b><span>{openLine}</span></div>
          <div className="mf-days" ref={daysRef} role="listbox" aria-label="Día">
            {days.map((day) => {
              const parts = dateParts(day);
              return (
                <button key={day} type="button" role="option" aria-selected={day === currentDate} disabled={dayClosed(day)} className={`mf-day ${day === currentDate ? "selected" : ""}`} onClick={() => pickDay(day)} aria-label={capital(longDate(day))}>
                  <small>{day === today ? "HOY" : WEEKDAYS[parts.weekday]}</small>
                  <strong>{parts.day}</strong>
                </button>
              );
            })}
          </div>
          <div className="mf-slots" aria-live="polite">
            {slotError ? <p className="mf-msg">{slotError}</p> : slots === null ? (
              <div className="mf-skeleton" role="status" aria-label="Buscando horas libres">{Array.from({ length: 6 }, (_, i) => <span key={i} />)}</div>
            ) : closed || dayClosed(currentDate) ? <p className="mf-msg">Ese día no atendemos. Elige otro día.</p> : !slots.some((s) => s.available) ? <p className="mf-msg">No quedan horas libres este día. Prueba con otro.</p> : (
              ([["MAÑANA", 0, 12], ["TARDE", 12, 19], ["NOCHE", 19, 24]] as const).map(([label, from, to]) => {
                const group = slots.filter((s) => Number(s.time.slice(0, 2)) >= from && Number(s.time.slice(0, 2)) < to);
                if (!group.some((s) => s.available)) return null;
                return (
                  <div className="mf-slot-group" key={label}>
                    <b><i aria-hidden="true" />{label}</b>
                    <div>
                      {group.map((slot, i) => (
                        <button key={slot.time} type="button" disabled={!slot.available} className={time === slot.time ? "selected" : ""} style={{ "--i": i } as CSSProperties} aria-pressed={time === slot.time} aria-label={slot.available ? `${clock12(slot.time).clock} ${clock12(slot.time).short}` : `${clock12(slot.time).clock} ocupada`} onClick={() => setTime(slot.time)}>
                          {clock12(slot.time).clock}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
          {error && <p className="mf-error" role="alert">{error}</p>}
          <div className="mf-bottom">
            {time && <p className="mf-pick">{longDate(currentDate)} · {clock12(time).clock} {clock12(time).short}</p>}
            <CtaButton disabled={!time} onClick={() => go("review")}>Continuar</CtaButton>
          </div>
        </section>
      )}

      {step === "review" && service && (
        <section className="mf-step mf-anim" aria-label="Revisa tu cita">
          <Progress step={step} />
          <Display as="h1">REVISA TU CITA</Display>
          <div className="mf-ticket">
            <div className="mf-ticket-top">
              <div className="mf-ticket-who"><small>Tu profesional</small><strong>{upper(firstName(barber.name))}</strong></div>
              <div className="mf-ticket-photo"><BarberPhoto barber={barber} /></div>
              <p className="mf-ticket-time"><span>{chosen.clock}</span><em>{chosen.half}</em></p>
            </div>
            <dl className="mf-rows">
              <div><dt>Día</dt><dd>{capital(longDate(currentDate))}</dd></div>
              <div><dt>Servicio</dt><dd>{service.name} · {duration(service.duration)}</dd></div>
              <div><dt>Precio</dt><dd>{formatPrice(service.price)}</dd></div>
              {depositNow > 0 && <div className="mf-row-deposit"><dt>Abono ahora</dt><dd>{formatPrice(depositNow)} <small>con Mercado Pago</small></dd></div>}
              <div><dt>A nombre de</dt><dd>{name.trim() || "—"}</dd></div>
            </dl>
          </div>
          <div className="mf-form">
            <label><span>Nombre y apellido</span><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={100} placeholder="Ej: Andrés Pérez (nombre y apellido)" /></label>
            <label><span>Tu WhatsApp</span><input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" autoComplete="tel" maxLength={30} placeholder="+56 9 1234 5678" /></label>
            <label><span>Correo <em>(opcional)</em></span><input value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="email" maxLength={160} placeholder="tu@correo.cl" /></label>
          </div>
          {error && <p className="mf-error" role="alert">{error}</p>}
          <div className="mf-bottom">
            <p className="mf-hint">{depositNow > 0 ? `Para confirmar pagas un abono de ${formatPrice(depositNow)} con Mercado Pago (se descuenta del total). Tu hora queda apartada ${HOLD_MINUTES} minutos mientras pagas.` : "Si necesitas moverla, escríbenos por WhatsApp."}</p>
            <LegalNotice action="Al confirmar" className="mf-legal-notice" />
            <CtaButton disabled={sending !== "idle"} busy={sending === "sending"} done={sending === "ok"} onClick={() => void confirm()}>
              {depositNow > 0 ? (sending === "idle" ? `Pagar abono ${formatPrice(depositNow)}` : "Abriendo Mercado Pago") : sending === "ok" ? <><Check size={22} strokeWidth={3} aria-hidden="true" /> ¡Confirmada!</> : sending === "sending" ? "Confirmando" : "Confirmar cita"}
            </CtaButton>
          </div>
        </section>
      )}

      {step === "done" && confirmation && (
        <section className="mf-step mf-done" aria-label="Cita agendada">
          <div className="mf-check-circle" aria-hidden="true"><Check size={40} strokeWidth={3.2} /></div>
          <Display as="h1">¡LISTO,<br />{upper(firstName(name))}!</Display>
          <p className="mf-done-sub">Tu cita quedó agendada. Guarda la imagen o envíanosla por WhatsApp.</p>
          {confirmation.code ? (
            <div className="mf-card-img">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={cardPath(confirmation.code)} width={1080} height={1350} alt={`Cita agendada: ${clock12(confirmation.time).clock} ${clock12(confirmation.time).half}, ${longDate(confirmation.date)}, ${confirmation.service} con ${firstName(confirmation.barber)}`} />
            </div>
          ) : (
            <div className="mf-summary">
              <div className="mf-summary-photo"><BarberPhoto barber={barber} /></div>
              <div>
                <strong>{clock12(confirmation.time).clock} {clock12(confirmation.time).half}</strong>
                <span>{capital(longDate(confirmation.date))}</span>
                <span><b>{confirmation.service}</b> con {firstName(confirmation.barber)} · {formatPrice(confirmation.price)}</span>
              </div>
            </div>
          )}
          <p className="mf-ref">Reserva Nº {reference}</p>
          <StampCard stamps={confirmation.stamps ?? null} />
          {confirmation.wallet && confirmation.rsvpToken && <WalletBadge href={`/api/wallet/save?t=${confirmation.rsvpToken}`} />}
          {confirmation.rsvpToken && <Link className="mf-help mf-mycita" href={`/cita/${confirmation.rsvpToken}`}>Ver mi cita · confirmar o cancelar</Link>}
          <div className="mf-done-foot">
            <button type="button" className="mf-cta mf-cta-wa" onClick={() => void sendBooking()}>
              <span><WhatsAppIcon size={22} /> Enviar mi cita por WhatsApp</span>
              <ArrowRight size={24} strokeWidth={2.2} aria-hidden="true" />
            </button>
            {shareNote && <p className="mf-share-note" role="status">{shareNote}</p>}
            {confirmation.code && (
              <a className="mf-help mf-save" href={cardPath(confirmation.code)} download={`cita-${shopName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`}>
                <Download size={18} aria-hidden="true" /> Guardar imagen
              </a>
            )}
            <p className="mf-done-address">{[settings.address, settings.city].filter(Boolean).join(" · ")}</p>
            <Link className="mf-help" href={`/${settings.slug}`}>Volver al inicio</Link>
            <LegalLinks className="mf-legal" />
          </div>
        </section>
      )}

      {flash && <div className="mf-flash" role="status"><Display as="p">¡CITA<br />AGENDADA!</Display></div>}
      {(step === "service" || step === "date" || step === "review") && <FloatingWhatsApp phone={settings.whatsapp} message={`Hola ${shopName}, tengo una consulta.`} className={`small ${step === "service" ? "raised" : step === "date" && !time ? "raised" : "mid"}`} />}
    </main>
  );
}

function Header({ shopName, look, home: homeHref, step, onHome, onBookings }: { shopName: string; look: PublicSettings["look"]; home: string; step: Step; onHome: () => void; onBookings: () => void }) {
  const home = step === "barber";
  return (
    <header className="mf-header">
      <Link href={homeHref} className="mf-brand" aria-label={`${shopName}, ir al inicio`}><ShopBadge logo={look.logo} initials={look.initials} name={shopName} /><FitText className="mf-brand-name" lines={2} min={14} stack=".mf-header">{shopName}</FitText></Link>
      <nav aria-label="Reserva">
        <button type="button" className={home ? "active" : ""} aria-current={home ? "page" : undefined} onClick={onHome}>Inicio</button>
        <button type="button" className={!home ? "active" : ""} aria-current={!home ? "page" : undefined} onClick={onBookings} disabled={step === "done"}>Reservas</button>
        <Link href={homeHref} className="mf-icon" aria-label="Página del salón"><Store size={19} /></Link>
      </nav>
    </header>
  );
}
