import { isBusinessType } from "@/lib/business";
import { barberLimitError, billingInfo, cancelSubscription, startCheckout, syncSubscription } from "@/lib/billing";
import { cashReport, completeBooking, deleteProduct, earningsData, listProducts, looseSale, lostClients, markInvited, rewardPhones, saveProduct, saveStamps, setCommission } from "@/lib/caja";
import { connectMp, depositStatus, disconnectMp, expireHolds, saveDepositConfig, ShopMpError } from "@/lib/deposit";
import { clearSession } from "@/lib/auth";
import { clipChoice } from "@/lib/clips";
import { cleanSchedule, getBarbers, getBlocks, getBookings, getServices } from "@/lib/data";
import { q, tx } from "@/lib/db";
import { ownerContext } from "@/lib/guard";
import { fail, int, ok, text, toChileMobile } from "@/lib/http";
import { addBlock, idOf, ownImage, setBookingStatus } from "@/lib/manage";
import { mailReady } from "@/lib/mail";
import { cancelPreapproval, mpReady } from "@/lib/mercadopago";
import { isEmail } from "@/lib/owner";
import { hashPassword } from "@/lib/passwords";
import { superEmail } from "@/lib/platform";
import { confirmBooking } from "@/lib/confirm";
import { clientProfile, manualBooking, markReminded, moveBooking, saveClientNote, staffSlots } from "@/lib/staff";
import { checkOwnerCode, maskEmail, sendOwnerCode } from "@/lib/owner";
import { guarded } from "@/lib/ratelimit";
import { addDays, todayInChile } from "@/lib/time";
import { DEFAULT_GREETING, waBotEnabled, waStatus } from "@/lib/whatsapp";
import type { Settings } from "@/lib/types";
import { noticeInfo, refreshWalletClass, sendWalletNotice, staffWalletLink, syncWalletForBooking, walletOffered, walletReady } from "@/lib/wallet";
import { clientList, clientsCsv } from "@/lib/clients";
import { themeToSave } from "@/lib/theme";
import { shopLook } from "@/lib/shop";
import { after, NextResponse } from "next/server";
import { sendStampCode, StampCodeError } from "@/lib/stamp-code";
import { decide, listProServices, ownerRemove } from "@/lib/pro-services";

export const dynamic = "force-dynamic";

const origin = (request: Request) => {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? url.host;
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
};

export async function GET(request: Request) {
  const ctx = await ownerContext();
  if (!ctx) return fail("Inicia sesión.", 401);
  const shopId = ctx.shop.id;
  const url = new URL(request.url);
  const today = todayInChile();
  const past = url.searchParams.get("past") === "1";
  // Back from Mercado Pago's checkout: read the subscription right away.
  if (url.searchParams.get("sync") === "1") await syncSubscription(shopId, 15_000).catch((error) => console.error("billing sync failed", error));
  await expireHolds(null, shopId).catch(() => 0);
  const [barbers, services, blocks, bookings, whatsapp, billing, products, rewards, deposit, proServices] = await Promise.all([
    getBarbers(shopId),
    getServices(shopId),
    getBlocks(shopId, today, addDays(today, 400)),
    // Not "past": from a week back, for the agenda's week (the list itself starts today).
    getBookings(shopId, past ? addDays(today, -60) : addDays(today, -7), past ? addDays(today, -1) : addDays(today, 120)),
    // The central bot's settings only exist when it is switched on (off on the SaaS).
    waBotEnabled() ? waStatus(shopId).catch((error) => { console.error("wa status failed", error); return null; }) : Promise.resolve(null),
    billingInfo(shopId),
    listProducts(shopId),
    rewardPhones(shopId, ctx.shop.stampsEvery),
    depositStatus(shopId),
    listProServices(shopId),
  ]);
  const { ownerEmail, ...settings } = ctx.shop;
  return ok({ today, settings: { ...settings, ownerEmail }, superAdmin: Boolean(ctx.session.sa), look: shopLook(ctx.shop), mailReady: mailReady(), walletReady: walletReady(), barbers, services, blocks, bookings, whatsapp, billing, products, rewards, deposit, proServices });
}

export async function POST(request: Request) {
  const ctx = await ownerContext();
  if (!ctx) return fail("Inicia sesión.", 401);
  const body = await request.json().catch(() => null);
  if (!body) return fail("Solicitud no válida.");
  const result = await run(ctx.shop, body, request);
  if (typeof result === "string") return fail(result);
  if (result && typeof result.failStatus === "number") {
    if (typeof result.retryIn === "number" && result.retryIn > 0) return NextResponse.json({ error: String(result.error), retryIn: result.retryIn }, { status: result.failStatus, headers: { "Cache-Control": "no-store" } });
    return fail(String(result.error), result.failStatus);
  }
  return ok(result ?? { ok: true });
}

type Result = string | null | Record<string, unknown>;

/** undefined = not sent; null = cleared; else a real point (Chile or anywhere: -90..90, -180..180). */
function parseCoords(lat: unknown, lng: unknown): { lat: number; lng: number } | null | undefined | string {
  if (lat === undefined && lng === undefined) return undefined;
  const blank = (v: unknown) => v === null || v === "" || (typeof v === "string" && !v.trim());
  if (blank(lat) && blank(lng)) return null;
  const a = Number(typeof lat === "string" ? lat.replace(",", ".") : lat);
  const b = Number(typeof lng === "string" ? lng.replace(",", ".") : lng);
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180 || (a === 0 && b === 0)) return "Revisa las coordenadas (ej: -37.4697, -72.3537).";
  return { lat: Math.round(a * 1e6) / 1e6, lng: Math.round(b * 1e6) / 1e6 };
}

async function run(shop: Settings, body: Record<string, unknown>, request: Request): Promise<Result> {
  const shopId = shop.id;
  switch (body.action) {
    case "saveSettings": {
      const shopName = text(body.shopName, 60);
      if (shopName.length < 2) return "Escribe el nombre del salón.";
      // The shop's own WhatsApp (required): the page's WhatsApp buttons open it.
      const whatsapp = toChileMobile(text(body.whatsapp, 30));
      if (!whatsapp) return text(body.whatsapp, 30) ? "Revisa el WhatsApp del salón: debe ser un celular chileno (ej: +56 9 4426 8291)." : "Escribe el WhatsApp del salón (ej: +56 9 4426 8291).";
      const ownerEmail = text(body.ownerEmail, 160).toLowerCase();
      if (!isEmail(ownerEmail)) return "Revisa el correo de la dueña.";
      if (ownerEmail !== shop.ownerEmail.toLowerCase() && ownerEmail === superEmail()) return "Ese correo no está disponible.";
      const slotStep = [10, 15, 20, 30, 45, 60].includes(int(body.slotStep)) ? int(body.slotStep) : 30;
      const bookingDays = Math.min(120, Math.max(7, int(body.bookingDays) || 30));
      // Optional coordinates of the shop (Google Wallet "nearby"): both or none.
      const coords = parseCoords(body.lat, body.lng);
      if (typeof coords === "string") return coords;
      try {
        await q("update bm_shops set shop_name=$1, tagline=$2, city=$3, address=$4, whatsapp=$5, instagram=$6, owner_email=$7, slot_step=$8, booking_days=$9, business_type=coalesce($11, business_type), updated_at=now() where id=$10",
          [shopName, text(body.tagline, 120), text(body.city, 60), text(body.address, 160), whatsapp, text(body.instagram, 60).replace(/^@/, ""), ownerEmail, slotStep, bookingDays, shopId, isBusinessType(body.businessType) ? body.businessType : null]);
        // Older panels don't send coordinates: keep the saved ones.
        if (coords !== undefined) await q("update bm_shops set lat=$1, lng=$2 where id=$3", [coords?.lat ?? null, coords?.lng ?? null, shopId]);
      } catch (error) {
        if ((error as { code?: string }).code === "23505") return "Ese correo ya es dueña de otro salón.";
        throw error;
      }
      // Google Wallet: a new name or new coordinates update the shop's loyalty class now (after the answer,
      // best effort; a Wallet error never fails the save).
      const coordsChanged = coords !== undefined && ((coords?.lat ?? null) !== shop.lat || (coords?.lng ?? null) !== shop.lng);
      if (shopName !== shop.shopName || coordsChanged) { const site = origin(request); after(() => refreshWalletClass(shopId, site).then(() => undefined)); }
      return null;
    }
    case "saveTheme": {
      // Colores: a palette, own colours (checked for contrast here too), or back to the original look.
      const theme = themeToSave(body.reset === true ? null : { preset: body.preset as string | null, accent: body.accent as string | null, bg: body.bg as string | null });
      if ("error" in theme) return theme.error;
      await q("update bm_shops set theme_preset=$1, theme_accent=$2, theme_bg=$3, updated_at=now() where id=$4", [theme.preset, theme.accent, theme.bg, shopId]);
      // Google Wallet: the pass background/accent follow the shop's colours (best effort, after the answer).
      const site = origin(request);
      after(() => refreshWalletClass(shopId, site).then(() => undefined));
      return { ok: true, theme };
    }
    case "saveWhatsapp": {
      const greeting = typeof body.greeting === "string" ? body.greeting.replace(/\r/g, "").trim().slice(0, 900) : "";
      // Saving the default text stores nothing, so future default changes reach it.
      await q("update bm_shops set wa_enabled=$1, wa_greeting=$2, updated_at=now() where id=$3", [body.enabled !== false, greeting === DEFAULT_GREETING ? "" : greeting, shopId]);
      return null;
    }
    case "setPassword": {
      const password = text(body.password, 200);
      if (password.length < 8) return "Usa al menos 8 caracteres.";
      await q("update bm_shops set owner_password=$1 where id=$2", [hashPassword(password), shopId]);
      return null;
    }
    case "saveBarber": {
      const id = idOf(body.id);
      const name = text(body.name, 60);
      if (name.length < 2) return "Escribe el nombre de la profesional.";
      const email = text(body.email, 160).toLowerCase();
      if (email && !isEmail(email)) return "Revisa el correo de la profesional.";
      const password = text(body.password, 200);
      if (password && password.length < 6) return "La contraseña de la profesional debe tener al menos 6 caracteres.";
      const phoneRaw = text(body.phone, 30);
      const phone = phoneRaw ? toChileMobile(phoneRaw) : "";
      if (phone === null) return "Revisa el WhatsApp de la profesional: debe ser un celular chileno (ej: +56 9 1234 5678).";
      const photoId = await ownImage(shopId, body.photoId);
      const schedule = JSON.stringify(cleanSchedule(body.schedule));
      const commission = body.commission === undefined || body.commission === "" ? null : int(body.commission);
      if (commission !== null && !(commission >= 0 && commission <= 100)) return "La comisión va de 0 a 100 %.";
      const limit = await barberLimitError(shopId, id, body.active !== false);
      if (limit) return limit;
      try {
        if (id) {
          const rows = await q("update bm_barbers set name=$1, specialty=$2, bio=$3, photo_id=$4, active=$5, schedule=$6, email=nullif($7,''), phone=$10 where id=$8 and shop_id=$9 and not deleted returning id",
            [name, text(body.specialty, 60), text(body.bio, 280), photoId, body.active !== false, schedule, email, id, shopId, phone]);
          if (!rows.length) return "Esa profesional no existe.";
          if (commission !== null) await q("update bm_barbers set commission=$1 where id=$2 and shop_id=$3", [commission, id, shopId]);
          if (password) await q("update bm_barbers set password_hash=$1 where id=$2 and shop_id=$3", [hashPassword(password), id, shopId]);
          if (!email) await q("update bm_barbers set password_hash=null where id=$1 and shop_id=$2", [id, shopId]);
        } else {
          await q("insert into bm_barbers (shop_id, name, specialty, bio, photo_id, active, schedule, email, password_hash, phone, commission, sort) values ($1,$2,$3,$4,$5,$6,$7,nullif($8,''),$9,$10,$11,(select coalesce(max(sort),0)+1 from bm_barbers where shop_id=$1))",
            [shopId, name, text(body.specialty, 60), text(body.bio, 280), photoId, body.active !== false, schedule, email, email && password ? hashPassword(password) : null, phone, commission ?? 50]);
        }
      } catch (error) {
        if ((error as { code?: string }).code === "23505") return "Ese correo ya lo usa otra profesional.";
        throw error;
      }
      return null;
    }
    case "deleteBarber": {
      const id = idOf(body.id);
      const [future] = await q<{ n: number }>("select count(*)::int n from bm_bookings where barber_id=$1 and shop_id=$2 and day >= $3 and status='confirmada'", [id, shopId, todayInChile()]);
      if (Number(future?.n) > 0 && !body.force) return `Esta profesional tiene ${future.n} reserva(s) por venir. Cancélalas primero o márcalo como inactivo.`;
      await q("update bm_barbers set deleted=true, active=false, email=null, password_hash=null where id=$1 and shop_id=$2", [id, shopId]);
      return null;
    }
    case "saveService": {
      const id = idOf(body.id);
      const name = text(body.name, 60);
      const price = int(body.price);
      const duration = int(body.duration);
      if (name.length < 2) return "Escribe el nombre del servicio.";
      if (!(price >= 0 && price <= 10_000_000)) return "Revisa el precio.";
      if (!(duration >= 5 && duration <= 600)) return "La duración debe estar entre 5 y 600 minutos.";
      const values = [name, text(body.description, 140), price, duration, await ownImage(shopId, body.photoId), text(body.caption, 60), body.active !== false, clipChoice(body.clip)];
      if (id) {
        const rows = await q("update bm_services set name=$1, description=$2, price=$3, duration=$4, photo_id=$5, caption=$6, active=$7, clip=$8 where id=$9 and shop_id=$10 and not deleted returning id", [...values, id, shopId]);
        if (!rows.length) return "Ese servicio no existe.";
      } else {
        await q("insert into bm_services (name, description, price, duration, photo_id, caption, active, clip, shop_id, sort) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,(select coalesce(max(sort),0)+1 from bm_services where shop_id=$9))", [...values, shopId]);
      }
      return null;
    }
    // ——— Servicios de cada profesional: aprobar / rechazar sus solicitudes, o quitar uno ———
    case "approveProService":
      return decide(shopId, idOf(body.id), true, null);
    case "rejectProService":
      return decide(shopId, idOf(body.id), false, body.note);
    case "removeProService":
      return ownerRemove(shopId, idOf(body.id));
    case "deleteService":
      await q("update bm_services set deleted=true, active=false where id=$1 and shop_id=$2", [idOf(body.id), shopId]);
      return null;
    case "move": {
      const table = body.kind === "service" ? "bm_services" : "bm_barbers";
      const rows = await q<{ id: number }>(`select id from ${table} where shop_id=$1 and not deleted order by sort, id`, [shopId]);
      const ids = rows.map((r) => Number(r.id));
      const at = ids.indexOf(idOf(body.id));
      const to = at + (int(body.delta) < 0 ? -1 : 1);
      if (at < 0 || to < 0 || to >= ids.length) return null;
      [ids[at], ids[to]] = [ids[to], ids[at]];
      for (const [i, id] of ids.entries()) await q(`update ${table} set sort=$1 where id=$2 and shop_id=$3`, [i, id, shopId]);
      return null;
    }
    case "addBlock":
      return addBlock(shopId, body, idOf(body.barberId) || null);
    case "deleteBlock":
      await q("delete from bm_blocks where id=$1 and shop_id=$2", [idOf(body.id), shopId]);
      return null;
    case "setBookingStatus":
    {
      const id = idOf(body.id);
      const r = await setBookingStatus(shopId, id, body.status);
      if (r === null) after(() => syncWalletForBooking(shopId, id).then(() => undefined));
      return r;
    }
    case "confirmBooking": {
      const result = await confirmBooking(shopId, idOf(body.id));
      return typeof result === "string" ? result : { ok: true, ...result };
    }
    // ——— Agenda tools (same as the barber app, for any barber of the shop) ———
    case "manualBooking":
      return manualBooking(shop, idOf(body.barberId), body).then((r) => (typeof r === "string" ? r : { ok: true, ...r }));
    case "slots":
      return staffSlots(shop, idOf(body.barberId), body.date, body.duration, idOf(body.ignoreId) || undefined);
    case "moveBooking": {
      const r = await moveBooking(shop, idOf(body.id), body);
      return typeof r === "string" ? r : { ok: true, ...r };
    }
    case "markReminded":
      return markReminded(shopId, idOf(body.id));
    case "clientProfile": {
      const r = await clientProfile(shopId, body.phone, body.name, shop.stampsEvery);
      if (typeof r === "string") return { failStatus: 404, error: r };
      return { ...r, wallet: Boolean(r.phone && r.stamps) && walletOffered(shop), ...(await noticeInfo(shop, r.phone)), bookUrl: `${origin(request)}/${shop.slug}/reservar` };
    }
    // ——— Clientes (registry of the whole shop) and "Avisar en su Wallet" ———
    case "clientList":
      return clientList(shop);
    case "clientsCsv":
      return clientsCsv(shop);
    case "walletNotice":
      return sendWalletNotice(shop, body.phone, body.message, { role: "owner", id: null, name: "Dueña" });
    case "walletLink": {
      return staffWalletLink(shop, body.phone, origin(request));
    }
    case "saveClientNote":
      return saveClientNote(shopId, body.phone, body.name, body.note);
    case "earnings":
      return earningsData(shopId);
    // ——— Caja y comisiones, productos ———
    case "completeBooking": {
      const id = idOf(body.id);
      const r = await completeBooking(shop, id, body);
      // Google Wallet: the client's pass gets the new stamps (never blocks or breaks the Realizada).
      if (typeof r !== "string") after(() => syncWalletForBooking(shopId, id).then(() => undefined));
      return r;
    }
    // ——— Sello verificado: random code to the booker's WhatsApp (and their /cita link) ———
    case "sendStampCode":
      try { return await sendStampCode(shop, idOf(body.id), { role: "owner", id: null }); }
      catch (error) { if (error instanceof StampCodeError) return { failStatus: error.status, error: error.message, retryIn: error.retryIn }; throw error; }
    case "cashReport":
      return cashReport(shopId, body.period, body.date);
    case "setCommission":
      return setCommission(shopId, idOf(body.barberId), body.pct);
    case "saveProduct":
      return saveProduct(shopId, body);
    case "deleteProduct":
      return deleteProduct(shopId, idOf(body.id));
    case "looseSale":
      return looseSale(shopId, body);
    // ——— Clientes que no vuelven, sellos ———
    case "lostClients":
      return lostClients(shopId, body.days);
    case "markInvited":
      return markInvited(shopId, body.phone);
    case "saveStamps":
      return saveStamps(shopId, body.every);
    // ——— Abono al reservar (the shop's own Mercado Pago) ———
    case "connectMp":
      try {
        const account = await connectMp(shopId, body.token);
        return { ok: true, ...account };
      } catch (error) {
        if (error instanceof ShopMpError) return { failStatus: error.status === 502 ? 502 : 400, error: error.message };
        throw error;
      }
    case "disconnectMp":
      await disconnectMp(shopId);
      return null;
    case "saveDeposit":
      return saveDepositConfig(shopId, body.mode, body.value);
    // ——— Verify the owner's email (publishes the page) ———
    case "sendVerification": {
      if (shop.emailVerified) return { ok: true, verified: true };
      if (!mailReady()) return "El envío de correos no está disponible.";
      try { await sendOwnerCode(shop.ownerEmail, shop.shopName, "verify"); } catch (error) { return { failStatus: 429, error: error instanceof Error ? error.message : "No pudimos enviar el código." }; }
      return { ok: true, emailHint: maskEmail(shop.ownerEmail) };
    }
    case "verifyEmail": {
      if (shop.emailVerified) return { ok: true, verified: true };
      const code = text(body.code, 10).replace(/\D/g, "");
      const check = await guarded("verify", shop.ownerEmail, async () => code.length === 6 && (await checkOwnerCode(shop.ownerEmail, code, "verify")));
      if (check.locked) return { failStatus: 429, error: check.locked };
      if (!check.ok) return { failStatus: 401, error: "Código incorrecto o vencido." };
      await q("update bm_shops set email_verified_at = now(), updated_at = now() where id = $1", [shopId]);
      return { ok: true, verified: true };
    }
    case "deleteBooking":
      await q("delete from bm_bookings where id=$1 and shop_id=$2", [idOf(body.id), shopId]);
      return null;
    // ——— Plan y pago ———
    case "checkout": {
      const result = await startCheckout(shopId, shop.shopName, body.plan, body.payerEmail, origin(request));
      return result.ok ? { ok: true, url: result.url } : { failStatus: result.status ?? 400, error: result.error };
    }
    case "cancelSubscription": {
      const result = await cancelSubscription(shopId);
      return result.ok ? null : result.error;
    }
    case "syncBilling": {
      const result = await syncSubscription(shopId).catch(() => ({ ok: false as const, error: "No pudimos consultar Mercado Pago." }));
      return result.ok ? null : result.error;
    }
    // ——— Borrar el salón (pide escribir su enlace) ———
    case "deleteShop": {
      if (shop.exempt) return "El salón de demostración no se puede borrar.";
      if (text(body.confirm, 60) !== shop.slug) return `Para borrarla escribe exactamente: ${shop.slug}`;
      const [sub] = await q<{ mp_status: string | null; mp_preapproval_id: string | null }>("select mp_status, mp_preapproval_id from bm_subscriptions where shop_id = $1", [shopId]);
      if (sub?.mp_status === "authorized") return "Primero cancela tu suscripción en «Plan y pago».";
      // An unfinished Mercado Pago checkout is closed so it can never be paid for a shop that no longer exists.
      if (sub?.mp_preapproval_id && sub.mp_status === "pending" && mpReady()) await cancelPreapproval(sub.mp_preapproval_id).catch(() => undefined);
      await tx(async (client) => {
        for (const table of ["bm_barber_services", "bm_barber_devices", "bm_client_notes", "bm_sales", "bm_bookings", "bm_products", "bm_blocks", "bm_payments", "bm_subscriptions"]) await client.query(`delete from ${table} where shop_id = $1`, [shopId]);
        await client.query("delete from bm_barbers where shop_id = $1", [shopId]);
        await client.query("delete from bm_services where shop_id = $1", [shopId]);
        await client.query("delete from bm_images where shop_id = $1", [shopId]);
        await client.query("update bm_wa_chats set shop_id = null where shop_id = $1", [shopId]);
        await client.query("delete from bm_shops where id = $1 and not exempt", [shopId]);
      });
      await clearSession("owner");
      return null;
    }
    default:
      return "Acción no válida.";
  }
}
