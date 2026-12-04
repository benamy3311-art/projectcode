// ============================================================
// EXISTENCIAS EN TODA LA APP
// ============================================================
// El inventario (infrastructure/tienda-db.js) ya se descuenta solo al vender.
// Esto lo lleva a donde se decide: al cotizar (cada producto dice cuántos
// hay), en la ficha del cliente (si se puede vender ya lo que pidió) y en el
// buscador. Si la tienda no lleva inventario en la app (no hay ningún
// movimiento), no se muestra nada: decir "sin existencias" de todo sería
// mentir.
//
// Globales que expone (window.*):
//   Existencias.activo()           — ¿la tienda lleva inventario aquí?
//   Existencias.estado(sku)        — { estado: 'contado'|'sin_registro'|'inactivo', n }
//                                    (n null si no esta contado; nunca negativo)
//   Existencias.de(sku)            — unidades, o null si el SKU no esta contado
//   Existencias.etiqueta(sku, n)   — HTML corto: "3 en bodega" / "Solo 1" / "Sin existencias";
//                                    '' si el SKU esta sin registro
//   Existencias.contar(sku, n)     — "Lo tengo": registra un conteo (max(libro, n)); Promise
//   Existencias.faltantes(items)   — [{ nombre, pide, hay }] de una cotización
//   existenciasBadge(sku, qty)     — lo mismo que etiqueta, para templates.js
// Evento: 'sl:existencias' cuando cambia el inventario.
//
// Depende de: ui/tienda-app.js (TiendaApp.listo, .db), domain.js (esc)
// Estilos: styles/existencias.css
// ============================================================
(function () {
  'use strict';

  var _db = null;
  var NO_INVENTARIABLES = ['55002', 'CUSTOM'];

  // Un SKU esta contado si tiene entrada, inicial o ajuste (no basta con
  // ventas: vender "sin existencias" no cuenta el producto). Sin SKUs
  // contados la tienda no lleva inventario aqui.
  function estado(sku) {
    if (!_db || !_db.estadoStock) return { estado: 'inactivo', n: null };
    if (!sku || NO_INVENTARIABLES.indexOf(String(sku)) >= 0) return { estado: 'inactivo', n: null };
    return _db.estadoStock(String(sku));
  }

  function activo() {
    return estado('?').estado !== 'inactivo';
  }

  function de(sku) {
    var e = estado(sku);
    return e.estado === 'contado' ? e.n : null;
  }

  function etiqueta(sku, pide) {
    var hay = de(sku);
    if (hay === null) return '';
    pide = Math.max(1, Number(pide) || 1);
    var cls = hay >= pide ? 'ex-ok' : hay > 0 ? 'ex-poco' : 'ex-no';
    var txt = hay >= pide ? hay + ' en bodega' : hay > 0 ? 'Solo ' + hay + ' en bodega' : 'Sin existencias';
    return '<span class="ex ' + cls + '" title="Inventario de la tienda">' + txt + '</span>';
  }

  // "Lo tengo (n)": conteo por la API de la tienda. El conteo es max(libro, n)
  // para no bajar lo que ya hay; devuelve el estado resultante.
  function contar(sku, n) {
    if (!_db || !_db.ajustarConteo) return Promise.reject(new Error('El inventario no está disponible'));
    n = Math.floor(Number(n));
    if (!sku || !(n >= 1) || NO_INVENTARIABLES.indexOf(String(sku)) >= 0) return Promise.reject(new Error('Cantidad no válida'));
    var total = Math.max(n, Number(_db.existencias(String(sku))) || 0);
    return _db.ajustarConteo(String(sku), total, 'Lo tengo (' + n + ')').then(function () {
      var e = estado(sku);
      if (e.estado !== 'contado') throw new Error('No se pudo registrar el conteo');
      return e;
    });
  }

  function faltantes(items) {
    if (!activo()) return [];
    var out = [];
    (items || []).forEach(function (it) {
      var hay = de(it.sku);
      var pide = Number(it.qty) || 1;
      if (hay !== null && hay < pide) out.push({ nombre: it.name, pide: pide, hay: hay });
    });
    return out;
  }

  function avisar() {
    document.dispatchEvent(new CustomEvent('sl:existencias'));
    // La cotización abierta muestra las existencias en cada producto.
    try { if (typeof window.renderItems === 'function' && document.getElementById('itemsList')) window.renderItems(); } catch (e) {}
  }

  if (window.TiendaApp && window.TiendaApp.listo) {
    window.TiendaApp.listo.then(function (base) {
      _db = base;
      if (base.alCambiar) base.alCambiar(function (tipo) { if (tipo === 'inventario' || tipo === 'ventas' || tipo === 'importacion') avisar(); });
      avisar();
    }, function () {});
  }

  window.Existencias = { activo: activo, estado: estado, contar: contar, de: de, etiqueta: etiqueta, faltantes: faltantes };
  window.existenciasBadge = etiqueta;
})();
