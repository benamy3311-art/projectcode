// ============================================================
// IMPORTADOR UNIVERSAL DE LISTAS — ui/importar-lista-ui.js
// ============================================================
// Una sola ventana para darle una lista al asistente desde:
//   - pegar texto (Excel, WhatsApp, notas),
//   - CSV / TSV / JSON,
//   - Excel (.xlsx, sin librerías externas),
//   - PDF (pdf.js; si es escaneado, cae a lectura por foto con IA),
//   - foto o pantallazo (archivo o Ctrl+V, leído con AI perfil 'leer').
//
// Sirve para dos destinos:
//   - 'catalogo': tu lista de precios (Lista 1 o Lista 2; y stock si viene)
//   - 'vecino':   lista de un proveedor (guarda en VecinosDB)
//
// Globales que expone (window.*):
//   ImportarListaUI.abrir(opts)  — { modo: 'catalogo'|'vecino', target?, proveedorId?, proveedorNombre? }
//   ImportarListaUI.cerrar()
//
// Depende de: domain/importar-lista.js (ImportarLista), domain.js (esc, fmtCOP),
//             ui.js (showToast); opcionales: application/catalog-importer.js,
//             ui/oferta-ui.js, infrastructure/vecinos-db.js, ui/bodega.js,
//             ui/tienda-app.js, infrastructure/ai-provider.js (AI), pdfjsLib
// Estilos: styles/importar-lista.css
// ============================================================
(function () {
  'use strict';

  var MAX_VISTA = 40;
  var _st = null; // estado del modal abierto

  var ICO = {
    archivo: '<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z"/><path d="M14 3v5h5"/>',
    foto: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M21 15l-5-5L5 19"/>'
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    if (window.esc) return window.esc(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }
  function pesos(n) {
    return window.fmtCOP ? window.fmtCOP(n) : '$ ' + Math.round(Number(n) || 0).toLocaleString('es-CO');
  }
  function toast(m, t) { if (typeof window.showToast === 'function') window.showToast(m, t || 'info'); }
  function hoyBogota() {
    if (window.Oferta && window.Oferta.diaBogota) return window.Oferta.diaBogota(Date.now());
    return new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
  }
  function svg(k) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICO[k] + '</svg>'; }

  function proveedores() {
    return window.Bodega && window.Bodega.datos ? (window.Bodega.datos().proveedores || []) : [];
  }

  function idSeguro(nombre) {
    var base = String(nombre || '').toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
    return base || ('prov-' + Date.now().toString(36));
  }

  function listaActual(st) {
    if (st.modo === 'vecino') {
      if (!st.proveedorId || !window.VecinosDB) return [];
      return window.VecinosDB.itemsDe(st.proveedorId) || [];
    }
    if (st.target === 'lago') return (typeof S !== 'undefined' && Array.isArray(S.catalogLago)) ? S.catalogLago : [];
    return typeof CATALOG !== 'undefined' && Array.isArray(CATALOG) ? CATALOG : [];
  }

  // ── Descompresión DEFLATE-RAW nativa del navegador (para .xlsx) ──
  async function inflateRawBrowser(u8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Tu navegador no soporta leer archivos .xlsx. Exporta la hoja como .csv o pega las filas.');
    }
    var ds = new DecompressionStream('deflate-raw');
    var w = ds.writable.getWriter();
    w.write(u8);
    w.close();
    var buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  // ── Imagen → JPEG comprimido bajo el tope de api/ai.js (1.2 MB base64) ──
  function comprimirImagen(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var max = 1600;
        var w = img.naturalWidth || img.width;
        var h = img.naturalHeight || img.height;
        if (!w || !h) { reject(new Error('No pude abrir la imagen')); return; }
        var escF = Math.min(1, max / Math.max(w, h));
        var cw = Math.max(1, Math.round(w * escF));
        var ch = Math.max(1, Math.round(h * escF));
        var c = document.createElement('canvas');
        c.width = cw; c.height = ch;
        c.getContext('2d').drawImage(img, 0, 0, cw, ch);
        var q = 0.84;
        var dataUrl = c.toDataURL('image/jpeg', q);
        while (dataUrl.length > 1100000 && q > 0.45) {
          q -= 0.12;
          dataUrl = c.toDataURL('image/jpeg', q);
        }
        var b64 = dataUrl.split(',')[1] || '';
        if (!b64 || b64.length > 1180000) {
          reject(new Error('La foto pesa demasiado. Recórtala o tómala más cerca.'));
          return;
        }
        resolve({ mime: 'image/jpeg', base64: b64 });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('No pude leer esa imagen.'));
      };
      img.src = url;
    });
  }

  async function leerFotoConIA(blob, origen) {
    if (!window.AI || !window.AI.chat) throw new Error('Inicia sesión para leer fotos con el asistente.');
    if (window.AI.disponible && !window.AI.disponible()) throw new Error('Inicia sesión para leer fotos con el asistente.');
    setEstado('Leyendo la foto con el asistente…', 'info');
    var im = await comprimirImagen(blob);
    var res = await window.AI.chat({
      perfil: 'leer',
      json: true,
      max_tokens: 4096,
      system: window.ImportarLista.PROMPT_FOTO,
      messages: [{ rol: 'usuario', texto: 'Lee todos los productos y precios de esta lista.', imagen: im }]
    });
    var parsed = window.ImportarLista.interpretarFoto(res && res.texto, { enMiles: _st && _st.enMiles });
    aplicarResultado(parsed, origen || 'foto', { tipo: 'foto', textoIA: res && res.texto });
  }

  async function leerPdf(file) {
    // pdf.js es diferido (infrastructure/carga-diferida.js): se baja al primer PDF
    if (typeof pdfjsLib === 'undefined' && window.CargaDiferida) {
      setEstado('Preparando el lector de PDF…', 'info');
      try { await window.CargaDiferida.modulo('pdfjs'); } catch (e) { }
    }
    if (typeof pdfjsLib === 'undefined') {
      throw new Error('El lector de PDF no está cargado. Recarga la página o sube el archivo como Excel o CSV.');
    }
    setEstado('Leyendo PDF…', 'info');
    var buf = await file.arrayBuffer();

    // Lista con portada "N productos · M categorías" (la de Speed): la lee el
    // lector de siempre (window.pdfLeerLista, index.html), que junta los
    // renglones de los PC armados. Este importador los parte en pedazos.
    var propia = await leerConLectorDeLista(buf.slice(0));
    if (propia) {
      aplicarResultado(propia.parsed, file.name + ' (' + propia.paginas + (propia.paginas === 1 ? ' página' : ' páginas') + ')', { tipo: 'texto', texto: propia.texto });
      return;
    }

    var pdf = await pdfjsLib.getDocument({ data: buf, isEvalSupported: false }).promise;
    var maxPags = Math.min(pdf.numPages, 40);
    var todas = [];
    for (var p = 1; p <= maxPags; p++) {
      var page = await pdf.getPage(p);
      var tc = await page.getTextContent();
      var items = (tc.items || []).map(function (it) {
        var tr = it.transform || [0, 0, 0, 0, 0, 0];
        return { str: it.str, x: tr[4], y: tr[5], w: it.width || 0 };
      });
      todas = todas.concat(window.ImportarLista.agruparItemsPdf(items));
    }
    var texto = todas.join('\n');
    var parsed = window.ImportarLista.parseTexto(texto, { enMiles: _st && _st.enMiles });

    // Si el PDF es escaneado (sin texto útil), pasar la primera página por lectura de foto
    if (!parsed.items.length && pdf.numPages >= 1) {
      setEstado('Este PDF parece escaneado. Leyendo página 1 como foto…', 'info');
      var pag1 = await pdf.getPage(1);
      var vp = pag1.getViewport({ scale: 1.8 });
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      await pag1.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
      var blob = await new Promise(function (ok) { canvas.toBlob(ok, 'image/jpeg', 0.86); });
      if (blob) {
        await leerFotoConIA(blob, file.name + ' (página 1)');
        return;
      }
    }
    aplicarResultado(parsed, file.name + ' (' + maxPags + (maxPags === 1 ? ' página' : ' páginas') + ')', { tipo: 'texto', texto: texto });
  }

  // null si no es una lista de ese formato o si el lector no sacó al menos el
  // 80 % de lo que declara la portada (entonces sigue el importador general).
  async function leerConLectorDeLista(buf) {
    if (typeof window.pdfLeerLista !== 'function') return null;
    var r;
    try { r = await window.pdfLeerLista(buf); } catch (e) { return null; }
    if (!r || !r.productos || !r.productos.length) return null;
    if (r.declaraTotal) {
      if (r.productos.length < r.declaraTotal * 0.8) return null;
    } else if (!r.conCategorias) {
      return null;
    }
    var lista = r.productos.map(function (p) { return { sku: p.sku, nombre: p.name, precio: p.price, categoria: p.category }; });
    var texto = JSON.stringify(lista);
    var parsed = window.ImportarLista.parseTexto(texto, { enMiles: _st && _st.enMiles });
    if (!parsed || !parsed.items || !parsed.items.length) return null;
    return { parsed: parsed, paginas: r.paginas, texto: texto };
  }

  async function leerArchivo(file) {
    if (!file || !_st) return;
    var nombre = String(file.name || '');
    var tipo = String(file.type || '');
    try {
      _st.error = '';
      if (/^image\//.test(tipo) || /\.(jpe?g|png|webp)$/i.test(nombre)) {
        await leerFotoConIA(file, nombre);
        return;
      }
      if (/\.pdf$/i.test(nombre) || tipo === 'application/pdf') {
        await leerPdf(file);
        return;
      }
      if (/\.xlsx$/i.test(nombre)) {
        setEstado('Leyendo hoja de Excel…', 'info');
        var buf = new Uint8Array(await file.arrayBuffer());
        var rx = await window.ImportarLista.parseXlsx(buf, inflateRawBrowser, { enMiles: _st.enMiles });
        aplicarResultado(rx, nombre + (rx.hoja ? ' · ' + rx.hoja : ''), { tipo: 'xlsx', bytes: buf });
        return;
      }
      if (/\.xls$/i.test(nombre)) {
        throw new Error('Este archivo es Excel antiguo (.xls). Guárdalo como .xlsx o .csv, o copia y pega las filas aquí.');
      }
      var txt = await file.text();
      var area = $('impTexto');
      if (area) area.value = txt.length > 50000 ? txt.slice(0, 50000) : txt;
      var rt = window.ImportarLista.parseTexto(txt, { enMiles: _st.enMiles });
      aplicarResultado(rt, nombre, { tipo: 'texto', texto: txt });
    } catch (e) {
      if (!_st) return;
      _st.cargando = false;
      _st.error = (e && e.message) || 'No se pudo leer el archivo.';
      pintar();
    }
  }

  async function reparsearConMiles() {
    if (!_st || !_st.fuente) return;
    try {
      var f = _st.fuente;
      var r;
      if (f.tipo === 'xlsx') r = await window.ImportarLista.parseXlsx(f.bytes, inflateRawBrowser, { enMiles: _st.enMiles });
      else if (f.tipo === 'foto') r = window.ImportarLista.interpretarFoto(f.textoIA, { enMiles: _st.enMiles });
      else r = window.ImportarLista.parseTexto(f.texto, { enMiles: _st.enMiles });
      aplicarResultado(r, _st.origen, f);
    } catch (e) {
      _st.error = (e && e.message) || 'No se pudo recalcular la lista.';
      pintar();
    }
  }

  function aplicarResultado(r, origen, fuente) {
    if (!_st) return;
    _st.cargando = false;
    _st.estadoTxt = '';
    _st.error = '';
    _st.origen = origen || '';
    _st.fuente = fuente || null;
    _st.items = r.items || [];
    _st.errores = r.errores || [];
    _st.notas = r.notas || '';
    _st.pareceEnMiles = !!r.pareceEnMiles;
    _st.omitidos = {};
    if (r.fecha && /^\d{4}-\d{2}-\d{2}$/.test(r.fecha)) _st.fecha = r.fecha;
    _st.cargarStock = _st.items.some(function (it) { return it.stock != null; });
    pintar();
  }

  function setEstado(msg, tipo) {
    if (!_st) return;
    _st.cargando = tipo === 'info';
    _st.estadoTxt = msg;
    _st.error = tipo === 'error' ? msg : '';
    pintar();
  }

  function itemsElegidos() {
    if (!_st) return [];
    return _st.items.filter(function (_, idx) { return !_st.omitidos[idx]; });
  }

  // ── Aplicar la lista al destino elegido ──────────────────────
  async function confirmar() {
    if (!_st) return;
    var elegidos = itemsElegidos();
    if (!elegidos.length) { toast('No hay productos seleccionados para aplicar.', 'warn'); return; }

    if (_st.modo === 'vecino') {
      await guardarVecino(elegidos);
      return;
    }
    await guardarCatalogo(elegidos);
  }

  async function guardarVecino(elegidos) {
    if (!window.VecinosDB) { toast('Las listas de vecinos no están disponibles todavía.', 'warn'); return; }
    var provId = _st.proveedorId;
    var nombre = _st.proveedorNombre;
    if (!provId) {
      var nomNuevo = String(_st.proveedorNuevo || '').trim();
      if (!nomNuevo) { toast('Elige un proveedor o escribe su nombre.', 'warn'); return; }
      provId = idSeguro(nomNuevo);
      nombre = nomNuevo.slice(0, 80);
    }
    var fecha = /^\d{4}-\d{2}-\d{2}$/.test(_st.fecha) ? _st.fecha : hoyBogota();
    setEstado('Guardando lista de ' + nombre + '…', 'info');
    try {
      var res = await window.VecinosDB.guardarLista(provId, nombre, fecha, window.ImportarLista.aVecino(elegidos));
      toast('Lista de ' + nombre + ' guardada: ' + elegidos.length + ' productos' + (res && res.partes > 1 ? ' en ' + res.partes + ' partes' : ''), 'success');
      cerrar();
      document.dispatchEvent(new CustomEvent('sl:vecinos'));
    } catch (e) {
      _st.cargando = false;
      _st.error = e && e.code === 'permission-denied'
        ? 'Solo bodega o el jefe pueden guardar listas de vecinos (o faltan las reglas de Firestore).'
        : ((e && e.message) || 'No se pudo guardar la lista.');
      pintar();
    }
  }

  async function guardarCatalogo(elegidos) {
    var target = _st.target === 'lago' ? 'lago' : 'store';
    var mapeados = window.ImportarLista.aCatalogo(elegidos);
    var cats = {};
    elegidos.forEach(function (it) { cats[it.categoria || 'GENERAL'] = true; });
    var metaJson = { categories: Object.keys(cats).map(function (c) { return { name: c }; }), publishedAt: new Date().toISOString() };

    if (typeof window._applyPdfCatalogImport === 'function') {
      window._applyPdfCatalogImport(mapeados, metaJson, null, target);
    } else if (typeof window._processCatalogArray === 'function') {
      var proc = window._processCatalogArray(mapeados, target);
      if (typeof window.ensurePermanentItems === 'function') window.ensurePermanentItems(proc, target);
      if (target === 'lago' && typeof S !== 'undefined') S.catalogLago = proc;
      else window.CATALOG = proc;
      if (typeof window.updateCatFilterOpts === 'function') window.updateCatFilterOpts();
      if (typeof window.filterCat === 'function') window.filterCat();
    }

    // Plan Lite o instancia con catálogo propio: persistir en localStorage para que sobreviva al recargar
    var _propio = !!(window.INSTANCIA && window.INSTANCIA.catalogoPropio);
    if (((typeof window._isLite === 'function' && window._isLite()) || _propio) && typeof window._liteSaveCatalog === 'function') {
      window._liteSaveCatalog(target, mapeados);
    }

    // Marcar fecha de hoy para OfertaUI y Primeros pasos
    if (window.OfertaUI && typeof window.OfertaUI.fijarFechaLocal === 'function') {
      window.OfertaUI.fijarFechaLocal(new Date().toISOString(), target);
    }

    // Si trajo columna de stock y el usuario dejó la opción activa, registrar conteos en bodega
    var conStock = _st.cargarStock ? elegidos.filter(function (it) { return it.stock != null; }) : [];
    var contadosOk = 0;
    if (conStock.length && window.TiendaApp && window.TiendaApp.listo) {
      try {
        var db = await window.TiendaApp.listo;
        for (var i = 0; i < conStock.length; i++) {
          var it = conStock[i];
          await db.ajustarConteo(it.sku, it.stock, 'Importado desde lista');
          contadosOk++;
        }
        document.dispatchEvent(new CustomEvent('sl:existencias'));
      } catch (e) { /* el catálogo igual quedó cargado */ }
    }

    document.dispatchEvent(new CustomEvent('sl:catalogo', { detail: { target: target, total: elegidos.length } }));
    if (contadosOk) toast('Lista aplicada (' + elegidos.length + ' productos) y ' + contadosOk + ' contados en bodega.', 'success');
    cerrar();
  }

  // ── Pintar modal ─────────────────────────────────────────────
  function metaHtml() {
    if (_st.modo === 'vecino') {
      var provs = proveedores();
      var opts = '<option value="">Proveedor nuevo…</option>' + provs.map(function (p) {
        return '<option value="' + esc(p.id) + '"' + (p.id === _st.proveedorId ? ' selected' : '') + '>' + esc(p.nombre) + '</option>';
      }).join('');
      return '<div class="imp-meta">'
        + (_st.proveedorFijo
          ? '<div class="imp-campo"><span>Proveedor</span><input value="' + esc(_st.proveedorNombre) + '" disabled></div>'
          : '<label class="imp-campo"><span>Proveedor</span><select id="impProvSel">' + opts + '</select></label>'
            + (!_st.proveedorId ? '<label class="imp-campo"><span>Nombre del proveedor</span><input id="impProvNuevo" value="' + esc(_st.proveedorNuevo || '') + '" placeholder="Ej. Tecno Sur" maxlength="80"></label>' : ''))
        + '<label class="imp-campo"><span>Fecha de la lista</span><input type="date" id="impFecha" value="' + esc(_st.fecha) + '" max="' + esc(hoyBogota()) + '"></label>'
        + '</div>';
    }
    return '<div class="imp-meta">'
      + '<div class="imp-seg" role="radiogroup" aria-label="Lista destino">'
      + '<button type="button" data-imp-target="store" class="' + (_st.target !== 'lago' ? 'on' : '') + '" aria-checked="' + (_st.target !== 'lago') + '">Lista 1</button>'
      + '<button type="button" data-imp-target="lago" class="' + (_st.target === 'lago' ? 'on' : '') + '" aria-checked="' + (_st.target === 'lago') + '">Lista 2</button>'
      + '</div>'
      + '</div>';
  }

  function vistaPreviaHtml() {
    if (!_st.items.length) return '';
    var actuales = listaActual(_st);
    var res = window.ImportarLista.resumenCambios(_st.items, actuales, { actualesEnMiles: _st.modo === 'catalogo' });
    var elegidos = itemsElegidos();
    var conStock = _st.items.filter(function (it) { return it.stock != null; }).length;
    var tieneCat = _st.items.some(function (it) { return it.categoria; });

    var pills = '<div class="imp-resumen">'
      + '<span class="imp-pill ok">' + elegidos.length + ' de ' + res.total + ' productos listos</span>'
      + (res.nuevos ? '<span class="imp-pill nuevo">' + res.nuevos + ' nuevos</span>' : '')
      + (res.subieron ? '<span class="imp-pill subio">' + res.subieron + ' subieron</span>' : '')
      + (res.bajaron ? '<span class="imp-pill bajo">' + res.bajaron + ' bajaron</span>' : '')
      + (_st.origen ? '<span class="imp-pill">' + esc(_st.origen) + '</span>' : '')
      + '</div>';

    var avisoMiles = _st.pareceEnMiles
      ? '<div class="imp-estado aviso">Los precios parecen estar en miles (por ejemplo 1.450 en vez de 1.450.000). Activa «Precios en miles» abajo si corresponde.</div>'
      : '';

    var opciones = '<div class="imp-opts">'
      + '<label><input type="checkbox" id="impMiles"' + (_st.enMiles ? ' checked' : '') + '> Precios en miles (×1.000)</label>'
      + (_st.modo === 'catalogo' && conStock
        ? '<label><input type="checkbox" id="impStock"' + (_st.cargarStock ? ' checked' : '') + '> Cargar también ' + conStock + ' existencias en bodega</label>'
        : '')
      + '</div>';

    var etiquetaCambio = { nuevo: 'Nuevo', subio: 'Subió', bajo: 'Bajó', igual: 'Igual' };
    var filas = res.filas.slice(0, MAX_VISTA).map(function (f, idx) {
      var omit = !!_st.omitidos[idx];
      return '<tr class="' + (omit ? 'omitida' : '') + '">'
        + '<td><input type="checkbox" data-imp-fila="' + idx + '"' + (omit ? '' : ' checked') + ' aria-label="Incluir ' + esc(f.nombre) + '"></td>'
        + '<td class="sku">' + esc(f.sku) + '</td>'
        + '<td>' + esc(f.nombre) + (tieneCat && f.categoria ? '<div class="sku">' + esc(f.categoria) + '</div>' : '') + '</td>'
        + '<td class="num">' + esc(pesos(f.precio)) + (f.precioAnterior && f.cambio !== 'igual' ? '<div class="sku">antes ' + esc(pesos(f.precioAnterior)) + '</div>' : '') + '</td>'
        + (conStock ? '<td class="num">' + (f.stock != null ? esc(f.stock) : '—') + '</td>' : '')
        + '<td><span class="tag tag-' + esc(f.cambio) + '">' + esc(etiquetaCambio[f.cambio] || '') + '</span></td>'
        + '</tr>';
    }).join('');

    var mas = res.filas.length > MAX_VISTA
      ? '<p class="imp-mas">Mostrando los primeros ' + MAX_VISTA + ' de ' + res.filas.length + ' productos.</p>'
      : '';

    return pills + avisoMiles + opciones
      + '<div class="imp-tabla-wrap"><table class="imp-tabla"><thead><tr>'
      + '<th></th><th>Ref</th><th>Producto</th><th class="num">' + (_st.modo === 'vecino' ? 'Costo' : 'Precio') + '</th>'
      + (conStock ? '<th class="num">Stock</th>' : '')
      + '<th>Estado</th></tr></thead><tbody>' + filas + '</tbody></table>' + mas + '</div>';
  }

  function pintar() {
    var capa = $('impOverlay');
    if (!_st) { if (capa) capa.remove(); return; }
    if (!capa) {
      capa = document.createElement('div');
      capa.id = 'impOverlay';
      capa.className = 'imp-capa';
      document.body.appendChild(capa);
      enlazar(capa);
    }
    var textoPrevio = $('impTexto') ? $('impTexto').value : (_st.textoCaja || '');
    var titulo = _st.modo === 'vecino'
      ? (_st.proveedorFijo ? 'Lista de ' + _st.proveedorNombre : 'Subir lista de un vecino')
      : 'Dale tu lista de precios';
    var sub = _st.modo === 'vecino'
      ? 'Pega desde Excel o WhatsApp, o sube CSV, Excel (.xlsx), PDF o una foto. Solo la ve tu equipo.'
      : 'Pega filas de Excel o WhatsApp, o sube CSV, Excel (.xlsx), PDF o una foto de la lista.';
    var elegidos = itemsElegidos();
    var btnTxt = _st.modo === 'vecino'
      ? 'Guardar lista (' + elegidos.length + ')'
      : 'Aplicar lista (' + elegidos.length + ')';

    var estadoHtml = _st.error
      ? '<div class="imp-estado error" role="alert">' + esc(_st.error) + '</div>'
      : _st.estadoTxt
        ? '<div class="imp-estado" aria-live="polite">' + esc(_st.estadoTxt) + '</div>'
        : _st.notas
          ? '<div class="imp-estado aviso">' + esc(_st.notas) + '</div>'
          : '';

    var errHtml = _st.errores.length
      ? '<details class="imp-errores"><summary>' + _st.errores.length + ' filas con problema (no se cargan)</summary><ul>'
        + _st.errores.slice(0, 25).map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('')
        + '</ul></details>'
      : '';

    capa.innerHTML = '<div class="imp-fondo" data-imp="cerrar"></div>'
      + '<div class="imp-modal" role="dialog" aria-modal="true" aria-labelledby="impTitulo">'
        + '<header class="imp-cab">'
          + '<div><h2 id="impTitulo">' + esc(titulo) + '</h2><p>' + esc(sub) + '</p></div>'
          + '<button type="button" class="imp-x" data-imp="cerrar" aria-label="Cerrar">×</button>'
        + '</header>'
        + '<div class="imp-cuerpo">'
          + metaHtml()
          + '<div class="imp-zona" id="impZona">'
            + '<div class="imp-zona-top">'
              + '<label class="imp-file">' + svg('archivo') + '<span>Subir Excel, CSV o PDF</span><input type="file" id="impArchivo" accept=".xlsx,.xls,.csv,.tsv,.txt,.pdf,.json,application/pdf,text/csv,application/json"></label>'
              + '<label class="imp-file">' + svg('foto') + '<span>Leer foto de lista</span><input type="file" id="impFoto" accept="image/*"></label>'
              + '<span class="imp-hint">O arrastra un archivo / pega texto o imagen (Ctrl+V)</span>'
            + '</div>'
            + '<textarea class="imp-texto" id="impTexto" rows="4" placeholder="Pega aquí desde Excel, CSV o WhatsApp. Ejemplo:&#10;PS5 Slim con disco - $2.350.000&#10;Control DualSense - $310.000" aria-label="Lista pegada"></textarea>'
          + '</div>'
          + estadoHtml
          + vistaPreviaHtml()
          + errHtml
        + '</div>'
        + '<footer class="imp-pie">'
          + '<button type="button" class="imp-btn" data-imp="cerrar">Cancelar</button>'
          + '<button type="button" class="imp-btn imp-btn-tinta" data-imp="confirmar"' + (elegidos.length && !_st.cargando ? '' : ' disabled') + '>' + esc(btnTxt) + '</button>'
        + '</footer>'
      + '</div>';

    var ta = $('impTexto');
    if (ta) ta.value = textoPrevio;
  }

  var _tTexto = null;
  function enlazar(capa) {
    capa.addEventListener('click', function (e) {
      if (!_st) return;
      var t = e.target.closest('[data-imp]');
      if (t) {
        var acc = t.getAttribute('data-imp');
        if (acc === 'cerrar') { cerrar(); return; }
        if (acc === 'confirmar') { confirmar(); return; }
      }
      var tg = e.target.closest('[data-imp-target]');
      if (tg) {
        _st.target = tg.getAttribute('data-imp-target') === 'lago' ? 'lago' : 'store';
        pintar();
      }
    });

    capa.addEventListener('change', function (e) {
      if (!_st) return;
      var el = e.target;
      if (el.id === 'impArchivo' || el.id === 'impFoto') {
        if (el.files && el.files[0]) leerArchivo(el.files[0]);
        el.value = '';
        return;
      }
      if (el.id === 'impMiles') {
        _st.enMiles = !!el.checked;
        reparsearConMiles();
        return;
      }
      if (el.id === 'impStock') {
        _st.cargarStock = !!el.checked;
        return;
      }
      if (el.id === 'impProvSel') {
        var id = el.value;
        var pr = proveedores().filter(function (p) { return p.id === id; })[0];
        _st.proveedorId = id;
        _st.proveedorNombre = pr ? pr.nombre : '';
        pintar();
        return;
      }
      if (el.id === 'impFecha') {
        _st.fecha = el.value;
        return;
      }
      if (el.hasAttribute('data-imp-fila')) {
        var idx = Number(el.getAttribute('data-imp-fila'));
        if (el.checked) delete _st.omitidos[idx];
        else _st.omitidos[idx] = true;
        pintar();
      }
    });

    capa.addEventListener('input', function (e) {
      if (!_st) return;
      if (e.target.id === 'impProvNuevo') {
        _st.proveedorNuevo = e.target.value;
        return;
      }
      if (e.target.id === 'impTexto') {
        var val = e.target.value;
        _st.textoCaja = val;
        clearTimeout(_tTexto);
        _tTexto = setTimeout(function () {
          if (!_st) return;
          if (!val.trim()) {
            _st.items = []; _st.errores = []; _st.origen = ''; _st.fuente = null; _st.error = '';
            pintar();
            return;
          }
          var r = window.ImportarLista.parseTexto(val, { enMiles: _st.enMiles });
          aplicarResultado(r, 'texto pegado', { tipo: 'texto', texto: val });
        }, 180);
      }
    });

    // Pegar imagen directa con Ctrl+V dentro del modal
    capa.addEventListener('paste', function (e) {
      if (!_st || !e.clipboardData || !e.clipboardData.items) return;
      var items = e.clipboardData.items;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var f = items[i].getAsFile();
          if (f) {
            e.preventDefault();
            leerFotoConIA(f, 'imagen pegada');
            return;
          }
        }
      }
    });

    capa.addEventListener('dragover', function (e) {
      e.preventDefault();
      var z = $('impZona');
      if (z) z.classList.add('arrastrando');
    });
    capa.addEventListener('dragleave', function (e) {
      var z = $('impZona');
      if (z && !z.contains(e.relatedTarget)) z.classList.remove('arrastrando');
    });
    capa.addEventListener('drop', function (e) {
      e.preventDefault();
      var z = $('impZona');
      if (z) z.classList.remove('arrastrando');
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) leerArchivo(f);
    });
  }

  function onKey(e) {
    if (e.key === 'Escape' && _st) cerrar();
  }

  function abrir(opts) {
    if (!window.ImportarLista) { toast('El importador de listas no está listo.', 'warn'); return; }
    opts = opts || {};
    var modo = opts.modo === 'vecino' ? 'vecino' : 'catalogo';
    var target = opts.target || (typeof S !== 'undefined' && S.activePriceList === 'lago' ? 'lago' : 'store');
    _st = {
      modo: modo,
      target: target,
      proveedorId: opts.proveedorId || '',
      proveedorNombre: opts.proveedorNombre || '',
      proveedorFijo: !!opts.proveedorId,
      proveedorNuevo: '',
      fecha: hoyBogota(),
      items: [],
      errores: [],
      omitidos: {},
      origen: '',
      fuente: null,
      textoCaja: '',
      notas: '',
      estadoTxt: '',
      error: '',
      cargando: false,
      enMiles: false,
      pareceEnMiles: false,
      cargarStock: false
    };
    pintar();
    document.addEventListener('keydown', onKey);
    var ta = $('impTexto');
    if (ta) ta.focus();
  }

  function cerrar() {
    _st = null;
    document.removeEventListener('keydown', onKey);
    pintar();
  }

  // Botón en la barra de Catálogo para abrir el importador universal en 1 clic
  function botonCatalogo() {
    var bar = document.querySelector('#panel-c .ctoolbar');
    if (!bar || $('impCatBtn')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'impCatBtn';
    btn.className = 'imp-toolbar-btn';
    btn.textContent = 'Subir lista';
    btn.title = 'Pegar texto o subir Excel, CSV, PDF o foto';
    btn.addEventListener('click', function () { abrir({ modo: 'catalogo' }); });
    bar.insertBefore(btn, bar.firstChild);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', botonCatalogo);
  else botonCatalogo();

  window.ImportarListaUI = { abrir: abrir, cerrar: cerrar };
})();
