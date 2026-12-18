#!/usr/bin/env bash
# Full local run: fresh PGlite database seeded like today's production (old single-shop app), a fake
# WhatsApp Graph API, `next start` on :3100, then the isolation/smoke test. Needs `npm run build` first.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGPORT=${PGPORT:-54331}; APPPORT=${APPPORT:-3100}; WAPORT=${WAPORT:-3999}; MPPORT=${MPPORT:-3998}
TMP=$(mktemp -d)
export MAIL_OUTBOX="$TMP/outbox.jsonl"; export CRON_SECRET=local-cron-secret
export PLATFORM_ADMIN_SECRET=local-platform-admin-secret-0123456789abcdef
touch "$MAIL_OUTBOX"
export DATABASE_URL="postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres"
export SUPER_PASSWORD=${SUPER_PASSWORD:-demo-password-123}
cleanup() {
  rm -f "$TMP/wallet-key.pem"
  kill $(jobs -p) 2>/dev/null || true
  ps -eo pid,args | grep -E "next-server|next start -p ${APPPORT}" | grep -v grep | awk '{print $1}' | xargs -r kill 2>/dev/null || true
}
trap cleanup EXIT
node scripts/test/pglite-server.mjs "$PGPORT" > "$TMP/pg.log" 2>&1 &
for i in $(seq 1 30); do (echo > /dev/tcp/127.0.0.1/$PGPORT) 2>/dev/null && break; sleep 1; done
python3 scripts/whatsapp-test/mock_graph.py "$WAPORT" "$TMP/sent.jsonl" > /dev/null 2>&1 &
# Fake Mercado Pago for the shops' own accounts (deposits). The platform's billing stays off (no MP_ACCESS_TOKEN).
node scripts/test/mock-mp.mjs "$MPPORT" > "$TMP/mp.log" 2>&1 &
# Fake Google OAuth + Wallet API, with a throwaway service-account key made for this run only.
WALLETPORT=${WALLETPORT:-3997}; WALLET_ISSUER=3388000000000000001
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$TMP/wallet-key.pem" 2>/dev/null
openssl pkey -in "$TMP/wallet-key.pem" -pubout -out "$TMP/wallet-pub.pem"
node scripts/test/mock-wallet.mjs "$WALLETPORT" "$TMP/wallet-pub.pem" "$WALLET_ISSUER" > "$TMP/wallet.log" 2>&1 &
export GOOGLE_WALLET_ISSUER_ID="$WALLET_ISSUER" GOOGLE_WALLET_API_BASE="http://127.0.0.1:${WALLETPORT}/walletobjects/v1" GOOGLE_OAUTH_TOKEN_URL="http://127.0.0.1:${WALLETPORT}/token"
export GOOGLE_WALLET_SERVICE_ACCOUNT="$(node -e 'console.log(JSON.stringify({type:"service_account",client_email:"wallet-test@local.iam.gserviceaccount.com",private_key:require("fs").readFileSync(process.argv[1],"utf8")}))' "$TMP/wallet-key.pem")"
# Fake Firebase (OAuth + FCM HTTP v1) with a throwaway service-account key: platform owner's "Nuevo salón" push.
FCMPORT=${FCMPORT:-3996}; export FCM_LOG="$TMP/fcm.jsonl"; touch "$FCM_LOG"
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$TMP/fcm-key.pem" 2>/dev/null
node scripts/test/mock-fcm.mjs "$FCMPORT" "$FCM_LOG" > "$TMP/fcm.log" 2>&1 &
export FCM_API_BASE="http://127.0.0.1:${FCMPORT}" FCM_TOKEN_URL="http://127.0.0.1:${FCMPORT}/token"
export FIREBASE_SERVICE_ACCOUNT="$(node -e 'console.log(JSON.stringify({type:"service_account",project_id:"bm-local-test",client_email:"fcm-test@local.iam.gserviceaccount.com",private_key:require("fs").readFileSync(process.argv[1],"utf8")}))' "$TMP/fcm-key.pem")"
rm -f "$TMP/fcm-key.pem"
# The app, with the Meta credentials present (like the Vercel preview) and the central bot switch given as $1.
# SUITES="tema super" runs only those suites (default: all).
want() { [ -z "${SUITES:-}" ] || [[ " $SUITES " == *" $1 "* ]]; }
# PLATFORM_MP=1: platform billing on against the fake Mercado Pago (subscription checkout checks).
if [ -n "${PLATFORM_MP:-}" ]; then export MP_ACCESS_TOKEN=TEST-local-platform-billing-token-000; fi
start_app() {
  ps -eo pid,args | grep -E "next-server|next start -p ${APPPORT}" | grep -v grep | awk '{print $1}' | xargs -r kill 2>/dev/null || true
  sleep 1
  WA_BOT_ENABLED="$1" SITE_URL="http://127.0.0.1:${APPPORT}" SESSION_SECRET=local-test-secret WA_TOKEN=test-token WA_VERIFY_TOKEN=test-verify-123 WA_PHONE_NUMBER_ID=111222333 WA_APP_SECRET=test WA_GRAPH_BASE="http://127.0.0.1:${WAPORT}" MP_API_BASE="http://127.0.0.1:${MPPORT}" BILLING_CHECK_MS=0 \
    npx next start -p "$APPPORT" >> "$TMP/app.log" 2>&1 &
  for i in $(seq 1 40); do curl -sf "http://127.0.0.1:${APPPORT}/api/health" > /dev/null && break; sleep 1; done
}
# 1. The SaaS as deployed: no central bot (each shop/barber confirms from their own WhatsApp).
start_app ""
DEMO_OWNER_PASSWORD="$SUPER_PASSWORD" DEMO_STAFF_PASSWORD=profesional123 node scripts/seed-demo.mjs
if want isolation; then BASE="http://127.0.0.1:${APPPORT}" MAIL_OUTBOX="$MAIL_OUTBOX" CRON_SECRET="$CRON_SECRET" SUPER_EMAIL=cristian.chavarria26@gmail.com WA_SENT="$TMP/sent.jsonl" MP_MOCK="${PLATFORM_MP:+http://127.0.0.1:${MPPORT}}" node scripts/test/isolation-test.mjs || { echo "--- app log"; tail -60 "$TMP/app.log"; exit 1; }; fi
# Caja, productos, clientes que no vuelven, sellos, /cita, abono (mock Mercado Pago), planes Individual.
if want mejoras2; then BASE="http://127.0.0.1:${APPPORT}" MAIL_OUTBOX="$MAIL_OUTBOX" MP_MOCK="http://127.0.0.1:${MPPORT}" node scripts/test/mejoras2-test.mjs || { echo "--- app log"; tail -60 "$TMP/app.log"; exit 1; }; fi
# Google Wallet loyalty pass (fake Wallet API): class per shop, object per client, updates, isolation.
if want wallet; then BASE="http://127.0.0.1:${APPPORT}" MAIL_OUTBOX="$MAIL_OUTBOX" WALLET_MOCK="http://127.0.0.1:${WALLETPORT}" WALLET_PUBKEY="$TMP/wallet-pub.pem" WALLET_ISSUER="$WALLET_ISSUER" node scripts/test/wallet-test.mjs || { echo "--- app log"; tail -60 "$TMP/app.log"; exit 1; }; fi
# Clientes (registry, CSV, isolation) + "Avisar en su Wallet" (fake Wallet API: addMessage, 24 h cap, failures).
if want clientes; then BASE="http://127.0.0.1:${APPPORT}" MAIL_OUTBOX="$MAIL_OUTBOX" WALLET_MOCK="http://127.0.0.1:${WALLETPORT}" node scripts/test/clientes-test.mjs || { echo "--- app log"; tail -60 "$TMP/app.log"; exit 1; }; fi
# Sello verificado con código (fake Graph API for the WhatsApp send) + agenda sin realizadas (view only).
if want sello; then BASE="http://127.0.0.1:${APPPORT}" MAIL_OUTBOX="$MAIL_OUTBOX" WA_SENT="$TMP/sent.jsonl" node scripts/test/sello-test.mjs || { echo "--- app log"; tail -60 "$TMP/app.log"; exit 1; }; fi
# Biblioteca de clips de referencia: default by name, static files, per-service choice through /api/admin.
if want clips; then BASE="http://127.0.0.1:${APPPORT}" MAIL_OUTBOX="$MAIL_OUTBOX" node scripts/test/clips-test.mjs || { echo "--- app log"; tail -60 "$TMP/app.log"; exit 1; }; fi
# Colores y logo por salón: contrast rules, palettes, saving, public pages/panels, logo upload, Wallet.
if want tema; then BASE="http://127.0.0.1:${APPPORT}" MAIL_OUTBOX="$MAIL_OUTBOX" WALLET_MOCK="http://127.0.0.1:${WALLETPORT}" node scripts/test/tema-test.mjs || { echo "--- app log"; tail -60 "$TMP/app.log"; exit 1; }; fi
# Super-admin: "Nuevo salón 💅" push (fake FCM), "Eliminar salón", owner card "Solicita la app para tus profesionales".
if want super; then BASE="http://127.0.0.1:${APPPORT}" MAIL_OUTBOX="$MAIL_OUTBOX" FCM_LOG="$FCM_LOG" SUPER_EMAIL=cristian.chavarria26@gmail.com SUPER_PASSWORD="$SUPER_PASSWORD" node scripts/test/super-test.mjs || { echo "--- app log"; tail -60 "$TMP/app.log"; exit 1; }; fi
# Servicios por profesional: own services, approval by the owner, booking with her price and duration, isolation.
if want servicios; then BASE="http://127.0.0.1:${APPPORT}" MAIL_OUTBOX="$MAIL_OUTBOX" node scripts/test/servicios-test.mjs || { echo "--- app log"; tail -60 "$TMP/app.log"; exit 1; }; fi
# (Barber Mafia's legacy central WhatsApp bot test is not run for Beauty Mafia: no legacy shop, bot off.)
# Barber Mafia /super → Beauty Mafia: /api/platform/shops (preview, delete, log) behind PLATFORM_ADMIN_SECRET.
if want platform; then BASE="http://127.0.0.1:${APPPORT}" MAIL_OUTBOX="$MAIL_OUTBOX" MP_MOCK="${PLATFORM_MP:+http://127.0.0.1:${MPPORT}}" node scripts/test/platform-test.mjs || { echo "--- app log"; tail -60 "$TMP/app.log"; exit 1; }; fi
