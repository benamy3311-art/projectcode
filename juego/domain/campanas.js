// ============================================================
// CAMPAÑAS A COTIZACIONES DORMIDAS — lógica pura
// ============================================================
// Las cotizaciones enviadas o en negociación sin movimiento hace N días, con
// teléfono, y cuánto cuestan hoy frente a cuando se cotizaron. La usa
// ui/campanas.js ("Retomar en lote" en Seguimiento); tests en
// tests/campanas.test.js.
//
// Globales que expone: Campanas (también module.exports)
// ============================================================
(function (root) {
  'use strict';

  var DIA = 86400000;

  function telefonoWa(tel) {
    var d = String(tel == null ? '' : tel).replace(/\D/g, '');
    if (d.length === 10 && d.charAt(0) === '3') return '57' + d;
    return d.length >= 11 && d.length <= 15 ? d : '';
  }

  // Total de hoy con los precios del catálogo (en miles, como la cotización).
  // precioHoy(sku) -> número en miles o null si ya no está en el catálogo.
  function totalHoy(items, precioHoy) {
    var total = 0, faltan = 0;
    (items || []).forEach(function (it) {
      var n = Number(it && it.qty) || 1;
      var p = typeof precioHoy === 'function' ? precioHoy(String(it && it.sku)) : null;
      if (p == null || !(Number(p) > 0)) { faltan++; p = Number(it && it.price) || 0; }
      total += Math.round(Number(p) * 1000) * n;
    });
    return { total: total, faltan: faltan };
  }

  // hist: cotizaciones del historial; o: { ahora, dias, precioHoy, numero(x) }
  function dormidas(hist, o) {
    o = o || {};
    var ahora = o.ahora || Date.now(), dias = o.dias || 7;
    return (hist || []).filter(function (x) {
      if (!x || x._piiLocked) return false;
      var est = x.estado || 'enviada';
      if (est !== 'enviada' && est !== 'negociando') return false;
      return x.estadoUpdatedAt && ahora - x.estadoUpdatedAt >= dias * DIA;
    }).map(function (x) {
      var hoy = totalHoy(x.items, o.precioHoy);
      var antes = Math.round(Number(x.total) || 0);
      return {
        id: x.id, cliente: String(x.cliente || '').trim(), tel: telefonoWa(x.clienteTel),
        numero: typeof o.numero === 'function' ? o.numero(x) : String(x.num || ''),
        dias: Math.floor((ahora - x.estadoUpdatedAt) / DIA),
        antes: antes, hoy: hoy.total, faltan: hoy.faltan, diferencia: hoy.total - antes
      };
    }).sort(function (a, b) { return (b.tel ? 1 : 0) - (a.tel ? 1 : 0) || b.antes - a.antes; });
  }

  var api = { dormidas: dormidas, totalHoy: totalHoy, telefonoWa: telefonoWa };
  root.Campanas = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
