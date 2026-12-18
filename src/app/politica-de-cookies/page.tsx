import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, Mail, Section } from "@/components/legal";
import { LEGAL } from "@/lib/legal";
import "../saas.css";
import "../legal.css";

export const metadata: Metadata = {
  title: { absolute: `Política de cookies | ${LEGAL.productName}` },
  description: `Qué cookies y almacenamiento local usa ${LEGAL.productName}: solo los esenciales para funcionar, sin analítica ni publicidad.`,
  alternates: { canonical: "/politica-de-cookies" },
};

const COOKIES = [
  { name: "bm_owner", who: "Dueños, en el panel /admin", why: "Mantener la sesión del panel del salón abierto.", life: "30 días, o hasta que cierres sesión" },
  { name: "bm_barber", who: "Profesionales que entran a su agenda desde el navegador (/profesional)", why: "Mantener la sesión de la profesional abierta.", life: "30 días, o hasta que cierres sesión" },
];

const STORAGE = [
  { name: "bm_client", who: "Clientes que reservan", why: "Recordar en tu propio teléfono tu nombre, WhatsApp y correo para no tener que escribirlos en tu próxima reserva. No sale de tu dispositivo salvo cuando reservas.", life: "Hasta que borres los datos del sitio en tu navegador" },
  { name: "bm_barber_token", who: "Profesionales, dentro de la app Android", why: "Mantener la sesión de la profesional dentro de la app.", life: "Hasta que cierres sesión (la sesión vence a los 30 días)" },
];

/** Key names break only after "_" or ":", never in the middle of a word. */
const Key = ({ name }: { name: string }) => <code>{name.split(/(?<=[_:])/).map((part, index) => <span key={index}>{index > 0 && <wbr />}{part}</span>)}</code>;

export default function CookiesPage() {
  const P = LEGAL.productName;
  return (
    <LegalPage
      title="Política de cookies"
      intro={
        <p>En resumen: <strong>{P} solo usa cookies y almacenamiento local esenciales</strong>, necesarios para que funcionen las sesiones y las reservas. <strong>No usamos cookies de analítica, de publicidad ni de terceros</strong> en nuestras páginas. Por eso no te mostramos un aviso para aceptarlas: no hay cookies opcionales que aceptar o rechazar.</p>
      }
    >
      <Section title="1. Qué son">
        <p>Las cookies son pequeños archivos que una página guarda en tu navegador. El almacenamiento local (<em>localStorage</em>) cumple una función parecida, pero sus datos no viajan solos al servidor: se quedan en tu dispositivo.</p>
      </Section>

      <Section title="2. Cookies que usamos">
        <p>Ambas son cookies propias, técnicas y de sesión segura (<em>HttpOnly</em>, no se pueden leer desde scripts de la página). Solo se crean si inicias sesión.</p>
        <div className="lg-wrap">
          <table className="lg-table">
            <thead><tr><th>Nombre</th><th>Quién la recibe</th><th>Para qué</th><th>Duración</th></tr></thead>
            <tbody>{COOKIES.map((row) => <tr key={row.name}><td><Key name={row.name} /></td><td>{row.who}</td><td>{row.why}</td><td>{row.life}</td></tr>)}</tbody>
          </table>
        </div>
      </Section>

      <Section title="3. Almacenamiento local que usamos">
        <div className="lg-wrap">
          <table className="lg-table">
            <thead><tr><th>Nombre</th><th>Quién</th><th>Para qué</th><th>Duración</th></tr></thead>
            <tbody>{STORAGE.map((row) => <tr key={row.name}><td><Key name={row.name} /></td><td>{row.who}</td><td>{row.why}</td><td>{row.life}</td></tr>)}</tbody>
          </table>
        </div>
        <p>La app {P} para Android guarda en el teléfono, con el mismo fin, la sesión de la profesional y el identificador de notificaciones push (Firebase Cloud Messaging) para avisarle de reservas nuevas.</p>
      </Section>

      <Section title="4. Lo que no usamos">
        <ul>
          <li>Herramientas de analítica o estadísticas de visitas (como Google Analytics).</li>
          <li>Cookies de publicidad, de redes sociales o de seguimiento.</li>
          <li>Tipografías o scripts cargados desde servidores de terceros: las fuentes se sirven desde nuestro propio servidor.</li>
        </ul>
        <p>Cuando sales de {P} hacia otro sitio (Mercado Pago para pagar, WhatsApp, Google Maps, Instagram u otras redes del salón), ese sitio puede usar sus propias cookies según su política.</p>
      </Section>

      <Section title="5. Cómo borrarlas">
        <p>Al cerrar sesión se borra la cookie o el dato correspondiente. También puedes borrarlos cuando quieras desde la configuración de tu navegador (cookies y datos de sitios). Si los bloqueas, la página sigue funcionando para ver servicios y reservar, pero tendrás que iniciar sesión cada vez y escribir tus datos en cada reserva.</p>
      </Section>

      <Section title="6. Cambios">
        <p>Si en el futuro agregamos cookies que no sean esenciales (por ejemplo, de analítica), actualizaremos esta política y te pediremos tu consentimiento antes de usarlas. Más información sobre tus datos en la <Link href="/politica-de-privacidad">Política de privacidad</Link>, o escríbenos a <Mail />.</p>
      </Section>
    </LegalPage>
  );
}
