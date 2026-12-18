import Link from "next/link";
import "../app/mafia.css";
import type { CSSProperties } from "react";
import type { ShopLook } from "@/lib/types";

/** A shop whose plan is suspended: its pages say so instead of taking bookings. */
export function Unavailable({ name, unpublished = false, look }: { name: string; unpublished?: boolean; look?: ShopLook }) {
  return (
    <main className="mf lp" style={look?.vars as CSSProperties | undefined}>
      <section className="mf-empty" style={{ minHeight: "80vh", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", textAlign: "center", padding: 24, gap: 16 }}>
        <h1 className="mf-display">{name}</h1>
        <p>{unpublished ? "Esta página de reservas todavía no está publicada." : "Este salón no está recibiendo reservas en línea por ahora."}</p>
        <p style={{ opacity: 0.7 }}>{unpublished ? "Si eres la dueña, entra al panel y verifica tu correo para publicarla." : "Si eres la dueña, entra al panel para reactivarla."}</p>
        <Link className="mf-help" href="/admin">Panel de la dueña</Link>
      </section>
    </main>
  );
}
