import { businessById, isBusinessType } from "@/lib/business";
import { after } from "next/server";
import { clearSession, readSession, setSession } from "@/lib/auth";
import { startTrial } from "@/lib/billing";
import { q, tx } from "@/lib/db";
import { fail, ok, text, toChileMobile } from "@/lib/http";
import { mailReady } from "@/lib/mail";
import { checkOwnerCode, isEmail, maskEmail, sendOwnerCode } from "@/lib/owner";
import { checkPassword, hashPassword } from "@/lib/passwords";
import { guarded } from "@/lib/ratelimit";
import { superEmail } from "@/lib/platform";
import { TRIAL_DAYS } from "@/lib/plans";
import { notifyNewShop } from "@/lib/push";
import { freeSlug, getShop, getShopByOwnerEmail } from "@/lib/shop";

export const dynamic = "force-dynamic";

// Default services come from the business type the owner picks (src/lib/business.ts).

export async function GET() {
  const session = await readSession("owner");
  const shop = session ? await getShop(session.id) : null;
  return ok({ loggedIn: Boolean(shop), shop: shop ? { name: shop.shopName, slug: shop.slug } : null, superAdmin: Boolean(shop && session?.sa), mailReady: mailReady() });
}

/** This site's public origin (for the shop photo URL inside the push). */
const publicOrigin = (request: Request) => {
  const url = new URL(request.url);
  return `${request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "")}://${request.headers.get("x-forwarded-host") ?? url.host}`;
};

const wait = () => new Promise((resolve) => setTimeout(resolve, 400));

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const email = text(body.email, 160).toLowerCase();
  switch (body.action) {
    case "lookup": {
      if (!isEmail(email)) return fail("Revisa tu correo.");
      const shop = await getShopByOwnerEmail(email);
      if (!shop) return fail("No hay un salón con ese correo. ¿Quieres crear una?", 404);
      return ok({ hasPassword: shop.hasPassword, canCode: mailReady(), emailHint: maskEmail(email) });
    }
    case "send-code": {
      const shop = isEmail(email) ? await getShopByOwnerEmail(email) : null;
      if (!shop) return fail("No hay un salón con ese correo.", 404);
      if (!mailReady()) return fail("El ingreso por código no está disponible. Entra con tu contraseña.");
      try {
        await sendOwnerCode(email, shop.shopName);
      } catch (error) {
        return fail(error instanceof Error ? error.message : "No pudimos enviar el código.", 500);
      }
      return ok({ sent: true, emailHint: maskEmail(email) });
    }
    case "verify": {
      const shop = isEmail(email) ? await getShopByOwnerEmail(email) : null;
      const code = text(body.code, 10).replace(/\D/g, "");
      if (!shop) return fail("Código incorrecto o vencido.", 401);
      const check = await guarded("owner", email, async () => code.length === 6 && (await checkOwnerCode(email, code)));
      if (check.locked) return fail(check.locked, 429);
      if (!check.ok) return fail("Código incorrecto o vencido.", 401);
      // The login code also proves the inbox.
      await q("update bm_shops set email_verified_at = coalesce(email_verified_at, now()) where id = $1", [shop.id]);
      // The emailed code proves the inbox: the platform's super-admin email gets /super.
      await setSession({ role: "owner", id: shop.id, sa: email === superEmail() });
      return ok();
    }
    case "password": {
      const shop = isEmail(email) ? await getShopByOwnerEmail(email) : null;
      await wait();
      if (!isEmail(email)) return fail("Correo o contraseña incorrectos.", 401);
      // Locked out after 5 failures (unknown emails count too, so the lock says nothing about who exists).
      const check = await guarded("owner", email, async () => {
        if (!shop) return false;
        const [row] = await q<{ owner_password: string | null }>("select owner_password from bm_shops where id = $1", [shop.id]);
        return checkPassword(text(body.password, 200), row?.owner_password);
      });
      if (check.locked) return fail(check.locked, 429);
      if (!check.ok || !shop) return fail("Correo o contraseña incorrectos.", 401);
      // Super-admin by password only for the platform's own (exempt) shop; any other shop needs the emailed code.
      await setSession({ role: "owner", id: shop.id, sa: email === superEmail() && shop.exempt });
      return ok();
    }
    case "signup": {
      const shopName = text(body.shopName, 60);
      const password = text(body.password, 200);
      if (shopName.length < 3) return fail("Escribe el nombre de tu salón.");
      if (!isEmail(email)) return fail("Revisa tu correo.");
      const whatsapp = toChileMobile(text(body.whatsapp, 30));
      if (!whatsapp) return fail(text(body.whatsapp, 30) ? "Revisa el WhatsApp del salón: debe ser un celular chileno (ej: +56 9 4426 8291)." : "Escribe el WhatsApp del salón (ej: +56 9 4426 8291).");
      if (password.length < 8) return fail("La contraseña debe tener al menos 8 caracteres.");
      if (body.accept !== true) return fail("Acepta los términos para continuar.");
      if (email === superEmail()) return fail("Ese correo ya tiene un salón. Ingresa con él.", 409);
      if (await getShopByOwnerEmail(email)) return fail("Ese correo ya tiene un salón. Ingresa con él.", 409);
      // The form always sends one; an older client without it gets the general "Salón de belleza" catalog.
      if (body.businessType != null && !isBusinessType(body.businessType)) return fail("Elige el tipo de negocio.");
      const business = businessById(body.businessType);
      const slug = await freeSlug(shopName);
      try {
        const shopId = await tx(async (client) => {
          const { rows } = await client.query(
            // The page is published once the owner verifies the email (code below). Without email sending
            // configured nothing could be verified, so the shop starts verified.
            "insert into bm_shops (slug, shop_name, city, owner_email, owner_password, plan_status, tagline, whatsapp, email_verified_at, business_type) values ($1,$2,$3,$4,$5,'trial',$6,$7,$8,$9) returning id",
            [slug, shopName, text(body.city, 60), email, hashPassword(password), business.tagline, whatsapp, mailReady() ? null : new Date(), business.id],
          );
          const id = Number(rows[0].id);
          await startTrial(client, id);
          for (const [i, s] of business.services.entries()) {
            await client.query("insert into bm_services (shop_id, name, description, price, duration, sort) values ($1,$2,$3,$4,$5,$6)", [id, s.name, s.description, s.price, s.duration, i]);
          }
          return id;
        });
        await setSession({ role: "owner", id: shopId, sa: false });
        // "Nuevo salón 💅" on the platform owner's phone (Beauty Mafia Admin app). After the response, and
        // notifyNewShop never throws: a push problem can never break a sign-up.
        try { after(() => notifyNewShop(shopId, superEmail(), TRIAL_DAYS, publicOrigin(request)).then(() => undefined)); } catch (error) { console.error("new shop push not scheduled", error); }
        let verifySent = false;
        if (mailReady()) {
          try { await sendOwnerCode(email, shopName, "verify"); verifySent = true; } catch (error) { console.error("verify code failed", error); }
        }
        return ok({ slug, verify: mailReady(), verifySent, emailHint: maskEmail(email) });
      } catch (error) {
        if ((error as { code?: string }).code === "23505") return fail("Ese correo ya tiene un salón. Ingresa con él.", 409);
        throw error;
      }
    }
    // ——— ¿Olvidaste tu contraseña? (code by email, 10 minutes) ———
    case "forgot": {
      if (!isEmail(email)) return fail("Revisa tu correo.");
      if (!mailReady()) return fail("El envío de correos no está disponible. Escríbenos para recuperar tu acceso.", 503);
      const shop = await getShopByOwnerEmail(email);
      await wait();
      // Same answer whether the email has a shop or not.
      if (shop) {
        try { await sendOwnerCode(email, shop.shopName, "reset"); } catch (error) { return fail(error instanceof Error ? error.message : "No pudimos enviar el código.", 429); }
      }
      return ok({ sent: true, emailHint: maskEmail(email) });
    }
    case "reset": {
      const code = text(body.code, 10).replace(/\D/g, "");
      const password = text(body.password, 200);
      if (password.length < 8) return fail("La nueva contraseña debe tener al menos 8 caracteres.");
      const shop = isEmail(email) ? await getShopByOwnerEmail(email) : null;
      const check = await guarded("owner", email, async () => Boolean(shop) && code.length === 6 && (await checkOwnerCode(email, code, "reset")));
      if (check.locked) return fail(check.locked, 429);
      if (!check.ok || !shop) return fail("Código incorrecto o vencido.", 401);
      await q("update bm_shops set owner_password = $1, email_verified_at = coalesce(email_verified_at, now()), updated_at = now() where id = $2", [hashPassword(password), shop.id]);
      await setSession({ role: "owner", id: shop.id, sa: false });
      return ok();
    }
    case "logout":
      await clearSession("owner");
      return ok();
    default:
      return fail("Acción no válida.");
  }
}
