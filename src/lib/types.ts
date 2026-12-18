export type DayHours = { open: boolean; start: string; end: string; breaks: { start: string; end: string }[] };
export type Schedule = DayHours[]; // index 0 = Sunday
export type PlanStatus = "trial" | "active" | "suspended";
export type Settings = { id: number; slug: string; shopName: string; tagline: string; city: string; address: string; whatsapp: string; instagram: string; ownerEmail: string; slotStep: number; bookingDays: number; planStatus: PlanStatus; exempt: boolean; emailVerified: boolean;
  /** Tarjeta de sellos: every N realizadas, 1 free (0 = off). */ stampsEvery: number;
  /** Abono al reservar: off | fixed ($) | percent (%), and whether the shop's own Mercado Pago is connected. */ depositMode: DepositMode; depositValue: number; mpConnected: boolean;
  /** Optional coordinates of the shop (Google Wallet merchantLocations; null = not set). */ lat: number | null; lng: number | null;
  /** Colores (src/lib/theme.ts): palette id and/or own colours, null = the original look. */ themePreset: string | null; themeAccent: string | null; themeBg: string | null;
  /** Logo (square image in bm_images), null = initials badge. */ logoId: number | null;
  /** Kind of beauty business (src/lib/business.ts). */ businessType: string };
/** How a shop's pages look: CSS variables of its colours (empty = original), its logo url ("" = none) and initials for the badge. */
export type ShopLook = { vars: Record<string, string>; panelVars: Record<string, string>; logo: string; initials: string; themeColor: string };
export type DepositMode = "off" | "fixed" | "percent";
export type PayMethod = "efectivo" | "transferencia" | "tarjeta" | "otro";
export type Barber = { id: number; shopId: number; name: string; specialty: string; bio: string; photo: string; photoId: number | null; sort: number; active: boolean; schedule: Schedule; email: string; phone: string; hasLogin: boolean; commission: number };
export type Service = { id: number; name: string; description: string; price: number; duration: number; photo: string; photoId: number | null; caption: string; sort: number; active: boolean;
  /** Clip de referencia as stored: null = automatic (by name), "none" = use the photo, or a library clip id (src/lib/clips.ts). */ clip: string | null };
export type Block = { id: number; barberId: number | null; startDate: string; endDate: string; startTime: string | null; endTime: string | null; reason: string };
export type Booking = {
  id: number; barberId: number; serviceId: number | null; barberName: string; serviceName: string; price: number; duration: number; date: string; time: string; endTime: string;
  name: string; phone: string; email: string; status: "confirmada" | "realizada" | "cancelada" | "pendiente_pago"; createdAt: string; code: string; waConfirmed?: boolean;
  /** The barber confirmed the booking (and the client got the confirmation by WhatsApp or the share sheet). */
  barberConfirmed?: boolean; confirmChannel?: string | null;
  /** Added by hand by the barber/owner (walk-in) instead of the online page. */
  source?: "online" | "manual";
  /** The day-before reminder was sent (the barber opened WhatsApp with it). */
  reminded?: boolean;
  /** Caja (set when marked "Realizada" with payment). */
  payMethod?: PayMethod | null; charged?: number | null; tip?: number; freeReward?: boolean; productsTotal?: number;
  /** Abono online: amount and none | pending | paid | expired | paid_late. */
  depositAmount?: number; depositStatus?: string; holdUntil?: string | null;
  /** The client's own link (/cita/<token>): "Voy" / "Cancelar". */
  rsvpToken?: string; rsvp?: "voy" | "cancelo" | null;
  /** Sello verificado: the visit counts as a stamp; how it was checked ("codigo", "sin_sello", "anterior" = before codes). */
  stampOk?: boolean; stampCheck?: "codigo" | "sin_sello" | "anterior" | null;
};
export type PublicBarber = Pick<Barber, "id" | "name" | "specialty" | "bio" | "photo"> & { workDays: boolean[];
  /** Her own approved services (negative ids, src/lib/pro-services.ts); absent = she offers the salon's services. */ services?: PublicService[] };
export type PublicService = Pick<Service, "id" | "name" | "description" | "price" | "duration" | "photo" | "caption"> & {
  /** The clip the booking page plays (already resolved: null = show the photo). */ clip: string | null;
  /** A professional's own service: the salon service it was copied from (null = her own creation). */ baseId?: number | null };
export type PublicSettings = Pick<Settings, "slug" | "shopName" | "tagline" | "city" | "address" | "whatsapp" | "instagram" | "bookingDays"> & { deposit: { mode: DepositMode; value: number } | null; look: ShopLook };
export type Product = { id: number; name: string; price: number; stock: number | null; active: boolean };
