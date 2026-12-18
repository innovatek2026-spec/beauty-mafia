# Simulated WhatsApp webhooks against a local build with a mock Graph API (platform: demo shop beauty-mafia-demo).
# Usage: python3 test_bot.py BASE SENT_JSONL DATABASE_URL APP_SECRET
import hmac, hashlib, json, sys, time, urllib.request, urllib.error, datetime, subprocess
B, SENT, DB, SECRET = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3], sys.argv[4]
results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (f"  [{info}]" if info and not cond else ""))
def sent():
    try: return [json.loads(l) for l in open(SENT)]
    except FileNotFoundError: return []
def req(method, path, body=None, headers=None, raw=None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    r = urllib.request.Request(B + path, data=data, method=method, headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(r, timeout=30) as f: return f.status, f.read().decode(errors="replace")
    except urllib.error.HTTPError as e: return e.code, e.read().decode(errors="replace")
def sql(query):
    out = subprocess.run(["node", "-e", f"""const pg=require('pg');const c=new pg.Client({{connectionString:process.env.DB}});c.connect().then(()=>c.query('set search_path to bty_saas, public')).then(()=>c.query(process.argv[1])).then(r=>{{console.log(JSON.stringify(r.rows));return c.end()}})""", query],
        capture_output=True, text=True, env={"DB": DB, "PATH": "/usr/bin:/usr/local/bin:/bin"}, cwd="/workspace/work/barber_mafia/app")
    if out.returncode: raise RuntimeError(out.stderr)
    return json.loads(out.stdout or "[]")
n = [0]
def payload(wa, name, msg):
    n[0] += 1
    msg = {"from": wa, "id": f"wamid.test{time.time_ns()}{n[0]}", "timestamp": str(int(time.time())), **msg}
    return {"object": "whatsapp_business_account", "entry": [{"id": "WABA", "changes": [{"field": "messages", "value": {
        "messaging_product": "whatsapp", "metadata": {"display_phone_number": "56900000000", "phone_number_id": "111222333"},
        "contacts": [{"profile": {"name": name}, "wa_id": wa}], "messages": [msg]}}]}]}
def post(p, secret=SECRET, sig=None):
    raw = json.dumps(p, ensure_ascii=False).encode()
    h = {"X-Hub-Signature-256": sig if sig is not None else "sha256=" + hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()}
    return req("POST", "/api/whatsapp", raw=raw, headers=h)
def new_sent(before, wait=0.3):
    time.sleep(wait); return sent()[before:]
text = lambda wa, name, t: payload(wa, name, {"type": "text", "text": {"body": t}})
tap = lambda wa, name, bid, title: payload(wa, name, {"type": "interactive", "interactive": {"type": "button_reply", "button_reply": {"id": bid, "title": title}}})

A, AN = "56912345678", "Andrés Pérez"
# --- verify endpoint
s, b = req("GET", "/api/whatsapp?hub.mode=subscribe&hub.verify_token=test-verify-123&hub.challenge=987654")
check("GET verify echoes challenge", s == 200 and b == "987654", f"{s} {b}")
s, _ = req("GET", "/api/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1")
check("GET verify wrong token → 403", s == 403)
# --- signature
c = len(sent())
s, _ = post(text(A, AN, "hola"), sig="sha256=" + "0" * 64); check("POST bad signature → 401", s == 401)
s, _ = post(text(A, AN, "hola"), sig=""); check("POST missing signature → 401", s == 401)
s, _ = post(text(A, AN, "hola"), secret="other-secret"); check("POST signed with wrong secret → 401", s == 401)
check("nothing sent for rejected posts", len(sent()) == c)
# --- greeting
p = text(A, AN, "Hola, quiero agendar una cita 💅")
c = len(sent()); s, _ = post(p); out = new_sent(c)
check("valid POST → 200", s == 200)
g = out[0]["body"] if out else {}
check("greeting sent once", len(out) == 1, out)
check("greeting to wa number", g.get("to") == A)
check("greeting Graph path/auth", out and out[0]["path"] == "/v21.0/111222333/messages" and out[0]["auth"] == "Bearer test-token")
body = g.get("interactive", {}).get("body", {}).get("text", "")
check("greeting text", body == "¡Hola, *Andrés*! 👋\nBienvenido a *Beauty Mafia* 💅\n\nElige en qué te podemos ayudar hoy 👇", body)
btns = [x["reply"] for x in g.get("interactive", {}).get("action", {}).get("buttons", [])]
check("greeting 3 reply buttons", [x["id"] for x in btns] == ["bm_book", "bm_where", "bm_help"] and all(len(x["title"]) <= 20 for x in btns), btns)
c = len(sent()); post(p); check("duplicate message id ignored", len(new_sent(c)) == 0)
# statuses only
st = {"object": "whatsapp_business_account", "entry": [{"changes": [{"field": "messages", "value": {"metadata": {"phone_number_id": "111222333"}, "statuses": [{"id": "x", "status": "read"}]}}]}]}
c = len(sent()); s, _ = post(st); check("status update → 200, nothing sent", s == 200 and len(new_sent(c)) == 0)
# other phone number id
other = text(A, AN, "hola"); other["entry"][0]["changes"][0]["value"]["metadata"]["phone_number_id"] = "999"
c = len(sent()); post(other); check("other phone_number_id ignored", len(new_sent(c)) == 0)
# --- Agendar cita
c = len(sent()); post(tap(A, AN, "bm_book", "📅 Agendar cita")); out = new_sent(c)
cta = out[0]["body"]["interactive"] if out else {}
url = cta.get("action", {}).get("parameters", {}).get("url", "")
check("Agendar → cta_url message", cta.get("type") == "cta_url" and cta["action"]["parameters"]["display_text"] == "Agendar cita", cta)
check("cta url links WhatsApp number + name", url == B + "/beauty-mafia-demo/reservar?tel=%2B56912345678&nombre=Andr%C3%A9s%20P%C3%A9rez", url)
s, html = req("GET", url[len(B):]); check("/beauty-mafia-demo/reservar?tel=… renders", s == 200)
# --- Ver ubicaciones
c = len(sent()); post(tap(A, AN, "bm_where", "📍 Ver ubicaciones")); out = new_sent(c)
t = out[0]["body"].get("text", {}).get("body", "") if out else ""
check("Ver ubicaciones → address + maps link", "📍 *Beauty Mafia*" in t and "https://www.google.com/maps/search/?api=1&query=" in t, t)
# --- booking matched to the chat
today = datetime.date.today()
bk = None
for d in range(1, 10):
    day = (today + datetime.timedelta(days=d)).isoformat()
    s, av = req("GET", f"/api/availability?shop=beauty-mafia-demo&date={day}&barber=2&service=1")
    if s == 200:
        slots = [x for x in json.loads(av).get("slots", []) if x.get("available")]
        if slots: bk = (day, slots[2]["time"] if len(slots) > 2 else slots[0]["time"]); break
check("found a free slot", bk)
c = len(sent())
s, r = req("POST", "/api/bookings", {"shop": "beauty-mafia-demo", "serviceId": 1, "barberId": 2, "date": bk[0], "time": bk[1], "name": "Andrés Pérez", "phone": "+56 9 1234 5678", "email": ""})
check("booking created", s == 200, r)
booking = json.loads(r); out = new_sent(c, 1.5)
m = out[0]["body"]["interactive"] if out else {}
bt = m.get("body", {}).get("text", "")
print("    booking message:\n      " + bt.replace("\n", "\n      "))
check("booking message sent", len(out) == 1 and m.get("type") == "button", out)
check("booking message wording", bt.startswith("Listo *Andrés*, tu reserva quedó agendada para ") and "💅 *Servicio* con *Brayan Muñoz*" in bt and bt.endswith("¿Nos confirmas que vienes? Toca el botón 👇"), bt)
cb = m.get("action", {}).get("buttons", [{}])[0].get("reply", {})
check("Confirmado button carries booking code", cb.get("title") == "✅ Confirmado" and cb.get("id") == "bm_confirm:" + booking["code"], cb)
# --- confirm from another number: refused
c = len(sent()); post(tap("56987654321", "Otro", cb["id"], "✅ Confirmado")); out = new_sent(c)
check("Confirmado from another number → no card", not any(o["body"].get("type") == "image" for o in out))
check("not marked confirmed by stranger", sql(f"select wa_confirmed_at from bm_bookings where code='{booking['code']}'")[0]["wa_confirmed_at"] is None)
# --- confirm
c = len(sent()); post(tap(A, AN, cb["id"], "✅ Confirmado")); out = new_sent(c)
img = out[0]["body"] if out else {}
check("Confirmado → image message", img.get("type") == "image" and img["image"]["link"] == f"{B}/api/card/{booking['code']}.png", img)
check("card caption", img.get("image", {}).get("caption") == "¡Perfecto, *Andrés*! Tu reserva quedó confirmada. Te esperamos 💅\nSi necesitas moverla o cancelarla, escríbenos por aquí.")
check("booking flagged wa_confirmed_at", sql(f"select wa_confirmed_at from bm_bookings where code='{booking['code']}'")[0]["wa_confirmed_at"] is not None)
s, _ = req("GET", f"/api/card/{booking['code']}.png"); check("card PNG link works", s == 200)
# --- booking from a phone that never wrote: nothing sent
c = len(sent())
day2 = bk[0]; s, av = req("GET", f"/api/availability?shop=beauty-mafia-demo&date={day2}&barber=3&service=1"); slot = [x for x in json.loads(av)["slots"] if x["available"]][0]["time"]
s, r = req("POST", "/api/bookings", {"shop": "beauty-mafia-demo", "serviceId": 1, "barberId": 3, "date": day2, "time": slot, "name": "Sin Chat", "phone": "+56 9 5555 4444"})
check("booking without chat → no message", s == 200 and len(new_sent(c, 1.5)) == 0)
# --- 24h window closed → skipped and logged
B2 = "56911112222"; post(text(B2, "Camila Soto", "hola")); time.sleep(.3)
sql(f"update bm_wa_chats set last_inbound_at = now() - interval '25 hours' where wa_id='{B2}'")
s, av = req("GET", f"/api/availability?shop=beauty-mafia-demo&date={day2}&barber=4&service=1"); slot = [x for x in json.loads(av)["slots"] if x["available"]][0]["time"]
c = len(sent()); s, r = req("POST", "/api/bookings", {"shop": "beauty-mafia-demo", "serviceId": 1, "barberId": 4, "date": day2, "time": slot, "name": "Camila Soto", "phone": "+56911112222"})
check("booking outside 24h window → not sent", s == 200 and len(new_sent(c, 1.5)) == 0)
check("…and logged as skip", sql(f"select count(*)::int n from bm_wa_events where wa_id='{B2}' and direction='skip' and kind='booking'")[0]["n"] == 1)
# --- Necesito ayuda → reply, pause 2h, no greeting while paused
c = len(sent()); post(tap(A, AN, "bm_help", "🙋 Necesito ayuda")); out = new_sent(c)
check("Necesito ayuda → person-will-answer text", out and "Una persona te responderá" in out[0]["body"]["text"]["body"], out)
pu = sql(f"select extract(epoch from paused_until - now())::int s from bm_wa_chats where wa_id='{A}'")[0]["s"]
check("chat paused ~2 h", 7100 < pu <= 7200, pu)
c = len(sent()); post(text(A, AN, "hola?")); check("no greeting while paused", len(new_sent(c)) == 0)
sql(f"update bm_wa_chats set paused_until = now() - interval '1 minute' where wa_id='{A}'")
c = len(sent()); post(text(A, AN, "hola de nuevo")); check("greeting again after pause", len(new_sent(c)) == 1)
# --- bot off
sql("update bm_shops set wa_enabled=false where id=1")
c = len(sent()); post(text(A, AN, "hola")); check("bot off → no reply", len(new_sent(c)) == 0)
sql("update bm_shops set wa_enabled=true, wa_greeting='Buenas *{nombre}* 💅 ¿Qué necesitas en {barberia}?' where id=1")
c = len(sent()); post(text("56933334444", "", "hola")); out = new_sent(c)
check("custom greeting, no profile name", out and out[0]["body"]["interactive"]["body"]["text"] == "Buenas 💅 ¿Qué necesitas en Beauty Mafia?", out and out[0]["body"]["interactive"]["body"]["text"])
sql("update bm_shops set wa_greeting='' where id=1")
print(f"\n{sum(ok for _, ok in results)}/{len(results)} passed")
sys.exit(0 if all(ok for _, ok in results) else 1)
