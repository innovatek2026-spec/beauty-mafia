import { availability } from "@/lib/availability";
import { getBarber } from "@/lib/data";
import { serviceForBooking } from "@/lib/pro-services";
import { publicShop } from "@/lib/guard";
import { fail, int, ok } from "@/lib/http";
import { isSuspended, isUnpublished } from "@/lib/shop";
import { isDate } from "@/lib/time";

export const dynamic = "force-dynamic";

// GET /api/availability?shop=<slug>&barber=<id>&service=<id>&date=YYYY-MM-DD
export async function GET(request: Request) {
  const url = new URL(request.url);
  const shop = await publicShop(url.searchParams.get("shop"));
  if (!shop) return fail("Salón no encontrada.", 404);
  if (isUnpublished(shop)) return fail("Esta página de reservas todavía no está publicada.", 403);
  if (isSuspended(shop)) return fail("Este salón no está recibiendo reservas en línea.", 403);
  const date = url.searchParams.get("date");
  if (!isDate(date)) return fail("Fecha no válida.");
  const barber = await getBarber(shop.id, int(url.searchParams.get("barber")));
  if (!barber || !barber.active) return fail("Esa profesional no está disponible.", 404);
  // Negative id = one of her own approved services; a salon service only while she has none of her own.
  const service = await serviceForBooking(shop.id, barber.id, url.searchParams.get("service"));
  if (!service) return fail("Ese servicio no está disponible.", 404);
  return ok(await availability({ barber, duration: Number(service.duration), date, step: shop.slotStep, bookingDays: shop.bookingDays }));
}
