// ============================================================
// VECINOS EN LA UI — cargar listas, márgenes, resultados y confirmaciones
// ============================================================
// Cuatro piezas para el vendedor (nada de esto va al cliente ni al modelo):
//   1. Bodega → Proveedores → "Cargar lista": pegar TSV/CSV o subir el JSON del
//      parser PDF; muestra fecha y cantidad de productos.
//   2. Mi empresa → Márgenes (por defecto, mínimo, por categoría). Solo jefe.
//   3. Ficha y menú de cotizar: productos del vecino como resultados ("Vecino ·
//      hace N días"), precio de venta calculado y el costo en gris SOLO para el
//      vendedor.
//   4. Por línea sin A/B: "Preguntar a [proveedor]" (wa.me) y luego
//      "Confirmado", "Cambió a $__" y "No hay", que escriben confirmaciones/.
//
// Globales que expone (window.VecinosUI):
//   abrirCarga(proveedorId, nombre)  — modal de carga de lista
//   resumenProveedor(proveedorId)    — "Lista del 20/11 · 340 productos" (HTML)
//   margenesHtml()                   — sección de márgenes de Mi empresa (jefe)
//   lineaVecino(sku)                 — línea gris "Vecino · hace 2 días · costo $ …" (HTML)
//   filasVecinos(consulta, selMap)   — filas de productos solo del vecino (HTML)
//   resultadosVecinos(consulta)      — [{ sku, nombre, precio, vecino }] para el menú
//   accionesLinea(sku, nombre, of, cantidad, opts?) — botones preguntar / confirmar (HTML);
//                                    opts.waId: chat que pregunta; opts.siempre: anotar sin teléfono
//   proveedorDe(sku, of)             — { id, nombre, telefono } a quien preguntar, o null
//   nombreProveedor(id)              — nombre de un proveedor o vecino
// Evento 'sl:vc-pregunta' { sku, proveedorId, proveedor, waId } al preguntar a un proveedor.
//   compraDe(itemCotizacion)         — { proveedorId, costo } si la línea se compra a un vecino (venta con compra)
// Eventos: oye clics con data-vc="..." en todo el documento (sin onclick inline);
//   dispara 'sl:vecinos' al cambiar algo para que cada panel se repinte.
//
// Depende de: domain/vecinos.js, domain/oferta.js, infrastructure/vecinos-db.js,
//   application/catalog-importer.js (parsePdfCatalogJson), domain.js (esc, fmtCOP)
// Estilos: styles/vecinos.css (.vc-*)
// ============================================================
(function () {
  'use strict';

  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s); }
  function pesos(n) { return window.fmtCOP ? window.fmtCOP(n) : '$ ' + Math.round(n || 0).toLocaleString('es-CO'); }
  function toast(m, t) { if (typeof window.showToast === 'function') window.showToast(m, t || 'info'); }
  function esJefe() { return ['jefe', 'admin'].indexOf(window._slUserRol) >= 0; }
  function hoyBogota() { return window.Oferta.diaBogota(Date.now()); }
  function bonita(f) { return f ? String(f).slice(8, 10) + '/' + String(f).slice(5, 7) : ''; }
  function proveedores() { return window.Bodega && window.Bodega.datos ? window.Bodega.datos().proveedores : []; }
  function proveedorPorId(id) { return proveedores().filter(function (p) { return p.id === id; })[0] || null; }
  function nombreProv(id) { var p = proveedorPorId(id); if (p) return p.nombre; var l = window.VecinosDB.listas().filter(function (x) { return x.proveedorId === id; })[0]; return l ? l.nombre : 'el proveedor'; }
  function cambio() { document.dispatchEvent(new CustomEvent('sl:vecinos')); }

  // ── 1. Cargar lista ────────────────────────────────────────
  var _carga = null; // { id, nombre, items, errores, fecha, origen }

  function resumenProveedor(id) {
    var l = window.VecinosDB ? window.VecinosDB.listas().filter(function (x) { return x.proveedorId === id; })[0] : null;
    return l ? '<span class="vc-resumen">Lista del ' + esc(bonita(l.fecha)) + ' · ' + l.n + ' productos</span>' : '<span class="vc-resumen vc-vacio">Sin lista cargada</span>';
  }

  function modalHtml() {
    var c = _carga;
    var vista = c.items.length
      ? '<p class="vc-ok">' + c.items.length + ' productos leídos' + (c.origen ? ' de ' + esc(c.origen) : '') + '.</p><ul class="vc-muestra">'
        + c.items.slice(0, 5).map(function (it) { return '<li><span>' + esc(it.ref ? it.ref + ' · ' : '') + esc(it.nombre) + '</span><b>' + esc(pesos(it.costo)) + '</b></li>'; }).join('') + '</ul>'
      : '';
    var err = c.errores.length ? '<details class="vc-errores"><summary>' + c.errores.length + ' filas con problema</summary><ul>' + c.errores.slice(0, 20).map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></details>' : '';
    return '<div class="vc-fondo" data-vc="cerrar-carga"></div>'
      + '<div class="vc-modal" role="dialog" aria-modal="true" aria-labelledby="vcCargaT">'
      + '<header><h2 id="vcCargaT">Cargar lista de ' + esc(c.nombre) + '</h2><button type="button" class="vc-x" data-vc="cerrar-carga" aria-label="Cerrar">×</button></header>'
      + '<p class="vc-nota">Pega las filas desde Excel (referencia, nombre, costo) o sube el JSON del parser PDF. La lista solo la ve tu equipo: no se publica ni se manda a la IA.</p>'
      + '<textarea class="vc-texto" id="vcTexto" rows="6" placeholder="A1\tSSD 1TB Kingston\t250000" aria-label="Lista pegada"></textarea>'
      + '<div class="vc-fila"><label class="vc-archivo">Subir archivo (.json, .csv, .tsv, .txt)<input type="file" id="vcArchivo" accept=".json,.csv,.tsv,.txt,application/json,text/*"></label>'
      + '<label class="vc-fecha">Fecha de la lista<input type="date" id="vcFecha" value="' + esc(c.fecha) + '" max="' + esc(hoyBogota()) + '"></label></div>'
      + vista + err
      + '<div class="vc-acciones"><button type="button" class="vc-btn" data-vc="cerrar-carga">Cancelar</button>'
      + '<button type="button" class="vc-btn vc-btn-tinta" data-vc="guardar-carga"' + (c.items.length ? '' : ' disabled') + '>Guardar lista</button></div></div>';
  }
  function pintarModal() {
    var r = document.getElementById('vcCarga');
    if (!r) { r = document.createElement('div'); r.id = 'vcCarga'; r.className = 'vc-capa'; document.body.appendChild(r); }
    var texto = document.getElementById('vcTexto');
    var guardado = texto ? texto.value : '';
    r.innerHTML = modalHtml();
    var t = document.getElementById('vcTexto'); if (t) t.value = guardado;
  }
  function abrirCarga(id, nombre) {
    if (window.ImportarListaUI && window.ImportarListaUI.abrir) {
      window.ImportarListaUI.abrir({ modo: 'vecino', proveedorId: id, proveedorNombre: nombre || nombreProv(id) });
      return;
    }
    if (!window.VecinosDB || !window.Vecinos) { toast('Las listas de vecinos no están disponibles', 'warn'); return; }
    _carga = { id: id, nombre: nombre || nombreProv(id), items: [], errores: [], fecha: hoyBogota(), origen: '' };
    pintarModal();
    var t = document.getElementById('vcTexto'); if (t) t.focus();
  }
  function cerrarCarga() { var r = document.getElementById('vcCarga'); if (r) r.remove(); _carga = null; }

  function leerTexto(texto, origen) {
    var r = window.Vecinos.parseTexto(texto);
    _carga.items = r.items; _carga.errores = r.errores; _carga.origen = origen || '';
    pintarModal();
  }
  function leerArchivo(file) {
    if (!file) return;
    var rd = new FileReader();
    rd.onload = function () {
      var txt = String(rd.result || '');
      if (/\.json$/i.test(file.name) || /^\s*[{[]/.test(txt)) {
        try {
          var j = JSON.parse(txt);
          var crudos = typeof window.parsePdfCatalogJson === 'function' ? window.parsePdfCatalogJson(j) : [];
          var r = window.Vecinos.normalizar(window.Vecinos.desdePdf(crudos));
          _carga.items = r.items; _carga.errores = r.errores; _carga.origen = file.name;
          if (j && j.publishedAt && /^\d{4}-\d{2}-\d{2}/.test(String(j.publishedAt))) _carga.fecha = String(j.publishedAt).slice(0, 10);
          pintarModal();
        } catch (e) { toast('No pude leer el JSON: ' + (e && e.message ? e.message : 'formato inválido'), 'warn'); }
      } else {
        var t = document.getElementById('vcTexto'); if (t) t.value = txt;
        leerTexto(txt, file.name);
      }
    };
    rd.readAsText(file);
  }
  function guardarCarga() {
    var c = _carga; if (!c || !c.items.length) return;
    var f = document.getElementById('vcFecha');
    var fecha = f && /^\d{4}-\d{2}-\d{2}$/.test(f.value) ? f.value : hoyBogota();
    toast('Guardando la lista…', 'info');
    window.VecinosDB.guardarLista(c.id, c.nombre, fecha, c.items).then(function (r) {
      toast('Lista guardada: ' + c.items.length + ' productos' + (r.partes > 1 ? ' en ' + r.partes + ' partes' : ''), 'success');
      cerrarCarga(); cambio();
    }, function (e) {
      toast(e && e.code === 'permission-denied' ? 'Solo bodega o el jefe cargan listas (o faltan las reglas nuevas).' : 'No se pudo guardar la lista', 'warn');
    });
  }

  // ── 2. Márgenes (Mi empresa, solo jefe) ────────────────────
  var _mg = null; // borrador
  var _mgSucio = false;

  function categoriasCatalogo() {
    var cat = window.OfertaUI && window.OfertaUI.catalogo ? window.OfertaUI.catalogo() : [];
    var v = {};
    cat.forEach(function (p) { if (p && p._cat) v[p._cat] = true; });
    return Object.keys(v).sort().slice(0, 40);
  }
  function margenesHtml() {
    if (!window.VecinosDB || !esJefe()) return '';
    if (!_mg) _mg = window.VecinosDB.margenes();
    var filas = categoriasCatalogo().map(function (k) {
      var v = _mg.categorias[k];
      return '<label class="vc-mg-cat"><span>' + esc(k) + '</span><input inputmode="decimal" data-vc-mg="cat" data-cat="' + esc(k) + '" value="' + esc(v == null ? '' : v) + '" placeholder="' + esc(_mg.porDefecto) + '" aria-label="Margen de ' + esc(k) + '"></label>';
    }).join('');
    return '<section class="me-tarjeta me-ancha vc-margenes" id="vcMargenes" aria-labelledby="vcMgT"><h2 id="vcMgT">Márgenes de venta</h2>'
      + '<p class="me-nota me-nota-top">Para productos que consigues con un vecino: el precio de venta es el costo más este margen, redondeado hacia arriba a 1.000 pesos. Ninguna oferta baja del mínimo.</p>'
      + '<div class="vc-mg-num"><label><span>Por defecto (%)</span><input inputmode="decimal" data-vc-mg="porDefecto" value="' + esc(_mg.porDefecto) + '"></label>'
      + '<label><span>Mínimo (%)</span><input inputmode="decimal" data-vc-mg="minimo" value="' + esc(_mg.minimo) + '"></label></div>'
      + (filas ? '<p class="me-nota">Por categoría (vacío = el margen por defecto):</p><div class="vc-mg-cats">' + filas + '</div>' : '')
      + '<div class="vc-acciones"><button type="button" class="vc-btn vc-btn-tinta" data-vc="guardar-margenes">Guardar márgenes</button></div></section>';
  }
  function guardarMargenes() {
    if (!_mg) return;
    function num(v) { return Number(String(v).replace(',', '.')); }
    var d = { porDefecto: num(_mg.porDefecto), minimo: num(_mg.minimo), categorias: {} };
    if (!isFinite(d.porDefecto) || !isFinite(d.minimo) || d.porDefecto < 0 || d.minimo < 0 || d.porDefecto > 100 || d.minimo > 100) { toast('Los porcentajes van entre 0 y 100', 'warn'); return; }
    Object.keys(_mg.categorias).forEach(function (k) { var v = _mg.categorias[k]; if (v === '' || v == null) return; var n = num(v); if (isFinite(n) && n >= 0 && n <= 100) d.categorias[k] = n; });
    window.VecinosDB.guardarMargenes(d).then(function () { _mgSucio = false; _mg = window.VecinosDB.margenes(); toast('Márgenes guardados', 'success'); },
      function (e) { toast(e && e.code === 'permission-denied' ? 'Solo el jefe cambia los márgenes (o faltan las reglas nuevas).' : 'No se pudieron guardar los márgenes', 'warn'); });
  }

  // ── 3. Resultados con el vecino ────────────────────────────
  function ctx() { var pc = window.OfertaUI.prodsCatalogo(); return { prods: pc.prods, clave: pc.clave }; }

  // Línea gris con el costo: SOLO para el vendedor
  function lineaVecino(sku) {
    if (!window.VecinosDB || !window.OfertaUI) return '';
    var c = ctx(), fu = window.VecinosDB.fuentesDe(sku, c.prods, c.clave);
    if (!fu.length) return '';
    var barata = fu.slice().sort(function (a, b) { return a.costo - b.costo; })[0];
    return '<small class="vc-linea" title="Costo del vecino: solo lo ves tú">Vecino · ' + esc(window.Vecinos.haceTxt(barata.fecha)) + ' · costo ' + esc(pesos(barata.costo)) + '</small>';
  }

  function coincide(it, q) {
    var n = window.Vecinos.haceTxt ? String(it.nombre + ' ' + it.ref).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') : '';
    return String(q || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/).filter(Boolean).every(function (w) { return n.indexOf(w) >= 0; });
  }
  function resultadosVecinos(q) {
    if (!window.VecinosDB || !window.OfertaUI || !String(q || '').trim()) return [];
    var c = ctx(), m = window.VecinosDB.mapa(c.prods, c.clave);
    return m.sueltos.filter(function (it) { return coincide(it, q); }).slice(0, 5).map(function (it) {
      var of = window.OfertaUI.deVecino(it, 1);
      return { sku: window.Vecinos.skuDe(it), nombre: it.nombre, precio: of.precio || 0, vecino: it, oferta: of };
    });
  }
  // Etiqueta y línea gris de un resultado de vecino (para filaRef de la ficha)
  function marcaVecino(r) {
    var it = r.vecino; if (!it) return '';
    return '<span class="vc-etq">Vecino · ' + esc(window.Vecinos.haceTxt(it.fecha)) + '</span><small class="vc-linea" title="Costo del vecino: solo lo ves tú">costo ' + esc(pesos(it.costo)) + '</small>';
  }
  function filasVecinos(q, sel) {
    return resultadosVecinos(q).map(function (r) {
      var on = !!(sel && sel[r.sku]);
      return '<li class="' + (on ? 'fc-ref-sel' : '') + '"><span class="fc-ref-nom">' + esc(r.nombre) + marcaVecino(r) + '</span><b>' + esc(pesos(r.precio)) + '</b>'
        + '<button type="button" class="fc-ref-btn" data-fc="sel" data-sku="' + esc(r.sku) + '" aria-pressed="' + on + '">' + (on ? 'Quitar' : 'Agregar') + '</button></li>';
    }).join('');
  }

  // ── 4. Preguntar y confirmar ───────────────────────────────
  var _preg = {};  // sku -> { cambio: bool } una vez preguntado
  function telWa(tel) { var t = String(tel || '').replace(/\D/g, ''); if (t.length === 10) t = '57' + t; return t; }

  // A quién preguntar: la fuente del vecino, y si no, el proveedor de la categoría
  function proveedorDeLinea(sku, of) {
    var id = of && of._interno ? of._interno.proveedorId : '';
    if (!id && window.VecinosDB && window.OfertaUI) { var c = ctx(), fu = window.VecinosDB.fuentesDe(sku, c.prods, c.clave); if (fu.length) id = fu.slice().sort(function (a, b) { return a.costo - b.costo; })[0].proveedorId; }
    if (id) { var p = proveedorPorId(id); if (p) return p; }
    var cat = window.OfertaUI && window.OfertaUI.catalogo ? window.OfertaUI.catalogo().filter(function (x) { return String(x.sku) === String(sku); })[0] : null;
    var cn = cat && cat._cat ? String(cat._cat).toLowerCase() : '';
    return cn ? proveedores().filter(function (p) { return p.telefono && (p.categorias || []).some(function (x) { var n = String(x).toLowerCase(); return n && (cn.indexOf(n) >= 0 || n.indexOf(cn) >= 0); }); })[0] || null : null;
  }

  function categoriaDe(sku) {
    var cat = window.OfertaUI && window.OfertaUI.catalogo ? window.OfertaUI.catalogo().filter(function (x) { return String(x.sku) === String(sku); })[0] : null;
    return cat && cat._cat ? cat._cat : null;
  }
  function margenDe(sku) { return window.Oferta.margenPara(categoriaDe(sku), window.VecinosDB.margenes()); }
  function limpiarNum(v) { return Math.round(Number(String(v).replace(/\D/g, ''))) || 0; }

  // opts.waId: el chat desde el que se pregunta (ui/propuesta.js). La confirmación
  // guarda cuántas unidades y de qué chat salió; con más de 1 se puede confirmar menos.
  function accionesLinea(sku, nombre, of, cantidad, opts) {
    if (!of || of.puedeAfirmarDisponible || !window.VecinosDB) return '';
    var wa = opts && opts.waId ? String(opts.waId) : '';
    var pr = proveedorDeLinea(sku, of), s = esc(sku), a = ' data-sku="' + s + '" data-nombre="' + esc(nombre) + '" data-cant="' + esc(cantidad || 1) + '" data-prov="' + esc(pr ? pr.id : '') + '"' + (wa ? ' data-wa-id="' + esc(wa) + '"' : '');
    var st = _preg[sku];
    if (!st && opts && opts.siempre && !(pr && pr.telefono)) st = { cambio: false }; // sin teléfono: igual se anota la respuesta
    if (!st) return pr && pr.telefono ? '<button type="button" class="vc-btn vc-btn-chico" data-vc="preguntar"' + a + '>Preguntar a ' + esc(pr.nombre) + '</button>' : '';
    if (st.cambio) {
      return '<span class="vc-conf"><label class="vc-precio">Costo del proveedor $ <input inputmode="numeric" data-vc-costo="' + s + '" data-margen="' + esc(margenDe(sku)) + '" aria-label="Costo del proveedor"></label>'
        + '<small class="vc-calc" data-vc-calc="' + s + '" aria-live="polite">Precio de venta: escribe el costo</small>'
        + '<button type="button" class="vc-btn vc-btn-chico vc-btn-tinta" data-vc="cambio-guardar"' + a + '>Guardar</button>'
        + '<button type="button" class="vc-btn vc-btn-chico" data-vc="cambio-cancelar"' + a + '>Cancelar</button></span>';
    }
    var cant = Math.max(1, Number(cantidad) || 1);
    return '<span class="vc-conf" role="group" aria-label="Respuesta del proveedor">'
      + (cant > 1 ? '<label class="vc-unid">Confirmó <input inputmode="numeric" data-vc-unid="' + s + '" value="' + esc(cant) + '" aria-label="Unidades confirmadas"> de ' + esc(cant) + '</label>' : '')
      + '<button type="button" class="vc-btn vc-btn-chico" data-vc="confirmado"' + a + '>Confirmado</button>'
      + '<button type="button" class="vc-btn vc-btn-chico" data-vc="cambio"' + a + '>Cambió a $</button>'
      + '<button type="button" class="vc-btn vc-btn-chico" data-vc="no-hay"' + a + '>No hay</button></span>';
  }

  function preguntar(b) {
    var pr = proveedorPorId(b.getAttribute('data-prov'));
    if (!pr || !pr.telefono) { toast('Este proveedor no tiene teléfono', 'warn'); return; }
    var texto = 'Hola' + (pr.contacto ? ' ' + String(pr.contacto).split(' ')[0] : '') + ', ¿tienes ' + b.getAttribute('data-nombre') + '? ¿Precio hoy? Cantidad: ' + (b.getAttribute('data-cant') || 1);
    window.open('https://wa.me/' + telWa(pr.telefono) + '?text=' + encodeURIComponent(texto), '_blank', 'noopener');
    _preg[b.getAttribute('data-sku')] = { cambio: false };
    // La propuesta del chat anota el pendiente: "Órbita confirma (pidió Luisa)"
    document.dispatchEvent(new CustomEvent('sl:vc-pregunta', { detail: { sku: b.getAttribute('data-sku'), proveedorId: pr.id, proveedor: pr.nombre, waId: b.getAttribute('data-wa-id') || '' } }));
    cambio();
  }
  function escribir(b, estado, precio, costo) {
    var sku = b.getAttribute('data-sku');
    var cant = Math.max(1, Number(b.getAttribute('data-cant')) || 1), unidades = cant;
    var inpU = cant > 1 && estado !== 'no_hay' && document.querySelector('[data-vc-unid="' + String(sku).replace(/["\\]/g, '') + '"]');
    if (inpU) { unidades = limpiarNum(inpU.value); if (!unidades || unidades > 99) { toast('Escribe cuántas unidades confirmó (1 a 99)', 'warn'); return; } }
    window.VecinosDB.confirmar({ sku: sku, nombre: b.getAttribute('data-nombre'), estado: estado, precio: precio, costo: costo, proveedorId: b.getAttribute('data-prov') || '', unidades: estado === 'no_hay' ? null : unidades, waId: b.getAttribute('data-wa-id') || '' }).then(function () {
      delete _preg[sku];
      toast(estado === 'no_hay' ? 'Anotado: no hay' : 'Confirmación guardada', 'success');
    }, function (e) { toast(e && e.code === 'permission-denied' ? 'No se pudo guardar la confirmación (faltan las reglas nuevas)' : ((e && e.message) || 'No se pudo guardar'), 'warn'); });
  }

  // Para "Crear la venta": ¿esta línea se compra a un vecino? Calcula la oferta de nuevo con los
  // datos de hoy. Solo B o C con fuente de vecino (A = hay en bodega; D = sin precio). El costo
  // queda en la venta (para el movimiento de entrada), nunca en la cotización ni hacia la IA.
  function compraDe(it) {
    if (!window.VecinosDB || !window.OfertaUI || !it) return null;
    var sku = String(it.sku || ''), of = null, cant = Number(it.qty) || 1;
    if (/^V-/.test(sku)) {
      var c = ctx(), m = window.VecinosDB.mapa(c.prods, c.clave);
      var suelto = m.sueltos.filter(function (x) { return window.Vecinos.skuDe(x) === sku; })[0];
      if (suelto) of = window.OfertaUI.deVecino(suelto, cant);
    } else if (window.OfertaUI.disponible()) {
      of = window.OfertaUI.de({ sku: sku, name: it.name, price: it.price, _cat: it._cat }, cant);
    }
    var i = of && of._interno;
    if (!i || (of.nivel !== 'B' && of.nivel !== 'C') || !isFinite(Number(i.costo)) || Number(i.costo) < 0 || !i.proveedorId) return null;
    var conf = window.VecinosDB.confirmacion(sku);
    // El costo que dio el proveedor hoy manda sobre el de la lista
    if (conf && conf.estado === 'cambio' && Number(conf.costo) > 0) return { proveedorId: String(conf.proveedorId || i.proveedorId), costo: Math.round(Number(conf.costo)) };
    return { proveedorId: String(i.proveedorId), costo: Math.round(Number(i.costo)) };
  }

  // ── Eventos ────────────────────────────────────────────────
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-vc]');
    if (!b || b.disabled) return;
    var a = b.getAttribute('data-vc');
    if (a === 'cerrar-carga') cerrarCarga();
    else if (a === 'guardar-carga') guardarCarga();
    else if (a === 'guardar-margenes') guardarMargenes();
    else if (a === 'preguntar') preguntar(b);
    else if (a === 'confirmado') escribir(b, 'confirmado');
    else if (a === 'no-hay') escribir(b, 'no_hay');
    else if (a === 'cambio') { _preg[b.getAttribute('data-sku')] = { cambio: true }; cambio(); }
    else if (a === 'cambio-cancelar') { _preg[b.getAttribute('data-sku')] = { cambio: false }; cambio(); }
    else if (a === 'cambio-guardar') {
      var inp = document.querySelector('[data-vc-costo="' + String(b.getAttribute('data-sku')).replace(/["\\]/g, '') + '"]');
      var costo = inp ? limpiarNum(inp.value) : 0;
      if (!costo) { toast('Escribe el costo que te dio el proveedor', 'warn'); return; }
      // El precio de venta sale del costo y el margen de la categoría (nunca bajo el mínimo)
      escribir(b, 'cambio', window.Oferta.precioVenta(costo, margenDe(b.getAttribute('data-sku'))), costo);
    }
  });
  document.addEventListener('change', function (e) {
    if (e.target && e.target.id === 'vcArchivo') leerArchivo(e.target.files && e.target.files[0]);
  });
  document.addEventListener('input', function (e) {
    var t = e.target; if (!t || !t.getAttribute) return;
    if (t.id === 'vcTexto' && _carga) { clearTimeout(leerTexto._t); leerTexto._t = setTimeout(function () { var v = document.getElementById('vcTexto'); if (v && _carga) leerTexto(v.value, ''); }, 400); }
    if (t.hasAttribute('data-vc-costo')) {
      var calc = document.querySelector('[data-vc-calc="' + String(t.getAttribute('data-vc-costo')).replace(/["\\]/g, '') + '"]');
      var cs = limpiarNum(t.value), pv = cs ? window.Oferta.precioVenta(cs, Number(t.getAttribute('data-margen'))) : null;
      if (calc) calc.textContent = pv ? 'Precio de venta: ' + pesos(pv) + ' (margen ' + Number(t.getAttribute('data-margen')) + ' %)' : 'Precio de venta: escribe el costo';
    }
    var k = t.getAttribute('data-vc-mg');
    if (k && _mg) { _mgSucio = true; if (k === 'cat') _mg.categorias[t.getAttribute('data-cat')] = t.value; else _mg[k] = t.value; }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && _carga) cerrarCarga(); });

  // Llegaron datos nuevos (lista, margen o confirmación): el borrador de márgenes se relee si no está editado
  document.addEventListener('sl:vecinos', function () { if (!_mgSucio) _mg = null; });

  // Las listas pesan: se leen una vez por sesión, cuando alguien abre un panel que las usa
  // (Bodega, Mi empresa, o la ficha por OfertaUI.cargar)
  function cargarPerezoso() { if (window.VecinosDB) window.VecinosDB.cargar(); }

  window.VecinosUI = {
    abrirCarga: abrirCarga, resumenProveedor: resumenProveedor, margenesHtml: margenesHtml,
    lineaVecino: lineaVecino, filasVecinos: filasVecinos, resultadosVecinos: resultadosVecinos, marcaVecino: marcaVecino,
    accionesLinea: accionesLinea, compraDe: compraDe, cargar: cargarPerezoso,
    // Para ui/propuesta.js: a quién se le pregunta por esta línea y el nombre de un proveedor
    proveedorDe: function (sku, of) { var p = proveedorDeLinea(sku, of); return p ? { id: p.id, nombre: p.nombre, telefono: !!p.telefono } : null; },
    nombreProveedor: nombreProv
  };
})();
