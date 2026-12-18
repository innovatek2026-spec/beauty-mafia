import { Gift } from "lucide-react";
// Tarjeta de sellos: N circles, the filled ones are the realizadas since the last free cut.
export type StampInfo = { every: number; count: number; due: boolean } | null;

export function StampCard({ stamps, title = "Tu tarjeta de sellos", compact = false }: { stamps: StampInfo; title?: string; compact?: boolean }) {
  if (!stamps || !(stamps.every > 0)) return null;
  const filled = Math.min(stamps.count, stamps.every);
  const left = Math.max(0, stamps.every - stamps.count);
  return (
    <div className={`stamps ${compact ? "compact" : ""} ${stamps.due ? "due" : ""}`} aria-label={`${title}: ${filled} de ${stamps.every}`}>
      <div className="stamps-head"><strong>{title}</strong><span>{stamps.due ? "¡Tu próximo servicio es gratis!" : `Te ${left === 1 ? "falta 1 servicio" : `faltan ${left} servicios`} para uno gratis`}</span></div>
      <div className="stamps-row">
        {Array.from({ length: stamps.every }, (_, i) => <i key={i} className={i < filled ? "on" : ""} aria-hidden="true">{i < filled ? "✦" : ""}</i>)}
        <b className={stamps.due ? "on" : ""} aria-hidden="true"><Gift size={15} /></b>
      </div>
      {!compact && <small>Cada {stamps.every} servicios, 1 gratis.</small>}
    </div>
  );
}

/**
 * Google's official "Agregar a Google Wallet" badge (es-419, unmodified SVG from Google's brand assets).
 * `href` is our own /api/wallet/save?t=<token>, which prepares the pass and redirects to Google.
 */
export function WalletBadge({ href, onClick, note = "Tu tarjeta de sellos en el celular: se actualiza sola con cada servicio." }: { href: string; onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void; note?: string }) {
  return (
    <div className="gw-wrap">
      <a className="gw-badge" href={href} target="_blank" rel="noopener noreferrer" onClick={onClick} aria-label="Agregar a Google Wallet">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/wallet/es419-add-to-google-wallet.svg" width={239} height={55} alt="Agregar a Google Wallet" />
      </a>
      {note && <small>{note}</small>}
    </div>
  );
}
