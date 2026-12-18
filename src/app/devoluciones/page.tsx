import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, Mail, Section } from "@/components/legal";
import { LEGAL } from "@/lib/legal";
import { TRIAL_DAYS } from "@/lib/plans";
import "../saas.css";
import "../legal.css";

export const metadata: Metadata = {
  title: { absolute: `Devoluciones y derecho a retracto | ${LEGAL.productName}` },
  description: `Cómo funcionan las devoluciones de la suscripción de ${LEGAL.productName} y el derecho a retracto.`,
  alternates: { canonical: "/devoluciones" },
};

export default function RefundsPage() {
  const P = LEGAL.productName;
  return (
    <LegalPage
      title="Devoluciones y derecho a retracto"
      intro={<p>{P} cobra solo la <strong>suscripción</strong> que un salón paga por usar la plataforma (planes Individual o Salón, mensuales, semestrales o anuales, con Mercado Pago). Los servicios y demás servicios se pagan directamente a cada salón.</p>}
    >
      <Section title="1. Suscripción de los salones">
        <h3>Prueba gratis</h3>
        <p>Los primeros {TRIAL_DAYS} días son gratis y no se cobra nada: no hay nada que devolver.</p>

        <h3 id="retracto">Derecho a retracto (artículo 3 bis, Ley N° 19.496)</h3>
        <p>La suscripción se contrata por medios electrónicos y <strong>{P} no excluye el derecho a retracto</strong>. Puedes dejar sin efecto la contratación, sin expresar causa, dentro de los <strong>10 días</strong> siguientes a la contratación del plan (la fecha de tu primer pago con Mercado Pago). Si no te enviamos la confirmación escrita del contrato que exige la ley, ese plazo se extiende a 90 días.</p>
        <p>Para ejercerlo, escríbenos a <Mail /> con el asunto “Retracto”, desde el correo de tu cuenta (o indicando tu salón). También puedes cancelar la suscripción desde tu panel, pero cancelar por sí solo no es un retracto: avísanos por correo.</p>
        <p>Te devolveremos lo pagado <strong>sin retener gastos</strong>, a la mayor brevedad y, en cualquier caso, dentro de los 45 días siguientes a tu aviso. Como permite la ley para los servicios, solo se descuenta <strong>en forma proporcional</strong> la parte que corresponda a días de servicio pagado ya prestados a la fecha del retracto. Los días de prueba gratis no se descuentan: si pagaste durante la prueba y te retractas antes de que empiece tu período pagado, te devolvemos el 100%.</p>
        <p>Con el retracto, la suscripción se cancela y el salón vuelve a quedar sin plan (si ya no tiene días de prueba, queda suspendida).</p>

        <h3>Después del plazo de retracto</h3>
        <ul>
          <li>Puedes cancelar cuando quieras desde <strong>/admin › Plan y pago</strong>: no se hacen más cobros y el salón sigue activo hasta el fin del período ya pagado.</li>
          <li>Los períodos ya cobrados no se devuelven en forma proporcional por cancelar antes de que terminen.</li>
          <li><strong>Sí devolvemos siempre</strong>: cobros duplicados, cobros hechos después de que cancelaste, cobros por un monto distinto al del plan que elegiste y cualquier cobro por error. También, cuando corresponda según la Ley N° 19.496, si no pudimos prestar el servicio por causas que nos sean imputables.</li>
        </ul>

        <h3>Cómo pedir una devolución</h3>
        <ul>
          <li>Escribe a <Mail /> con: el nombre de tu salón, el correo de tu cuenta, la fecha y el monto del cobro (o el comprobante de Mercado Pago) y el motivo.</li>
          <li>Te responderemos dentro de 5 días hábiles.</li>
          <li>Las devoluciones aprobadas se hacen por Mercado Pago al mismo medio de pago, o por transferencia si eso no es posible. El dinero puede tardar unos días más en verse en tu tarjeta, según Mercado Pago y tu banco. En el caso del retracto, el plazo máximo es de 45 días desde tu aviso.</li>
        </ul>
      </Section>

      <Section title="2. Reservas y servicios de salón (clientes)">
        <ul>
          <li>Reservar en {P} es gratis: {P} no cobra nada a los clientes, por lo que no hay montos que {P} deba devolverles.</li>
          <li>Los servicios y demás servicios se pagan y se prestan en el salón. Cualquier cobro, devolución o reclamo sobre el servicio o su precio se dirige al salón, que es responsable de él (ver los <Link href="/terminos-y-condiciones">Términos y condiciones</Link>).</li>
          <li>Si el salón no te responde, escríbenos a <Mail /> con el nombre del salón, la fecha y hora de la reserva y tu WhatsApp: le haremos llegar tu solicitud y le daremos seguimiento.</li>
          <li>Esto no limita tus derechos como consumidor frente al salón según la Ley N° 19.496. También puedes acudir al SERNAC.</li>
        </ul>
      </Section>
    </LegalPage>
  );
}
