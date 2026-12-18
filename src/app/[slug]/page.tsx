import type { CSSProperties } from "react";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, AtSign, Clock, MapPin } from "lucide-react";
import "../mafia.css";
import "../landing.css";
import { FloatingWhatsApp, WhatsAppIcon, whatsappLink } from "@/components/whatsapp";
import { Unavailable } from "@/components/unavailable";
import { getBarbers } from "@/lib/data";
import { publicShop } from "@/lib/guard";
import { isSuspended, isUnpublished } from "@/lib/shop";
import { loadPublic } from "@/lib/site";
import { LegalLinks } from "@/components/legal";
import { PLATFORM } from "@/lib/platform";
import { FitText } from "@/components/fit-text";
import { ShopBadge } from "@/components/shop-badge";
import { shopLook } from "@/lib/shop";

export const dynamic = "force-dynamic";

const DAY_WORDS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const price = (v: number) => `$${Math.round(v).toLocaleString("es-CL")}`;
const dur = (m: number) => { const h = Math.floor(m / 60); const r = m % 60; return h ? `${h} h${r ? ` ${r} min` : ""}` : `${r} min`; };
const upper = (t: string) => t.toLocaleUpperCase("es-CL");

/** "Lunes a sábado · 10:00 a 20:00", from the barbers' weekly hours. */
async function hoursLine(shopId: number) {
  const barbers = await getBarbers(shopId, true);
  const order = [1, 2, 3, 4, 5, 6, 0];
  const open = order.filter((d) => barbers.some((b) => b.schedule[d]?.open));
  if (!open.length) return "";
  const starts = barbers.flatMap((b) => b.schedule.filter((d) => d.open).map((d) => d.start)).sort();
  const ends = barbers.flatMap((b) => b.schedule.filter((d) => d.open).map((d) => d.end)).sort();
  const contiguous = open.every((d, i) => i === 0 || order.indexOf(d) === order.indexOf(open[i - 1]) + 1);
  const days = open.length === 7 ? "Todos los días" : contiguous && open.length > 2 ? `${DAY_WORDS[open[0]]} a ${DAY_WORDS[open[open.length - 1]]}` : open.map((d) => DAY_WORDS[d]).join(", ");
  return `${days.charAt(0).toUpperCase()}${days.slice(1)} · ${starts[0]} a ${ends[ends.length - 1]}`;
}

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const shop = await publicShop((await params).slug);
  if (!shop) return { title: "Salón no encontrada" };
  return {
    title: { absolute: `${shop.shopName} · Agenda tu hora` },
    description: `${shop.shopName}${shop.city ? `: salón en ${shop.city}` : ""}. Elige tu profesional, tu servicio y tu hora en menos de un minuto.`,
    openGraph: { type: "website", locale: "es_CL", siteName: shop.shopName, title: `${shop.shopName} · Agenda tu hora`, images: ["/og.jpg"] },
  };
}

/** The phone's browser bar takes the shop's background colour when it has its own colours. */
export async function generateViewport({ params }: Params): Promise<Viewport> {
  const shop = await publicShop((await params).slug);
  return { themeColor: shop ? shopLook(shop).themeColor : "#fbeef0", width: "device-width", initialScale: 1, viewportFit: "cover" };
}

export default async function ShopHome({ params }: Params) {
  const shop = await publicShop((await params).slug);
  if (!shop) notFound();
  if (isUnpublished(shop)) return <Unavailable name={shop.shopName} unpublished look={shopLook(shop)} />;
  if (isSuspended(shop)) return <Unavailable name={shop.shopName} look={shopLook(shop)} />;
  const { settings, barbers, services } = await loadPublic(shop);
  const look = settings.look;
  const hours = await hoursLine(shop.id);
  const base = `/${shop.slug}`;
  const words = settings.shopName.trim().split(/\s+/);
  const last = words.length > 1 ? words.pop()! : "";
  const help = whatsappLink(settings.whatsapp, `Hola ${settings.shopName}, quiero agendar una hora.`);
  return (
    <main className="mf lp" style={look.vars as CSSProperties}>
      <header className="mf-header">
        <Link href={base} className="mf-brand"><ShopBadge logo={look.logo} initials={look.initials} name={settings.shopName} /><FitText className="mf-brand-name" lines={2} min={14} stack=".mf-header">{settings.shopName}</FitText></Link>
        <nav><Link href={`${base}/reservar`} className="lp-top-cta">Reservar</Link></nav>
      </header>

      <section className="lp-hero">
        <div className="mf-glow" aria-hidden="true" />
        <div className="lp-hero-team" aria-hidden="true">
          {barbers.slice(0, 3).map((b, i) => b.photo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={b.id} src={b.photo} alt="" className={`lp-hero-face f${i}`} />
          ))}
        </div>
        <div className="lp-hero-text">
          <p className="lp-kicker">SALÓN · {upper(settings.city)}</p>
          <FitText as="h1" className="lp-title" lines={4} min={30}><span>{upper(words.join(" "))}</span>{last && <em>{upper(last)}</em>}</FitText>
          {settings.tagline && <p className="lp-tagline">{settings.tagline}</p>}
        </div>
        <div className="lp-hero-actions">
          <Link href={`${base}/reservar`} className="mf-cta lp-big"><span>Agendar cita</span><ArrowRight size={28} strokeWidth={2.2} aria-hidden="true" /></Link>
          {help && <a className="mf-help" href={help} target="_blank" rel="noopener noreferrer"><WhatsAppIcon size={18} /> <i aria-hidden="true" /> Ayuda por WhatsApp</a>}
        </div>
      </section>

      {barbers.length > 0 && (
        <section className="lp-section">
          <h2 className="mf-display lp-h2">NUESTRO EQUIPO</h2>
          <div className="lp-team">
            {barbers.map((b) => (
              <Link key={b.id} href={`${base}/reservar?profesional=${b.id}`} className="lp-barber">
                <div className="lp-barber-photo">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {b.photo ? <img src={b.photo} alt={`Profesional ${b.name}`} /> : <span>{upper(b.name).slice(0, 1)}</span>}
                </div>
                <strong>{upper(b.name.trim())}</strong>
                <small>{b.specialty || "Profesional"}</small>
                {b.bio && <em className="lp-barber-bio">{b.bio}</em>}
              </Link>
            ))}
          </div>
        </section>
      )}

      {services.length > 0 && (
        <section className="lp-section">
          <h2 className="mf-display lp-h2">SERVICIOS</h2>
          <div className="mf-services">
            {services.map((s) => (
              <Link key={s.id} href={`${base}/reservar?servicio=${s.id}`} className="mf-service lp-service">
                <span className="mf-service-text"><strong>{upper(s.name)}</strong>{s.description && <small>{s.description}</small>}</span>
                <span className="mf-service-price"><strong>{price(s.price)}</strong><small>{dur(s.duration)}</small></span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="lp-section lp-visit">
        <h2 className="mf-display lp-h2">VISÍTANOS</h2>
        <ul>
          {(settings.address || settings.city) && <li><MapPin size={18} /> <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([settings.address, settings.city].filter(Boolean).join(", "))}`} target="_blank" rel="noopener noreferrer" style={{ color: "inherit", textDecoration: "underline" }}>{[settings.address, settings.city].filter(Boolean).join(", ")}</a></li>}
          {hours && <li><Clock size={18} /> <span>{hours}</span></li>}
          {help && <li><WhatsAppIcon size={18} /> <a href={help} target="_blank" rel="noopener noreferrer">{settings.whatsapp}</a></li>}
          {settings.instagram && <li><AtSign size={18} /> <a href={`https://instagram.com/${settings.instagram}`} target="_blank" rel="noopener noreferrer">@{settings.instagram}</a></li>}
        </ul>
        <Link href={`${base}/reservar`} className="mf-cta"><span>Agendar cita</span><ArrowRight size={26} strokeWidth={2.2} aria-hidden="true" /></Link>
      </section>

      <footer className="lp-footer">
        <span>© {new Date().getFullYear()} {settings.shopName}</span>
        <span><Link href="/profesional">Profesionales</Link> · <Link href="/admin">Administración</Link> · <Link href="/">Agenda con {PLATFORM.name}</Link></span>
        <LegalLinks className="lp-legal" />
      </footer>
      <FloatingWhatsApp phone={settings.whatsapp} message={`Hola ${settings.shopName}, tengo una consulta.`} />
    </main>
  );
}
