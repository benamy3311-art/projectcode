// ============================================================
// BANDEJA DE CHATS — lógica pura (sin DOM, sin Firestore)
// ============================================================
// En qué bandeja va cada conversación de WhatsApp, hasta cuándo se pospone,
// cómo se limpian las etiquetas y las notas internas del equipo. La usan
// ui/bandeja-chat.js y ui/whatsapp-inbox.js; tests en tests/bandeja.test.js.
//
// Bandejas:
//   'atender'   el cliente escribió y nadie le ha respondido
//   'esperando' ya se le respondió: la pelota está del lado del cliente
//   'pospuesto' alguien la pospuso y todavía no vence
//   'cerrado'   alguien la cerró; un mensaje nuevo del cliente la reabre
//               (lo hace el webhook, api/whatsapp.js)
//
// Globales que expone: Bandeja (window / globalThis)
// ============================================================
(function (root) {
  'use strict';

  var MAX_ETIQUETAS = 8;
  var MAX_ETIQUETA = 24;
  var MAX_NOTA = 1000;

  // Timestamp de Firestore, Date o número -> ms
  function ms(v) {
    if (!v) return 0;
    if (typeof v === 'number') return v;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (v instanceof Date) return v.getTime();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    return 0;
  }

  // Última vez que alguien (persona o Asesor IA) le respondió al cliente
  function ultimaRespuesta(c) {
    return Math.max(ms(c && c.respondidoAt), ms(c && c.ia && c.ia.ultimaAt));
  }

  function bandeja(c, ahora) {
    if (!c) return 'atender';
    ahora = typeof ahora === 'number' ? ahora : Date.now();
    if (c.estado === 'cerrado') return 'cerrado';
    if (ms(c.pospuestoHasta) > ahora) return 'pospuesto';
    return esperandoRespuesta(c, ahora) ? 'atender' : 'esperando';
  }

  // Abrir el chat cambia los no leídos, pero la espera termina con una respuesta.
  function esperandoRespuesta(c, ahora) {
    ahora = typeof ahora === 'number' ? ahora : Date.now();
    if (!c || c.estado === 'cerrado' || ms(c.pospuestoHasta) > ahora) return false;
    if (c.humano === true && !c.asignado) return true;
    // El servidor borra la espera al confirmar un envío de la API.
    if (!ms(c.esperaDesde) && ms(c.primeraRespuestaAt)) return false;
    var ultimo = ms(c.ultimoAt) || ms(c.esperaDesde);
    return ultimo ? ultimaRespuesta(c) < ultimo : Number(c.noLeidos) > 0;
  }

  // ¿Sobra esperaDesde? Chats consulta los que esperan respuesta por ese campo
  // (ui/whatsapp-inbox.js). El servidor lo borra al responder por la API o con
  // la IA; lo que una persona respondió por wa.me, o se cerró, lo limpia
  // api/_lib/esperas.js. La espera de 6 min deja que el servidor sume antes sus
  // métricas.
  var GRACIA_ESPERA = 6 * 60000;
  function esperaSobrante(c, ahora) {
    if (!c || !ms(c.esperaDesde)) return false;
    if (c.estado === 'cerrado') return true;
    ahora = typeof ahora === 'number' ? ahora : Date.now();
    var r = ms(c.respondidoAt);
    return r > ms(c.ultimoAt) && ahora - r > GRACIA_ESPERA;
  }

  // Opciones de posponer -> ms. 'hora' = dentro de 1 h; 'tarde' = hoy 3 p. m.
  // (o mañana si ya pasó); 'manana' = mañana 9 a. m.; 'lunes' = próximo lunes
  // 9 a. m. Un número es una fecha elegida a mano.
  function posponerHasta(opcion, ahora) {
    ahora = typeof ahora === 'number' ? ahora : Date.now();
    if (typeof opcion === 'number') return opcion > ahora ? opcion : 0;
    var d = new Date(ahora);
    if (opcion === 'hora') return ahora + 3600000;
    if (opcion === 'tarde') {
      d.setHours(15, 0, 0, 0);
      if (d.getTime() <= ahora) d.setDate(d.getDate() + 1);
      return d.getTime();
    }
    if (opcion === 'manana') {
      d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0);
      return d.getTime();
    }
    if (opcion === 'lunes') {
      var falta = (8 - d.getDay()) % 7 || 7;
      d.setDate(d.getDate() + falta); d.setHours(9, 0, 0, 0);
      return d.getTime();
    }
    return 0;
  }

  // "  Garantía  pendiente!! " -> "Garantía pendiente"
  function limpiarEtiqueta(t) {
    var s = String(t == null ? '' : t).replace(/[\u0000-\u001f<>{}[\]"'`\\]/g, ' ').replace(/\s+/g, ' ').trim();
    return s.slice(0, MAX_ETIQUETA).trim();
  }

  // Lista sin repetidas (sin importar mayúsculas ni tildes), máximo 8
  function etiquetas(lista) {
    var out = [], vistas = {};
    (Array.isArray(lista) ? lista : []).forEach(function (t) {
      var e = limpiarEtiqueta(t);
      var k = e.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      if (!e || vistas[k] || out.length >= MAX_ETIQUETAS) return;
      vistas[k] = 1;
      out.push(e);
    });
    return out;
  }

  // Etiquetas ya usadas en las conversaciones cargadas, las más usadas primero
  function sugerencias(convs) {
    var n = {};
    (convs || []).forEach(function (c) {
      etiquetas(c && c.etiquetas).forEach(function (e) { n[e] = (n[e] || 0) + 1; });
    });
    return Object.keys(n).sort(function (a, b) { return n[b] - n[a] || a.localeCompare(b); });
  }

  function limpiarNota(t) {
    return String(t == null ? '' : t).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, MAX_NOTA);
  }

  // ¿Coincide la conversación con lo que se busca? (nombre, número o etiqueta)
  function coincide(c, q) {
    q = String(q || '').trim().toLowerCase();
    if (!q) return true;
    var sinT = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); };
    var qs = sinT(q), qNum = q.replace(/\D/g, '');
    if (sinT(c && c.nombre).indexOf(qs) >= 0) return true;
    if (qNum && String(c && c.id).indexOf(qNum) >= 0) return true;
    return etiquetas(c && c.etiquetas).some(function (e) { return sinT(e).indexOf(qs) >= 0; });
  }

  var api = {
    bandeja: bandeja,
    esperandoRespuesta: esperandoRespuesta,
    esperaSobrante: esperaSobrante,
    posponerHasta: posponerHasta,
    limpiarEtiqueta: limpiarEtiqueta,
    etiquetas: etiquetas,
    sugerencias: sugerencias,
    limpiarNota: limpiarNota,
    coincide: coincide,
    ultimaRespuesta: ultimaRespuesta,
    MAX_ETIQUETAS: MAX_ETIQUETAS,
    MAX_NOTA: MAX_NOTA
  };
  root.Bandeja = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
