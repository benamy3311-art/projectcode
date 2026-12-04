// ============================================================
// CATALOG DIFF — una sola descarga de data/<lista>/catalog_diff.json
// ============================================================
// Lo leen las Notas del parche (ui/patch-notes.js: qué cambió y el aviso) y
// la oferta del día (ui/oferta-ui.js: fecha de la lista y si es sospechosa).
// Antes cada uno lo pedía por su lado al arrancar, sin caché (~100 KB cada
// vez). Ahora la primera petición se comparte en memoria por lista.
//
// Globales que expone (window.*):
//   CatalogDiff.leer(lista, { fresco })  — Promise<diff | null>
//       lista: 'store' | 'lago'. fresco: true vuelve a pedirlo al servidor
//       (sin caché del navegador) si lo que hay tiene más de un minuto, y deja
//       la respuesta nueva para los demás. Al arrancar, cada lista se activa
//       varias veces seguidas (services.js → PatchNotes.load): sin ese minuto
//       se bajaba el mismo archivo tres veces.
//
// Depende de: nada
// ============================================================
(function () {
  'use strict';

  var FRESCO_MS = 60000;
  var _promesas = {}, _pedidoAt = {};

  function pedir(lista) {
    return fetch('data/' + lista + '/catalog_diff.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  function leer(lista, opts) {
    var k = lista === 'lago' ? 'lago' : 'store';
    var viejo = Date.now() - (_pedidoAt[k] || 0) > FRESCO_MS;
    if (!_promesas[k] || (opts && opts.fresco && viejo)) { _promesas[k] = pedir(k); _pedidoAt[k] = Date.now(); }
    return _promesas[k];
  }

  window.CatalogDiff = { leer: leer };
})();
