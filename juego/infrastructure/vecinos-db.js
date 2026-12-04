// ============================================================
// VECINOS EN FIRESTORE — listas de vecinos, confirmaciones del día, márgenes
// ============================================================
// Lee y escribe proveedor_listas, confirmaciones y config/margenes (reglas en
// firestore.rules). Guarda una copia en memoria; la lista de vecinos pesa
// (hasta ~900 KB por documento), así que se lee UNA vez por sesión, perezosa
// (la primera vez que se abre la ficha o Bodega) y se refresca al guardar.
// Las listas llevan COSTOS: nunca a data/ ni al modelo.
//
// Globales que expone (window.VecinosDB):
//   cargar(forzar)                  — Promise; lee listas, confirmaciones de hoy y márgenes
//   listas()                        — [{ proveedorId, nombre, fecha, n }]
//   itemsDe(proveedorId)            — items del vecino
//   margenes()                      — { porDefecto, minimo, categorias }
//   confirmacion(sku)               — { estado, fecha, precio?, plazo?, proveedorId? } de HOY o null
//   mapa(prods, clave)              — { porSku, sueltos } (Vecinos.emparejar, con caché)
//   fuentesDe(sku, prods, clave)    — [{ proveedorId, fecha, costo, ref, nombre }]
//   guardarLista(provId, nombre, fecha, items) — Promise
//   guardarMargenes(mg)             — Promise (solo jefe; las reglas lo exigen)
//   confirmar(o)                    — Promise; { sku, nombre, estado, precio?, costo?, plazo?, proveedorId?,
//                                     unidades? (1-99: cuántas confirmó), waId? (chat que lo pidió) }
//   escuchar()                      — confirmaciones de hoy en vivo (onSnapshot); dispara 'sl:vecinos'
// Evento: 'sl:vecinos' en document cuando cambia algo.
//
// Depende de: domain/vecinos.js, domain/oferta.js (diaBogota), firebase-auth.js (_slDb, _slAuth)
// ============================================================
(function () {
  'use strict';

  var _listas = {};   // proveedorId -> { nombre, fecha, items, ids: [docIds] }
  var _conf = {};     // sku -> confirmación de hoy
  var _mg = { porDefecto: 10, minimo: 5, categorias: {} };
  var _confDia = '';
  var _pend = null, _ok = false, _mapa = null, _mapaClave = '';

  function db() { return window._slDb; }
  function confDe(x, at) {
    var c = { estado: x.estado, fecha: at, precio: x.precio, costo: x.costo, plazo: x.plazo, proveedorId: x.proveedorId, por: x.por };
    if (Number.isInteger(x.unidades)) c.unidades = x.unidades;
    if (x.waId) c.waId = String(x.waId);
    return c;
  }
  function email() { var u = window._slAuth && window._slAuth.currentUser; return u ? String(u.email || '').toLowerCase() : ''; }
  function hoy() { return window.Oferta.diaBogota(Date.now()); }
  function avisar() { _mapa = null; document.dispatchEvent(new CustomEvent('sl:vecinos')); }
  function ts() { return firebase.firestore.FieldValue.serverTimestamp(); }

  function cargar(forzar) {
    if (!db()) return Promise.resolve(false);
    if (_ok && !forzar && _confDia === hoy()) return Promise.resolve(true);
    if (_pend && !forzar) return _pend;
    var dia = hoy();
    var pListas = db().collection('proveedor_listas').get().then(function (s) {
      var grupos = {};
      s.forEach(function (d) { var x = d.data() || {}; if (!x.proveedorId) return; (grupos[x.proveedorId] = grupos[x.proveedorId] || []).push({ id: d.id, data: x }); });
      _listas = {};
      Object.keys(grupos).forEach(function (k) {
        var u = window.Vecinos.unirPartes(grupos[k]);
        if (u) _listas[k] = { nombre: u.nombre, fecha: u.fecha, items: u.items, ids: grupos[k].map(function (g) { return g.id; }) };
      });
    }).catch(function () { /* sin permiso o sin red: se sigue sin vecinos */ });
    var pConf = db().collection('confirmaciones').where('dia', '==', dia).get().then(function (s) {
      _conf = {};
      s.forEach(function (d) {
        var x = d.data() || {};
        var at = x.at && x.at.toMillis ? x.at.toMillis() : Date.now();
        _conf[String(x.sku)] = confDe(x, at);
      });
      _confDia = dia;
    }).catch(function () {});
    var pMg = db().collection('config').doc('margenes').get().then(function (d) {
      if (d.exists) { var x = d.data() || {}; _mg = { porDefecto: Number(x.porDefecto), minimo: Number(x.minimo), categorias: x.categorias || {} }; }
    }).catch(function () {});
    _pend = Promise.all([pListas, pConf, pMg]).then(function () { _ok = true; _pend = null; avisar(); return true; });
    return _pend;
  }

  function listas() {
    return Object.keys(_listas).map(function (k) { return { proveedorId: k, nombre: _listas[k].nombre, fecha: _listas[k].fecha, n: _listas[k].items.length }; });
  }
  function itemsDe(id) { return _listas[id] ? _listas[id].items : []; }
  function margenes() { return { porDefecto: _mg.porDefecto, minimo: _mg.minimo, categorias: Object.assign({}, _mg.categorias) }; }
  function confirmacion(sku) { return _confDia === hoy() && _conf[String(sku)] ? _conf[String(sku)] : null; }

  function mapa(prods, clave) {
    if (_mapa && _mapaClave === clave) return _mapa;
    var todos = [];
    Object.keys(_listas).forEach(function (k) {
      _listas[k].items.forEach(function (it) { todos.push({ proveedorId: k, fecha: _listas[k].fecha, nombreProveedor: _listas[k].nombre, ref: it.ref, nombre: it.nombre, costo: it.costo }); });
    });
    _mapa = window.Vecinos.emparejar(todos, prods || []);
    _mapaClave = clave;
    return _mapa;
  }
  function fuentesDe(sku, prods, clave) {
    var m = mapa(prods, clave);
    return (m.porSku[String(sku)] || []).map(function (x) { return { proveedorId: x.proveedorId, fecha: x.fecha, costo: x.costo, ref: x.ref, nombre: x.nombre }; });
  }

  function guardarLista(provId, nombre, fecha, items) {
    if (!db()) return Promise.reject(new Error('Sin conexión con la base de datos.'));
    var docs = window.Vecinos.docsDeLista(provId, nombre, fecha, items);
    var batch = db().batch();
    docs.forEach(function (d) {
      var data = Object.assign({}, d.data, { actualizadoPor: email(), actualizadoAt: ts() });
      batch.set(db().collection('proveedor_listas').doc(d.id), data);
    });
    var nuevos = {}; docs.forEach(function (d) { nuevos[d.id] = true; });
    ((_listas[provId] && _listas[provId].ids) || []).forEach(function (id) { if (!nuevos[id]) batch.delete(db().collection('proveedor_listas').doc(id)); });
    return batch.commit().then(function () {
      _listas[provId] = { nombre: String(nombre).slice(0, 80), fecha: String(fecha), items: items.slice(), ids: docs.map(function (d) { return d.id; }) };
      avisar();
      return { partes: docs.length };
    });
  }

  function guardarMargenes(mg) {
    if (!db()) return Promise.reject(new Error('Sin conexión con la base de datos.'));
    var cats = {};
    Object.keys(mg.categorias || {}).slice(0, 60).forEach(function (k) {
      var v = Number(mg.categorias[k]);
      if (k && isFinite(v) && v >= 0 && v <= 100) cats[String(k).slice(0, 60)] = v;
    });
    var d = { porDefecto: Math.min(100, Math.max(0, Number(mg.porDefecto))), minimo: Math.min(100, Math.max(0, Number(mg.minimo))), categorias: cats };
    if (!isFinite(d.porDefecto) || !isFinite(d.minimo)) return Promise.reject(new Error('Escribe porcentajes válidos'));
    return db().collection('config').doc('margenes').set(Object.assign({}, d, { actualizadoPor: email(), actualizadoAt: ts() })).then(function () { _mg = d; avisar(); });
  }

  function confirmar(o) {
    if (!db()) return Promise.reject(new Error('Sin conexión con la base de datos.'));
    var sku = String(o.sku || '');
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(sku)) return Promise.reject(new Error('Este producto no se puede confirmar (referencia con caracteres no permitidos)'));
    var dia = hoy();
    var d = { sku: sku, nombre: String(o.nombre || '').slice(0, 120), dia: dia, estado: o.estado, por: email(), at: ts() };
    if (o.precio != null && o.precio !== '') d.precio = Math.round(Number(o.precio));
    if (o.costo != null && o.costo !== '') d.costo = Math.round(Number(o.costo));
    if (o.plazo) d.plazo = String(o.plazo).slice(0, 40);
    if (o.proveedorId) d.proveedorId = String(o.proveedorId).slice(0, 64);
    var un = Math.floor(Number(o.unidades));
    if (o.unidades != null && o.unidades !== '' && un >= 1 && un <= 99) d.unidades = un;
    if (o.waId && /^[0-9]{6,20}$/.test(String(o.waId))) d.waId = String(o.waId);
    return db().collection('confirmaciones').doc(dia + '_' + sku).set(d).then(function () {
      _conf[sku] = confDe(d, Date.now());
      _confDia = dia;
      avisar();
    });
  }

  // Confirmaciones de HOY en vivo: la que registra bodega u otro asesor llega
  // sola (ui/propuesta.js devuelve al chat cuando se cierra un pendiente).
  // Una sola escucha por sesión; se reabre si cambió el día.
  var _escucha = null, _escuchaDia = '';
  function escuchar() {
    if (!db()) return;
    var dia = hoy();
    if (_escucha && _escuchaDia === dia) return;
    if (_escucha) { _escucha(); _escucha = null; }
    _escuchaDia = dia;
    _escucha = db().collection('confirmaciones').where('dia', '==', dia).onSnapshot(function (s) {
      var nuevo = {};
      s.forEach(function (d) {
        var x = d.data() || {};
        var at = x.at && x.at.toMillis ? x.at.toMillis() : Date.now();
        nuevo[String(x.sku)] = confDe(x, at);
      });
      _conf = nuevo;
      _confDia = dia;
      avisar();
    }, function () { _escucha = null; _escuchaDia = ''; });
  }

  window.VecinosDB = { escuchar: escuchar, cargar: cargar, listas: listas, itemsDe: itemsDe, margenes: margenes, confirmacion: confirmacion, mapa: mapa, fuentesDe: fuentesDe, guardarLista: guardarLista, guardarMargenes: guardarMargenes, confirmar: confirmar };
})();
