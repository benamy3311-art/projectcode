// ============================================================
// TIENDA — piezas comunes de Vender e Inventario
// ============================================================
// Abre la base de datos local una sola vez, arranca el envío al servidor
// (cuando exista) y arma la lista de productos vendibles: el catálogo de la
// lista activa (precios del proveedor) más los productos propios de la
// tienda. También dibuja el documento de venta (recibo o remisión), que
// usan las dos pantallas.
//
// Globales que expone (window.*):
//   TiendaApp.listo            — Promise que resuelve con la base abierta
//   TiendaApp.productos()      — [{ sku, nombre, categoria, precio, iva, garantia, noInventariable }]
//   TiendaApp.usuario()        — nombre del asesor
//   TiendaApp.documentoHTML(v) — hoja del recibo o la remisión
//   TiendaApp.textoWhatsApp(v), .imprimir(v), .fmt(n), .fechaHora(ms)
// Depende de: domain/tienda.js, infrastructure/tienda-db.js,
//   infrastructure/tienda-sync.js, domain.js (esc, safeImgSrc),
//   templates.js (T.brandLogoSrc), storage.js (loadCfg), state.js (CATALOG, S)
// ============================================================
(function () {
  var db = null;
  var listo = (window.TiendaDB ? TiendaDB.abrir() : Promise.reject(new Error('Falta tienda-db.js'))).then(function (base) {
    db = base;
    if (window.TiendaSync) TiendaSync.iniciar(base);
    // Pedirle al navegador que no borre estos datos cuando le falte espacio.
    base.pedirPersistencia().catch(function () {});
    return base;
  });
  listo.catch(function (e) { console.error('[tienda] No se pudo abrir la base local:', e); });

  var e = function (s) { return typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var fmt = function (n) { return '$ ' + Math.round(Number(n) || 0).toLocaleString('es-CO'); };
  var fecha = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });
  var hora = new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit' });
  function fechaHora(ms) { var d = new Date(ms); return fecha.format(d) + ' · ' + hora.format(d); }

  function cfg() { try { return typeof loadCfg === 'function' ? loadCfg() : {}; } catch (_) { return {}; } }
  function garantiaDe(nombre, cat) {
    var c = cfg();
    if (cat === 'MONITOR') return /xiaomi/i.test(nombre) ? (c.warrantyMonitorXiaomi || '12 meses') : (c.warrantyMonitor || '36 meses');
    if (cat === 'PORTÁTIL') return c.warrantyPortatil || '12 meses';
    var g = document.getElementById('garantia');
    return (g && g.value.trim()) || '12 meses';
  }

  // Catálogo de la lista activa + productos propios. Se recalcula solo
  // cuando cambia el catálogo o los productos (memo por tamaño y lista).
  var memo = { clave: '', lista: [] };
  function productos() {
    var lista = (typeof S !== 'undefined' && S.activePriceList === 'lago' && S.catalogLago && S.catalogLago.length) ? S.catalogLago : (typeof CATALOG !== 'undefined' ? CATALOG : []);
    var propios = db ? db.productos() : {};
    var ultimoCambio = Object.keys(propios).reduce(function (m, k) { return Math.max(m, propios[k].actualizado || 0); }, 0);
    var clave = (typeof S !== 'undefined' ? S.activePriceList : '') + ':' + lista.length + ':' + Object.keys(propios).length + ':' + ultimoCambio + ':' + (db ? db.config().caja : '');
    // Una lista recargada con el mismo largo trae otros precios: también cuenta
    // que sea otro arreglo (cada carga de catálogo crea uno nuevo).
    if (clave === memo.clave && lista === memo.ref) return memo.lista;
    var vistos = {}, out = [];
    Object.keys(propios).forEach(function (sku) {
      var p = propios[sku];
      // origen 'lista': producto del proveedor con el precio ajustado a mano. Sigue siendo
      // "de la lista" (no es propio) y avisa si la lista ahora trae otro precio.
      var deLista = p.origen === 'lista';
      var o = { sku: sku, nombre: p.nombre, categoria: p.categoria || 'ADICIONAL', precio: p.precio, iva: p.iva !== false, garantia: garantiaDe(p.nombre, p.categoria), noInventariable: !!p.noInventariable, propio: !deLista, ajustado: deLista };
      if (p.descripcion) o.descripcion = p.descripcion;
      vistos[sku] = o;
      out.push(o);
    });
    lista.forEach(function (p) {
      if (!p || !p.sku) return;
      if (vistos[p.sku]) {
        var aj = vistos[p.sku], pl = Math.round(Number(p.price) * 1000);
        if (aj.ajustado && propios[p.sku].precioLista !== undefined && propios[p.sku].precioLista !== pl) aj.listaCambio = pl;
        return;
      }
      vistos[p.sku] = true;
      var cat = p._cat || 'ADICIONAL';
      out.push({ sku: String(p.sku), nombre: p.name, categoria: cat, precio: Math.round(Number(p.price) * 1000), iva: cat !== 'PORTÁTIL', garantia: garantiaDe(p.name, cat), noInventariable: String(p.sku) === '55002' });
    });
    out.forEach(function (p) { p._busq = Tienda.textoBusqueda(p.nombre + ' ' + p.sku + ' ' + p.categoria); });
    memo = { clave: clave, lista: out, ref: lista };
    return out;
  }

  // Productos propios (Inventario) con la forma del catálogo del Cotizador: precio en MILES
  // de COP, igual que CATALOG. Solo los propios (no los de la lista con precio ajustado).
  // Sin base abierta devuelve [] y el Cotizador sigue con su catálogo de siempre.
  function propiosParaCotizar() {
    if (!db) return [];
    return productos().filter(function (p) { return p.propio; }).map(function (p) {
      var o = { sku: p.sku, name: p.nombre, price: p.precio / 1000, _cat: p.categoria || 'ADICIONAL', iva: p.iva !== false, _propio: true };
      if (p.descripcion) o.descripcion = p.descripcion;
      return o;
    });
  }

  // Las dos listas de precios cargadas (Store y Lago), para leer las specs de un SKU.
  function listasCatalogo() {
    return [typeof CATALOG !== 'undefined' ? CATALOG : [], (typeof S !== 'undefined' && S.catalogLago) || []];
  }

  // Correo de la sesión: queda en el historial de cambios de cada remisión
  function correo() { var u = window._slAuth && window._slAuth.currentUser; return u ? String(u.email || '').toLowerCase() : ''; }

  function usuario() {
    var a = document.getElementById('asesor');
    return (a && a.value.trim()) || (function () { try { return localStorage.getItem('sl_asesor') || ''; } catch (_) { return ''; } })();
  }

  // ── Documento de venta ─────────────────────────────
  // Sencillo a propósito: lo que el cliente necesita leer y guardar. Sin
  // firmas ni total en letras. El IVA solo aparece si el vendedor lo pidió
  // (v.mostrarIva), igual que en la cotización.
  // Historial de cambios: es INTERNO. Se ve en el detalle de la venta (ui/vender.js),
  // nunca dentro de la remisión que se imprime, se copia como imagen o se envía al
  // cliente. Día y hora de Bogotá, quién y qué hizo; sale de las entradas guardadas.
  var fechaBogota = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  function historialHTML(v) {
    var filas = Tienda.historialLegible(v, v._historial || []);
    return '<section class="tdoc-hist tdoc-hist-interno"><small>Historial de cambios</small><ol>' + filas.map(function (f) {
      return '<li><time>' + e(fechaBogota.format(new Date(f.fecha))) + '</time><div><b>' + e(f.usuario || 'Sin nombre') + '</b>' + (f.correo ? '<em>' + e(f.correo) + '</em>' : '') +
        f.frases.map(function (x) { return '<span>' + e(x) + '</span>'; }).join('') +
        (f.motivo ? '<i>Motivo: ' + e(f.motivo) + '</i>' : '') + '</div></li>';
    }).join('') + '</ol></section>';
  }

  function documentoHTML(v) {
    var c = cfg();
    // Primero el nombre de Mi empresa; la marca solo si la instancia tiene una
    // propia (brandName vale 'ProjectCode' por defecto y salía en todas).
    var marcaPropia = window._slIsBranded && window._slIsBranded() && window._slBranding && window._slBranding.brandName;
    var marca = c.empresa || marcaPropia || 'Tu tienda';
    // T (templates.js) es un const global: no vive en window, así que
    // window.T siempre daba vacío y la remisión salía sin logo.
    var logo = (typeof T !== 'undefined' && typeof T.brandLogoSrc === 'function' && typeof safeImgSrc === 'function') ? safeImgSrc(T.brandLogoSrc()) : '';
    var cli = v.cliente || {};
    var orden = v.orden || {};
    var conIva = !!v.mostrarIva;
    var lin = function (xs) { return xs.filter(Boolean).map(function (x) { return '<span>' + e(x) + '</span>'; }).join(''); };
    var filas = (v.items || []).map(function (it) {
      // Preensamblados y portatiles: referencia + specs en lugar del nombre largo.
      // Ventas viejas sin specs guardadas: se buscan por SKU en la lista actual (solo
      // para dibujar). Si el SKU ya no está, sale el nombre tal cual.
      var sp = typeof especificacionesDeItem === 'function' ? especificacionesDeItem(it, listasCatalogo()) : null;
      // Desglose: una línea por componente (etiqueta + valor), como en la cotización.
      var specsHtml = sp ? '<small class="td-specs">' + sp.specs.map(function (x) {
        return '<span class="td-spec">' + (x.chip ? '<i>' + e(x.chip) + '</i> ' : '') + e(x.value) + '</span>';
      }).join('') + '</small>' : '';
      return '<tr><td class="td-desc"><b>' + e(sp ? sp.titulo : it.nombre) + '</b>' + specsHtml +
          (it.descripcion ? '<small class="td-detalle">' + e(it.descripcion) + '</small>' : '') +
          (it.serial ? '<small class="td-serial">Serial: ' + e(it.serial) + '</small>' : '') +
          (it.garantia ? '<small>Garantía ' + e(it.garantia) + '</small>' : '') +
          (conIva && !it.ivaPct ? '<small>Excluido de IVA</small>' : '') + '</td>' +
        '<td class="td-c">' + it.cantidad + '</td><td class="td-r">' + fmt(it.precioUnit) + '</td><td class="td-r td-t">' + fmt(it.total) + '</td></tr>';
    }).join('');
    var pagosV = (v.pagos || []).filter(function (p) { return p.valor > 0; });
    var pagos = pagosV.map(function (p) {
      return '<div class="tdoc-pago"><span>' + e(p.medio) + '</span><b>' + fmt(p.valor) + '</b></div>';
    }).join('');
    var nota = v.tipo === 'remision'
      ? 'Mercancía entregada a satisfacción. La garantía se hace válida con este documento.'
      : 'La garantía cubre defectos de fábrica y se hace válida con este documento.';
    var check = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    var estado = v.saldo
      ? '<span class="tdoc-estado tdoc-estado-debe">Saldo pendiente ' + fmt(v.saldo) + '</span>'
      : '<span class="tdoc-estado">' + check + 'Pagado</span>';
    return '<article class="tdoc' + (v.estado === 'anulada' ? ' tdoc-anulada' : '') + '">' +
      (v.estado === 'anulada' ? '<div class="tdoc-sello">ANULADA</div>' : '') +
      '<div class="tdoc-barra"></div>' +
      '<div class="tdoc-cuerpo">' +
      '<header class="tdoc-cab">' +
        '<div class="tdoc-tienda">' + (logo ? '<img src="' + e(logo) + '" alt="">' : '') +
          '<div><b>' + e(marca) + '</b>' + lin([c.nit ? 'NIT ' + c.nit : '', c.tel ? 'Tel. ' + c.tel : '']) + '</div></div>' +
        '<div class="tdoc-num"><b>' + e(v.numero) + '</b><span>' + e(fechaHora(v.fecha)) + '</span></div>' +
      '</header>' +
      '<section class="tdoc-cli">' +
        '<div><small>Cliente</small><b>' + e(cli.nombre) + '</b>' +
          lin([(cli.tipoDoc || 'CC') + ' ' + Tienda.formatearDocumento(cli.tipoDoc, cli.documento), cli.telefono ? 'Tel. ' + cli.telefono : '', cli.correo || '']) + '</div>' +
        '<div class="tdoc-cli-der"><small>Detalle</small>' + lin([
          v.usuario ? 'Atendió ' + v.usuario : '',
          orden.numero ? 'Orden ' + orden.numero : '',
          v.tipo === 'remision' && orden.entrega ? 'Entrega: ' + orden.entrega : ''
        ]) + '</div>' +
      '</section>' +
      '<table class="tdoc-tabla"><thead><tr><th>Producto</th><th class="td-c">Cant.</th><th class="td-r">Valor</th><th class="td-r">Total</th></tr></thead><tbody>' + filas + '</tbody></table>' +
      '<section class="tdoc-pie">' +
        '<div class="tdoc-pagos">' + estado + (pagos ? '<small>Forma de pago</small>' + pagos : '') + '</div>' +
        '<div class="tdoc-sumas">' +
          (conIva ? '<div class="tdoc-fila"><span>Subtotal</span><b>' + fmt(v.base) + '</b></div><div class="tdoc-fila"><span>IVA</span><b>' + fmt(v.iva) + '</b></div>' : '') +
          (v.descuento ? '<div class="tdoc-fila tdoc-ahorro"><span>Descuento ' + v.descuentoPct + ' %</span><b>−' + fmt(v.descuento) + '</b></div>' : '') +
          '<div class="tdoc-total"><span>Total</span><b>' + fmt(v.total) + '</b></div>' +
        '</div>' +
      '</section>' +
      (v.notas ? '<p class="tdoc-notas"><small>Notas</small>' + e(v.notas) + '</p>' : '') +
      '</div>' +
      '<footer class="tdoc-final"><span>' + e(nota) + '</span><span>No reemplaza la factura electrónica.</span></footer>' +
    '</article>';
  }

  function textoWhatsApp(v) {
    var tipo = (Tienda.TIPOS_VENTA[v.tipo] || {}).documento || 'Remisión';
    var primer = String((v.cliente || {}).nombre || '').split(' ')[0];
    var lineas = (v.items || []).map(function (it) { return '• ' + it.cantidad + ' × ' + it.nombre + ': ' + fmt(it.total).replace(/ /g, ' ') + (it.garantia ? ' (garantía ' + it.garantia + ')' : '') + (it.serial ? ' · Serial: ' + it.serial : '') + (it.descripcion ? '\n' + it.descripcion.split('\n').map(function (x) { return x ? '   ' + x : ''; }).join('\n') : ''); });
    var out = ['Hola' + (primer ? ' ' + primer : '') + ', gracias por tu compra.', '', '*' + tipo + ' ' + v.numero + '*', fechaHora(v.fecha), ''].concat(lineas).concat(['', '*Total: ' + fmt(v.total).replace(/ /g, ' ') + '*']);
    (v.pagos || []).forEach(function (p) { out.push(p.medio + ': ' + fmt(p.valor).replace(/ /g, ' ')); });
    if (v.saldo) out.push('Saldo pendiente: ' + fmt(v.saldo).replace(/ /g, ' '));
    out.push('', 'Guarda este mensaje: con él haces válida la garantía.');
    return out.join('\n');
  }

  function enlaceWhatsApp(v) {
    var tel = String((v.cliente || {}).telefono || '').replace(/\D/g, '');
    var destino = tel.length === 10 ? '57' + tel : tel;
    return 'https://wa.me/' + destino + '?text=' + encodeURIComponent(textoWhatsApp(v));
  }

  function imprimir(v) {
    var host = document.getElementById('tiendaImpresion');
    if (!host) { host = document.createElement('div'); host.id = 'tiendaImpresion'; document.body.appendChild(host); }
    host.innerHTML = documentoHTML(v);
    var tituloPrevio = document.title;
    var nombrePdf = v && v.numero ? String(v.numero).replace(/[\\/:*?"<>|]+/g, '-').trim() : '';
    if (nombrePdf) document.title = nombrePdf;
    document.documentElement.classList.add('imprimiendo-tienda');
    var terminado = false;
    var limpiar = function () {
      if (terminado) return;
      terminado = true;
      document.documentElement.classList.remove('imprimiendo-tienda');
      if (nombrePdf) document.title = tituloPrevio;
      window.removeEventListener('afterprint', limpiar);
    };
    window.addEventListener('afterprint', limpiar);
    setTimeout(function () { window.print(); setTimeout(limpiar, 8000); }, 60);
  }

  window.TiendaApp = {
    listo: listo,
    db: function () { return db; },
    productos: productos,
    propiosParaCotizar: propiosParaCotizar,
    listasCatalogo: listasCatalogo,
    usuario: usuario,
    correo: correo,
    documentoHTML: documentoHTML,
    historialHTML: historialHTML,
    textoWhatsApp: textoWhatsApp,
    enlaceWhatsApp: enlaceWhatsApp,
    imprimir: imprimir,
    fmt: fmt,
    fechaHora: fechaHora,
    esc: e
  };
})();
