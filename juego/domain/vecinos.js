// ============================================================
// VECINOS — listas de precios de otros proveedores y su cruce con el catálogo
// ============================================================
// Puro, sin DOM. Convierte lo que pega o sube Bodega (TSV/CSV o el JSON del
// parser PDF) en items { ref, nombre, costo }, parte la lista en documentos de
// Firestore (proveedor_listas/{id}, {id}_p2…) y empareja cada item con un
// producto propio SOLO cuando es seguro que es el mismo (un costo equivocado
// llevaría a vender bajo costo).
//
// PRIVACIDAD: estas listas llevan costos y nombres de proveedor. Nunca van a
// data/ (Vercel lo publica): solo a Firestore. Nada de esto se manda al modelo.
//
// Globales que expone: Vecinos (también module.exports)
//   Vecinos.parseTexto(texto)        -> { items, errores }   (ref, nombre, costo)
//   Vecinos.desdePdf(productos)      -> items  (productos de parsePdfCatalogJson; price en COP)
//   Vecinos.normalizar(items)        -> { items, errores }   (sin repetidos, máx. MAX_ITEMS)
//   Vecinos.docsDeLista(provId, nombre, fecha, items) -> [{ id, data }]  (parte por tamaño)
//   Vecinos.unirPartes(docs)         -> { proveedorId, nombre, fecha, items }
//   Vecinos.emparejar(items, prods)  -> { porSku: { sku: [item] }, sueltos: [item] }
//   Vecinos.skuDe(item)              -> 'V-prov-ref' (sku de un producto solo del vecino)
//   Vecinos.haceTxt(fecha, ahora)    -> "hace 2 días"
//
// Depende de: nada (se prueba en tests/vecinos.test.js)
// ============================================================
(function (root) {
  'use strict';

  var MAX_ITEMS = 3000;
  var MAX_BYTES = 900000; // por documento; Firestore tope 1 MiB
  var ID_OK = /^[A-Za-z0-9-]{1,60}$/;

  function txt(v, n) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n); }

  // "1.250.000", "1,250,000", "$ 250000", "250000.00" -> 250000; null si no sirve
  function parseCosto(v) {
    if (typeof v === 'number') return isFinite(v) && v > 0 ? Math.round(v) : null;
    var s = String(v == null ? '' : v).replace(/[$\s]/g, '');
    if (!s) return null;
    if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
    else if (/^\d+[.,]\d{1,2}$/.test(s)) s = s.replace(',', '.');
    else if (!/^\d+$/.test(s)) return null;
    var n = Math.round(Number(s));
    return isFinite(n) && n > 0 && n <= 10000000000 ? n : null;
  }

  // Una línea de CSV con comillas ("Mouse, óptico",1000)
  function partirCsv(linea, sep) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < linea.length; i++) {
      var c = linea[i];
      if (q) { if (c === '"') { if (linea[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"' && !cur.trim()) { cur = ''; q = true; }
      else if (c === sep) { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  }

  function normalizar(items) {
    var errores = [], porRef = {}, orden = [];
    (items || []).forEach(function (it, i) {
      var ref = txt(it && it.ref, 40), nombre = txt(it && it.nombre, 320), costo = parseCosto(it && it.costo);
      if (!nombre) { errores.push('Fila ' + (i + 1) + ': sin nombre'); return; }
      if (!costo) { errores.push('Fila ' + (i + 1) + ' (' + nombre.slice(0, 30) + '): costo inválido'); return; }
      var k = ref || nombre.toLowerCase();
      if (!porRef[k]) orden.push(k);
      porRef[k] = { ref: ref, nombre: nombre, costo: costo }; // el último gana
    });
    var out = orden.map(function (k) { return porRef[k]; });
    if (out.length > MAX_ITEMS) { errores.push('La lista tiene ' + out.length + ' productos; el máximo es ' + MAX_ITEMS + '. Se tomaron los primeros.'); out = out.slice(0, MAX_ITEMS); }
    return { items: out, errores: errores };
  }

  // TSV o CSV (ref, nombre, [specs...], costo). Con encabezado o sin él. Con 2 columnas: nombre, costo.
  function parseTexto(texto) {
    var lineas = String(texto || '').split(/\r?\n/).filter(function (l) { return l.trim(); });
    if (!lineas.length) return { items: [], errores: ['No hay datos para leer'] };
    var sep = lineas[0].indexOf('\t') >= 0 ? '\t' : (lineas[0].split(';').length > lineas[0].split(',').length ? ';' : ',');
    var filas = lineas.map(function (l) { return partirCsv(l, sep).map(function (c) { return c.trim(); }); });
    var errores = [];
    var ult = filas[0][filas[0].length - 1];
    if (filas.length && parseCosto(ult) == null && /[a-záéíóúñ]/i.test(filas[0].join(' '))) filas.shift(); // encabezado
    var crudos = filas.map(function (f) {
      if (f.length > 3) {
        var base = f[1] || '';
        var extras = f.slice(2, -1).filter(Boolean);
        var nom = extras.length ? (base ? base + ' / ' + extras.join(' + ') : extras.join(' + ')) : base;
        return { ref: f[0], nombre: nom, costo: f[f.length - 1] };
      }
      if (f.length === 3) return { ref: f[0], nombre: f[1], costo: f[2] };
      if (f.length === 2) return { ref: '', nombre: f[0], costo: f[1] };
      return { ref: '', nombre: f[0], costo: '' };
    });
    var r = normalizar(crudos);
    return { items: r.items, errores: errores.concat(r.errores) };
  }

  function desdePdf(productos) {
    return (productos || []).map(function (p, i) {
      return { ref: txt(p && p.sku, 40) || ('PDF-' + (i + 1)), nombre: p && p.name, costo: p && p.price };
    });
  }

  function bytes(o) { return JSON.stringify(o).length * 1.15; } // margen por tildes (UTF-8)

  // Un documento por proveedor; si pasa de ~900 KB, {id}_p2, {id}_p3…
  function docsDeLista(proveedorId, nombre, fecha, items) {
    if (!ID_OK.test(String(proveedorId || ''))) throw new Error('Identificador de proveedor no válido');
    var base = { proveedorId: String(proveedorId), nombre: txt(nombre, 80), fecha: String(fecha) };
    var docs = [], act = [], tam = 0, n = 1;
    function cerrar() { docs.push({ id: n === 1 ? base.proveedorId : base.proveedorId + '_p' + n, data: { proveedorId: base.proveedorId, nombre: base.nombre, fecha: base.fecha, items: act } }); act = []; tam = 0; n++; }
    (items || []).forEach(function (it) {
      var t = bytes(it);
      if (act.length && (tam + t > MAX_BYTES || act.length >= MAX_ITEMS)) cerrar();
      act.push(it); tam += t;
    });
    if (act.length || !docs.length) cerrar();
    return docs;
  }

  function unirPartes(docs) {
    var base = (docs || []).slice().sort(function (a, b) { return a.id.length - b.id.length || (a.id < b.id ? -1 : 1); })[0];
    if (!base) return null;
    var items = [];
    (docs || []).forEach(function (d) { items = items.concat(d.data && d.data.items || []); });
    return { proveedorId: base.data.proveedorId, nombre: base.data.nombre, fecha: base.data.fecha, items: items };
  }

  // ── Emparejar con el catálogo propio ───────────────────────
  var STOP = { de: 1, con: 1, para: 1, y: 1, la: 1, el: 1, los: 1, las: 1, en: 1, un: 1, una: 1 };
  function tokens(s) {
    var t = String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/);
    var set = {};
    t.forEach(function (w) { if (w && !STOP[w] && (w.length > 1 || /\d/.test(w))) set[w] = true; });
    return set;
  }
  function igualesNum(a, b) { // todo token con dígitos debe estar en los dos (4060, 16gb, b650m)
    var ok = true;
    Object.keys(a).forEach(function (w) { if (/\d/.test(w) && !b[w]) ok = false; });
    Object.keys(b).forEach(function (w) { if (/\d/.test(w) && !a[w]) ok = false; });
    return ok;
  }
  function jaccard(a, b) {
    var ka = Object.keys(a), inter = 0;
    ka.forEach(function (w) { if (b[w]) inter++; });
    var uni = ka.length + Object.keys(b).length - inter;
    return uni ? inter / uni : 0;
  }
  // items del vecino y prods propios [{ sku, nombre }] (p. ej. DetectarProductos.indice().prods).
  // Empata por ref == sku o por nombre casi idéntico (mismos números y Jaccard >= 0.75).
  // Si dos productos propios empatan igual, no se empareja (mejor suelto que equivocado).
  function emparejar(items, prods) {
    var porSkuProd = {}, pt = [];
    (prods || []).forEach(function (p) { var sku = String(p.sku); porSkuProd[sku] = p; pt.push({ sku: sku, set: tokens(p.nombre || p.name) }); });
    var porSku = {}, sueltos = [];
    (items || []).forEach(function (it) {
      var sku = null;
      if (it.ref && porSkuProd[String(it.ref)]) sku = String(it.ref);
      else {
        var s = tokens(it.nombre), mejor = 0, quien = [], umbral = 0.75;
        if (Object.keys(s).length) pt.forEach(function (p) {
          if (!igualesNum(s, p.set)) return;
          var j = jaccard(s, p.set);
          if (j < umbral) return;
          if (j > mejor + 1e-9) { mejor = j; quien = [p.sku]; } else if (Math.abs(j - mejor) <= 1e-9) quien.push(p.sku);
        });
        if (quien.length === 1) sku = quien[0];
      }
      if (sku) (porSku[sku] = porSku[sku] || []).push(it); else sueltos.push(it);
    });
    return { porSku: porSku, sueltos: sueltos };
  }

  // SKU propio de un producto que solo tiene el vecino ("V-" + proveedor + ref), válido
  // como parte del id de confirmaciones/{dia}_{sku} (letras, números, . _ -, máx. 40).
  function skuDe(it) {
    var ref = String(it && it.ref || it && it.nombre || '').replace(/[^A-Za-z0-9._-]/g, '_');
    return ('V-' + String(it && it.proveedorId || '').slice(0, 8) + '-' + ref).slice(0, 40);
  }

  function haceTxt(fecha, ahora) {
    var f = typeof fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? Date.parse(fecha + 'T12:00:00-05:00') : Date.parse(fecha);
    var a = ahora != null ? ahora : Date.now();
    if (!isFinite(f)) return '';
    var d = Math.max(0, Math.round((a - f) / 86400000));
    return d === 0 ? 'hoy' : d === 1 ? 'hace 1 día' : 'hace ' + d + ' días';
  }

  var api = { parseTexto: parseTexto, parseCosto: parseCosto, desdePdf: desdePdf, normalizar: normalizar, docsDeLista: docsDeLista, unirPartes: unirPartes, emparejar: emparejar, skuDe: skuDe, haceTxt: haceTxt, MAX_ITEMS: MAX_ITEMS, MAX_BYTES: MAX_BYTES };
  root.Vecinos = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
