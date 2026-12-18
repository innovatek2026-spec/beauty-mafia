# Beauty Mafia · plataforma para salones (multi-tenant)

Cada salón crea su cuenta, tiene su propia página de reservas (`/<slug>`), sus profesionales, servicios, horarios, reservas y ajustes, aislados por `shop_id`. 3 días de prueba gratis y después un plan pagado con Mercado Pago Suscripciones. El salón demo (`/beauty-mafia-demo`, Beauty Mafia Studio) es la tienda de demostración, exenta de pago. Next.js 16 + Postgres (Supabase).

## Rutas
- `/` landing del producto con **Prueba 3 días gratis** → `/registro`
- `/registro` alta de salón (nombre, correo, contraseña) → panel
- `/<slug>` página del salón · `/<slug>/reservar` reserva en 4 pasos (profesional → servicio → día y hora → revisar → ¡Listo!)
- `/reservar` (dirección antigua y enlaces del bot ya enviados) → redirige a `/barber-mafia/reservar` con los mismos parámetros
- `/admin` panel del dueño: ingreso con correo + contraseña o código por correo; pestañas Reservas, Profesionales, Servicios, Salón y **Plan y pago**
- `/profesional` app de la profesional (también dentro del APK): su agenda, **Confirmar cita**, su horario (días, horas, descansos, días libres) y **Mi perfil** (foto, nombre, especialidad, info)
- `/super` super-admin de la plataforma (correo `SUPER_ADMIN_EMAIL`, por defecto cristian.chavarria26@gmail.com): todas los salones, estado, prueba, pagos, MRR; cambiar estado, extender prueba, registrar transferencia; volver a copiar el salón demo desde la app anterior

## Base de datos
Todo vive en el esquema Postgres **`bty_saas`** (cada conexión usa `search_path = bty_saas`); la app anterior de una sola salón (`public.bm_*`) queda intacta. En el primer arranque `src/lib/schema.ts` crea las tablas y copia el salón anterior como tienda 1 (`barber-mafia`, exenta), con los mismos ids (las tarjetas `/api/card/<código>` siguen sirviendo). Las filas nuevas parten en id 100000. Tablas: `bm_shops`, `bm_barbers`, `bm_services`, `bm_blocks`, `bm_bookings`, `bm_images`, `bm_codes`, `bm_wa_chats`, `bm_wa_events`, `bm_subscriptions`, `bm_payments`, `bm_barber_devices`.

Antes de reemplazar la app anterior en producción: `/super` › "Copiar ahora" trae a la tienda 1 lo que la app anterior tenga en ese momento (reservas nuevas, cambios de profesionales/servicios/datos).

## Cobro (igual que BarberPro)
`src/lib/plans.ts` (Mensual $29.990 · Semestral $89.990 · Anual $129.990 CLP, prueba 3 días), `src/lib/billing-rules.ts` (reglas puras), `src/lib/billing.ts` (suscripción sin plan, `external_reference` `bm-shop-<id>-…`, frecuencia 1/6/12 meses). El estado (`trial`/`active`/`suspended`) se revisa en cada visita (máx. 1 vez por minuto por servidor), al volver del checkout (`/admin?pago=mp`), por webhook `POST /api/mp/webhook` y por cron diario `/api/billing/cron` (solo producción, `CRON_SECRET`). Suspendida = página "no disponible", reservas 403, app de la profesional solo lectura.

## Confirmación al cliente
Al tocar **Confirmar cita** (profesional o dueño), el cliente recibe por el bot de WhatsApp (Cloud API) el texto "Listo *Nombre*, tu reserva quedó agendada… ✅ *Confirmado* por …" y la tarjeta `/api/card/<código>.png`, si el bot está configurado y el cliente escribió en las últimas 24 h (fuera de esa ventana WhatsApp exige plantillas). Si no, la app muestra **Enviar confirmación al cliente** (hoja de compartir con la imagen, o wa.me) con el mismo texto y la tarjeta. Por ahora el número del bot de la plataforma atiende a todas los salones (`bm_shops.wa_phone_number_id` queda para el número propio de cada una).

## App Android de profesionales (`mobile/`)
Capacitor 7, igual que la de BarberPro: abre `/profesional?app=1` en un marco (sesión por token Bearer), avisos de reservas nuevas (cada minuto con la app abierta, ~15 min en segundo plano), push con Firebase si el repo tiene el secreto `GOOGLE_SERVICES_JSON` (app `cl.beautymafia.profesionales`) y Vercel `FIREBASE_SERVICE_ACCOUNT`. GitHub Actions `android-profesionales.yml` genera el APK de depuración (artefacto `BeautyMafia-Profesionales-APK`); `workflow_dispatch` acepta `server_url`.

## Variables de entorno
`DATABASE_URL`, `SESSION_SECRET`, `SITE_URL`, `SMTP_*`, `MAIL_FROM` (opcional), `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET` (opcional), `CRON_SECRET`, `SUPER_ADMIN_EMAIL` (opcional), `WA_TOKEN`, `WA_PHONE_NUMBER_ID`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN`, `FIREBASE_SERVICE_ACCOUNT` (opcional).

## Pruebas
- `npm run build && npm run test:local`: Postgres local (PGlite) sembrado como la producción actual, Graph API falso, `next start` y luego `scripts/test/isolation-test.mjs` (aislamiento A↔B de dueños, profesionales y API pública; confirmación con envío por WhatsApp; cobro; super-admin; suspensión) + `scripts/whatsapp-test/test_bot.py` (bot).
- Contra un despliegue: `BASE=https://… node scripts/test/isolation-test.mjs` (crea dos salones de prueba y las borra al final).

## Despliegue
Solo por `tools/deploy.py` (fuera del repo): crea un despliegue **preview**; producción únicamente con `--prod`.

## WhatsApp (Cloud API)
Webhook `https://<sitio>/api/whatsapp` (GET verificación, POST mensajes firmados con `X-Hub-Signature-256`). El saludo del bot y "Agendar cita" usan el salón del último cliente que reservó desde ese número (por defecto la demo). Prueba local: `scripts/whatsapp-test/`.
