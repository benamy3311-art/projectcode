// ============================================================
// MÉTRICAS DE ATENCIÓN EN CHATS — lógica pura
// ============================================================
// Cuánto espera un cliente desde que escribe hasta que le responden, quién
// responde (cada asesor o el Asesor IA) y cuántos esperan más de 10 minutos.
// El servidor (api/_lib/metricas.js) suma cada respuesta en el documento del
// día, wa_metricas/{AAAA-MM-DD} (hora de Colombia); ui/supervisar.js lee los
// últimos días y los resume con resumen(). Tests: tests/metricas-chat.test.js.
//
// Documento del día:
//   { dia: 'AAAA-MM-DD',
//     asesores: { <clave>: { nombre, respuestas, sumaMs, mas10, primeras,
//                            sumaPrimeraMs, chats: { <waId>: true } } } }
//
// Globales que expone: MetricasChat (también module.exports)
// ============================================================
(function (root) {
  'use strict';

  var DIEZ_MIN = 10 * 60000;
  var CLAVE_IA = 'asesor_ia';

  // Día en Colombia (UTC-5, sin horario de verano)
  function diaColombia(ms) { return new Date((ms || Date.now()) - 5 * 3600000).toISOString().slice(0, 10); }

  // samuel@tienda.co -> samuel_tienda_co (sirve de nombre de campo en Firestore)
  function claveAsesor(quien) {
    var q = String(quien || '').toLowerCase().trim();
    if (!q || q === 'asesor ia') return CLAVE_IA;
    return q.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || CLAVE_IA;
  }

  function nombreDe(quien) {
    var q = String(quien || '').trim();
    if (!q || q.toLowerCase() === 'asesor ia') return 'Asesor IA';
    var n = q.split('@')[0].split(/[._-]/)[0];
    return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : q;
  }

  // Una respuesta -> lo que se suma en el documento del día. null si no había
  // un cliente esperando (no se cuenta: era un mensaje de seguimiento).
  //   o: { quien, esperaDesde (ms), ahora (ms), primera (bool), waId }
  function respuesta(o) {
    o = o || {};
    var desde = Number(o.esperaDesde), ahora = Number(o.ahora) || Date.now();
    if (!(desde > 0) || desde > ahora) return null;
    var espera = Math.min(ahora - desde, 7 * 24 * 3600000);
    return {
      dia: diaColombia(ahora),
      clave: claveAsesor(o.quien),
      nombre: nombreDe(o.quien),
      espera: espera,
      mas10: espera > DIEZ_MIN ? 1 : 0,
      primera: o.primera ? 1 : 0,
      waId: String(o.waId || '')
    };
  }

  // Documentos de varios días -> { total, ia, equipo, porAsesor: [...] }
  function resumen(docs) {
    var por = {};
    (docs || []).forEach(function (d) {
      var as = (d && d.asesores) || {};
      Object.keys(as).forEach(function (k) {
        var a = as[k] || {};
        var x = por[k] = por[k] || { clave: k, nombre: a.nombre || k, respuestas: 0, sumaMs: 0, mas10: 0, primeras: 0, sumaPrimeraMs: 0, chats: {} };
        x.respuestas += Number(a.respuestas) || 0;
        x.sumaMs += Number(a.sumaMs) || 0;
        x.mas10 += Number(a.mas10) || 0;
        x.primeras += Number(a.primeras) || 0;
        x.sumaPrimeraMs += Number(a.sumaPrimeraMs) || 0;
        Object.keys(a.chats || {}).forEach(function (w) { x.chats[w] = 1; });
        if (a.nombre) x.nombre = a.nombre;
      });
    });
    var lista = Object.keys(por).map(function (k) {
      var x = por[k];
      return {
        clave: k, nombre: x.nombre, ia: k === CLAVE_IA,
        respuestas: x.respuestas, chats: Object.keys(x.chats).length, mas10: x.mas10,
        promedioMs: x.respuestas ? Math.round(x.sumaMs / x.respuestas) : 0,
        primeraMs: x.primeras ? Math.round(x.sumaPrimeraMs / x.primeras) : 0,
        _sumaMs: x.sumaMs, _primeras: x.primeras, _sumaPrimeraMs: x.sumaPrimeraMs
      };
    }).sort(function (a, b) { return b.respuestas - a.respuestas || a.nombre.localeCompare(b.nombre); });
    var suma = function (f) { return lista.filter(f).reduce(function (t, x) { return { r: t.r + x.respuestas, s: t.s + x._sumaMs, p: t.p + x._primeras, sp: t.sp + x._sumaPrimeraMs, m: t.m + x.mas10 }; }, { r: 0, s: 0, p: 0, sp: 0, m: 0 }); };
    var t = suma(function () { return true; }), ia = suma(function (x) { return x.ia; });
    return {
      respuestas: t.r,
      promedioMs: t.r ? Math.round(t.s / t.r) : 0,
      primeraMs: t.p ? Math.round(t.sp / t.p) : 0,
      mas10: t.m,
      pctIa: t.r ? Math.round(ia.r * 100 / t.r) : 0,
      porAsesor: lista.map(function (x) { delete x._sumaMs; delete x._primeras; delete x._sumaPrimeraMs; return x; })
    };
  }

  // 95000 -> "1 min 35 s"; 5400000 -> "1 h 30 min"
  function duracion(ms) {
    var s = Math.round((Number(ms) || 0) / 1000);
    if (s < 60) return s + ' s';
    var m = Math.floor(s / 60);
    if (m < 60) return m + ' min' + (s % 60 && m < 10 ? ' ' + (s % 60) + ' s' : '');
    var h = Math.floor(m / 60);
    return h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  }

  // Los días a leer: hoy y los n-1 anteriores, en hora de Colombia
  function ultimosDias(n, ahora) {
    var out = [], t = ahora || Date.now();
    for (var i = 0; i < n; i++) out.push(diaColombia(t - i * 86400000));
    return out;
  }

  var api = { diaColombia: diaColombia, claveAsesor: claveAsesor, nombreDe: nombreDe, respuesta: respuesta, resumen: resumen, duracion: duracion, ultimosDias: ultimosDias, CLAVE_IA: CLAVE_IA, DIEZ_MIN: DIEZ_MIN };
  root.MetricasChat = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
