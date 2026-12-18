import { NextResponse } from "next/server";
import { q } from "@/lib/db";
import { isRsvpToken } from "@/lib/rsvp";
import { getShop } from "@/lib/shop";
import { walletLinkFor, walletOffered } from "@/lib/wallet";

export const dynamic = "force-dynamic";

// GET /api/wallet/save?t=<booking's client token, 32 hex>
// "Guardar en Google Wallet": the token says which shop and which client (phone) — nobody can ask for another
// client's or another shop's card. Creates/updates the shop's loyalty class and this client's object, then
// sends the browser to Google's save page (signed JWT). Used by the ¡Listo! screen, /cita/<token> and the
// staff's client card ("Enviar por WhatsApp" sends this short link, not the long JWT).
function page(status: number, message: string, back = "/") {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Google Wallet</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fbeef0;color:#2a1a20;font:16px/1.5 system-ui,sans-serif;padding:24px;text-align:center}a{color:#e9a1b8}</style></head>
<body><main><p>${message}</p><p><a href="${back}">Volver</a></p></main></body></html>`;
  return new NextResponse(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("t") ?? "";
  if (!isRsvpToken(token)) return page(404, "Este enlace no es válido.");
  const [row] = await q<{ shop_id: number; client_phone: string; client_name: string }>("select shop_id, client_phone, client_name from bm_bookings where rsvp_token = $1", [token]);
  if (!row) return page(404, "Este enlace no es válido.");
  const shop = await getShop(Number(row.shop_id));
  const back = `/cita/${token}`;
  if (!shop || !walletOffered(shop)) return page(404, "Este salón no tiene tarjeta de sellos en Google Wallet.", back);
  if (!row.client_phone) return page(404, "Para guardar tu tarjeta de sellos, la reserva necesita tu celular.", back);
  const site = `${request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "")}://${request.headers.get("x-forwarded-host") ?? url.host}`;
  const first = String(row.client_name).replace(/^\(.*?\)\s*/, "").trim().split(/\s+/)[0] ?? "";
  try {
    const saveUrl = await walletLinkFor(shop, String(row.client_phone), first, site);
    return NextResponse.redirect(saveUrl, { status: 303, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("wallet save failed:", error instanceof Error ? error.message : "error");
    return page(502, "Google Wallet no respondió. Inténtalo de nuevo en un momento.", back);
  }
}
