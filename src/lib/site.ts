import { getBarbers, getBlocks, getServices, publicBarber, publicService, publicSettings } from "./data";
import { publicProServices } from "./pro-services";
import type { Settings } from "./types";
import { addDays, todayInChile } from "./time";

/** Everything one shop's public pages show, in one go. */
export async function loadPublic(settings: Settings) {
  const today = todayInChile();
  const [barbers, services, own] = await Promise.all([getBarbers(settings.id, true), getServices(settings.id, true), publicProServices(settings.id)]);
  const shopBlocks = (await getBlocks(settings.id, today, addDays(today, settings.bookingDays))).filter((b) => b.barberId === null && !b.startTime);
  const closedDays: string[] = [];
  for (const block of shopBlocks) for (let d = block.startDate < today ? today : block.startDate; d <= block.endDate && closedDays.length < 400; d = addDays(d, 1)) closedDays.push(d);
  return { today, settings: publicSettings(settings), barbers: barbers.map((b) => { const mine = own.get(b.id); return mine?.length ? { ...publicBarber(b), services: mine } : publicBarber(b); }), services: services.map(publicService), closedDays };
}
