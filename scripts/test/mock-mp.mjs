// A fake Mercado Pago API for the local tests of the deposits ("abonos"): each shop's own account.
//   node scripts/test/mock-mp.mjs <port>
// Tokens: "APP_USR-<anything>" → an account whose id is derived from the token; "APP_USR-bad…" → 401.
// Test-only control endpoints: POST /_pay { external_reference, amount, currency?, status?, token } (a payment
// collected by that token's account), GET /_last (last preference created).
import { createServer } from "node:http";
import { createHash } from "node:crypto";

const port = Number(process.argv[2] || 3998);
const prefs = [];
const preapprovals = new Map(); // platform subscriptions (preapproval API)
let lastPreapproval = null;
const payments = new Map();
let nextPayment = 9000001;

const userOf = (token) => {
  if (!/^(APP_USR|TEST)-[\w-]{20,}$/.test(token) || token.startsWith("APP_USR-bad")) return null;
  return String(parseInt(createHash("sha256").update(token).digest("hex").slice(0, 8), 16));
};
const send = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };

createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : null;
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  if (url.pathname === "/_pay" && req.method === "POST") {
    const id = nextPayment++;
    const collector = userOf(body.token);
    payments.set(String(id), { id, status: body.status || "approved", external_reference: body.external_reference, transaction_amount: body.amount, currency_id: body.currency || "CLP", collector_id: Number(collector), date_approved: new Date().toISOString() });
    return send(res, 200, { id });
  }
  if (url.pathname === "/_last_preapproval") return send(res, 200, lastPreapproval);
  if (url.pathname === "/_last") return send(res, 200, prefs[prefs.length - 1] ?? null);
  const token = (req.headers.authorization || "").replace(/^Bearer /, "");
  const user = userOf(token);
  if (!user) return send(res, 401, { message: "invalid_token" });
  if (url.pathname === "/users/me") return send(res, 200, { id: Number(user), nickname: `CUENTA${user.slice(0, 4)}`, site_id: "MLC" });
  if (url.pathname === "/checkout/preferences" && req.method === "POST") {
    const id = `pref-${prefs.length + 1}`;
    prefs.push({ id, collector: user, ...body });
    return send(res, 201, { id, init_point: `https://mock.mercadopago.test/checkout/${id}`, sandbox_init_point: `https://sandbox.mock.mercadopago.test/checkout/${id}` });
  }
  if (url.pathname === "/v1/payments/search") {
    const ref = url.searchParams.get("external_reference");
    return send(res, 200, { results: [...payments.values()].filter((p) => p.external_reference === ref && String(p.collector_id) === user).reverse() });
  }
  const one = url.pathname.match(/^\/v1\/payments\/(\w+)$/);
  if (one) {
    const p = payments.get(one[1]);
    return p && String(p.collector_id) === user ? send(res, 200, p) : send(res, 404, { message: "not_found" });
  }
  // Platform billing (Mercado Pago Suscripciones): create pending, read, cancel, list charges.
  if (url.pathname === "/preapproval" && req.method === "POST") {
    const id = `pre${preapprovals.size + 1}${Date.now().toString(36)}`;
    const item = { id, status: body.status || "pending", ...body, init_point: `https://www.mercadopago.cl/subscriptions/checkout?preapproval_id=${id}` };
    preapprovals.set(id, item); lastPreapproval = item;
    return send(res, 201, item);
  }
  const pre = url.pathname.match(/^\/preapproval\/([\w-]+)$/);
  if (pre) {
    const item = preapprovals.get(pre[1]);
    if (!item) return send(res, 404, { message: "not_found" });
    if (req.method === "PUT") Object.assign(item, body || {});
    return send(res, 200, item);
  }
  if (url.pathname === "/authorized_payments/search") return send(res, 200, { results: [] });
  send(res, 404, { message: "unknown" });
}).listen(port, "127.0.0.1");
