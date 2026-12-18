import { q } from "@/lib/db";
import { sendBarberPush } from "@/lib/push";
import { tomorrowToRemind } from "@/lib/staff";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Evening nudge (vercel.json → crons, 22:00 UTC = 19:00 in Chile's summer time, 18:00 in winter): every
// barber with bookings tomorrow still to remind gets a push "Tienes N citas mañana · envía los recordatorios".
// Once per barber and day (bm_barbers.reminder_push_on). Vercel runs crons only on the production deployment
// and calls with "Authorization: Bearer <CRON_SECRET>"; without CRON_SECRET the route does nothing.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ ok: false }, { status: 401 });
  try {
    const { tomorrow, rows } = await tomorrowToRemind();
    let sent = 0;
    let configured = false;
    for (const row of rows) {
      const n = Number(row.n);
      const result = await sendBarberPush(Number(row.shop_id), Number(row.barber_id), {
        title: "Recordatorios para mañana 💅",
        body: `Tienes ${n} cita${n === 1 ? "" : "s"} mañana. Envía los recordatorios por WhatsApp desde tu agenda.`,
        data: { kind: "reminders", date: tomorrow, count: String(n) },
      });
      configured ||= result.configured;
      sent += result.sent;
      await q("update bm_barbers set reminder_push_on = $1 where id = $2 and shop_id = $3", [tomorrow, row.barber_id, row.shop_id]);
    }
    return Response.json({ ok: true, tomorrow, barbers: rows.length, sent, configured }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Reminders cron error:", error instanceof Error ? error.message : error);
    return Response.json({ ok: false }, { status: 500 });
  }
}
