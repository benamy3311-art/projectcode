// ============================================================
// EXISTENCIAS EN LA NUBE — la última unidad entre cajas
// ============================================================
// Antes de guardar una venta con internet, la caja le pide al servidor que
// APARTE las unidades (api/existencias.js). El servidor, en una sola
// transacción de Firestore, mira cuánto hay en toda la tienda y, si alcanza,
// deja un apartado por producto. Si dos cajas piden la última unidad al
// mismo tiempo, Firestore pone una detrás de la otra: la segunda ve que ya
// no hay y la venta no se guarda; la caja avisa qué falta.
//
//   hay en la tienda = suma de tienda_movimientos del producto
//                    − apartados pendientes de otras ventas (los de menos
//                      de 30 min; los más viejos se dan por abandonados)
//                    + lo que esta caja tiene en cola sin subir
//
// Cuando la venta sube a la nube (infrastructure/tienda-nube.js), sus
// movimientos entran y su apartado pasa a "vendido" en el mismo lote: la
// unidad nunca se cuenta dos veces. Si la venta no se pudo guardar, el
// apartado se libera.
//
// Sin internet la caja vende como antes; ese es el único caso en que dos
// cajas aún pueden vender la misma unidad (Bodega lo muestra en negativo).
//
// Este archivo es lógica pura: lo usan el servidor y el navegador.
// Globales que expone: ExistenciasNube (también module.exports)
// ============================================================
(function (root) {
  'use strict';

  var VIGENCIA = 30 * 60000;      // un apartado sin venta caduca a los 30 min
  var MAX_LINEAS = 100;

  // Productos con inventario de una venta, sumando líneas repetidas y en
  // orden fijo: el servidor y la caja calculan los mismos ids de apartado.
  function lineas(items) {
    var por = {};
    (items || []).forEach(function (it) {
      if (!it || it.noInventariable || it.compra) return; // una línea con compra no aparta: la unidad se compra al vendedor vecino
      var sku = String(it.sku || '');
      var n = Number(it.cantidad);
      if (!sku || !(n > 0)) return;
      if (!por[sku]) por[sku] = { sku: sku, cantidad: 0, nombre: String(it.nombre || '').slice(0, 120) };
      por[sku].cantidad += n;
    });
    return Object.keys(por).sort().map(function (k) { return por[k]; });
  }

  function idApartado(ventaId, i) { return String(ventaId) + '-r' + i; }

  // Valida lo que llega al servidor. Devuelve { ok, error, lineas }.
  function validarPedido(p) {
    p = p || {};
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(String(p.ventaId || ''))) return { ok: false, error: 'Venta sin id válido' };
    var l = lineas(p.items);
    if (!l.length) return { ok: false, error: 'La venta no tiene productos con inventario' };
    if (l.length > MAX_LINEAS) return { ok: false, error: 'Demasiados productos en una venta' };
    for (var i = 0; i < l.length; i++) {
      if (l[i].sku.length > 40 || /[\/\s]/.test(l[i].sku)) return { ok: false, error: 'Código de producto no válido' };
      if (!Number.isInteger(l[i].cantidad) || l[i].cantidad > 100000) return { ok: false, error: 'Cantidad no válida' };
    }
    return { ok: true, lineas: l };
  }

  // Cuánto hay disponible de un producto para esta venta
  function disponible(o) {
    var ahora = o.ahora || Date.now();
    var vigencia = o.vigencia || VIGENCIA;
    var apartado = (o.apartados || []).reduce(function (s, a) {
      if (!a || a.estado !== 'pendiente' || a.ventaId === o.ventaId) return s;
      if (!(Number(a.at) > ahora - vigencia)) return s;
      return s + (Number(a.cantidad) || 0);
    }, 0);
    return (Number(o.suma) || 0) - apartado + (Number(o.ajusteLocal) || 0);
  }

  // ¿Alcanza? disponibles: { sku: n }. Con permitir (la tienda deja vender
  // sin existencias) siempre pasa, pero dice qué falta.
  function revisar(lista, disponibles, permitir) {
    var faltan = lista.filter(function (l) { return (disponibles[l.sku] || 0) < l.cantidad; }).map(function (l) {
      return { sku: l.sku, nombre: l.nombre || l.sku, pide: l.cantidad, hay: Math.max(0, disponibles[l.sku] || 0) };
    });
    return { ok: !faltan.length || !!permitir, faltan: faltan };
  }

  function mensajeFaltan(faltan) {
    if (!faltan || !faltan.length) return '';
    var partes = faltan.slice(0, 3).map(function (f) {
      return f.hay === 0 ? 'ya no queda ' + f.nombre : 'de ' + f.nombre + ' quedan ' + f.hay + ' (pides ' + f.pide + ')';
    });
    return 'Otra caja acaba de vender: ' + partes.join('; ') + (faltan.length > 3 ? '; y ' + (faltan.length - 3) + ' más' : '') + '. Ajusta la venta y vuelve a registrar.';
  }

  // Lo que esta caja tiene en cola sin subir, por producto: entradas y
  // ajustes recién hechos todavía no están en la nube. Las ventas apartadas
  // ya cuentan por su apartado, así que no se suman otra vez.
  function ajusteDeCola(registros, movimientosDeVenta) {
    var aj = {};
    function sumar(sku, d) { if (!sku || !isFinite(d)) return; aj[sku] = (aj[sku] || 0) + Number(d); }
    (registros || []).forEach(function (r) {
      var p = r && r.payload;
      if (!p) return;
      if (r.tipo === 'inventario.movimiento') sumar(p.sku, p.delta);
      else if (r.tipo === 'venta.crear' && !p.apartado && movimientosDeVenta) movimientosDeVenta(p).forEach(function (m) { sumar(m.sku, m.delta); });
    });
    return aj;
  }

  var api = { VIGENCIA: VIGENCIA, lineas: lineas, idApartado: idApartado, validarPedido: validarPedido, disponible: disponible, revisar: revisar, mensajeFaltan: mensajeFaltan, ajusteDeCola: ajusteDeCola };
  root.ExistenciasNube = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
