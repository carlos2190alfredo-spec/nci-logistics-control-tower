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

  function or(value) {
    return value || "No registrado";
  }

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
    (trip.containers || []).forEach(function (container) {
      add(card, "p", "Contenedor: " + or(container.number), "carga");
      add(card, "p", "Sello: " + or(container.seal) + " · Booking: " + or(container.booking));
    });
    if (trip.hazmat && trip.hazmat.length) {
      var box = add(card, "div", "", "peligrosa");
      add(box, "p", "Carga peligrosa", "titulo");
      if (trip.blocked) add(box, "p", "Todavía no puede salir. Avise a operaciones.", "titulo");
      trip.hazmat.forEach(function (order) {
        add(box, "p", order.product + " · " + order.reference, "carga");
        add(box, "p", "Número ONU: " + or(order.unNumber));
        add(box, "p", "Clase: " + order.hazardClass);
        add(box, "p", "Contactos de emergencia: " + or(order.contacts), "lineas");
        add(box, "p", "Ruta autorizada: " + or(order.route), "lineas");
        add(box, "p", "Horario autorizado: " + or(order.schedule));
      });
    }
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

  // Entregas guardadas sin señal (ADR-093): misma base y almacén que `src/lib/offline/delivery-store.ts`.
  var deliveries = window.indexedDB.open("nci-lct-deliveries");
  deliveries.onupgradeneeded = function () {
    deliveries.transaction.abort();
  };
  deliveries.onsuccess = function () {
    var db = deliveries.result;
    if (!db.objectStoreNames.contains("deliveries")) return db.close();
    var request = db.transaction("deliveries", "readonly").objectStore("deliveries").getAll();
    request.onsuccess = function () {
      request.result.forEach(function (record) {
        if (record.ownerKey.indexOf(prefix) !== 0 || (record.status !== "PENDING" && record.status !== "REJECTED")) return;
        var text = record.status === "PENDING" ? "Entrega guardada sin enviar" : "La entrega no se aceptó: ábrala con señal";
        var card = cards[record.tripReference];
        add(card || section, "p", card ? text : record.tripReference + ": " + text, "pendiente");
      });
      db.close();
    };
  };
})();
