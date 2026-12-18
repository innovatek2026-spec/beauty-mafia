import { clearSession, readSession, setSession } from "@/lib/auth";
import { q } from "@/lib/db";
import { fail, ok, text } from "@/lib/http";
import { mailReady } from "@/lib/mail";
import { checkOwnerCode, isEmail, maskEmail, sendOwnerCode } from "@/lib/owner";
import { checkPassword, hashPassword } from "@/lib/passwords";
import { guarded } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

export async function GET() {
  // "portal" lets the Android app check that this address really is the barbers' portal.
  return ok({ loggedIn: Boolean(await readSession("barber")), portal: "beauty-mafia-profesionales", mailReady: mailReady() });
}

type Row = { id: number; shop_id: number; password_hash: string | null; shop_name: string };
const findBarber = async (email: string) =>
  (await q<Row>("select b.id, b.shop_id, b.password_hash, s.shop_name from bm_barbers b join bm_shops s on s.id = b.shop_id where lower(b.email)=$1 and not b.deleted and b.active", [email]))[0];
const wait = () => new Promise((resolve) => setTimeout(resolve, 400));

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  if (body.action === "logout") { await clearSession("barber"); return ok(); }
  const email = text(body.email, 160).toLowerCase();
  // ——— ¿Olvidaste tu contraseña? A code to the barber's email (the one the owner gave him), 10 minutes. ———
  if (body.action === "forgot") {
    if (!isEmail(email)) return fail("Revisa tu correo.");
    if (!mailReady()) return fail("El envío de correos no está disponible. Pídele a la dueña que te cambie la contraseña.", 503);
    const row = await findBarber(email);
    await wait();
    if (row) {
      try { await sendOwnerCode(email, row.shop_name, "barber-reset"); } catch (error) { return fail(error instanceof Error ? error.message : "No pudimos enviar el código.", 429); }
    }
    return ok({ sent: true, emailHint: maskEmail(email) });
  }
  if (body.action === "reset") {
    const code = text(body.code, 10).replace(/\D/g, "");
    const password = text(body.password, 200);
    if (password.length < 6) return fail("La nueva contraseña debe tener al menos 6 caracteres.");
    const row = isEmail(email) ? await findBarber(email) : undefined;
    const check = await guarded("barber", email, async () => Boolean(row) && code.length === 6 && (await checkOwnerCode(email, code, "barber-reset")));
    if (check.locked) return fail(check.locked, 429);
    if (!check.ok || !row) return fail("Código incorrecto o vencido.", 401);
    await q("update bm_barbers set password_hash=$1 where id=$2 and shop_id=$3", [hashPassword(password), row.id, row.shop_id]);
    const token = await setSession({ role: "barber", id: Number(row.id), s: Number(row.shop_id) });
    return ok({ token: body.app ? token : undefined });
  }
  // A barber email is unique on the whole platform, so it also tells us the shop.
  const row = isEmail(email) ? await findBarber(email) : undefined;
  await wait();
  // 5 failures → 15 minutes locked for this email from this IP (unknown emails count the same).
  const check = await guarded("barber", email || "-", async () => Boolean(row) && checkPassword(text(body.password, 200), row?.password_hash));
  if (check.locked) return fail(check.locked, 429);
  if (!check.ok || !row) return fail("Correo o contraseña incorrectos.", 401);
  const token = await setSession({ role: "barber", id: Number(row.id), s: Number(row.shop_id) });
  // The Android app keeps the token (its frame cannot use the site's cookie).
  return ok({ token: body.app ? token : undefined });
}
