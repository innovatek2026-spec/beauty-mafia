import Link from "next/link";
import { ArrowRight, BellRing, CalendarCheck, CalendarDays, Check, ChevronDown, Clock, Columns3, LayoutDashboard, Link2, Palette, PlayCircle, Smartphone, Wallet } from "lucide-react";
import "./saas.css";
import { LegalLinks } from "@/components/legal";
import { WhatsAppIcon } from "@/components/whatsapp";
import { q } from "@/lib/db";
import { PLATFORM, platformWaLink } from "@/lib/platform";
import { PLANS, PRICES, TIER_LABEL, TRIAL_DAYS, formatCLP, planSavings, type PlanTier } from "@/lib/plans";
import { DEMO_SHOP_ID, DEMO_SLUG } from "@/lib/schema";
import { BUSINESSES, type BusinessType } from "@/lib/business";
import { imageUrl } from "@/lib/data";

/** A clip poster (public/clips) that shows each kind of business on the landing. */
const BIZ_POSTER: Record<BusinessType, string> = { salon: "maquillaje", nails: "manicura", beauty: "lifting-pestanas", estetica: "facial", brows: "cejas", lash_brow: "extension-pestanas" };

export const dynamic = "force-dynamic";

/** Up to three photos of the demo shop's barbers, for the hero. */
async function demoFaces() {
  try {
    const rows = await q<{ photo_id: number }>("select photo_id from bm_barbers where shop_id = $1 and active and not deleted and photo_id is not null order by sort, id limit 3", [DEMO_SHOP_ID]);
    return rows.map((r) => imageUrl(r.photo_id));
  } catch {
    return [];
  }
}

const FEATURES = [
  { icon: CalendarCheck, title: "Reservas 24/7 en 4 pasos", text: "Tus clientes eligen profesional, servicio, día y hora desde el celular. Sin choques de horario: el sistema no permite dos citas a la vez." },
  { icon: CalendarDays, title: "Cada profesional con su propia agenda", text: "Vista por día y por semana con las horas al costado y cada cliente de un color. La dueña ve las agendas de todas sus profesionales en columnas." },
  { icon: Smartphone, title: "App para cada profesional", text: "Cada profesional entra a su app Android: ve su agenda, confirma citas, cambia su foto, su horario, sus días libres y sus descansos." },
  { icon: WhatsAppIcon, title: "Confirma por WhatsApp con un toque", text: "Confirma por WhatsApp con un toque desde la app de la profesional: se abre el chat del cliente con «Listo… ✅ Confirmado», cómo llegar y la tarjeta de su cita, listo para enviar desde su propio WhatsApp." },
  { icon: LayoutDashboard, title: "Panel de la dueña", text: "Profesionales, servicios con foto, precios, horarios, cierres y todas las reservas de tu local en un solo lugar." },
  { icon: Link2, title: "Tu propia página", text: "Una página con tu nombre (tu-salon) lista para compartir en Instagram, WhatsApp y Google." },
  { icon: BellRing, title: "Avisos de reservas nuevas", text: "La profesional recibe un aviso con sonido en su teléfono cada vez que alguien reserva con ella." },
];

const AGENDA_POINTS = [
  { icon: CalendarDays, title: "Vista por día y por semana", text: "Cambia entre el día y la semana con un toque y salta a cualquier fecha." },
  { icon: Clock, title: "Las horas al costado", text: "Cada cita ocupa su espacio según lo que dura: ves de un vistazo tus horas libres." },
  { icon: Palette, title: "Cada cliente de un color", text: "Distingues a cada cliente al tiro, y sabes cuáles están pendientes y cuáles confirmadas." },
  { icon: WhatsAppIcon, title: "Confirma por WhatsApp con un toque", text: "Tocas la cita y se abre el chat del cliente con la confirmación lista para enviar." },
  { icon: BellRing, title: "Aviso con sonido", text: "Cada reserva nueva suena en el teléfono de la profesional (app Android)." },
  { icon: Columns3, title: "La dueña ve todo en columnas", text: "En tu panel, la agenda de todas tus profesionales lado a lado, una columna por profesional." },
];

/** Answers based on how the app and the terms actually work (see /terminos-y-condiciones). */
const FAQ: { q: string; a: string }[] = [
  { q: "¿Necesito saber de computación?", a: "No. Si usas WhatsApp, puedes usarlo. Creas tu salón con nombre, correo y contraseña, agregas a tus profesionales y servicios desde el celular, y compartes tu enlace. Todo está en español y pensado para el teléfono." },
  { q: "¿Mis clientes tienen que descargar algo?", a: "No. Reservan desde el enlace de tu salón (por ejemplo, en tu Instagram o tu WhatsApp), en el navegador del celular, en 4 pasos y sin crear cuenta. Solo tus profesionales usan la app Android, y también pueden entrar desde el navegador." },
  { q: "¿Puedo cancelar cuando quiera?", a: "Sí. Cancelas desde tu panel (Plan y pago › Cancelar suscripción), sin multas. No se hacen más cobros y tu salón sigue activo hasta el fin del período que ya pagaste." },
  { q: "¿Cómo pago?", a: "Con tarjeta por Mercado Pago Suscripciones. Hay dos planes, Individual (1 profesional) y Salón (profesionales ilimitadas), cada uno mensual, semestral o anual. Se cobra al inicio de cada período y se renueva automáticamente hasta que canceles. Nosotros nunca vemos ni guardamos los datos de tu tarjeta. Los precios son finales, con IVA incluido." },
  { q: `¿Qué pasa al terminar la prueba de ${TRIAL_DAYS} días?`, a: `No se cobra nada automáticamente: la prueba no pide tarjeta. Si no eliges un plan, tu salón queda suspendido (tu página deja de recibir reservas), pero tus datos se guardan y se reactiva apenas pagues un plan.` },
  { q: "¿Cuántas profesionales puedo tener?", a: `Con el plan Salón (desde ${formatCLP(PRICES.barberia.mensual)} al mes), las que quieras: profesionales y reservas ilimitadas, y cada profesional con su propia agenda, horario, días libres y acceso a la app. Si trabajas sola, el plan Individual (desde ${formatCLP(PRICES.individual.mensual)} al mes) incluye todo para 1 profesional activa.` },
  { q: "¿Cómo llegan las confirmaciones a mis clientes?", a: "Desde el WhatsApp de cada profesional. En su app toca «Confirmar por WhatsApp» y se abre el chat del cliente con el mensaje listo: día y hora, servicio, cómo llegar y la tarjeta de su cita. También puede enviar el recordatorio del día anterior con un toque. La plataforma no envía mensajes por su cuenta." },
  { q: "¿Mis datos están seguros?", a: "Sí. Cada salón está separado de los demás y solo su dueña y sus profesionales ven sus reservas. Las contraseñas se guardan cifradas, el acceso se bloquea tras varios intentos fallidos, la conexión es siempre segura (https) y los pagos los procesa Mercado Pago. Tus datos son tuyos: puedes pedir que los borremos cuando quieras." },
];

export default async function Landing() {
  const faces = await demoFaces();
  const wa = platformWaLink();
  return (
    <main className="sx">
      <header className="sx-header">
        <Link href="/" className="sx-brand"><img src="/icon.png" alt="" width={34} height={34} style={{ borderRadius: 8 }} />{PLATFORM.name}</Link>
        <nav>
          <Link href="/admin" className="sx-link">Ingresar</Link>
          <Link href="/registro" className="sx-pill">Prueba gratis</Link>
        </nav>
      </header>

      <section className="sx-hero">
        <div className="sx-glow" aria-hidden="true" />
        <div className="sx-hero-text">
          <p className="sx-kicker">AGENDA ONLINE PARA SALONES DE BELLEZA</p>
          <h1 className="sx-title"><span>Tu salón,</span><em>siempre agendado</em></h1>
          <p className="sx-lead">Para salones de belleza, nail studios, centros de estética y lash &amp; brow studios. Tus clientas reservan solas 24/7, cada profesional tiene su agenda en su app y confirma por WhatsApp con un toque. Elegante, simple y con la actitud de tu marca.</p>
          <div className="sx-actions">
            <Link href="/registro" className="sx-cta"><span>{`Prueba ${TRIAL_DAYS} días gratis`}</span><ArrowRight size={26} strokeWidth={2.2} aria-hidden="true" /></Link>
            <Link href={`/${DEMO_SLUG}`} className="sx-ghost sx-demo"><PlayCircle size={20} aria-hidden="true" /> Ver demo en vivo</Link>
          </div>
          <p className="sx-demo-note">La demo es un salón de verdad: prueba reservar como lo haría tu clienta. <a href="#agenda">Y mira la agenda de la profesional ↓</a></p>
          <ul className="sx-bullets">
            <li><Check size={16} aria-hidden="true" /> Cada profesional con su propia agenda</li>
            <li><Check size={16} aria-hidden="true" /> Confirma por WhatsApp con un toque</li>
            <li><Check size={16} aria-hidden="true" /> Aviso con sonido en cada reserva nueva</li>
          </ul>
          <p className="sx-small">Sin tarjeta para probar · Cancelas cuando quieras</p>
        </div>
        <div className="sx-hero-faces" aria-hidden="true">
          {faces.map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={src} src={src} alt="" className={`sx-face f${i}`} />
          ))}
        </div>
      </section>

      <section className="sx-section" id="negocios">
        <p className="sx-kicker">HECHO PARA TU RUBRO</p>
        <h2 className="sx-h2">Elige tu tipo de negocio</h2>
        <p className="sx-sub">Al crear tu cuenta eliges tu rubro y te dejamos los servicios típicos con precio y duración, listos para editar.</p>
        <div className="sx-biz">
          {BUSINESSES.map((b) => (
            <article key={b.id} className="sx-biz-card">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/clips/${BIZ_POSTER[b.id]}.jpg`} alt="" width={416} height={216} loading="lazy" decoding="async" />
              <div><h3>{b.name}</h3><p>{b.detail}</p></div>
            </article>
          ))}
        </div>
        <Link href={`/${DEMO_SLUG}`} className="sx-ghost sx-demo"><PlayCircle size={20} aria-hidden="true" /> Probar la demo en vivo</Link>
      </section>

      <section className="sx-section">
        <h2 className="sx-h2">TODO LO QUE TU LOCAL NECESITA</h2>
        <div className="sx-grid">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <article key={title} className="sx-card">
              <span className="sx-icon"><Icon size={22} /></span>
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="sx-section sx-agenda" id="agenda">
        <div className="sx-agenda-head">
          <p className="sx-kicker">NUEVO · AGENDA TIPO CALENDARIO</p>
          <h2 className="sx-h2">CADA PROFESIONAL CON SU PROPIA AGENDA</h2>
          <p className="sx-sub">Cada profesional ve solo sus citas en su app, como un calendario de verdad. La dueña las ve todas.</p>
        </div>
        <ul className="sx-feats">
          {AGENDA_POINTS.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <span className="sx-icon"><Icon size={20} /></span>
              <div><strong>{title}</strong><span>{text}</span></div>
            </li>
          ))}
        </ul>
        <div className="sx-phones">
          <figure className="sx-phone back">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <div className="sx-screen"><img src="/landing/agenda-semana.webp" alt="Agenda semanal de una profesional en la app" width={540} height={1018} loading="lazy" decoding="async" /></div>
          </figure>
          <figure className="sx-phone front">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <div className="sx-screen"><img src="/landing/agenda-dia.webp" alt="Agenda del día de una profesional: horas al costado y cada cliente de un color" width={540} height={1108} loading="lazy" decoding="async" /></div>
          </figure>
        </div>
      </section>

      <section className="sx-section">
        <h2 className="sx-h2">LISTA EN 5 MINUTOS</h2>
        <ol className="sx-steps">
          <li><b>1</b><div><strong>Crea tu cuenta</strong><span>Elige tu tipo de negocio, el nombre de tu salón, tu correo y una contraseña.</span></div></li>
          <li><b>2</b><div><strong>Agrega profesionales y servicios</strong><span>Fotos, precios, duración y el horario de cada profesional.</span></div></li>
          <li><b>3</b><div><strong>Comparte tu enlace</strong><span>Tus clientes reservan solos y tu equipo confirma desde su app.</span></div></li>
        </ol>
      </section>

      <section className="sx-section" id="planes">
        <h2 className="sx-h2">PLANES</h2>
        <p className="sx-sub">Individual si trabajas solo, Salón para tu equipo. Ambos incluyen todas las funciones. {`Empiezas con ${TRIAL_DAYS} días gratis y pagas`} con tarjeta por Mercado Pago.</p>
        <p className="sx-iva"><Check size={16} aria-hidden="true" /> Precios finales, IVA incluido</p>
        {(["individual", "barberia"] as PlanTier[]).map((tier) => (
          <div key={tier} className="sx-tier">
            <h3 className="sx-tier-title">{TIER_LABEL[tier]} <small>{tier === "individual" ? "Si trabajas sola · 1 profesional" : "Profesionales ilimitadas · para tu equipo"}</small></h3>
            <div className="sx-plans">
              {PLANS.filter((p) => p.tier === tier).map((plan) => {
                const save = planSavings(plan);
                const best = plan.id === "anual";
                return (
                <article key={plan.id} className={`sx-plan ${best ? "best" : ""}`}>
                  {best && <em className="sx-badge">Más conveniente</em>}
                  <h3>{plan.period}</h3>
                  {save.saved > 0 && <p className="sx-was">{formatCLP(save.full)}</p>}
                  <p className="sx-price">{formatCLP(plan.price)}</p>
                  <p className="sx-every">{plan.every}{plan.months > 1 ? ` · ${formatCLP(Math.round(plan.price / plan.months))} al mes` : ""}</p>
                  {save.saved > 0
                    ? <p className="sx-save">Ahorras {formatCLP(save.saved)} ({save.percent}%) vs. pagar {plan.months} meses del {TIER_LABEL[tier]} Mensual</p>
                    : <p className="sx-save plain">Sin permanencia: cancelas cuando quieras</p>}
                  <ul>
                    <li><Check size={16} /> {plan.maxBarbers ? `${plan.maxBarbers} profesional · reservas ilimitadas` : "Profesionales y reservas ilimitadas"}</li>
                    <li><Check size={16} /> {plan.maxBarbers ? "Tu agenda en la app Android" : "App Android para cada profesional"}</li>
                    <li><Check size={16} /> Caja, comisiones, sellos y abono online</li>
                  </ul>
                  <Link href="/registro" className="sx-cta small"><span>{`Prueba ${TRIAL_DAYS} días gratis`}</span></Link>
                </article>
                );
              })}
            </div>
          </div>
        ))}
        <p className="sx-small center"><Wallet size={14} /> Precios finales en pesos chilenos, IVA incluido. La suscripción se renueva sola; la cancelas desde tu panel.</p>
        <p className="sx-small center"><Link href={`/${DEMO_SLUG}`} className="sx-inline-demo">Ver demo en vivo antes de decidir →</Link></p>
      </section>

      <section className="sx-section sx-faq" id="preguntas">
        <h2 className="sx-h2">PREGUNTAS FRECUENTES</h2>
        <div className="sx-faq-list">
          {FAQ.map((item) => (
            <details key={item.q} className="sx-faq-item">
              <summary><span>{item.q}</span><ChevronDown size={20} aria-hidden="true" /></summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
        {wa && (
          <div className="sx-faq-wa">
            <p>¿Te quedó alguna duda? Escríbenos y te ayudamos a partir.</p>
            <a href={wa} target="_blank" rel="noopener noreferrer" className="sx-wa-btn"><WhatsAppIcon size={20} /> Escríbenos por WhatsApp</a>
          </div>
        )}
      </section>

      <section className="sx-section sx-final">
        <h2 className="sx-h2">¿PARTIMOS?</h2>
        <p className="sx-sub">{`Crea tu salón ahora y prueba todo gratis por ${TRIAL_DAYS} días.`}</p>
        <Link href="/registro" className="sx-cta"><span>{`Prueba ${TRIAL_DAYS} días gratis`}</span><ArrowRight size={26} strokeWidth={2.2} aria-hidden="true" /></Link>
      </section>

      <footer className="sx-footer">
        <span>© {new Date().getFullYear()} {PLATFORM.name} · Hecho en Chile</span>
        <span><Link href="/admin">Dueñas</Link> · <Link href="/profesional">Profesionales</Link> · <a href={`mailto:${PLATFORM.contactEmail}`}>Contacto</a></span>
        <LegalLinks className="sx-legal" />
      </footer>
      {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="sx-wa-float" aria-label="Escríbenos por WhatsApp"><WhatsAppIcon size={30} /></a>}
    </main>
  );
}
