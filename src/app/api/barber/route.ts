import { confirmBooking } from "@/lib/confirm";
import { cleanSchedule, getBlocks, getBookings, getServices } from "@/lib/data";
import { q } from "@/lib/db";
import { barberContext } from "@/lib/guard";
import { fail, ok, text, toChileMobile } from "@/lib/http";
import { addBlock, idOf, ownImage, setBookingStatus } from "@/lib/manage";
import { hashPassword } from "@/lib/passwords";
import { bookingPush, fcmReady, registerDevice, sendBarberPush, unregisterDevice } from "@/lib/push";
import { isSuspended, shopLook } from "@/lib/shop";
import { noticeInfo, sendWalletNotice, staffWalletLink, syncWalletForBooking, walletOffered } from "@/lib/wallet";
import { clientList } from "@/lib/clients";
import { after, NextResponse } from "next/server";
import { sendStampCode, StampCodeError } from "@/lib/stamp-code";
import { completeBooking, earningsData, listProducts, lostClients, markInvited, rewardPhones } from "@/lib/caja";
import { expireHolds } from "@/lib/deposit";
import { clientProfile, manualBooking, markReminded, moveBooking, saveClientNote, staffSlots } from "@/lib/staff";
import { addDays, todayInChile } from "@/lib/time";
import { dismissRejected, listProServices, requestDelete, requestSave, staffServiceList, withdrawRequest } from "@/lib/pro-services";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await barberContext();
  if (!ctx) return fail("Inicia sesión.", 401);
  const { shop, barber } = ctx;
  const today = todayInChile();
  await expireHolds(null, shop.id).catch(() => 0);
  const [blocks, bookings, [latest], services, products, rewards, myServices] = await Promise.all([
    getBlocks(shop.id, today, addDays(today, 400), barber.id),
    // From two weeks back: the agenda shows the past days of the week too.
    getBookings(shop.id, addDays(today, -14), addDays(today, 120), barber.id),
    q<{ id: number }>("select coalesce(max(id), 0)::int id from bm_bookings where shop_id = $1 and barber_id = $2", [shop.id, barber.id]),
    getServices(shop.id, true),
    listProducts(shop.id, true),
    rewardPhones(shop.id, shop.stampsEvery),
    listProServices(shop.id, barber.id),
  ]);
  const catalog = services.map((s) => ({ id: s.id, name: s.name, description: s.description, price: s.price, duration: s.duration }));
  // Agendar a mano: her own approved services when she has them, else the salon's.
  const bookable = await staffServiceList(shop.id, barber.id, catalog.map(({ description: _d, ...s }) => s));
  return ok({ today, shopName: shop.shopName, shopSlug: shop.slug, look: shopLook(shop), suspended: isSuspended(shop), address: [shop.address, shop.city].filter(Boolean).join(", "), barber, blocks, bookings, latestId: Number(latest?.id) || 0, push: fcmReady(),
    slotStep: shop.slotStep, services: bookable, catalog, myServices, products, rewards, stampsEvery: shop.stampsEvery });
}

export async function POST(request: Request) {
  const ctx = await barberContext();
  if (!ctx) return fail("Inicia sesión.", 401);
  const { shop, barber } = ctx;
  const body = await request.json().catch(() => null);
  if (!body) return fail("Solicitud no válida.");
  // Read-only tools keep working while the shop is suspended.
  const free = ["logout", "registerDevice", "unregisterDevice", "setPassword", "slots", "clientProfile", "earnings", "lostClients", "clientList"];
  if (isSuspended(shop) && !free.includes(String(body.action))) return fail("El salón tiene el plan suspendido. Avísale a la dueña.", 403);
  let error: string | null = null;
  switch (body.action) {
    case "saveProfile": {
      const name = text(body.name, 60);
      if (name.length < 2) { error = "Escribe tu nombre."; break; }
      // His own WhatsApp (optional). Older app versions do not send it: keep the saved one.
      let phone = barber.phone;
      if (typeof body.phone === "string") {
        const raw = text(body.phone, 30);
        const parsed = raw ? toChileMobile(raw) : "";
        if (parsed === null) { error = "Revisa tu WhatsApp: debe ser un celular chileno (ej: +56 9 1234 5678)."; break; }
        phone = parsed;
      }
      const photoId = body.photoId === null ? null : (await ownImage(shop.id, body.photoId)) ?? barber.photoId;
      await q("update bm_barbers set name=$1, specialty=$2, bio=$3, photo_id=$4, phone=$5 where id=$6 and shop_id=$7", [name, text(body.specialty, 60), text(body.bio, 280), photoId, phone, barber.id, shop.id]);
      break;
    }
    // ——— Mis servicios: every new service or change waits for the owner's approval ———
    case "saveMyService":
      error = await requestSave(shop.id, barber.id, body);
      break;
    case "deleteMyService":
      error = await requestDelete(shop.id, barber.id, idOf(body.id));
      break;
    case "withdrawMyService":
      error = await withdrawRequest(shop.id, barber.id, idOf(body.id));
      break;
    case "dismissMyService":
      error = await dismissRejected(shop.id, barber.id, idOf(body.id));
      break;
    case "saveSchedule":
      await q("update bm_barbers set schedule=$1 where id=$2 and shop_id=$3", [JSON.stringify(cleanSchedule(body.schedule)), barber.id, shop.id]);
      break;
    case "addBlock":
      error = await addBlock(shop.id, body, barber.id);
      break;
    case "deleteBlock":
      await q("delete from bm_blocks where id=$1 and barber_id=$2 and shop_id=$3", [idOf(body.id), barber.id, shop.id]);
      break;
    case "setBookingStatus":
      error = await setBookingStatus(shop.id, idOf(body.id), body.status, barber.id);
      if (!error) { const id = idOf(body.id); after(() => syncWalletForBooking(shop.id, id).then(() => undefined)); }
      break;
    case "confirmBooking": {
      const result = await confirmBooking(shop.id, idOf(body.id), barber.id);
      if (typeof result === "string") return fail(result);
      return ok({ ok: true, ...result });
    }
    // ——— Agenda tools ———
    case "manualBooking": {
      const result = await manualBooking(shop, barber.id, body);
      if (typeof result === "string") return fail(result);
      return ok({ ok: true, ...result });
    }
    case "slots": {
      const result = await staffSlots(shop, barber.id, body.date, body.duration, idOf(body.ignoreId) || undefined);
      return typeof result === "string" ? fail(result) : ok(result);
    }
    case "moveBooking": {
      const result = await moveBooking(shop, idOf(body.id), body, barber.id);
      return typeof result === "string" ? fail(result) : ok({ ok: true, ...result });
    }
    case "markReminded":
      error = await markReminded(shop.id, idOf(body.id), barber.id);
      break;
    case "clientProfile": {
      const result = await clientProfile(shop.id, body.phone, body.name, shop.stampsEvery);
      if (typeof result === "string") return fail(result, 404);
      const url = new URL(request.url);
      const site = `${request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "")}://${request.headers.get("x-forwarded-host") ?? url.host}`;
      return ok({ ...result, wallet: Boolean(result.phone && result.stamps) && walletOffered(shop), ...(await noticeInfo(shop, result.phone, barber.id)), bookUrl: `${site}/${shop.slug}/reservar` });
    }
    // ——— Clientes: only his own (at least one booking with him) ———
    case "clientList":
      return ok(await clientList(shop, barber.id));
    case "walletNotice": {
      const result = await sendWalletNotice(shop, body.phone, body.message, { role: "barber", id: barber.id, name: barber.name }, barber.id);
      if (typeof result === "string") return fail(result);
      if ("failStatus" in result) return fail(String(result.error), Number(result.failStatus));
      return ok(result);
    }
    case "walletLink": {
      const url = new URL(request.url);
      const result = await staffWalletLink(shop, body.phone, `${request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "")}://${request.headers.get("x-forwarded-host") ?? url.host}`);
      return typeof result === "string" ? fail(result) : ok(result);
    }
    case "saveClientNote":
      error = await saveClientNote(shop.id, body.phone, body.name, body.note);
      break;
    case "earnings":
      return ok(await earningsData(shop.id, barber.id));
    case "completeBooking": {
      const id = idOf(body.id);
      const result = await completeBooking(shop, id, body, barber.id);
      if (typeof result !== "string") after(() => syncWalletForBooking(shop.id, id).then(() => undefined));
      return typeof result === "string" ? fail(result) : ok(result);
    }
    // ——— Sello verificado: random code to the booker's WhatsApp (and their /cita link) ———
    case "sendStampCode":
      try { return ok(await sendStampCode(shop, idOf(body.id), { role: "barber", id: barber.id }, barber.id)); }
      catch (e) {
        if (!(e instanceof StampCodeError)) throw e;
        return NextResponse.json({ error: e.message, ...(e.retryIn ? { retryIn: e.retryIn } : {}) }, { status: e.status, headers: { "Cache-Control": "no-store" } });
      }
    case "lostClients":
      return ok(await lostClients(shop.id, body.days, barber.id));
    case "markInvited":
      error = await markInvited(shop.id, body.phone, barber.id);
      break;
    case "setPassword": {
      const password = text(body.password, 200);
      if (password.length < 6) error = "Usa al menos 6 caracteres.";
      else await q("update bm_barbers set password_hash=$1 where id=$2 and shop_id=$3", [hashPassword(password), barber.id, shop.id]);
      break;
    }
    case "registerDevice": {
      const saved = await registerDevice(shop.id, barber.id, text(body.token, 600), text(body.platform, 20));
      return ok({ ok: saved, push: saved && fcmReady() });
    }
    case "unregisterDevice":
      await unregisterDevice(shop.id, barber.id, text(body.token, 600));
      break;
    case "testPush": {
      // A sample booking with the real look and the "venta" sound: "Camila · Esmaltado permanente · mañana 16:00".
      const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + 86_400_000));
      const sample = bookingPush({ clientName: "Camila", service: "Esmaltado permanente", date: tomorrow, time: "16:00" });
      const result = await sendBarberPush(shop.id, barber.id, { title: sample.title, body: `${sample.body} (prueba)`, data: { ...sample.data, test: "1" } });
      return ok({ ok: result.sent > 0, ...result });
    }
    default:
      error = "Acción no válida.";
  }
  return error ? fail(error) : ok();
}
