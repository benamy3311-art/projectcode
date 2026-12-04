// ============================================================
// OFERTA EN LA APP — nivel de cada línea para el vendedor
// ============================================================
// Pega domain/oferta.js (el cálculo) con lo que sabe el navegador: las
// existencias contadas (ui/existencias.js) y la fecha de la lista de precios
// (data/<lista>/catalog_diff.json: publishedAt, prevCount, newCount). Sin esa
// fecha no se sabe si la lista es vigente: disponible() es false y quien
// llama usa el camino anterior (sin niveles).
//
// Globales que expone (window.*):
//   OfertaUI.de(p, cantidad)      — Oferta.calcular en modo 'sugerencia' para
//                                   p = { sku, name|nombre, price (miles)|precio (COP) }
//   OfertaUI.deVecino(item)       — oferta de un producto que solo tiene el vecino
//   OfertaUI.etiqueta(of)         — HTML corto del nivel ("En bodega", "Por confirmar"…)
//   OfertaUI.resumen(ofertas)     — "2 en bodega, 5 por confirmar"
//   OfertaUI.disponible()         — ¿ya se conoce la fecha de la lista activa?
//   OfertaUI.sinFecha()           — se leyó el diff y la lista no trae fecha (camino sin niveles)
//   OfertaUI.fechaLista()         — ISO de la publicación de la lista activa (fechaFuente)
//   OfertaUI.cargar()             — Promise: lee el diff de la lista activa
//   OfertaUI.loTengo(sku, n)      — registra un conteo (TiendaDB.ajustarConteo)
// El precio de referencia de un nivel D es solo para el vendedor: NUNCA se
// manda al modelo.
//
// Depende de: domain/oferta.js, ui/existencias.js, domain.js (esc); opcional: VecinosDB (vecinos y confirmaciones)
// Estilos: styles/existencias.css (.of-*)
// ============================================================
(function () {
  'use strict';

  var _meta = {}; // { store: { fecha, anomala } | null, lago: ... }
  var _pend = {};

  function listaActiva() {
    return typeof S !== 'undefined' && S.activePriceList === 'lago' ? 'lago' : 'store';
  }

  function cargar() {
    if (window.VecinosDB) window.VecinosDB.cargar(); // listas de vecinos y confirmaciones de hoy (una vez por sesión)
    var k = listaActiva();
    if (_meta[k] !== undefined) return Promise.resolve(_meta[k]);
    if (_pend[k]) return _pend[k];
    // Catálogo propio de la instancia: la fecha es la de la lista que subió el cliente
    // (no el catalog_diff.json de data/, que es de otra empresa)
    if (window.INSTANCIA && window.INSTANCIA.catalogoPropio) {
      var f = '';
      try { f = localStorage.getItem('sl_lite_cat_fecha_' + k) || ''; } catch (e) {}
      _meta[k] = f ? { fecha: f, anomala: false } : null;
      return Promise.resolve(_meta[k]);
    }
    // Misma descarga que las Notas del parche (infrastructure/catalog-diff.js)
    var pedido = window.CatalogDiff
      ? window.CatalogDiff.leer(k)
      : fetch('data/' + k + '/catalog_diff.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; });
    _pend[k] = pedido
      .then(function (d) {
        var caida = d && !d.firstPublish && Number(d.prevCount) > 0 && (Number(d.prevCount) - Number(d.newCount)) / Number(d.prevCount) > 0.3;
        _meta[k] = d && d.publishedAt ? { fecha: d.publishedAt, anomala: !!caida } : null;
        return _meta[k];
      })
      .catch(function () { _meta[k] = null; return null; })
      .then(function (m) { delete _pend[k]; return m; });
    return _pend[k];
  }

  function fechaLista() { var m = _meta[listaActiva()]; return m ? m.fecha : null; }
  function fijarFechaLocal(fechaIso, lista) {
    var k = lista === 'lago' ? 'lago' : (lista === 'store' ? 'store' : listaActiva());
    if (fechaIso) _meta[k] = { fecha: String(fechaIso), anomala: false };
  }
  // ¿Ya se intento leer el diff de la lista activa? sinFecha: se intento y no hay fecha
  // (la app usa el camino sin niveles: el vendedor debe confirmar los precios).
  function cargado() { return _meta[listaActiva()] !== undefined; }
  function sinFecha() { return cargado() && !_meta[listaActiva()]; }
  function disponible() { return !!(window.Oferta && _meta[listaActiva()]); }

  // Catálogo activo y su índice (DetectarProductos.indice): lo único contra lo que
  // se emparejan los productos de los vecinos.
  var _ixProds = null, _ixClave = '';
  function catalogo() {
    if (typeof S !== 'undefined' && S.activePriceList === 'lago' && Array.isArray(S.catalogLago) && S.catalogLago.length) return S.catalogLago;
    return typeof CATALOG !== 'undefined' && Array.isArray(CATALOG) ? CATALOG : [];
  }
  function prodsCatalogo() {
    var cat = catalogo();
    var clave = listaActiva() + ':' + cat.length;
    if (!_ixProds || _ixClave !== clave) {
      _ixProds = window.DetectarProductos ? window.DetectarProductos.indice(cat).prods : cat.map(function (x) { return { sku: String(x.sku), nombre: x.name }; });
      _ixClave = clave;
    }
    return { prods: _ixProds, clave: _ixClave };
  }
  function categoriaDe(sku) {
    var cat = catalogo();
    for (var i = 0; i < cat.length; i++) if (String(cat[i].sku) === String(sku)) return cat[i]._cat || null;
    return null;
  }
  function conVecinos() { return !!(window.VecinosDB && window.Vecinos); }

  function de(p, cantidad) {
    var m = _meta[listaActiva()] || { fecha: null, anomala: false };
    var precio = p.precio != null ? Number(p.precio) : Math.round(Number(p.price) * 1000);
    var e = window.Existencias ? window.Existencias.estado(p.sku) : { estado: 'inactivo', n: null };
    var o = {
      sku: String(p.sku), nombre: p.name || p.nombre, precioLista: precio, fechaLista: m.fecha,
      estadoStock: e.estado, unidades: e.n, confirmacion: null, ahora: Date.now(),
      modo: 'sugerencia', cantidad: cantidad || 1, listaAnomala: m.anomala
    };
    if (conVecinos()) {
      var pc = prodsCatalogo(), mg = window.VecinosDB.margenes();
      o.confirmacion = window.VecinosDB.confirmacion(p.sku);
      o.fuentes = window.VecinosDB.fuentesDe(p.sku, pc.prods, pc.clave);
      o.margenPct = window.Oferta.margenPara(p._cat || categoriaDe(p.sku), mg);
      o.margenMinimoPct = mg.minimo;
    }
    return window.Oferta.calcular(o);
  }

  // Producto que solo tiene el vecino (no está en el catálogo propio): item de
  // VecinosDB.mapa().sueltos. Solo para el vendedor.
  function deVecino(it, cantidad) {
    var mg = window.VecinosDB.margenes();
    return window.Oferta.calcular({
      sku: window.Vecinos.skuDe(it), nombre: it.nombre, precioLista: null, fechaLista: null,
      estadoStock: 'inactivo', unidades: null, ahora: Date.now(), modo: 'sugerencia', cantidad: cantidad || 1,
      fuentes: [{ proveedorId: it.proveedorId, fecha: it.fecha, costo: it.costo }],
      margenPct: window.Oferta.margenPara(null, mg), margenMinimoPct: mg.minimo,
      confirmacion: window.VecinosDB.confirmacion(window.Vecinos.skuDe(it))
    });
  }

  var TXT = { A: 'En bodega', B: 'Confirmado hoy', C: 'Por confirmar', D: 'Sin dato' };
  function etiqueta(of) {
    if (!of) return '';
    var esc = window.esc || function (t) { return String(t); };
    return '<span class="of-nivel of-' + esc(of.nivel) + '" title="' + esc(of.frase) + '">' + esc(TXT[of.nivel] || '') + '</span>';
  }

  function resumen(ofertas) {
    var bod = 0, por = 0;
    (ofertas || []).forEach(function (o) { if (!o) return; if (o.puedeAfirmarDisponible) bod++; else por++; });
    var t = [];
    if (bod) t.push(bod + ' en bodega');
    if (por) t.push(por + ' por confirmar');
    return t.join(', ');
  }

  // "Lo tengo": el vendedor tiene n unidades. Se registra un conteo por la API
  // de la tienda (nunca directo a los almacenes). Nunca baja lo que el libro ya
  // dice: el conteo es max(libro, n).
  function loTengo(sku, n) {
    var E = window.Existencias;
    if (!E || !E.contar) return Promise.reject(new Error('El inventario no está disponible'));
    return E.contar(sku, n);
  }

  window.OfertaUI = { de: de, deVecino: deVecino, prodsCatalogo: prodsCatalogo, catalogo: catalogo, etiqueta: etiqueta, resumen: resumen, disponible: disponible, fechaLista: fechaLista, fijarFechaLocal: fijarFechaLocal, cargado: cargado, sinFecha: sinFecha, cargar: cargar, loTengo: loTengo };
})();
