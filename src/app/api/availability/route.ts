import { availability } from "@/lib/availability";
import { getBarber } from "@/lib/data";
import { q } from "@/lib/db";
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
  const [service] = await q<{ duration: number }>("select duration from bm_services where id = $1 and shop_id = $2 and active and not deleted", [int(url.searchParams.get("service")), shop.id]);
  if (!service) return fail("Ese servicio no está disponible.", 404);
  return ok(await availability({ barber, duration: Number(service.duration), date, step: shop.slotStep, bookingDays: shop.bookingDays }));
}
