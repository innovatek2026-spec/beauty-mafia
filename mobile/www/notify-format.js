// Shared by the app (window): "Nueva reserva 💅" / "Camila · Esmaltado permanente · mañana 16:00".
// Same wording as the site's Firebase push (src/lib/push.ts bookingPush). Written without Intl, which
// the background runner's JavaScript engine may not have (runners/check.js keeps its own copy).
(function (root) {
  var DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  var MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function localDay(offset) {
    var d = new Date(); d.setDate(d.getDate() + offset);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function dayWords(value) {
    var parts = String(value || "").split("-");
    if (parts.length !== 3) return "";
    if (value === localDay(0)) return "hoy";
    if (value === localDay(1)) return "mañana";
    var date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12));
    return DAYS[date.getUTCDay()] + " " + Number(parts[2]) + " " + MONTHS[Number(parts[1]) - 1];
  }
  function bookingText(item) {
    var first = String(item.customerName || "Cliente").trim().split(/\s+/)[0];
    var when = (dayWords(item.date) + " " + (item.time || "")).trim();
    var body = [first, item.serviceName || "", when].filter(Boolean).join(" · ");
    return { title: "Nueva reserva 💅", body: body };
  }
  root.BMFormat = { bookingText: bookingText };
})(typeof window !== "undefined" ? window : globalThis);
