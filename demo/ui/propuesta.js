// ============================================================
// PROPUESTA EN EL CHAT — vender desde el hilo de WhatsApp
// ============================================================
// Una tarjeta fija sobre el redactor de Chats con la venta en curso del
// cliente. La pregunta del cliente prepara la búsqueda; el asesor elige la
// variante, ve de dónde sale el precio y qué puede prometer, pide lo que
// falta (proveedor, bodega, sede) y aprueba el mensaje que sale. Todo queda
// en propuestas/{waId}: quien retoma el chat (él mismo horas después u otro
// asesor) ve lo enviado y lo pendiente con su responsable.
//
//   Consulta   — chips (producto, cantidad, pago, entrega) y resultados con
//                la variante que coincide primero y los accesorios aparte.
//   Borrador   — una o varias líneas (combo: consola + control), cada una con
//                su cantidad, precio con su fuente y respaldo de unidades; la
//                recogida, el total y la vista previa para WhatsApp.
//   Enviada    — lo que recibió el cliente; si algo nuevo se confirma, la
//                tarjeta vuelve a "Listo para responder" y avisa al asesor.
//   Aceptó     — "Apartar y crear la venta": aparta las unidades en la nube y
//                abre Vender con todo lo acordado (cliente, líneas, precios,
//                medio, entrega). La propuesta queda "Apartada" y, al
//                registrar, "Vendida": otro asesor lo ve y no la duplica.
//   Listos     — los chats propios que quedaron listos mientras el asesor no
//                estaba se quedan avisados (lista de Chats, pestaña y riel)
//                hasta que entra al chat o los marca como vistos.
//
// El mensaje sale SOLO con lo respaldado (domain/propuesta.js). La fuente y
// los costos nunca van al cliente.
//
// Globales que expone (window.PropuestaUI):
//   pintar(wrap, conv, mensajes)  — la tarjeta del chat abierto (whatsapp-inbox.js)
//   etiqueta(waId)                — [texto, tono] del estado para la lista de chats, o null
//   listos()                      — [{ waId, nombre, estado, detalle }] para Seguimiento
//   porConfirmar()                — pendientes de todo el equipo (para Bodega)
//   porConfirmarHtml()            — la lista "Por confirmar" de Bodega (HTML)
//   nuevosListos()                — chats propios listos que el asesor no ha visto
// Eventos: oye 'sl:propuestas', 'sl:vecinos', 'sl:existencias', 'sl:vc-pregunta'
//   y 'sl:venta' (la venta del chat quedó registrada: propuesta vendida).
//   Clics con data-pr="..." en todo el documento (sin onclick inline).
//
// Depende de: domain/propuesta.js, infrastructure/propuestas-db.js,
//   ui/oferta-ui.js, ui/existencias.js, infrastructure/vecinos-db.js,
//   ui/vecinos-ui.js, domain/detectar-productos.js, domain.js (esc),
//   ui.js (showToast), whatsapp-inbox.js (WaInbox), whatsapp-api.js (WaApi),
//   ficha-cliente.js (FichaCliente.registrarEnviado, .datosCliente),
//   vender.js (TiendaVender.prellenar, .apartarActual), tienda-nube.js
//   (TiendaNube.liberar), tienda-app.js (TiendaApp.listo), riel.js (Riel.insignias)
// Estilos: styles/propuesta.css (.pr-*)
// ============================================================
(function () {
  'use strict';

  var P = function () { return window.Propuesta; };
  var _conv = null, _mensajes = [], _wrap = null;
  var _buscando = {};   // waId -> { modo: 'cambiar', i } | { modo: 'agregar' }: buscador abierto
  var _q = {};          // waId -> texto del buscador
  var _plegado = {};    // waId -> true
  var _consultaOculta = {};  // waId -> true: el asesor cerró "Lo que pide..." con la X
  var _consultaAbierta = {}; // waId -> true: el asesor desplegó "Lo que pide..."
  var _editando = {};   // waId -> true: textarea del mensaje
  var _pedidoLocal = {}; // waId -> pedido corregido antes de elegir producto
  var _ignoradas = {};  // wamid -> true: sugerencias descartadas
  var _recForm = {};    // waId -> true: formulario de recogida abierto
  var _precioForm = {}; // waId -> sku de la línea con el precio a mano abierto
  var _estados = {};    // waId -> último estado visto (para avisar al pasar a "listo")
  var _enviando = false;
  var _cerrando = false;
  var LS_VISTOS = 'pr_vistos:'; // + correo: { waId: firma } de los "listos" que ya vio
  var _ix = null, _ixClave = '';

  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function toast(m, t) { if (typeof window.showToast === 'function') window.showToast(m, t || 'info'); }
  function pesos(n) { return P().pesos(n); }
  function ms(v) { return v && v.toMillis ? v.toMillis() : (typeof v === 'number' ? v : (v && v.seconds ? v.seconds * 1000 : 0)); }
  function hora(t) {
    var d = new Date(ms(t) || t); if (isNaN(d)) return '';
    var h = d.getHours(), m = ('0' + d.getMinutes()).slice(-2);
    return (h % 12 || 12) + ':' + m + (h < 12 ? ' a. m.' : ' p. m.');
  }
  function cuando(t) {
    var x = ms(t); if (!x) return '';
    var d = new Date(x), hoy = new Date();
    return d.toDateString() === hoy.toDateString() ? 'hoy ' + hora(x) : d.getDate() + '/' + (d.getMonth() + 1) + ' ' + hora(x);
  }
  function yo() { return window.PropuestasDB ? window.PropuestasDB.yo() : { email: '', nombre: 'Asesor' }; }
  function nombreDeCorreo(c) { var s = String(c || '').split('@')[0].split(/[._-]/)[0]; return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }
  function primerNombre(n) { var s = String(n || '').trim().split(/\s+/)[0] || ''; return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : 'el cliente'; }
  function telLocal(waId) { var t = String(waId || ''); return t.length === 12 && t.indexOf('57') === 0 ? t.slice(2) : t; }
  function icoSvg(d, size) { return '<svg width="' + (size || 14) + '" height="' + (size || 14) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; }
  var ICO = {
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    x: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
    lapiz: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    buscar: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    enviar: '<path d="M4 12 20 4l-6 16-3-7z"/>',
    caja: '<path d="M3 7l9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/>',
    flecha: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    plegar: '<path d="m6 9 6 6 6-6"/>'
  };
  function ico(n, s) { return icoSvg(ICO[n] || '', s); }

  // ── Catálogo y ofertas (lo mismo que usa la ficha y Cotizar) ──
  function catalogo() { return window.OfertaUI && window.OfertaUI.catalogo ? window.OfertaUI.catalogo() : (typeof CATALOG !== 'undefined' ? CATALOG : []); }
  function indice() {
    if (!window.DetectarProductos) return null;
    var cat = catalogo(), clave = (typeof S !== 'undefined' ? S.activePriceList : '') + ':' + cat.length;
    if (!_ix || _ixClave !== clave) { _ix = window.DetectarProductos.indice(cat); _ixClave = clave; }
    return _ix;
  }
  function producto(sku) { var c = catalogo(); for (var i = 0; i < c.length; i++) if (String(c[i].sku) === String(sku)) return c[i]; return null; }
  function sueltoVecino(sku) {
    if (!window.VecinosDB || !window.Vecinos || !window.OfertaUI) return null;
    var pc = window.OfertaUI.prodsCatalogo(), m = window.VecinosDB.mapa(pc.prods, pc.clave);
    return m.sueltos.filter(function (x) { return window.Vecinos.skuDe(x) === sku; })[0] || null;
  }
  function ofertaDe(sku, cantidad) {
    var O = window.OfertaUI;
    if (!O) return null;
    if (/^V-/.test(String(sku))) { var s = sueltoVecino(sku); return s ? O.deVecino(s, cantidad) : null; }
    var p = producto(sku);
    if (!p || !O.disponible()) return null;
    return O.de(p, cantidad);
  }
  function fuenteTxt(l, of) {
    if (l.precioManual) return 'Precio puesto a mano';
    if (!of) return window.OfertaUI && window.OfertaUI.sinFecha && window.OfertaUI.sinFecha() ? 'La lista de precios no trae fecha: confirma el precio' : 'Sin dato de precio para esta referencia';
    if (of.nivel === 'A') { var n = window.Existencias && window.Existencias.de ? window.Existencias.de(l.sku) : null; return 'En bodega' + (n != null ? ' · ' + n + ' contada' + (n === 1 ? '' : 's') : ''); }
    var conf = window.VecinosDB ? window.VecinosDB.confirmacion(l.sku) : null;
    if (of.nivel === 'B' && conf) return 'Confirmado hoy' + (conf.por ? ' por ' + nombreDeCorreo(conf.por) : '') + (conf.fecha ? ' a las ' + hora(conf.fecha) : '');
    var i = of._interno;
    if (i && i.proveedorId) {
      var nom = window.VecinosUI && window.VecinosUI.nombreProveedor ? window.VecinosUI.nombreProveedor(i.proveedorId) : 'el proveedor';
      return 'Lista de ' + nom + (i.fecha && window.Vecinos && window.Vecinos.haceTxt ? ', ' + window.Vecinos.haceTxt(i.fecha, Date.now()) : '');
    }
    var f = window.OfertaUI && window.OfertaUI.fechaLista ? window.OfertaUI.fechaLista() : '';
    if (of.nivel === 'C') return 'Lista propia' + (f ? ' del ' + String(f).slice(8, 10) + '/' + String(f).slice(5, 7) : '');
    var mot = { lista_vieja: 'la lista tiene más de 7 días', sin_fecha: 'la lista no trae fecha', sin_precio: 'sin precio en la lista', lista_anomala: 'la lista llegó incompleta', bajo_costo: 'comprarlo cuesta más que el precio de lista', no_hay: 'el proveedor dijo que no hay', agotado: 'agotado en bodega', precios_distintos: 'los proveedores dan precios distintos' };
    return 'Sin respaldo: ' + (mot[of.motivo] || 'falta confirmar el precio');
  }
  function ctxEval() {
    return {
      oferta: function (l) { return ofertaDe(l.sku, l.cantidad); },
      confirmacion: function (sku) { return window.VecinosDB ? window.VecinosDB.confirmacion(sku) : null; },
      fuente: fuenteTxt,
      tarifas: null // entrega 2: recargo por medio de pago en Mi empresa
    };
  }

  // ── Leer lo que pidió en el chat ─────────────────────────
  // Solo lo que el cliente escribió pidiendo algo: sin reacciones, sin textos
  // de fotos o archivos y sin el mensaje con sus datos personales.
  function entrantes(mensajes) {
    return (mensajes || []).filter(function (m) {
      if (!m || m.dir === 'out' || !m.texto) return false;
      if (m.tipo && m.tipo !== 'text') return false;
      return !(window.ExtraerDatos && window.ExtraerDatos.pareceDatos(m.texto));
    });
  }
  function consultaDe(conv, mensajes) {
    var ent = entrantes(mensajes), ultOut = 0;
    (mensajes || []).forEach(function (m) { if (m && m.dir === 'out') ultOut = Math.max(ultOut, ms(m.at)); });
    var recientes = ent.filter(function (m) { return ms(m.at) > ultOut; });
    if (!recientes.length) recientes = ent.slice(-3);
    var texto = recientes.map(function (m) { return m.texto; }).join('\n');
    var ix = indice();
    var l = P().leerConsulta(texto, ix, window.DetectarProductos);
    // Candidatos del mensaje más nuevo que nombre productos
    for (var i = recientes.length - 1; i >= 0; i--) {
      var li = P().leerConsulta(recientes[i].texto, ix, window.DetectarProductos);
      if (li.candidatos.length) { l.candidatos = li.candidatos; l.ambiguo = li.ambiguo; l.pedido.consulta = li.pedido.consulta || l.pedido.consulta; break; }
    }
    // Lo último no nombra productos ("envío a Bogotá"): el producto es el que
    // pidió antes en el mismo chat
    if (!l.candidatos.length) {
      for (var j = ent.length - 1; j >= 0; j--) {
        var lj = P().leerConsulta(ent[j].texto, ix, window.DetectarProductos);
        if (lj.candidatos.length) { l.candidatos = lj.candidatos; l.ambiguo = lj.ambiguo; l.pedido.consulta = lj.pedido.consulta; break; }
      }
    }
    // Lo que preparó el asistente (borrador del piloto) va primero
    var b = conv && conv.borrador && conv.borrador.estado === 'pendiente' ? conv.borrador : null;
    if (b && Array.isArray(b.items)) {
      var ya = {}; l.candidatos.forEach(function (c) { ya[c.sku] = true; });
      var delAsistente = b.items.filter(function (it) { return it && it.sku && !ya[it.sku] && producto(it.sku); }).map(function (it) {
        var p = producto(it.sku); return { sku: String(it.sku), nombre: p.name, precio: Math.round(Number(p.price) * 1000), asistente: true, coincide: true, etiqueta: '' };
      });
      l.candidatos = delAsistente.concat(l.candidatos.map(function (c) { return b.items.some(function (it) { return String(it.sku) === c.sku; }) ? Object.assign({}, c, { asistente: true }) : c; }));
    }
    if (_pedidoLocal[conv.id]) l.pedido = Object.assign({}, l.pedido, _pedidoLocal[conv.id]);
    return l;
  }
  function buscar(q) {
    var l = P().leerConsulta(q, indice(), window.DetectarProductos);
    var vec = window.VecinosUI && window.VecinosUI.resultadosVecinos && String(q).trim() ? window.VecinosUI.resultadosVecinos(q) : [];
    return l.candidatos.concat(P().variantes(vec.map(function (r) { return { sku: r.sku, nombre: r.nombre, precio: r.precio, vecino: true }; }), q));
  }

  // ── Estado de cada propuesta (para la lista, la bandeja y el aviso) ──
  function evaluar(prop) { return P().evaluar(prop, ctxEval()); }
  function quienFalta(ev) {
    var a = ev.abiertos[0];
    return a ? (a.quien || (a.tipo === 'recogida' ? 'la sede' : 'confirmación')) : '';
  }
  function etiqueta(waId) {
    if (!window.PropuestasDB || !window.Propuesta) return null;
    var p = window.PropuestasDB.todas()[waId];
    if (!p) return null;
    var ev = evaluar(p), e = P().ESTADOS[ev.estado];
    if (!e) return null;
    if (ev.estado === 'esperando') return ['Esperando ' + quienFalta(ev), e[1]];
    return [e[0], e[1]];
  }
  function nombreConv(waId) {
    var cs = window.WaInbox && window.WaInbox.convs ? window.WaInbox.convs() : [];
    var c = cs.filter(function (x) { return x.id === waId; })[0];
    return c ? (c.nombre || '+' + waId) : '+' + waId;
  }
  function listos() {
    if (!window.PropuestasDB) return [];
    var t = window.PropuestasDB.todas(), out = [];
    Object.keys(t).forEach(function (w) {
      if (t[w].estado !== 'abierta') return;
      var ev = evaluar(t[w]);
      if (ev.estado === 'listo' || ev.estado === 'esperando') out.push({ waId: w, nombre: nombreConv(w), estado: ev.estado, detalle: ev.estado === 'listo' ? 'Listo para responder' : 'Esperando ' + quienFalta(ev), producto: ev.lineas[0] ? ev.lineas[0].nombre + (ev.lineas.length > 1 ? ' y ' + (ev.lineas.length - 1) + ' más' : '') : '' });
    });
    return out.sort(function (a, b) { return (a.estado === 'listo' ? 0 : 1) - (b.estado === 'listo' ? 0 : 1); });
  }

  // ── Listos que el asesor no ha visto (persisten entre sesiones) ──
  function esMia(p, me) { return !!me && ((p.pendientes || []).some(function (x) { return x.por === me; }) || !!(p.enviada && p.enviada.por === me)); }
  function vistos() { try { return JSON.parse(window.localStorage.getItem(LS_VISTOS + yo().email) || '{}') || {}; } catch (e) { return {}; } }
  function marcarVisto(w, firma) {
    var me = yo().email; if (!me || !w) return;
    var v = vistos();
    if (v[w] === firma) return;
    v[w] = firma;
    var ks = Object.keys(v); if (ks.length > 150) ks.slice(0, ks.length - 150).forEach(function (k) { delete v[k]; });
    try { window.localStorage.setItem(LS_VISTOS + me, JSON.stringify(v)); } catch (e) {}
    pintarListos();
  }
  function nuevosListos() {
    if (!window.PropuestasDB || !window.Propuesta) return [];
    var me = yo().email; if (!me) return [];
    var t = window.PropuestasDB.todas(), v = vistos(), out = [];
    Object.keys(t).forEach(function (w) {
      var p = t[w];
      if (p.estado !== 'abierta' || !esMia(p, me)) return;
      var ev = evaluar(p);
      if (ev.estado === 'listo' && v[w] !== ev.firma) out.push({ waId: w, nombre: nombreConv(w), firma: ev.firma, producto: ev.lineas[0] ? P().nombreCliente(ev.lineas[0].nombre) : '' });
    });
    return out;
  }
  function viendoChat(w) { return !!(_conv && _conv.id === w && _wrap && document.body.contains(_wrap) && _wrap.offsetParent !== null && !document.hidden); }
  // Aviso fijo en la lista de Chats, insignia en la pestaña y en el riel
  var _nListos = -1;
  function pintarListos() {
    var lista = nuevosListos();
    var filtros = document.getElementById('waFiltros');
    var slot = document.getElementById('prListos');
    if (filtros && !slot) { slot = document.createElement('div'); slot.id = 'prListos'; filtros.parentNode.insertBefore(slot, filtros.nextSibling); }
    if (slot) {
      slot.innerHTML = lista.length ? '<div class="pr-listos" role="status"><p>' + ico('check', 15) + '<b>' + (lista.length === 1 ? 'Un chat tuyo quedó listo para responder' : lista.length + ' chats tuyos quedaron listos para responder') + '</b></p>'
        + '<div class="pr-listos-chats">' + lista.slice(0, 6).map(function (x) {
          return '<button type="button" class="pr-btn" data-pr="ir-chat" data-wa="' + esc(x.waId) + '" title="' + esc(x.producto) + '">' + esc(primerNombre(x.nombre)) + '</button>';
        }).join('') + '<button type="button" class="pr-link" data-pr="vistos-todos">Marcar como vistos</button></div></div>' : '';
    }
    var tab = document.getElementById('tab-wa'), b = document.getElementById('prListosBadge');
    if (tab && !b) { b = document.createElement('span'); b.id = 'prListosBadge'; b.className = 'pr-tab-listos'; b.title = 'Chats tuyos listos para responder'; tab.appendChild(b); }
    if (b) { b.textContent = lista.length ? String(lista.length) : ''; b.hidden = !lista.length; }
    if (lista.length !== _nListos) { _nListos = lista.length; if (window.Riel && window.Riel.insignias) window.Riel.insignias(); }
  }
  // Las confirmaciones del día hacen falta para saber si quedó lista
  var _ofertaPedida = false;
  function asegurarDatos() {
    if (_ofertaPedida || !window.PropuestasDB) return;
    var me = yo().email, t = window.PropuestasDB.todas();
    if (!Object.keys(t).some(function (w) { return esMia(t[w], me); })) return;
    _ofertaPedida = true;
    if (window.OfertaUI && !window.OfertaUI.cargado()) window.OfertaUI.cargar().then(function () { pintarListos(); repintar(); });
    else if (window.VecinosDB) window.VecinosDB.cargar();
  }

  // Un pendiente propio se cerró: avisar y ofrecer volver al chat
  function revisarAvisos() {
    if (!window.PropuestasDB || !window.Propuesta) return;
    var t = window.PropuestasDB.todas(), me = yo().email;
    Object.keys(t).forEach(function (w) {
      var p = t[w], ev = evaluar(p), antes = _estados[w];
      _estados[w] = ev.estado;
      if (!antes || antes === ev.estado || ev.estado !== 'listo' || (antes !== 'esperando' && antes !== 'borrador')) return;
      var mio = (p.pendientes || []).some(function (x) { return x.por === me; }) || (p.enviada && p.enviada.por === me);
      if (!mio) return;
      if (_conv && _conv.id === w && _wrap && document.body.contains(_wrap) && _wrap.offsetParent !== null) return; // ya lo está viendo
      avisoVolver(w, ev);
    });
  }
  function avisoVolver(waId, ev) {
    var viejo = document.getElementById('prAviso'); if (viejo) viejo.remove();
    var l = ev.lineas[0];
    var d = document.createElement('div');
    d.id = 'prAviso'; d.className = 'pr-aviso'; d.setAttribute('role', 'status');
    d.innerHTML = '<span>' + ico('check', 16) + '<b>' + esc(primerNombre(nombreConv(waId))) + '</b>: ' + esc(l ? P().nombreCliente(l.nombre) : 'su propuesta') + ' ya está confirmada. El borrador está listo para revisar.</span>'
      + '<button type="button" class="pr-btn pr-btn-tinta" data-pr="ir-chat" data-wa="' + esc(waId) + '">Abrir chat</button>'
      + '<button type="button" class="pr-x" data-pr="cerrar-aviso" aria-label="Cerrar">×</button>';
    document.body.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.remove(); }, 20000);
  }

  // ── Guardar ──────────────────────────────────────────────
  function propActual() { return _conv && window.PropuestasDB ? window.PropuestasDB.de(_conv.id) : null; }
  function guardar(prop, okMsg) {
    if (!_conv) return Promise.resolve();
    var w = _conv.id;
    return window.PropuestasDB.guardar(w, prop).then(function () { if (okMsg) toast(okMsg, 'success'); }, function (e) {
      toast(e && e.code === 'permission-denied' ? 'No se pudo guardar la propuesta (faltan las reglas nuevas de Firestore)' : 'No se pudo guardar la propuesta', 'warn');
    });
  }

  function guardarEn(w, prop, okMsg) {
    return window.PropuestasDB.guardar(w, prop).then(function () { if (okMsg) toast(okMsg, 'success'); }, function (e) {
      toast(e && e.code === 'permission-denied' ? 'No se pudo guardar la propuesta (faltan las reglas nuevas de Firestore)' : 'No se pudo guardar la propuesta', 'warn');
    });
  }

  // ── Pintar ───────────────────────────────────────────────
  function pintar(wrap, conv, mensajes) {
    if (!wrap) return;
    if (!window.Propuesta || !window.PropuestasDB) { wrap.innerHTML = ''; return; }
    var cambio = !_conv || !conv || _conv.id !== conv.id;
    if (cambio && _conv && window.PropuestasDB.dejar) window.PropuestasDB.dejar(_conv.id);
    _wrap = wrap; _conv = conv; _mensajes = mensajes || [];
    if (!conv) { wrap.innerHTML = ''; return; }
    if (cambio) {
      window.PropuestasDB.mirar(conv.id);
      if (window.OfertaUI && !window.OfertaUI.cargado()) window.OfertaUI.cargar().then(repintar);
      if (window.VecinosDB) window.VecinosDB.cargar();
    }
    repintar();
  }
  function repintar() {
    if (!_wrap || !_conv || !document.body.contains(_wrap)) return;
    // No pisar lo que el asesor está escribiendo
    var act = document.activeElement;
    if (act && _wrap.contains(act) && (act.tagName === 'TEXTAREA' || act.tagName === 'INPUT' || act.tagName === 'SELECT')) return;
    var prop = propActual();
    _wrap.innerHTML = prop && prop.lineas && prop.lineas.length && !_buscando[_conv.id] ? htmlPropuesta(prop) : htmlConsulta(prop);
    // Entró al chat y la ve: el aviso de "listo" de ese chat se apaga
    if (prop && prop.estado === 'abierta' && viendoChat(_conv.id)) {
      var ev = evaluar(prop);
      if (ev.estado === 'listo') marcarVisto(_conv.id, ev.firma);
    }
  }

  function chipsPedido(pedido, conCantidad) {
    var M = P().NOMBRE_MEDIO;
    var opt = function (v, t, sel) { return '<option value="' + esc(v) + '"' + (v === sel ? ' selected' : '') + '>' + esc(t) + '</option>'; };
    return '<div class="pr-chips" role="group" aria-label="Lo que pidió">'
      + (pedido.consulta ? '<span class="pr-chip pr-chip-q">' + ico('buscar', 13) + esc(pedido.consulta) + '</span>' : '')
      + (conCantidad ? '<label class="pr-chip"><span class="sr">Cantidad</span><select data-pr-in="cantidad">' + [1, 2, 3, 4, 5, 6, 8, 10].map(function (n) { return opt(String(n), n + (n === 1 ? ' unidad' : ' unidades'), String(pedido.cantidad || 1)); }).join('') + '</select></label>' : '')
      + '<label class="pr-chip"><span class="sr">Pago</span><select data-pr-in="pago">' + opt('', 'Pago sin decir', pedido.pago || '') + Object.keys(M).map(function (k) { return opt(k, 'Pago por ' + M[k], pedido.pago || ''); }).join('') + '</select></label>'
      + '<label class="pr-chip"><span class="sr">Entrega</span><select data-pr-in="entrega">' + opt('', 'Entrega sin decir', pedido.entrega || '') + opt('recoger', 'Recoge en tienda', pedido.entrega || '') + opt('envio', 'Envío', pedido.entrega || '') + '</select></label>'
      + (pedido.entrega === 'recoger' ? '<label class="pr-chip"><span class="sr">Cuándo</span><select data-pr-in="cuando">' + opt('', 'Sin día', pedido.cuando || '') + opt('hoy', 'Hoy', pedido.cuando || '') + opt('manana', 'Mañana', pedido.cuando || '') + '</select></label>' : '')
      + '</div>';
  }

  function filaCandidato(c, cantidad, etiquetaBoton) {
    var of = ofertaDe(c.sku, cantidad);
    var precio = of && of.puedeDarPrecio ? of.precio : 0;
    var tag = of && window.OfertaUI ? window.OfertaUI.etiqueta(of) : '';
    var dif = c.diferencia ? '<span class="pr-dif">Otra variante: ' + esc(c.diferencia) + '</span>' : (c.etiqueta ? '<span class="pr-var">' + esc(c.etiqueta) + '</span>' : '');
    return '<li class="pr-cand' + (c.coincide && !c.accesorio ? ' pr-cand-si' : '') + '">'
      + '<span class="pr-cand-n"><b>' + esc(c.nombre) + '</b>' + dif + (c.asistente ? '<span class="pr-var">Lo sugirió el asistente</span>' : '') + (c.vecino ? '<span class="pr-var">Solo en lista de proveedor</span>' : '') + tag + '</span>'
      + '<span class="pr-cand-p">' + (precio ? esc(pesos(precio)) : '<small>Sin precio respaldado</small>') + '</span>'
      + '<button type="button" class="pr-btn' + (c.coincide && !c.accesorio ? ' pr-btn-tinta' : '') + '" data-pr="elegir" data-sku="' + esc(c.sku) + '" data-nombre="' + esc(c.nombre) + '" data-precio="' + esc(precio || c.precio || 0) + '"' + (c.vecino ? ' data-vecino="1"' : '') + '>' + esc(etiquetaBoton || 'Ofrecer') + '</button></li>';
  }

  function htmlConsulta(prop) {
    var w = _conv.id;
    var l = consultaDe(_conv, _mensajes);
    var pedido = prop && prop.lineas && prop.lineas.length ? Object.assign({}, l.pedido, prop.pedido) : l.pedido;
    var q = _q[w] != null ? _q[w] : '';
    var cands = q.trim() ? buscar(q) : l.candidatos;
    var principales = cands.filter(function (c) { return !c.accesorio; });
    var acc = cands.filter(function (c) { return c.accesorio; });
    var cambiando = !!(prop && prop.lineas && prop.lineas.length);
    var modo = _buscando[w] || null;
    var agregando = cambiando && modo && modo.modo === 'agregar';
    var botonTxt = agregando ? 'Agregar' : 'Ofrecer';
    var cantBase = agregando ? 1 : (modo && Number.isInteger(modo.i) && prop.lineas[modo.i] ? prop.lineas[modo.i].cantidad : pedido.cantidad || 1);
    if (!cands.length && !q && !cambiando && !l.pedido.pago && !l.pedido.entrega) {
      if (_consultaOculta[w]) return '';
      return '<section class="pr-card pr-mini" aria-label="Propuesta">' + ico('buscar', 15) + '<span>¿Le cotizas algo a ' + esc(primerNombre(_conv.nombre)) + '?</span>'
        + '<input class="pr-buscar-in" data-pr-in="buscar" placeholder="Buscar referencia" aria-label="Buscar referencia" autocomplete="off">'
        + '<button type="button" class="pr-x-cab" data-pr="cerrar-consulta" aria-label="Ocultar" title="Ocultar">×</button></section>';
    }
    if (!cambiando && !q) {
      if (_consultaOculta[w]) return '';
      var hayBorrador = !!(_conv.borrador && _conv.borrador.estado === 'pendiente');
      var enAsesorIa = !!(_conv.ia && !_conv.asignado && !_conv.humano);
      if ((hayBorrador || enAsesorIa) && !_consultaAbierta[w]) {
        return '<section class="pr-card pr-mini" aria-label="Consulta de ' + esc(primerNombre(_conv.nombre)) + '">' + ico('buscar', 14)
          + '<span>Lo que pide ' + esc(primerNombre(_conv.nombre)) + (principales.length ? ' · ' + principales.length + (principales.length === 1 ? ' opción' : ' opciones') : '') + '</span>'
          + '<button type="button" class="pr-btn" data-pr="abrir-consulta">Ver</button>'
          + '<button type="button" class="pr-x-cab" data-pr="cerrar-consulta" aria-label="Ocultar" title="Ocultar">×</button></section>';
      }
    }
    return '<section class="pr-card" aria-label="Consulta de ' + esc(primerNombre(_conv.nombre)) + '">'
      + '<header class="pr-cab"><div><span class="pr-eti">' + ico('buscar', 14) + (agregando ? 'Agregar otro producto' : cambiando ? 'Cambiar producto' : 'Lo que pide ' + esc(primerNombre(_conv.nombre))) + '</span></div>'
      + '<span class="pr-solo">' + ico('lock', 13) + 'Solo el equipo</span>'
      + (!cambiando ? '<button type="button" class="pr-x-cab" data-pr="cerrar-consulta" aria-label="Ocultar" title="Ocultar">×</button>' : '') + '</header>'
      + (agregando ? '' : chipsPedido(Object.assign({}, pedido, { cantidad: cantBase }), true))
      + (l.ambiguo && !q ? '<p class="pr-nota">No dijo cuál variante: confirma con el cliente o elige la que coincide.</p>' : '')
      + (principales.length ? '<ul class="pr-cands">' + principales.slice(0, 3).map(function (c) { return filaCandidato(c, cantBase, botonTxt); }).join('') + '</ul>'
        : '<p class="pr-nota">' + (q ? 'Nada en el catálogo ni en las listas con «' + esc(q) + '».' : 'No encontré la referencia en su mensaje. Búscala:') + '</p>')
      + (principales.length > 3 ? '<details class="pr-acc-lista"><summary>Ver ' + (principales.length - 3) + ' más</summary><ul class="pr-cands">' + principales.slice(3, 8).map(function (c) { return filaCandidato(c, cantBase, botonTxt); }).join('') + '</ul></details>' : '')
      + (acc.length ? '<details class="pr-acc-lista"' + (agregando ? ' open' : '') + '><summary>Accesorios (' + acc.length + ')</summary><ul class="pr-cands">' + acc.slice(0, 4).map(function (c) { return filaCandidato(c, cantBase, botonTxt); }).join('') + '</ul></details>' : '')
      + '<div class="pr-buscar"><label>' + ico('buscar', 14) + '<input class="pr-buscar-in" data-pr-in="buscar" value="' + esc(q) + '" placeholder="Buscar otra referencia o en listas de proveedor" aria-label="Buscar otra referencia" autocomplete="off"></label>'
      + (cambiando ? '<button type="button" class="pr-link" data-pr="cancelar-cambio">Volver a la propuesta</button>' : '') + '</div>'
      + '</section>';
  }

  function filaResp(ok, estadoIco, titulo, detalle, acciones) {
    return '<li class="pr-r ' + (ok ? 'pr-r-ok' : (estadoIco === 'x' ? 'pr-r-no' : 'pr-r-falta')) + '">' + ico(estadoIco, 16)
      + '<span class="pr-r-t"><b>' + esc(titulo) + '</b>' + (detalle ? '<small>' + esc(detalle) + '</small>' : '') + '</span>'
      + (acciones ? '<span class="pr-r-acc">' + acciones + '</span>' : '') + '</li>';
  }

  function htmlPropuesta(prop) {
    var w = _conv.id, ev = evaluar(prop), e = P().ESTADOS[ev.estado] || ['', 'gris'];
    var nombre = primerNombre(_conv.nombre);
    var abierta = prop.estado === 'abierta';
    var out = '<section class="pr-card pr-est-' + esc(ev.estado) + '" aria-label="Propuesta para ' + esc(nombre) + '">';
    out += '<header class="pr-cab"><div><span class="pr-eti">Propuesta</span> <span class="pr-estado pr-t-' + esc(e[1]) + '">' + esc(ev.estado === 'esperando' ? 'Esperando ' + quienFalta(ev) : e[0]) + '</span></div>'
      + '<span class="pr-solo">' + ico('lock', 13) + 'Solo el equipo</span>'
      + '<button type="button" class="pr-plegar" data-pr="plegar" aria-expanded="' + (!_plegado[w]) + '" aria-label="Plegar la propuesta">' + ico('plegar', 16) + '</button></header>';

    // Para quien retoma: lo último que recibió y lo que falta, con responsable
    if (prop.enviada) {
      var en = prop.enviada;
      out += '<p class="pr-ultima">Última propuesta enviada ' + esc(cuando(en.at)) + ' por ' + esc(en.porNombre || nombreDeCorreo(en.por)) + ': '
        + esc((en.lineas || []).map(function (x) { return x.cantidad + ' × ' + P().nombreCliente(x.nombre) + (x.precio ? ' a ' + pesos(x.precio) : ' sin precio'); }).join(', '))
        + (en.recogida ? ' · recogida ' + esc(en.recogida) : '') + (en.editado ? ' · texto editado' : '') + '</p>';
    }
    if (ev.abiertos.length) {
      out += '<ul class="pr-pend">' + ev.abiertos.map(function (x) {
        var que = x.tipo === 'recogida' ? 'hora de recogida' : (x.detalle ? (x.detalle.indexOf(' de ') > 0 ? x.detalle + ' unidades' : x.detalle + (x.detalle === '1' ? ' unidad' : ' unidades')) : 'unidades');
        return '<li>' + ico('reloj', 13) + '<span><b>' + esc(x.quien || 'Por asignar') + '</b> confirma ' + esc(que) + ' · pidió ' + esc(x.porNombre || nombreDeCorreo(x.por)) + (x.at ? ' ' + esc(cuando(x.at)) : '') + '</span></li>';
      }).join('') + '</ul>';
    }
    if (_plegado[w]) return out + '</section>';

    out += chipsPedido(prop.pedido, false);

    // El cliente escribió algo nuevo que cambia el pedido
    if (abierta) {
      var sug = sugerenciasNuevas(prop);
      if (sug.lista.length) {
        var txtS = { cantidad: function (v) { return 'pasar a ' + v + ' unidades'; }, pago: function (v) { return 'pago por ' + P().NOMBRE_MEDIO[v]; }, entrega: function (v) { return v === 'recoger' ? 'recoge en tienda' : 'envío'; } };
        out += '<div class="pr-sug" role="status"><span>' + esc(nombre) + ' escribió «' + esc(String(sug.texto).slice(0, 80)) + '»</span>'
          + sug.lista.map(function (s) { return '<button type="button" class="pr-btn" data-pr="aplicar" data-tipo="' + esc(s.tipo) + '" data-valor="' + esc(s.valor) + '">' + esc(txtS[s.tipo](s.valor)) + '</button>'; }).join('')
          + '<button type="button" class="pr-link" data-pr="ignorar" data-ids="' + esc(sug.ids.join(',')) + '">Ignorar</button></div>';
      }
    }

    // Las líneas (una o varias: consola + control), cada una con su respaldo
    var varias = ev.lineas.length > 1;
    out += '<div class="pr-items' + (varias ? ' pr-items-varias' : '') + '">' + ev.lineas.map(function (l, i) { return htmlLinea(prop, ev, l, prop.lineas[i] || {}, i, abierta); }).join('') + '</div>';
    if (abierta && prop.lineas.length < P().MAX_LINEAS) out += '<button type="button" class="pr-link pr-agregar" data-pr="agregar">+ Agregar otro producto</button>';
    if (varias) {
      out += '<div class="pr-total"><span>Total' + (prop.pedido.pago ? ' por ' + esc(P().NOMBRE_MEDIO[prop.pedido.pago]) : '') + '</span>'
        + (ev.totalCompleto ? '<b>' + esc(pesos(ev.total)) + '</b><small>COP</small>' : '<b class="pr-sin">Incompleto</b><small>faltan precios</small>') + '</div>';
    }

    if (prop.pedido.entrega === 'recoger') {
      var todoOk = ev.lineas.every(function (x) { return x.r.unidades.ok || x.r.unidades.noHay; });
      var rc = prop.recogida, accR = '';
      if (abierta) {
        if (_recForm[w]) accR = '<label class="pr-in">Hora <input data-pr-in="rec-hora" value="' + esc(rc ? rc.hora : '') + '" placeholder="4:00 p. m." aria-label="Hora de recogida"></label>'
          + '<label class="pr-in">Sede <input data-pr-in="rec-sede" value="' + esc(rc ? rc.sede : '') + '" placeholder="Centro" aria-label="Sede"></label>'
          + '<button type="button" class="pr-btn pr-btn-tinta" data-pr="rec-ok">Confirmar</button><button type="button" class="pr-link" data-pr="rec-x">Cancelar</button>';
        else accR = '<button type="button" class="pr-btn" data-pr="rec-form">' + (rc ? 'Cambiar' : 'Confirmar recogida') + '</button>'
          + (!rc && !ev.abiertos.some(function (x) { return x.tipo === 'recogida'; }) ? '<button type="button" class="pr-link" data-pr="rec-pedir">Pedir a la sede</button>' : '');
      }
      var cuandoR = prop.pedido.cuando === 'hoy' ? 'Hoy ' : (prop.pedido.cuando === 'manana' ? 'Mañana ' : '');
      out += '<ul class="pr-resp">' + filaResp(!!rc, rc ? 'check' : 'reloj', rc ? 'Recogida: ' + cuandoR + rc.hora + (rc.sede ? ' · Sede ' + rc.sede : '') : 'La recogida ' + (cuandoR ? 'de ' + cuandoR.trim().toLowerCase() + ' ' : '') + 'sigue pendiente',
        rc ? 'Confirmó ' + (rc.porNombre || nombreDeCorreo(rc.por)) + (rc.at ? ' ' + cuando(rc.at) : '') + (todoOk ? '' : ' · se promete cuando haya unidades') : '', accR) + '</ul>';
    }

    // Vista previa tal como llega a WhatsApp
    if (abierta) {
      var texto = P().mensaje(prop, ev, _conv.nombre);
      var avisos = prop.textoEditado ? P().avisosTexto(prop.textoEditado, prop, ev) : [];
      out += '<div class="pr-prev"><div class="pr-prev-cab"><b>Vista previa para ' + esc(nombre) + '</b>'
        + (_editando[w] ? '' : '<button type="button" class="pr-link" data-pr="editar">' + ico('lapiz', 13) + 'Editar mensaje</button>')
        + (prop.textoEditado && !_editando[w] ? '<button type="button" class="pr-link" data-pr="auto">Volver al texto automático</button>' : '') + '</div>'
        + (_editando[w] ? '<textarea class="pr-texto" data-pr-in="texto" rows="4" aria-label="Mensaje para el cliente">' + esc(texto) + '</textarea><div class="pr-fila"><button type="button" class="pr-btn pr-btn-tinta" data-pr="editar-ok">Listo</button><button type="button" class="pr-link" data-pr="editar-x">Cancelar</button></div>'
          : '<div class="pr-burbuja">' + esc(texto) + '</div>')
        + (avisos.length ? '<ul class="pr-avisos">' + avisos.map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('') + '</ul>' : '')
        + (!ev.completo && !prop.textoEditado ? '<p class="pr-nota">Sale con lo que ya sabes; lo que falta va como «te confirmo en un rato».</p>' : '')
        + '</div>';
      var asist = _conv.borrador && _conv.borrador.estado === 'pendiente' && _conv.borrador.texto ? _conv.borrador : null;
      if (asist && !prop.textoEditado) out += '<details class="pr-asist"><summary>El asistente había escrito un borrador</summary><p>' + esc(asist.texto) + '</p><button type="button" class="pr-link" data-pr="usar-asist">Usar ese texto</button></details>';
      out += '<footer class="pr-pie"><button type="button" class="pr-link" data-pr="perdida">No compró</button>'
        + (prop.enviada ? '<button type="button" class="pr-btn" data-pr="acepto">Aceptó</button>' : '')
        + '<button type="button" class="pr-btn pr-btn-tinta pr-enviar" data-pr="enviar"' + (_enviando ? ' disabled aria-busy="true"' : '') + '>' + (ev.estado === 'enviada' || ev.estado === 'esperando' ? 'Enviar de nuevo' : 'Aprobar y enviar') + ico('enviar', 15) + '</button></footer>';
    } else if (prop.estado === 'aceptada') {
      var acordadas = ev.lineas.filter(function (x) { return !x.r.unidades.noHay; });
      out += '<div class="pr-acordado"><b>Acordado:</b> ' + esc(acordadas.map(function (x) { return x.cantidad + ' × ' + P().nombreCliente(x.nombre) + (x.precio ? ' a ' + pesos(x.precio) : ' sin precio'); }).join(', '))
        + (acordadas.length > 1 && ev.totalCompleto ? ' · total ' + esc(pesos(ev.total)) : '')
        + (prop.pedido.pago ? ' · pago por ' + esc(P().NOMBRE_MEDIO[prop.pedido.pago]) : '') + (P().entregaTexto(prop) ? ' · ' + esc(P().entregaTexto(prop).toLowerCase()) : '') + '</div>'
        + htmlCierre(prop, w);
    } else {
      out += '<footer class="pr-pie"><span class="pr-nota">Marcada como «no compró».</span><button type="button" class="pr-link" data-pr="reabrir">Volver a abrir</button></footer>';
    }
    return out + '</section>';
  }

  function htmlLinea(prop, ev, l, linea, i, abierta) {
    var w = _conv.id, r = l.r, varias = ev.lineas.length > 1;
    var sku = ' data-sku="' + esc(l.sku) + '"';
    var out = '<div class="pr-item">';
    out += '<div class="pr-linea">'
      + '<div class="pr-linea-n"><b>' + esc(P().nombreCliente(l.nombre)) + '</b>'
      + '<span class="pr-cant">' + (abierta ? '<button type="button" class="pr-paso" data-pr="menos"' + sku + ' aria-label="Una unidad menos"' + (l.cantidad <= 1 ? ' disabled' : '') + '>−</button>' : '') + '<span>' + l.cantidad + (l.cantidad === 1 ? ' unidad' : ' unidades') + '</span>' + (abierta ? '<button type="button" class="pr-paso" data-pr="mas"' + sku + ' aria-label="Una unidad más">+</button>' : '') + '</span>'
      + (abierta ? '<span class="pr-linea-acc"><button type="button" class="pr-link" data-pr="cambiar" data-i="' + i + '">' + ico('lapiz', 13) + 'Cambiar producto</button>'
        + (varias ? '<button type="button" class="pr-link" data-pr="quitar"' + sku + '>Quitar</button>' : '') + '</span>' : '') + '</div>'
      + '<div class="pr-precio"><small>' + esc(prop.pedido.pago ? 'Precio por ' + P().NOMBRE_MEDIO[prop.pedido.pago] : 'Precio') + '</small>'
      + (r.precio.ok ? '<b>' + esc(pesos(r.precio.valor)) + '</b><small>COP' + (l.cantidad > 1 ? ' c/u · total ' + esc(pesos(r.precio.valor * l.cantidad)) : '') + ' · válido hoy</small>'
        : '<b class="pr-sin">Sin precio</b><small>' + esc(r.precio.motivo === 'falta_tarifa' ? 'No hay tarifa para ' + P().NOMBRE_MEDIO[prop.pedido.pago] : 'Sin respaldo') + '</small>')
      + '</div></div>';

    out += '<ul class="pr-resp">';
    var formAbierto = _precioForm[w] === l.sku;
    var accPrecio = abierta ? (formAbierto
      ? '<label class="pr-in">$ <input inputmode="numeric" data-pr-in="precio-manual" value="' + esc(linea.precioManual || r.precio.referencia || '') + '" aria-label="Precio a mano"></label><button type="button" class="pr-btn pr-btn-tinta" data-pr="precio-ok"' + sku + '>Usar</button><button type="button" class="pr-link" data-pr="precio-x">Cancelar</button>'
      : (!r.precio.ok || r.precio.manual ? '<button type="button" class="pr-link" data-pr="precio-form"' + sku + '>' + (r.precio.manual ? 'Cambiar' : 'Poner precio a mano') + '</button>' + (r.precio.manual ? ' <button type="button" class="pr-link" data-pr="precio-quitar"' + sku + '>Quitar</button>' : '') : '')) : '';
    out += filaResp(r.precio.ok, r.precio.ok ? 'check' : 'reloj', r.precio.ok ? 'Precio respaldado' : (r.precio.motivo === 'falta_tarifa' ? 'Falta la tarifa de ' + P().NOMBRE_MEDIO[prop.pedido.pago] : 'Falta el precio'),
      r.precio.fuente + (r.precio.motivo === 'falta_tarifa' && r.precio.referencia ? ' · por transferencia sería ' + pesos(r.precio.referencia) : ''), accPrecio);

    var u = r.unidades, accU = '';
    if (abierta && !u.ok && !u.noHay) {
      var of = r.oferta;
      if (window.VecinosUI && of) accU += window.VecinosUI.accionesLinea(l.sku, l.nombre, of, l.cantidad, { waId: w, siempre: true });
      if (window.Existencias && window.Existencias.contar && !/^V-/.test(l.sku)) accU += '<button type="button" class="pr-btn" data-pr="lo-tengo"' + sku + ' title="Hay en la tienda: queda contado en el inventario">Lo tengo (' + l.cantidad + ')</button>';
      if (!ev.abiertos.some(function (x) { return x.tipo === 'unidades' && x.sku === l.sku; })) accU += '<button type="button" class="pr-link" data-pr="pedir-bodega"' + sku + '>Pedir a bodega</button>';
    }
    out += filaResp(u.ok, u.ok ? 'check' : (u.noHay ? 'x' : 'reloj'),
      u.ok ? (l.cantidad === 1 ? '1 unidad confirmada' : l.cantidad + ' unidades confirmadas') : (u.noHay ? 'No hay' : (u.hay ? u.hay + ' de ' + l.cantidad + ' confirmadas' : 'Falta confirmar existencias')),
      u.ok ? (u.fuente === 'bodega' ? 'En bodega' : 'Confirmó ' + nombreDeCorreo(u.por)) : (u.noHay ? 'Lo marcó ' + nombreDeCorreo(u.por) + ' hoy.' + (varias ? ' Quítalo u ofrece otra variante.' : ' Ofrece otra variante.') : ''), accU);
    return out + '</ul></div>';
  }

  // Aceptó: apartar y vender con un toque; si ya quedó apartada o vendida, se dice quién
  function htmlCierre(prop, w) {
    var c = prop.cierre, me = yo().email;
    var quien = c ? (c.por === me ? 'ti' : (c.porNombre || nombreDeCorreo(c.por))) : '';
    if (c && c.estado === 'vendida') {
      return '<p class="pr-cierre pr-cierre-ok">' + ico('check', 15) + '<span><b>Vendida' + (c.numero ? ' · ' + esc(c.numero) : '') + '</b> por ' + esc(quien) + (c.at ? ' ' + esc(cuando(c.at)) : '') + '</span></p>'
        + '<footer class="pr-pie"><button type="button" class="pr-btn" data-pr="ver-venta">' + ico('caja', 15) + 'Ver la venta</button></footer>';
    }
    if (c && c.estado === 'apartada') {
      var propia = c.por === me;
      var aqui = propia && window.TiendaVender && window.TiendaVender.ventaDelChat && window.TiendaVender.ventaDelChat(w);
      return '<p class="pr-cierre">' + ico('lock', 15) + '<span><b>Apartada</b> por ' + esc(quien) + (c.at ? ' ' + esc(cuando(c.at)) : '') + (propia ? ' · falta registrar la venta en Vender.' : ' · la venta la está cerrando ' + esc(quien) + '; coordina antes de venderla otra vez.') + '</span></p>'
        + '<footer class="pr-pie"><button type="button" class="pr-link" data-pr="reabrir">Volver a abrir</button>'
        + (aqui ? '<button type="button" class="pr-btn pr-btn-tinta" data-pr="seguir-vender">' + ico('caja', 15) + 'Seguir en Vender</button>'
          : '<button type="button" class="pr-btn' + (propia ? ' pr-btn-tinta' : '') + '" data-pr="cerrar-venta"' + (_cerrando ? ' disabled aria-busy="true"' : '') + '>' + ico('caja', 15) + (propia ? 'Abrir la venta otra vez' : 'Crear la venta igual') + '</button>') + '</footer>';
    }
    return '<footer class="pr-pie"><button type="button" class="pr-link" data-pr="reabrir">Volver a abrir</button>'
      + '<button type="button" class="pr-btn pr-btn-tinta" data-pr="cerrar-venta"' + (_cerrando ? ' disabled aria-busy="true"' : '') + '>' + ico('caja', 15) + 'Apartar y crear la venta</button></footer>';
  }

  // Mensajes del cliente después del último guardado de la propuesta
  function sugerenciasNuevas(prop) {
    var desde = Math.max(ms(prop.t), prop.enviada ? ms(prop.enviada.at) : 0);
    var nuevos = entrantes(_mensajes).filter(function (m) { return ms(m.at) > desde && !_ignoradas[m.id]; });
    if (!nuevos.length) return { lista: [], ids: [], texto: '' };
    var texto = nuevos.map(function (m) { return m.texto; }).join(' ');
    var l = P().leerConsulta(texto, null, null);
    return { lista: P().sugerencias(prop, l.pedido), ids: nuevos.map(function (m) { return m.id; }), texto: nuevos[nuevos.length - 1].texto };
  }

  // ── Acciones ─────────────────────────────────────────────
  function cambiarPedido(campo, valor) {
    var prop = propActual(), w = _conv.id;
    if (prop && prop.lineas && prop.lineas.length && !_buscando[w]) {
      if (campo === 'pago') prop = P().cambiarPago(prop, valor);
      else if (campo === 'cantidad') prop = P().cambiarCantidad(prop, valor);
      else { prop.pedido[campo] = valor; prop.textoEditado = ''; if (campo === 'entrega' && valor !== 'recoger') prop.pedido.cuando = ''; }
      guardar(prop);
    } else {
      _pedidoLocal[w] = Object.assign({}, _pedidoLocal[w], (function () { var o = {}; o[campo] = campo === 'cantidad' ? Number(valor) : valor; return o; })());
      if (prop && prop.lineas && prop.lineas.length) { // cambiando producto: también la propuesta
        var mb = _buscando[w], skuMb = mb && Number.isInteger(mb.i) && prop.lineas[mb.i] && prop.lineas.length > 1 ? prop.lineas[mb.i].sku : undefined;
        if (campo === 'cantidad') prop = P().cambiarCantidad(prop, valor, skuMb); else if (campo === 'pago') prop = P().cambiarPago(prop, valor); else prop.pedido[campo] = valor;
        guardar(prop);
      }
      repintar();
    }
  }
  function elegir(b) {
    var w = _conv.id, prop = propActual();
    var l = consultaDe(_conv, _mensajes);
    var base = prop || P().nueva(Object.assign({}, l.pedido, { cantidad: l.pedido.cantidad || 1 }));
    if (_pedidoLocal[w]) base.pedido = Object.assign({}, base.pedido, _pedidoLocal[w]);
    var vec = b.getAttribute('data-vecino') === '1';
    var s = vec ? sueltoVecino(b.getAttribute('data-sku')) : null;
    var prod = { sku: b.getAttribute('data-sku'), nombre: b.getAttribute('data-nombre'), precio: Number(b.getAttribute('data-precio')) || 0, vecino: vec, proveedorId: s ? s.proveedorId : '' };
    var modo = _buscando[w], tiene = !!(prop && prop.lineas && prop.lineas.length), nuevo;
    if (tiene && modo && modo.modo === 'agregar') {
      if (prop.lineas.length >= P().MAX_LINEAS && !prop.lineas.some(function (x) { return x.sku === prod.sku; })) { toast('Una propuesta lleva hasta ' + P().MAX_LINEAS + ' productos', 'warn'); return; }
      nuevo = P().agregarLinea(base, prod, 1);
    } else if (tiene && modo && Number.isInteger(modo.i)) nuevo = P().ponerLinea(base, prod, null, modo.i);
    else nuevo = P().ponerLinea(base, prod, base.pedido.cantidad);
    nuevo.estado = 'abierta';
    nuevo.cierre = null;
    delete _buscando[w]; delete _q[w]; delete _pedidoLocal[w];
    guardar(nuevo);
  }
  function enviar() {
    if (_enviando || !_conv) return;
    var prop = propActual(); if (!prop) return;
    var ev = evaluar(prop), w = _conv.id, c = _conv;
    var texto = P().mensaje(prop, ev, c.nombre).trim();
    if (!texto) { toast('El mensaje está vacío', 'warn'); return; }
    var avisos = prop.textoEditado ? P().avisosTexto(prop.textoEditado, prop, ev) : [];
    if (avisos.length && !window.confirm(avisos.join('\n') + '\n\n¿Enviar igual?')) return;
    _enviando = true; repintar();
    var api = window.WaApi && window.WaApi.activa && window.WaApi.activa();
    var envio = api ? window.WaApi.enviarTexto(w, texto, c.nombre || '') : Promise.resolve((window.open('https://wa.me/' + encodeURIComponent(w) + '?text=' + encodeURIComponent(texto), '_blank', 'noopener'), { ok: true }));
    envio.then(function (r) {
      if (r && r.ok === false) throw new Error(r.error || 'No se pudo enviar');
      if (!api && window.FichaCliente && window.FichaCliente.registrarEnviado) window.FichaCliente.registrarEnviado(w, texto);
      if (window.WaInbox && window.WaInbox.marcarRespondido) window.WaInbox.marcarRespondido(w);
      if (c.borrador && c.borrador.estado === 'pendiente' && window.WaInbox && window.WaInbox.resolverBorrador) window.WaInbox.resolverBorrador(c, prop.textoEditado ? 'corregido' : 'aprobado', texto);
      var yoA = yo();
      var nuevo = P().marcarEnviada(prop, ev, { at: Date.now(), por: yoA.email, porNombre: yoA.nombre, wamid: r && r.wamid ? r.wamid : '' });
      delete _editando[w];
      return guardar(nuevo, api ? 'Enviado a ' + primerNombre(c.nombre) : 'Se abrió WhatsApp con el mensaje: dale Enviar');
    }).catch(function (e) { toast((e && e.message) || 'No se pudo enviar', 'warn'); })
      .then(function () { _enviando = false; repintar(); });
  }
  // Aceptó: Vender con todo lo acordado y las unidades apartadas en la nube
  function cerrarVenta() {
    if (_cerrando || !_conv) return;
    if (!window.TiendaVender || !window.TiendaVender.prellenar) { toast('Vender no está disponible en este plan', 'warn'); return; }
    var w = _conv.id, conv = _conv, prop = propActual(); if (!prop) return;
    if (prop.cierre && prop.cierre.estado === 'vendida') { toast('Esta propuesta ya quedó vendida', 'info'); return; }
    var me = yo();
    if (prop.cierre && prop.cierre.estado === 'apartada' && prop.cierre.por !== me.email
      && !window.confirm('La apartó ' + (prop.cierre.porNombre || nombreDeCorreo(prop.cierre.por)) + '. ¿Crear la venta igual? Puede quedar vendida dos veces.')) return;
    var ev = evaluar(prop), items = P().paraVender(prop, ev);
    if (!items.length) { toast('Falta el precio acordado para pasar a Vender', 'warn'); return; }
    var medio = '';
    if (prop.pedido.pago && window.Empresa && window.Empresa.mediosPago) {
      var buscado = P().NOMBRE_MEDIO[prop.pedido.pago].toLowerCase();
      medio = window.Empresa.mediosPago().filter(function (m) { return String(m).toLowerCase().indexOf(buscado) >= 0; })[0] || '';
    }
    // Datos del cliente: lo de la ficha y lo que escribió en el chat
    var dc = window.FichaCliente && window.FichaCliente.datosCliente ? window.FichaCliente.datosCliente(w) : null;
    var cliente = Object.assign({ nombre: '', telefono: '' }, dc ? dc.cliente : {});
    if (!cliente.nombre) cliente.nombre = conv.nombre || '';
    if (!cliente.telefono) cliente.telefono = telLocal(w);
    var previo = prop.cierre && prop.cierre.estado === 'apartada' && prop.cierre.por === me.email ? prop.cierre.ventaId : '';
    _cerrando = true; repintar();
    window.TiendaVender.prellenar({
      cliente: cliente, detectados: dc ? dc.detectados : {},
      items: items.map(function (it) { var p = producto(it.sku) || {}; return { sku: it.sku, name: p.name || it.nombre, price: it.precio / 1000, _cat: p._cat || null, qty: it.cantidad }; }),
      referencia: 'Chat ' + primerNombre(conv.nombre), medio: medio, entrega: P().entregaTexto(prop),
      chat: w, chatNombre: conv.nombre || ''
    }).then(function (ok) {
      if (!ok) return null;
      // Lo que esta misma persona había apartado antes con otra venta se libera
      if (previo && window.TiendaNube && window.TiendaNube.liberar) window.TiendaNube.liberar({ id: previo, items: items.map(function (it) { return { sku: it.sku, cantidad: it.cantidad }; }) });
      return window.TiendaVender.apartarActual ? window.TiendaVender.apartarActual(w) : { ok: true, sinNube: true };
    }).then(function (r) {
      if (!r) return;
      if (!r.ok) { toast(r.mensaje || 'No alcanzan las unidades para apartar: revisa en Vender', 'warn'); return; }
      if (r.apartado) {
        var fresca = window.PropuestasDB.de(w) || prop;
        return guardarEn(w, P().ponerCierre(fresca, { estado: 'apartada', ventaId: r.ventaId, por: me.email, porNombre: me.nombre, at: Date.now() }), 'Apartada: revisa y registra la venta');
      }
      toast('Venta lista con lo acordado' + (r.sinNube ? ' (sin apartar: no hay conexión con la nube)' : '') + ': revisa y registra', 'success');
    }).catch(function (e) { toast((e && e.message) || 'No se pudo preparar la venta', 'warn'); })
      .then(function () { _cerrando = false; repintar(); });
  }
  // La venta del chat quedó registrada en Vender: la propuesta pasa a vendida
  document.addEventListener('sl:venta', function (e) {
    var d = e.detail || {}, chat = d.chat, venta = d.venta;
    if (!chat || !chat.id || !venta || !window.PropuestasDB || !window.Propuesta) return;
    var w = String(chat.id);
    var prop = window.PropuestasDB.de(w);
    var poner = function (p) {
      if (!p || !p.lineas || !p.lineas.length) return;
      if (p.cierre && p.cierre.estado === 'vendida' && p.cierre.ventaId === venta.id) return;
      var me = yo();
      guardarEn(w, P().ponerCierre(p, { estado: 'vendida', ventaId: venta.id, numero: venta.numero || '', por: me.email, porNombre: me.nombre, at: Date.now() }));
    };
    if (prop) poner(prop);
    else if (window.PropuestasDB.obtener) window.PropuestasDB.obtener(w).then(poner, function () {});
  });
  function verVenta() {
    var prop = propActual(), c = prop && prop.cierre;
    if (!c || !c.ventaId) return;
    if (!window.TiendaApp || !window.TiendaApp.listo || !window.TiendaVender) { toast('Vender no está disponible en este plan', 'warn'); return; }
    window.TiendaApp.listo.then(function (db) { return db.venta(c.ventaId); }).then(function (v) {
      if (v) window.TiendaVender.verVenta(v);
      else toast('La venta ' + (c.numero || '') + ' se registró en otra caja: búscala en Vender cuando se sincronice', 'info');
    }, function () { toast('No se pudo abrir la venta', 'warn'); });
  }

  function valor(sel) { var el = _wrap && _wrap.querySelector(sel); return el ? el.value : ''; }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-pr]');
    if (!b || b.disabled) return;
    var a = b.getAttribute('data-pr');
    if (a === 'ir-chat') {
      var wa = b.getAttribute('data-wa'); var av = document.getElementById('prAviso'); if (av) av.remove();
      // Abrir el chat cuenta como verlo (el aviso fijo se apaga)
      var pv = window.PropuestasDB && window.PropuestasDB.de(wa);
      if (pv) { var evv = evaluar(pv); if (evv.estado === 'listo') marcarVisto(wa, evv.firma); }
      if (window.WaInbox) window.WaInbox.abrir(wa);
      return;
    }
    if (a === 'cerrar-aviso') { var av2 = document.getElementById('prAviso'); if (av2) av2.remove(); return; }
    if (a === 'vistos-todos') { nuevosListos().forEach(function (x) { marcarVisto(x.waId, x.firma); }); return; }
    if (a === 'bod-conf' || a === 'bod-nohay' || a === 'bod-rec') { accionBodega(b, a); return; }
    if (!_conv || !_wrap || !_wrap.contains(b)) return;
    var w = _conv.id, prop = propActual();
    if (a === 'elegir') elegir(b);
    else if (a === 'cambiar') { _buscando[w] = { modo: 'cambiar', i: Number(b.getAttribute('data-i')) || 0 }; repintar(); }
    else if (a === 'agregar') { _buscando[w] = { modo: 'agregar' }; delete _q[w]; repintar(); var bi = _wrap.querySelector('[data-pr-in="buscar"]'); if (bi) bi.focus(); }
    else if (a === 'cancelar-cambio') { delete _buscando[w]; delete _q[w]; repintar(); }
    else if (a === 'plegar') { _plegado[w] = !_plegado[w]; repintar(); }
    else if (a === 'cerrar-consulta') { _consultaOculta[w] = true; delete _consultaAbierta[w]; repintar(); }
    else if (a === 'abrir-consulta') { _consultaAbierta[w] = true; delete _consultaOculta[w]; repintar(); }
    else if (!prop) return;
    else if (a === 'mas' || a === 'menos') {
      var skuC = b.getAttribute('data-sku'), lc = prop.lineas.filter(function (x) { return x.sku === skuC; })[0] || prop.lineas[0];
      if (lc) guardar(P().cambiarCantidad(prop, lc.cantidad + (a === 'mas' ? 1 : -1), prop.lineas.length > 1 ? lc.sku : undefined));
    }
    else if (a === 'quitar') guardar(P().quitarLinea(prop, b.getAttribute('data-sku')));
    else if (a === 'aplicar') {
      var t = b.getAttribute('data-tipo'), v = b.getAttribute('data-valor');
      if (t === 'cantidad') guardar(P().cambiarCantidad(prop, Number(v)));
      else if (t === 'pago') guardar(P().cambiarPago(prop, v));
      else { prop.pedido.entrega = v; prop.textoEditado = ''; guardar(prop); }
    }
    else if (a === 'ignorar') { String(b.getAttribute('data-ids') || '').split(',').forEach(function (id) { if (id) _ignoradas[id] = true; }); repintar(); }
    else if (a === 'lo-tengo') {
      var l = prop.lineas.filter(function (x) { return x.sku === b.getAttribute('data-sku'); })[0] || prop.lineas[0];
      if (window.OfertaUI && window.OfertaUI.loTengo) window.OfertaUI.loTengo(l.sku, l.cantidad).then(function () { toast('Anotado en el inventario: ' + l.cantidad + ' en bodega', 'success'); repintar(); }, function (e) { toast((e && e.message) || 'No se pudo anotar', 'warn'); });
    }
    else if (a === 'pedir-bodega') { var y = yo(); guardar(P().pedirConfirmacion(prop, { tipo: 'unidades', sku: b.getAttribute('data-sku') || prop.lineas[0].sku, quien: 'Bodega', por: y.email, porNombre: y.nombre, at: Date.now() }), 'Quedó pendiente para bodega'); }
    else if (a === 'rec-form') { _recForm[w] = true; repintar(); var h = _wrap.querySelector('[data-pr-in="rec-hora"]'); if (h) h.focus(); }
    else if (a === 'rec-x') { delete _recForm[w]; repintar(); }
    else if (a === 'rec-ok') {
      var hora1 = valor('[data-pr-in="rec-hora"]').trim(), sede = valor('[data-pr-in="rec-sede"]').trim();
      if (!hora1) { toast('Escribe la hora en que puede recoger', 'warn'); return; }
      var y2 = yo(); delete _recForm[w];
      if (document.activeElement) document.activeElement.blur();
      guardar(P().ponerRecogida(prop, { hora: hora1, sede: sede }, { email: y2.email, nombre: y2.nombre, at: Date.now() }));
    }
    else if (a === 'rec-pedir') { var y3 = yo(); guardar(P().pedirConfirmacion(prop, { tipo: 'recogida', quien: 'Sede', por: y3.email, porNombre: y3.nombre, at: Date.now() }), 'Quedó pendiente la hora de recogida'); }
    else if (a === 'precio-form') { _precioForm[w] = b.getAttribute('data-sku') || prop.lineas[0].sku; repintar(); var pi = _wrap.querySelector('[data-pr-in="precio-manual"]'); if (pi) pi.focus(); }
    else if (a === 'precio-x') { delete _precioForm[w]; repintar(); }
    else if (a === 'precio-quitar') guardar(P().precioManual(prop, b.getAttribute('data-sku') || prop.lineas[0].sku, 0));
    else if (a === 'precio-ok') {
      var n = Math.round(Number(String(valor('[data-pr-in="precio-manual"]')).replace(/\D/g, '')));
      if (!(n >= 1000)) { toast('Escribe el precio en pesos', 'warn'); return; }
      var skuP = b.getAttribute('data-sku') || _precioForm[w] || prop.lineas[0].sku;
      delete _precioForm[w]; if (document.activeElement) document.activeElement.blur();
      guardar(P().precioManual(prop, skuP, n));
    }
    else if (a === 'editar') { _editando[w] = true; repintar(); var ta = _wrap.querySelector('[data-pr-in="texto"]'); if (ta) ta.focus(); }
    else if (a === 'editar-x') { delete _editando[w]; if (document.activeElement) document.activeElement.blur(); repintar(); }
    else if (a === 'editar-ok') {
      var txt = valor('[data-pr-in="texto"]').trim(); delete _editando[w];
      if (document.activeElement) document.activeElement.blur();
      var gen = P().mensaje(Object.assign({}, prop, { textoEditado: '' }), evaluar(prop), _conv.nombre);
      prop.textoEditado = txt && txt !== gen ? txt.slice(0, 1500) : '';
      guardar(prop);
    }
    else if (a === 'auto') { prop.textoEditado = ''; guardar(prop); }
    else if (a === 'usar-asist') { prop.textoEditado = String(_conv.borrador.texto || '').slice(0, 1500); guardar(prop); }
    else if (a === 'enviar') enviar();
    else if (a === 'acepto') { prop.estado = 'aceptada'; prop.cierre = null; guardar(prop, 'Anotado: ' + primerNombre(_conv.nombre) + ' aceptó'); }
    else if (a === 'perdida') { if (window.confirm('¿Marcar que no compró? La propuesta queda guardada.')) { prop.estado = 'perdida'; guardar(prop); } }
    else if (a === 'reabrir') {
      if (prop.cierre && prop.cierre.estado === 'vendida') { toast('Ya quedó vendida: para devolverla, anula la venta en Vender', 'info'); return; }
      var c0 = prop.cierre;
      if (c0 && c0.estado === 'apartada' && !window.confirm('Se suelta lo apartado y la propuesta vuelve a quedar abierta. ¿Seguir?')) return;
      if (c0 && c0.estado === 'apartada' && c0.ventaId && window.TiendaNube && window.TiendaNube.liberar) {
        var evR = evaluar(prop);
        window.TiendaNube.liberar({ id: c0.ventaId, items: P().paraVender(prop, evR).map(function (it) { return { sku: it.sku, cantidad: it.cantidad }; }) });
      }
      prop.estado = 'abierta'; prop.cierre = null; guardar(prop);
    }
    else if (a === 'cerrar-venta' || a === 'vender') cerrarVenta();
    else if (a === 'seguir-vender') { if (window.TiendaVender && window.TiendaVender.ir) window.TiendaVender.ir(); }
    else if (a === 'ver-venta') verVenta();
  });
  document.addEventListener('change', function (ev) {
    var t = ev.target; if (!t || !t.getAttribute || !_wrap || !_wrap.contains(t)) return;
    var k = t.getAttribute('data-pr-in');
    if (k === 'cantidad' || k === 'pago' || k === 'entrega' || k === 'cuando') { t.blur(); cambiarPedido(k, k === 'cantidad' ? Number(t.value) : t.value); }
  });
  var _tBuscar = null;
  document.addEventListener('input', function (ev) {
    var t = ev.target; if (!t || !t.getAttribute || !_wrap || !_wrap.contains(t) || t.getAttribute('data-pr-in') !== 'buscar') return;
    var w = _conv.id; _q[w] = t.value;
    clearTimeout(_tBuscar);
    _tBuscar = setTimeout(function () {
      var pos = t.selectionStart;
      t.blur(); repintar();
      var n = _wrap.querySelector('[data-pr-in="buscar"]');
      if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} }
    }, 250);
  });
  document.addEventListener('focusout', function (ev) {
    // Al salir de un campo, lo que llegó mientras tanto se pinta
    if (_wrap && _wrap.contains(ev.target)) setTimeout(function () { if (!_wrap.contains(document.activeElement)) repintar(); }, 150);
  });

  // Preguntó al proveedor desde esta propuesta: queda el pendiente con su nombre
  document.addEventListener('sl:vc-pregunta', function (e) {
    var d = e.detail || {};
    if (!_conv || d.waId !== _conv.id) return;
    var prop = propActual(); if (!prop) return;
    var y = yo();
    guardar(P().pedirConfirmacion(prop, { tipo: 'unidades', sku: d.sku, proveedorId: d.proveedorId, quien: d.proveedor || 'Proveedor', por: y.email, porNombre: y.nombre, at: Date.now() }));
  });
  ['sl:propuestas', 'sl:vecinos', 'sl:existencias'].forEach(function (n) {
    document.addEventListener(n, function () { repintar(); revisarAvisos(); pintarBodega(); asegurarDatos(); pintarListos(); });
  });
  // Volvió a la pestaña o al chat: lo que esté viendo cuenta como visto
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { repintar(); pintarListos(); } });
  document.addEventListener('sl:rol', function () { setTimeout(pintarListos, 0); });

  // ── Bodega: lo que piden todos los chats ─────────────────
  function porConfirmar() {
    if (!window.PropuestasDB || !window.Propuesta) return [];
    var t = window.PropuestasDB.todas(), out = [];
    Object.keys(t).forEach(function (w) {
      if (t[w].estado !== 'abierta') return;
      var ev = evaluar(t[w]);
      ev.abiertos.forEach(function (x) {
        var l = ev.lineas.filter(function (y) { return y.sku === x.sku; })[0] || ev.lineas[0];
        out.push({ waId: w, cliente: primerNombre(nombreConv(w)), tipo: x.tipo, sku: l ? l.sku : '', producto: l ? l.nombre : '', cantidad: l ? l.cantidad : 1, hay: l ? l.r.unidades.hay : 0, quien: x.quien, porNombre: x.porNombre || nombreDeCorreo(x.por), at: x.at });
      });
    });
    return out.sort(function (a, b) { return ms(a.at) - ms(b.at); });
  }
  function porConfirmarHtml() {
    var lista = porConfirmar();
    if (!lista.length) return '';
    return '<section class="pr-bodega" id="prBodega" aria-label="Por confirmar"><h3>Por confirmar <span>' + lista.length + '</span></h3><p class="pr-nota">Lo que los asesores prometieron averiguar. Al confirmar, el asesor recibe el aviso y vuelve al chat con el borrador listo.</p><ul>'
      + lista.map(function (x) {
        var a = ' data-wa="' + esc(x.waId) + '" data-sku="' + esc(x.sku) + '" data-nombre="' + esc(x.producto) + '" data-cant="' + esc(x.cantidad) + '"';
        if (x.tipo === 'recogida') {
          return '<li><span><b>Hora de recogida</b> · ' + esc(P().nombreCliente(x.producto)) + ' para ' + esc(x.cliente) + ' · pidió ' + esc(x.porNombre) + (x.at ? ' ' + esc(cuando(x.at)) : '') + '</span>'
            + '<span class="pr-r-acc"><input class="pr-bod-in" data-pr-bod="hora" placeholder="4:00 p. m." aria-label="Hora"><input class="pr-bod-in" data-pr-bod="sede" placeholder="Sede" aria-label="Sede"><button type="button" class="pr-btn pr-btn-tinta" data-pr="bod-rec"' + a + '>Confirmar</button></span></li>';
        }
        var falta = x.cantidad - x.hay;
        return '<li><span><b>' + esc(x.cantidad) + ' × ' + esc(P().nombreCliente(x.producto)) + '</b>' + (x.hay ? ' (ya hay ' + esc(x.hay) + ', faltan ' + esc(falta) + ')' : '') + ' para ' + esc(x.cliente) + ' · ' + esc(x.quien) + ' · pidió ' + esc(x.porNombre) + (x.at ? ' ' + esc(cuando(x.at)) : '') + '</span>'
          + '<span class="pr-r-acc"><label class="pr-in">Hay <input class="pr-bod-in" inputmode="numeric" data-pr-bod="n" value="' + esc(x.cantidad) + '" aria-label="Unidades que hay"></label><button type="button" class="pr-btn pr-btn-tinta" data-pr="bod-conf"' + a + '>Confirmar</button><button type="button" class="pr-btn" data-pr="bod-nohay"' + a + '>No hay</button></span></li>';
      }).join('') + '</ul></section>';
  }
  function pintarBodega() {
    var el = document.getElementById('prBodegaWrap');
    if (!el) return;
    if (el.contains(document.activeElement)) return;
    el.innerHTML = porConfirmarHtml();
  }
  function accionBodega(b, a) {
    var li = b.closest('li'), w = b.getAttribute('data-wa');
    if (a === 'bod-rec') {
      var h = li.querySelector('[data-pr-bod="hora"]'), s = li.querySelector('[data-pr-bod="sede"]');
      if (!h || !h.value.trim()) { toast('Escribe la hora', 'warn'); return; }
      var prop = window.PropuestasDB.de(w); if (!prop) return;
      var y = yo();
      if (document.activeElement) document.activeElement.blur();
      window.PropuestasDB.guardar(w, P().ponerRecogida(prop, { hora: h.value.trim(), sede: s ? s.value.trim() : '' }, { email: y.email, nombre: y.nombre, at: Date.now() }))
        .then(function () { toast('Recogida confirmada: el asesor ya lo ve', 'success'); }, function () { toast('No se pudo guardar', 'warn'); });
      return;
    }
    if (!window.VecinosDB) { toast('Las confirmaciones no están disponibles', 'warn'); return; }
    var n = a === 'bod-nohay' ? null : Math.round(Number((li.querySelector('[data-pr-bod="n"]') || {}).value));
    if (a === 'bod-conf' && !(n >= 1 && n <= 99)) { toast('Escribe cuántas hay (1 a 99)', 'warn'); return; }
    if (document.activeElement) document.activeElement.blur();
    window.VecinosDB.confirmar({ sku: b.getAttribute('data-sku'), nombre: b.getAttribute('data-nombre'), estado: a === 'bod-nohay' ? 'no_hay' : 'confirmado', unidades: n, waId: w })
      .then(function () { toast(a === 'bod-nohay' ? 'Anotado: no hay' : 'Confirmado: el asesor recibe el aviso', 'success'); }, function (e) { toast((e && e.message) || 'No se pudo guardar', 'warn'); });
  }

  // La cotización se mandó por otro lado (imagen desde la ficha): la propuesta
  // queda como enviada para no pedir enviarla otra vez (ui/ficha-cliente.js).
  function enviadaFuera(w) {
    if (!w || !window.PropuestasDB || !window.Propuesta) return;
    var prop = window.PropuestasDB.de(w);
    if (!prop) return;
    var ev = evaluar(prop);
    if (!ev.lineas.length || (prop.enviada && prop.enviada.firma === ev.firma)) return;
    var y = yo();
    guardarEn(w, P().marcarEnviada(prop, ev, { at: Date.now(), por: y.email, porNombre: y.nombre }));
  }

  window.PropuestaUI = { enviadaFuera: enviadaFuera, pintar: pintar, etiqueta: etiqueta, listos: listos, porConfirmar: porConfirmar, porConfirmarHtml: porConfirmarHtml, pintarBodega: pintarBodega, nuevosListos: nuevosListos, pintarListos: pintarListos };
})();
