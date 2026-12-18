import Link from "next/link";
import "./mafia.css";

export default function NotFound() {
  return (
    <main className="mf lp">
      <section className="mf-empty" style={{ minHeight: "80vh", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", textAlign: "center", padding: 24, gap: 16 }}>
        <h1 className="mf-display">NO ENCONTRADA</h1>
        <p>Esta página no existe o el salón ya no está disponible.</p>
        <Link className="mf-help" href="/">Ir al inicio</Link>
      </section>
    </main>
  );
}
