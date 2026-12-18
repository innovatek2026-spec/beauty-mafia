// Beauty Mafia Profesionales — app shell (Capacitor, Android), same design as the BarberPro app.
// It opens the barber portal (/profesional?app=1) full screen, lets the barber change the platform address,
// and turns new reservations into notifications: every minute while the app is open, and about every
// 15 minutes in the background through @capacitor/background-runner. With Firebase (google-services.json
// in the build and FIREBASE_SERVICE_ACCOUNT on the site) each new reservation also arrives as a native
// push notification at the top of the phone, even with the app closed (see registerNativePush).
// It also opens WhatsApp for the portal ("Confirmar por WhatsApp"), since links cannot leave the frame.
(function () {
  "use strict";
  var config = window.BM_CONFIG || {};
  var DEFAULT_URL = (config.serverUrl || "https://beauty-mafia-saas.vercel.app").replace(/\/+$/, "");
  var RUNNER = config.runnerLabel || "cl.beautymafia.profesionales.check";
  var FOREGROUND_MS = 60 * 1000;
  // Android channel for every booking notice (Firebase push and the app's own checks): high importance
// (banner at the top) + the "venta" cash-register sound (res/raw/venta.ogg) + vibration. A channel's sound
// can't change after Android creates it, so a new sound needs a new channel id.
  var CHANNEL = "reservas_venta";
  var OLD_CHANNELS = ["reservas"];

  var Cap = window.Capacitor || null;
  var P = (Cap && Cap.Plugins) || {};
  var isNative = Boolean(Cap && Cap.isNativePlatform && Cap.isNativePlatform());

  var $ = function (id) { return document.getElementById(id); };
  var state = { url: DEFAULT_URL, token: "", latestId: 0, timer: null, push: false, pushToken: "" };

  // ——— Storage (Capacitor Preferences, falling back to localStorage in a browser) ———
  function getPref(key) {
    if (P.Preferences) return P.Preferences.get({ key: key }).then(function (r) { return r.value || ""; });
    try { return Promise.resolve(localStorage.getItem(key) || ""); } catch (e) { return Promise.resolve(""); }
  }
  function setPref(key, value) {
    if (P.Preferences) return P.Preferences.set({ key: key, value: String(value) });
    try { localStorage.setItem(key, String(value)); } catch (e) { /* ignore */ }
    return Promise.resolve();
  }

  function cleanUrl(value) {
    var text = String(value || "").trim().replace(/\/+$/, "");
    if (!text) return "";
    if (!/^https?:\/\//i.test(text)) text = "https://" + text;
    try {
      var parsed = new URL(text);
      if (parsed.protocol !== "https:") return "";
      return parsed.origin + parsed.pathname.replace(/\/(profesional|app|admin)\/?$/, "").replace(/\/+$/, "");
    } catch (e) { return ""; }
  }

  // ——— Screens ———
  function showScreen(title, text, opts) {
    opts = opts || {};
    $("portal").hidden = !opts.keepPortal;
    $("screen").hidden = false;
    $("screen-title").textContent = title;
    $("screen-text").textContent = text;
    $("spinner").hidden = !opts.loading;
    $("screen-actions").hidden = Boolean(opts.loading);
  }
  function showPortal() {
    $("screen").hidden = true;
    $("portal").hidden = false;
  }

  /** Is there a barber portal at this address? → "ok", "missing" (404 / another site) or "offline". */
  function checkServer(url) {
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timeout = setTimeout(function () { if (controller) controller.abort(); }, 15000);
    return fetch(url + "/api/barber/auth", { method: "GET", cache: "no-store", signal: controller ? controller.signal : undefined })
      .then(function (response) {
        if (response.status === 404) return "missing";
        return response.json().then(function (data) { return data && data.portal === "beauty-mafia-profesionales" ? "ok" : "missing"; }, function () { return "missing"; });
      })
      .catch(function () { return "offline"; })
      .finally(function () { clearTimeout(timeout); });
  }

  function openPortal() {
    showScreen("Beauty Mafia", "Conectando con " + state.url.replace(/^https:\/\//, "") + "…", { loading: true });
    return checkServer(state.url).then(function (result) {
      if (result === "ok") {
        var frame = $("portal");
        // The barber portal, inside this frame (session as a Bearer token, see panel-kit appMode()).
        var target = state.url + "/profesional?app=1";
        if (frame.getAttribute("src") !== target) frame.setAttribute("src", target);
        showPortal();
        return;
      }
      if (result === "missing") {
        showScreen(
          "Agenda aún no disponible",
          "Esta dirección todavía no tiene la agenda de profesionales. Revisa la dirección en Ajustes o vuelve a intentarlo más tarde.",
          {}
        );
        return;
      }
      showScreen("Sin conexión", "No pudimos conectar con " + state.url.replace(/^https:\/\//, "") + ". Revisa tu internet e inténtalo de nuevo.", {});
    });
  }

  // ——— Notifications ———
  function notifyPermission() {
    if (!P.LocalNotifications) return Promise.resolve("unavailable");
    return P.LocalNotifications.checkPermissions().then(function (r) { return r.display; }, function () { return "unavailable"; });
  }
  function requestNotifyPermission() {
    if (!P.LocalNotifications) return Promise.resolve("unavailable");
    var asks = [P.LocalNotifications.requestPermissions().then(function (r) { return r.display; })];
    if (P.BackgroundRunner) asks.push(P.BackgroundRunner.requestPermissions({ apis: ["notifications"] }).catch(function () { return null; }));
    return Promise.all(asks).then(function (results) { return results[0]; }, function () { return "denied"; });
  }
  function refreshNotifyStatus() {
    notifyPermission().then(function (value) {
      $("notify-status").textContent =
        value === "granted" ? (state.token ? (state.push ? "Activados con notificaciones push: te llegan al instante, aunque la app esté cerrada." : "Activados: te avisaremos de cada reserva nueva.") : "Permiso dado. Entra al portal con tu correo para empezar a recibir avisos.")
        : value === "unavailable" ? "Los avisos solo funcionan en la app instalada en Android."
        : "Desactivados. Toca «Activar avisos» y acepta el permiso.";
    });
  }
  function showNotifications(bookings) {
    if (!P.LocalNotifications || !bookings.length) return;
    var list = bookings.map(function (item) {
      var text = window.BMFormat.bookingText(item);
      return { id: Number(item.id) % 2000000000, title: text.title, body: text.body, autoCancel: true, channelId: CHANNEL, sound: "venta.ogg" };
    });
    P.LocalNotifications.schedule({ notifications: list }).catch(function () { /* permission missing */ });
  }

  /** Hands address, session and last reservation seen to the background runner. */
  function configureRunner(reset) {
    if (!P.BackgroundRunner) return;
    P.BackgroundRunner.dispatchEvent({ label: RUNNER, event: "configure", details: { url: state.url, token: state.token, latestId: state.latestId, reset: Boolean(reset), push: state.push } }).catch(function () { /* runner missing */ });
  }

  function pollNow() {
    if (!state.token) return;
    fetch(state.url + "/api/barber/poll?after=" + state.latestId, { cache: "no-store", headers: { Authorization: "Bearer " + state.token } })
      .then(function (response) {
        if (response.status === 401) { signedOut(); return null; }
        return response.ok ? response.json() : null;
      })
      .then(function (data) {
        if (!data || !data.ok) return;
        var latest = Number(data.latestId || 0);
        // With native push working, Firebase already announced these reservations.
        if (state.latestId > 0 && !state.push) showNotifications(data.bookings || []);
        if (latest > state.latestId) {
          state.latestId = latest;
          setPref("latestId", latest);
          configureRunner(false);
        }
      })
      .catch(function () { /* offline: next round */ });
  }
  function startPolling() {
    stopPolling();
    pollNow();
    state.timer = setInterval(pollNow, FOREGROUND_MS);
  }
  function stopPolling() { if (state.timer) clearInterval(state.timer); state.timer = null; }

  function signedIn(token, latestId) {
    if (!token) return;
    var changed = token !== state.token;
    state.token = token;
    if (Number(latestId) > state.latestId) state.latestId = Number(latestId);
    setPref("token", token);
    setPref("latestId", state.latestId);
    configureRunner(changed);
    // One permission dialog at a time (Android drops a second request while one is open), then
    // register this phone with Firebase. Registering on every sign-in also refreshes a renewed token.
    if (changed || !state.push) requestNotifyPermission().then(refreshNotifyStatus).then(registerNativePush, registerNativePush);
    startPolling();
  }
  function signedOut() {
    unregisterNativePush();
    state.token = "";
    setPref("token", "");
    configureRunner(false);
    stopPolling();
  }

  // ——— Native push (Firebase Cloud Messaging) ———
  // Only when the app was built with google-services.json (config.fcm, set by scripts/sync-config.mjs).
  // Without it nothing here runs: Push.register() would fail with no Firebase project.
  var pushListeners = false;
  function setPush(active) {
    if (state.push === active) return;
    state.push = active;
    setPref("push", active ? "1" : "");
    configureRunner(false);
    refreshNotifyStatus();
  }
  function ensureChannel() {
    var made = [];
    var spec = { id: CHANNEL, name: "Reservas nuevas (sonido de venta)", description: "Aviso arriba con sonido de caja registradora por cada reserva nueva", importance: 5, visibility: 1, vibration: true, sound: "venta.ogg", lights: true, lightColor: "#E9A1B8" };
    // Same Android channel for Firebase pushes and the app's own notifications (high importance = banner).
    var api = (P.LocalNotifications && P.LocalNotifications.createChannel) ? P.LocalNotifications : (P.PushNotifications && P.PushNotifications.createChannel ? P.PushNotifications : null);
    if (api) {
      made.push(api.createChannel(spec).catch(function () {}));
      // The old channel (default sound) would only confuse the barber in Android's settings.
      if (api.deleteChannel) OLD_CHANNELS.forEach(function (id) { made.push(api.deleteChannel({ id: id }).catch(function () {})); });
    }
    return Promise.all(made);
  }
  function registerNativePush() {
    var Push = P.PushNotifications;
    if (!Push || !config.fcm || !state.token) return Promise.resolve();
    if (!pushListeners) {
      pushListeners = true;
      Push.addListener("registration", function (token) {
        state.pushToken = token.value;
        setPref("pushToken", token.value);
        fetch(state.url + "/api/barber", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + state.token }, body: JSON.stringify({ action: "registerDevice", token: token.value, platform: "android" }) })
          .then(function (response) { return response.ok ? response.json() : null; })
          .then(function (data) { setPush(Boolean(data && data.ok && data.push)); })
          .catch(function () { /* offline: the next sign-in registers again */ });
      });
      Push.addListener("registrationError", function (error) { setPush(false); pushResult("No se pudo activar el push en este teléfono" + (error && error.error ? " (" + error.error + ")" : "") + "."); });
      // In the foreground Android does not show the push itself: show it as a local notification on the
      // same channel, so it also drops down at the top and plays the "venta" sound.
      Push.addListener("pushNotificationReceived", function (notification) {
        var data = notification.data || {};
        if (!P.LocalNotifications) { playVenta(); return; }
        var id = Number(data.bookingId || Date.now() % 2000000000) % 2000000000;
        P.LocalNotifications.schedule({ notifications: [{ id: id, title: notification.title || data.title || "Nueva reserva 💅", body: notification.body || data.body || "", autoCancel: true, channelId: CHANNEL, sound: "venta.ogg" }] }).catch(function () { playVenta(); });
      });
      Push.addListener("pushNotificationActionPerformed", function () { openPortal(); });
    }
    return ensureChannel()
      .then(function () { return Push.checkPermissions(); })
      .then(function (r) { return r.receive === "granted" ? r : Push.requestPermissions(); })
      .then(function (r) { if (r.receive === "granted") return Push.register(); setPush(false); })
      .catch(function () { setPush(false); });
  }
  /** Fallback when no notification can be shown: plays the same sound inside the app. */
  function playVenta() {
    try { var audio = new Audio("venta.ogg"); audio.play().catch(function () {}); } catch (e) { /* no audio */ }
  }
  function pushResult(text) {
    var box = $("push-result");
    if (!box) return;
    box.textContent = text;
    box.hidden = !text;
  }
  /** Asks the site to send a real Firebase notification to this barber's phones. */
  function testPush() {
    if (!state.token) { pushResult("Primero entra a tu agenda con tu cuenta de profesional."); return; }
    if (!config.fcm) { pushResult("Esta versión de la app no tiene push (Firebase). Instala la última versión."); return; }
    pushResult("Enviando prueba…");
    registerNativePush()
      .then(function () { return new Promise(function (resolve) { setTimeout(resolve, 1500); }); })
      .then(function () {
        return fetch(state.url + "/api/barber", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + state.token }, body: JSON.stringify({ action: "testPush" }) });
      })
      .then(function (response) { return response.json().catch(function () { return null; }); })
      .then(function (data) {
        if (!data) { pushResult("No pudimos conectar con el servidor."); return; }
        if (data.ok) { pushResult("Listo: enviamos la prueba a " + data.sent + " teléfono(s). Debería aparecer arriba en unos segundos."); return; }
        if (data.configured === false) { pushResult("El sitio todavía no tiene Firebase configurado."); return; }
        if (!data.devices) { pushResult("Este teléfono aún no está registrado para push. Acepta el permiso de notificaciones y vuelve a probar."); return; }
        pushResult(data.error || ("Firebase rechazó el envío: " + (data.errors || []).join(", ")));
      })
      .catch(function () { pushResult("No pudimos conectar con el servidor."); });
  }
  function unregisterNativePush() {
    if (!state.pushToken || !state.token) { setPush(false); return; }
    fetch(state.url + "/api/barber", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + state.token }, body: JSON.stringify({ action: "unregisterDevice", token: state.pushToken }) }).catch(function () {});
    setPush(false);
  }

  // ——— Links that must open outside the app (WhatsApp) ———
  var EXTERNAL_HOSTS = ["wa.me", "api.whatsapp.com", "web.whatsapp.com"];
  function openExternal(url, replyTo) {
    var parsed;
    try { parsed = new URL(url); } catch (e) { return; }
    if (parsed.protocol !== "https:" || EXTERNAL_HOSTS.indexOf(parsed.hostname) < 0) return;
    var opened = P.AppLauncher ? P.AppLauncher.openUrl({ url: parsed.toString() }) : Promise.resolve(window.open(parsed.toString(), "_system"));
    Promise.resolve(opened).catch(function () { window.open(parsed.toString(), "_system"); });
    if (replyTo) {
      try { replyTo.source.postMessage({ source: "bm-shell", type: "opened" }, replyTo.origin); } catch (e) { /* frame gone */ }
    }
  }

  // ——— Messages from the portal (only from the configured site) ———
  window.addEventListener("message", function (event) {
    var expected;
    try { expected = new URL(state.url).origin; } catch (e) { return; }
    if (event.origin !== expected || !event.data || event.data.source !== "bm-portal") return;
    if (event.data.type === "session") signedIn(String(event.data.token || ""), Number(event.data.latestId || 0));
    else if (event.data.type === "logout") signedOut();
    else if (event.data.type === "openSettings") openSettings();
    else if (event.data.type === "openExternal") openExternal(String(event.data.url || ""), event);
  });

  // ——— Settings ———
  function openSettings() {
    $("server-url").value = state.url;
    $("settings-error").hidden = true;
    $("settings").hidden = false;
    refreshNotifyStatus();
  }
  function closeSettings() { $("settings").hidden = true; }

  $("open-settings").addEventListener("click", openSettings);
  $("close-settings").addEventListener("click", closeSettings);
  $("retry").addEventListener("click", openPortal);
  $("reset-url").addEventListener("click", function () { $("server-url").value = DEFAULT_URL; });
  $("enable-notify").addEventListener("click", function () { requestNotifyPermission().then(refreshNotifyStatus); });
  if ($("test-push")) $("test-push").addEventListener("click", testPush);
  $("test-notify").addEventListener("click", function () {
    var tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    var day = tomorrow.getFullYear() + "-" + ("0" + (tomorrow.getMonth() + 1)).slice(-2) + "-" + ("0" + tomorrow.getDate()).slice(-2);
    ensureChannel().then(function () { showNotifications([{ id: 1999999999, customerName: "Camila Rojas", serviceName: "Esmaltado permanente", date: day, time: "16:00" }]); });
  });
  $("save-url").addEventListener("click", function () {
    var url = cleanUrl($("server-url").value);
    var error = $("settings-error");
    if (!url) { error.textContent = "Escribe una dirección que empiece con https://"; error.hidden = false; return; }
    var button = $("save-url");
    button.disabled = true;
    button.textContent = "Probando…";
    checkServer(url).then(function (result) {
      button.disabled = false;
      button.textContent = "Probar y guardar";
      if (result !== "ok") {
        error.textContent = result === "missing"
          ? "Esa dirección no tiene la agenda de profesionales. Revisa la dirección."
          : "No pudimos conectar con esa dirección. Revisa tu internet y la dirección.";
        error.hidden = false;
        return;
      }
      var changed = url !== state.url;
      state.url = url;
      setPref("serverUrl", url);
      if (changed) { signedOut(); state.latestId = 0; setPref("latestId", 0); configureRunner(true); $("portal").removeAttribute("src"); }
      closeSettings();
      openPortal();
    });
  });

  // ——— App lifecycle ———
  if (P.App) {
    P.App.addListener("appStateChange", function (s) {
      if (s.isActive) { if (state.token) { startPolling(); if (!state.push) registerNativePush(); } } else stopPolling();
    });
    P.App.addListener("backButton", function () {
      if (!$("settings").hidden) { closeSettings(); return; }
      P.App.minimizeApp();
    });
  }

  if (config.version && $("app-version")) $("app-version").textContent = "Beauty Mafia Profesionales " + config.version + (config.fcm ? " · push" : "");
  ensureChannel();
  Promise.all([getPref("serverUrl"), getPref("token"), getPref("latestId"), getPref("push"), getPref("pushToken")]).then(function (values) {
    state.url = cleanUrl(values[0]) || DEFAULT_URL;
    state.token = values[1] || "";
    state.latestId = Number(values[2] || 0);
    state.push = values[3] === "1" && Boolean(config.fcm);
    state.pushToken = values[4] || "";
    // Firebase can renew the device token: registering again on every start keeps the site up to date.
    if (state.token) { configureRunner(false); startPolling(); registerNativePush(); }
    openPortal();
  });

  if (!isNative) console.info("Beauty Mafia Profesionales: abierto fuera de la app; los avisos solo funcionan en Android.");
})();
