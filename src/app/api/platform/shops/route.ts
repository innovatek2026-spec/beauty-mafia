import { fail, int, ok } from "@/lib/http";
import { platformActor, platformAdminAuth } from "@/lib/platform-admin";
import { adminLog, deleteShop, shopDeletionPreview } from "@/lib/super-admin";

// Barber Mafia's /super (platform owner) managing Beauty Mafia locales. See lib/platform-admin.ts.
//   GET  ?preview=<id>   what deleting that local would remove (+ protected, Mercado Pago state)
//   GET  ?log=<n>        latest entries of Beauty Mafia's bm_admin_log
//   POST { action: "deleteShop", shopId, confirm, forceMp, actor }  same rules as Beauty Mafia's own /super
export const dynamic = "force-dynamic";

function guard(request: Request) {
  const auth = platformAdminAuth(request);
  if (auth === "off") return fail("Acceso entre plataformas no configurado (PLATFORM_ADMIN_SECRET).", 503);
  if (auth === "denied") return fail("No autorizado.", 401);
  return null;
}

export async function GET(request: Request) {
  const blocked = guard(request);
  if (blocked) return blocked;
  const params = new URL(request.url).searchParams;
  if (params.has("preview")) {
    const shop = await shopDeletionPreview(int(params.get("preview")));
    return shop ? ok({ preview: shop }) : fail("Ese local ya no existe.", 404);
  }
  const limit = Math.min(50, Math.max(1, int(params.get("log")) || 20));
  return ok({ log: await adminLog(limit) });
}

export async function POST(request: Request) {
  const blocked = guard(request);
  if (blocked) return blocked;
  const body = await request.json().catch(() => ({}));
  if (body.action !== "deleteShop") return fail("Acción no válida.");
  const done = await deleteShop(int(body.shopId), { confirm: body.confirm, forceMp: body.forceMp, actor: platformActor(body.actor) });
  if (!done.ok) return Response.json({ error: done.error, mpActive: done.mpActive ?? false }, { status: done.status ?? 400, headers: { "Cache-Control": "no-store" } });
  return ok({ mpCancelled: done.mpCancelled, log: done.log });
}
