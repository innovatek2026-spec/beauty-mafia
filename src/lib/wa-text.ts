// The WhatsApp texts, shared by the bot (server) and the "Enviar confirmación al cliente" share flow
// (browser), so the client reads exactly the same words either way. Pure functions only.
import { waMeLink } from "./phone";
import { addDays, longDate, todayInChile } from "./time";

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";
export const cleanName = (name: string) => name.replace(/[*_~`]/g, "").trim().slice(0, 60);

export function clock(time: string) {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "a. m." : "p. m."}`;
}
const DAY_WORDS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
/** "hoy", "mañana", "el miércoles" (this week) or "el miércoles 23 de diciembre". */
export function dayPhrase(date: string, today = todayInChile()) {
  if (date === today) return "hoy";
  if (date === addDays(today, 1)) return "mañana";
  if (date > today && date <= addDays(today, 6)) return `el ${DAY_WORDS[new Date(`${date}T12:00:00Z`).getUTCDay()]}`;
  return `el ${longDate(date)}`;
}

export type BookingTextInput = { name: string; date: string; time: string; service: string; barber: string; address: string };

function listoLines(b: BookingTextInput, today?: string) {
  const lines = [
    `Listo *${firstName(cleanName(b.name)) || "👋"}*, tu reserva quedó agendada para ${dayPhrase(b.date, today).replace(/^(el )?(.*)$/, (_m, el, rest) => `${el ?? ""}*${rest} a las ${clock(b.time)}*`)} 👍`,
    "",
    `💅 *${b.service}* con *${b.barber}*`,
  ];
  if (b.address) lines.push(`📍 ${b.address}`);
  return lines;
}

/** The bot's message after a booking (followed by the "✅ Confirmado" reply button). */
export function bookingText(b: BookingTextInput, today?: string) {
  return [...listoLines(b, today), "", "¿Nos confirmas que vienes? Toca el botón 👇"].join("\n");
}

/** What the client gets when the barber confirms the booking (then the card image). */
export const mapsUrl = (place: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;

export function barberConfirmText(b: BookingTextInput, today?: string) {
  const lines = [...listoLines(b, today)];
  if (b.address) lines.push(`🗺️ Cómo llegar: ${mapsUrl(b.address)}`);
  return [...lines, "", `✅ *Confirmado* por ${firstName(b.barber) || "tu profesional"}. ¡Te esperamos!`].join("\n");
}

export const confirmedCaption = (name: string) =>
  `¡Perfecto, *${firstName(cleanName(name)) || "👋"}*! Tu reserva quedó confirmada. Te esperamos 💅\nSi necesitas moverla o cancelarla, escríbenos por aquí.`;

/** The barber's "Confirmar" link: his own WhatsApp opens the client's chat with the confirmation text and the card link. */
export function confirmWaLink(clientPhone: string, message: string, cardUrl: string) {
  return waMeLink(clientPhone, cardUrl ? `${message}\n\n${cardUrl}` : message);
}

/** "mañana jueves 17 de diciembre" style: the full day, with "hoy"/"mañana" in front when it applies. */
function fullDay(date: string, today = todayInChile()) {
  const long = longDate(date);
  if (date === today) return `hoy ${long}`;
  if (date === addDays(today, 1)) return `mañana ${long}`;
  return `el ${long}`;
}

export type ReminderInput = BookingTextInput & { cardUrl?: string; rsvpUrl?: string };

/** The day-before reminder the barber sends from his own WhatsApp ("Recordar a Juan"). */
export function reminderText(b: ReminderInput, today?: string) {
  const lines = [
    `Hola *${firstName(cleanName(b.name)) || "👋"}* 👋 Te recordamos tu hora de *${fullDay(b.date, today)} a las ${clock(b.time)}* 💅`,
    "",
    `✂️ *${b.service}* con *${b.barber}*`,
  ];
  if (b.address) lines.push(`📍 ${b.address}`, `🗺️ Cómo llegar: ${mapsUrl(b.address)}`);
  if (b.rsvpUrl) lines.push("", `👉 *Confirma tu asistencia* (toca «Voy» o «Cancelar»): ${b.rsvpUrl}`);
  else if (b.cardUrl) lines.push("", `Tu cita: ${b.cardUrl}`);
  lines.push("", b.rsvpUrl ? "Si no puedes venir, cancela en el enlace para darle la hora a otro cliente 🙏" : "Si no puedes venir, avísanos por aquí para darle la hora a otro cliente 🙏");
  return lines.join("\n");
}

/** After "Cambiar hora": the notice the barber/owner sends to the client. */
export function movedText(b: ReminderInput, today?: string) {
  const lines = [
    `Hola *${firstName(cleanName(b.name)) || "👋"}* 👋 Cambiamos tu hora:`,
    "",
    `🗓️ Nueva hora: *${fullDay(b.date, today)} a las ${clock(b.time)}*`,
    `💅 *${b.service}* con *${b.barber}*`,
  ];
  if (b.address) lines.push(`📍 ${b.address}`, `🗺️ Cómo llegar: ${mapsUrl(b.address)}`);
  if (b.cardUrl) lines.push("", `Tu cita: ${b.cardUrl}`);
  lines.push("", "¿Te acomoda? Respóndenos por aquí 🙏");
  return lines.join("\n");
}

/** "Invitar a volver" for a client who has not come back in a while (from the staff's own WhatsApp). */
export function comeBackText(b: { name: string; shopName: string; barber?: string; link: string }) {
  return [
    `Hola *${firstName(cleanName(b.name)) || "👋"}* 👋 ¡Hace tiempo que no te vemos en ${b.shopName}! 💅`,
    "",
    b.barber ? `${firstName(b.barber)} tiene horas disponibles esta semana. ¿Te agendamos?` : "Tenemos horas disponibles esta semana. ¿Te agendamos?",
    "",
    `Reserva aquí en un minuto: ${b.link}`,
  ].join("\n");
}
