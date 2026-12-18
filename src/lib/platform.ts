// The platform's own brand (the product barbershops sign up for). Change it here only.
export const PLATFORM = {
  name: "Beauty Mafia",
  product: "Beauty Mafia · Agenda para salones",
  tagline: "La agenda online de tu salón: reservas 24/7, app para tus profesionales y confirmación por WhatsApp con un toque desde la app de la profesional.",
  contactEmail: "barbermafia.app@gmail.com",
};

/** The platform's super-admin (sees and manages every shop in /super). */
export const superEmail = () => (process.env.SUPER_ADMIN_EMAIL?.trim() || "cristian.chavarria26@gmail.com").toLowerCase();

/**
 * WhatsApp of the platform for barbershop owners who want to ask before signing up (landing: floating button
 * and FAQ). Leave it "" to hide both buttons. Format "+569XXXXXXXX".
 */
export const PLATFORM_WHATSAPP = "+56940715343";
export const PLATFORM_WHATSAPP_TEXT = "Hola, quiero saber más de la app para salones";
/** wa.me link with the prefilled text, or "" when no number is set. */
export const platformWaLink = () => {
  const digits = PLATFORM_WHATSAPP.replace(/\D/g, "");
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(PLATFORM_WHATSAPP_TEXT)}` : "";
};

/** Text an owner sends to ask for the barbers' Android app (owner panel › "Solicita la app para tus profesionales aquí"). */
export function barberAppRequestText(shopName: string, slug: string) {
  const name = shopName.trim() || "mi salón";
  return `Hola, soy del salón ${name} (${slug}). Quiero la app para mis profesionales.`;
}
/** wa.me link to the platform's WhatsApp with that text, or "" when no number is set. Opens outside the app. */
export function barberAppRequestLink(shopName: string, slug: string) {
  const digits = PLATFORM_WHATSAPP.replace(/\D/g, "");
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(barberAppRequestText(shopName, slug))}` : "";
}
