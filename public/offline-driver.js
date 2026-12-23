/*
 * Vista sin señal del conductor (D9, ADR-071). Pinta la copia que dejó `src/lib/offline/driver-view.ts`
 * (misma clave y formato). No lleva datos propios ni pide nada a la red. Todo el texto entra con `textContent`.
 */
(function () {
  var KEY = "nci-lct:driver-view";
  var view = null;
  try {
    view = JSON.parse(window.localStorage.getItem(KEY));
  } catch {
    view = null;
  }
  if (!view) return;
  if (view.version !== 1 || !(view.expiresAt > Date.now()) || !Array.isArray(view.trips)) {
    window.localStorage.removeItem(KEY);
    return;
  }
  // En la dirección de otra empresa no se muestra la copia de esta.
  var path = /^\/t\/([^/]+)\/driver\/?$/.exec(window.location.pathname);
  if (path && path[1] !== view.tenantSlug) return;

  var section = document.getElementById("viajes");

  function add(parent, tag, text, className) {
    var element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  add(section, "h2", "Sus viajes guardados");
  // Las mismas opciones que `formatDate`: los estilos prefijados de es-PA escriben mes/día.
  var saved = new Date(view.savedAt).toLocaleString("es-PA", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Panama" });
  add(section, "p", "Guardado: " + saved, "nota");
  add(section, "p", "Puede haber cambios que no se ven sin señal.", "nota");

  var cards = {};
  view.trips.forEach(function (trip) {
    var card = add(section, "article");
    var title = add(card, "h3");
    add(title, "span", trip.reference);
    add(title, "span", trip.status);
    add(card, "p", "Desde: " + trip.origin);
    add(card, "p", "Hasta: " + trip.destination);
    add(card, "p", trip.scheduled + " · " + trip.unit);
    cards[trip.reference] = card;
  });
  if (!view.trips.length) add(section, "p", "No tenía viajes asignados la última vez.");
  section.hidden = false;

  // Lo que se guardó sin señal y aún no ha salido: el estado de arriba es anterior a eso.
  var prefix = view.userId + "::" + view.tenantId + "::";
  var open = window.indexedDB.open("nci-lct-driver");
  // Si la cola no existe, no se crea vacía: la app la crea con su estructura.
  open.onupgradeneeded = function () {
    open.transaction.abort();
  };
  open.onsuccess = function () {
    var db = open.result;
    if (!db.objectStoreNames.contains("commands")) return db.close();
    var request = db.transaction("commands", "readonly").objectStore("commands").getAll();
    request.onsuccess = function () {
      var pending = {};
      request.result.forEach(function (record) {
        if (record.ownerKey.indexOf(prefix) !== 0 || record.status === "SYNCED" || record.status === "DISCARDED") return;
        if (record.tripReference) pending[record.tripReference] = (pending[record.tripReference] || 0) + 1;
      });
      Object.keys(pending).forEach(function (reference) {
        var count = pending[reference];
        var text = count === 1 ? "1 paso guardado sin enviar" : count + " pasos guardados sin enviar";
        if (cards[reference]) add(cards[reference], "p", text, "pendiente");
      });
      db.close();
    };
  };
})();
