import { readSession } from "@/lib/auth";
import { superExtendTrial, superMarkPaid, superOverview, superSetStatus } from "@/lib/billing";
import { q, withClient } from "@/lib/db";
import { fail, int, ok } from "@/lib/http";
import { mpReady } from "@/lib/mercadopago";
import { getShop } from "@/lib/shop";
import { resyncLegacyShop } from "@/lib/schema";
import { superEmail } from "@/lib/platform";
import { fcmReady, registerSuperDevice, sendSuperPush, SHOP_PHOTO_SQL, shopImageUrl, superDeviceCount, unregisterSuperDevice } from "@/lib/push";
import { adminLog, deleteShop, shopDeletionPreview } from "@/lib/super-admin";

export const dynamic = "force-dynamic";

/** Only an owner session marked super-admin, whose shop still has the super-admin email. */
async function isSuper() {
  const session = await readSession("owner");
  if (!session?.sa) return false;
  const shop = await getShop(session.id);
  return Boolean(shop && shop.ownerEmail.toLowerCase() === superEmail());
}

export async function GET(request: Request) {
  if (!(await isSuper())) return fail("Solo para el administrador de la plataforma.", 403);
  const preview = int(new URL(request.url).searchParams.get("deletePreview"));
  if (preview) {
    const shop = await shopDeletionPreview(preview);
    return shop ? ok({ preview: shop }) : fail("Ese salón ya no existe.", 404);
  }
  const [overview, devices, log] = await Promise.all([superOverview(), superDeviceCount(superEmail()), adminLog(20)]);
  return ok({ ...overview, paymentsReady: mpReady(), push: { ready: fcmReady(), devices }, log });
}

export async function POST(request: Request) {
  if (!(await isSuper())) return fail("Solo para el administrador de la plataforma.", 403);
  const body = await request.json().catch(() => ({}));
  const shopId = int(body.shopId);
  let result: { ok: true } | { ok: false; error: string };
  switch (body.action) {
    case "setStatus": result = await superSetStatus(shopId, String(body.status)); break;
    case "extendTrial": result = await superExtendTrial(shopId, body.days); break;
    case "markPaid": result = await superMarkPaid(shopId, body.plan, body.amount, body.note); break;
    // ——— Beauty Mafia Admin app: this phone gets "Nuevo salón 💅" ———
    case "registerDevice": {
      const done = await registerSuperDevice(superEmail(), String(body.token ?? ""), String(body.platform ?? "android"));
      if (!done) return fail("Token no válido.");
      return ok({ push: fcmReady(), devices: await superDeviceCount(superEmail()) });
    }
    case "unregisterDevice":
      await unregisterSuperDevice(String(body.token ?? ""));
      return ok();
    case "testPush": {
      if (!fcmReady()) return fail("El push no está configurado en este ambiente (falta FIREBASE_SERVICE_ACCOUNT).", 503);
      // Shows how a real notice looks: the newest shop that already has its own photo lends it to the test.
      const url = new URL(request.url);
      const origin = `${request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "")}://${request.headers.get("x-forwarded-host") ?? url.host}`;
      const [withLogo] = await q<{ logo_id: string }>(`select * from (select ${SHOP_PHOTO_SQL} as logo_id, s.created_at, s.id from bm_shops s) x where logo_id is not null order by created_at desc, id desc limit 1`);
      const sent = await sendSuperPush(superEmail(), { title: "Nuevo salón 💅", body: "Prueba · así te llegará el aviso de cada salón nuevo", image: shopImageUrl(origin, withLogo ? Number(withLogo.logo_id) : null) }, "test");
      return ok({ sent: sent.sent, devices: sent.devices, errors: sent.errors });
    }
    case "deleteShop": {
      const done = await deleteShop(shopId, { confirm: body.confirm, forceMp: body.forceMp, actor: superEmail() });
      if (!done.ok) return Response.json({ error: done.error, mpActive: done.mpActive ?? false }, { status: done.status ?? 400, headers: { "Cache-Control": "no-store" } });
      return ok({ mpCancelled: done.mpCancelled, log: done.log });
    }
    case "resyncDemo": {
      // Copies again what the old single-shop app holds into shop 1 (run right before going live).
      result = await withClient((client) => resyncLegacyShop(client));
      break;
    }
    default: result = { ok: false, error: "Acción no válida." };
  }
  return result.ok ? ok() : fail(result.error);
}
