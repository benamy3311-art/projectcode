// ============================================================
// BUZÓN DE WHATSAPP
// ============================================================
// Recibe en tiempo real los mensajes que guarda api/whatsapp.js y permite
// responder con texto, medios y plantillas desde el redactor.
// Un mensaje de WhatsApp lo escribe un desconocido: TODO lo que viene de
// Firestore se pinta con esc(). Los clics van por delegación de eventos con
// data-*, sin onclick inline (nada de texto del cliente dentro de un
// manejador).
//
// Globales que expone (window.*):
//   _mountWhatsApp()   — inicia los listeners (llamar tras login, aprobados
//                        no Lite; firebase-auth.js)
//   WaInbox            — { convs(), abrir(waId) } para ui/seguimiento.js y
//                        ui/supervisar.js (convs: recientes, los que esperan
//                        respuesta y los pospuestos; ver escucharLista);
//                        resolverBorrador(conv, estado, texto) para ui/propuesta.js
// La propuesta de venta de cada chat (ui/propuesta.js) se pinta en
// #waPropuestaWrap, sobre el redactor; cuando ya tiene producto, el borrador
// del asistente entra en la propuesta en vez de pintarse aparte.
//
// Depende de: domain/whatsapp.js (WhatsApp), domain.js (esc),
//             firebase-auth.js (_slDb, _slAuth, _slUserIsLite),
//             ui.js (showToast, switchTab), pii-crypto.js (aviso si el
//             cifrado está activo)
// Requiere DOM: #tab-wa, #waBadge, #panel-wa
// ============================================================
(function () {
  'use strict';

  // La lista junta tres consultas (escucharLista): los 50 chats más recientes,
  // los que esperan respuesta (esperaDesde, aunque sean viejos) y los
  // pospuestos. Así "Por atender", los contadores y Supervisar no se quedan
  // en los últimos 50. esperaDesde que ya sobra lo limpia el servidor
  // (api/_lib/esperas.js).
  var LIMITE_LISTA = 50;
  var LIMITE_ESPERA = 200;
  var DIAS_ESPERA = 30;       // una espera más vieja que esto no se trae
  var LIMITE_HILO = 100;

  var _montado = false;
  var _repartoActivo = null;
  var _convs = [];            // [{id, ...datos}] en orden de ultimoAt desc
  var _sel = '';              // waId abierto
  var _cancelarHilo = null;   // unsubscribe del listener del hilo
  var _mensajes = [];
  var _vistos = {};           // wamid -> true, para animar solo lo nuevo
  var _autoImgEnviadas = {};  // msgId -> true, para no reenviar autoImagen
  var _primeraLista = true;
  var _ultimoPorConv = {};    // waId -> ultimoAt ms, para detectar mensajes nuevos
  var _fuentes = { recientes: null, espera: null, pospuestos: null }; // consulta -> { waId: datos }
  var _desdeArranque = 0;     // ms: solo es "nuevo" lo que llegó después de abrir la app
  var _filtro = 'atender';    // bandeja: 'atender' | 'esperando' | 'pospuesto' | 'cerrado' | 'listos' | 'todos'
  var _soloMios = false;      // interruptor "Míos" (no aplica al jefe)
  var _busqueda = '';         // texto del buscador de la lista

  var ICO = {
    wa: '<path d="M21 11.5a8.4 8.4 0 01-12.3 7.4L3 21l2.1-5.6A8.4 8.4 0 1121 11.5z"/>',
    back: '<polyline points="15 18 9 12 15 6"/>',
    ext: '<path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>',
    buscar: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/>',
    cotizar: '<path d="M7 3h8l4 4v14H7z"/><path d="M15 3v4h4M10 12h6M10 16h4"/>',
    copiar: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1"/>'
  };
  function ico(n, size) {
    return '<svg class="wa-ico" viewBox="0 0 24 24" style="width:' + (size || 16) + 'px;height:' + (size || 16) + 'px">' + ICO[n] + '</svg>';
  }

  // Mascota pixel-art estilo Claude (terracota con patitas y ojos que parpadean;
  // al pensar rebota, camina y saca destellos arriba).
  function mascotaIa(pensando, mini) {
    return '<span class="wa-buddy' + (pensando ? ' pensando' : '') + (mini ? ' mini' : '') + '" aria-hidden="true">'
      + (pensando ? '<span class="wa-buddy-sp"><i></i><i></i><i></i></span>' : '')
      + '<svg viewBox="0 0 16 14" shape-rendering="crispEdges">'
        + '<rect class="b-cuerpo" x="3" y="2" width="10" height="7"/>'
        + '<rect class="b-cuerpo" x="2" y="3" width="12" height="5"/>'
        + '<rect class="b-brazo" x="1" y="5" width="1" height="2"/>'
        + '<rect class="b-brazo" x="14" y="5" width="1" height="2"/>'
        + '<rect class="b-brillo" x="4" y="3" width="2" height="1"/>'
        + '<g class="b-ojos"><rect x="5" y="5" width="1" height="2"/><rect x="10" y="5" width="1" height="2"/></g>'
        + '<g class="b-patas-a"><rect x="4" y="9" width="1" height="3"/><rect x="9" y="9" width="1" height="3"/></g>'
        + '<g class="b-patas-b"><rect x="6" y="9" width="1" height="3"/><rect x="11" y="9" width="1" height="3"/></g>'
      + '</svg></span>';
  }

  function $(id) { return document.getElementById(id); }

  function ms(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v === 'number') return v;
    return 0;
  }

  // 573001234567 -> +57 300 123 4567 (solo formato; si no es de Colombia, +número)
  function telefono(waId) {
    var s = String(waId || '');
    if (/[A-Za-z]/.test(s)) return 'Usuario de WhatsApp (sin número)';
    var m = /^57(\d{3})(\d{3})(\d{4})$/.exec(s);
    return m ? '+57 ' + m[1] + ' ' + m[2] + ' ' + m[3] : '+' + s;
  }

  function horaCorta(t) {
    if (!t) return '';
    var d = new Date(t);
    var hoy = new Date();
    var mismoDia = d.toDateString() === hoy.toDateString();
    var hh = d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
    if (mismoDia) return hh;
    var ayer = new Date(hoy.getTime() - 86400000);
    if (d.toDateString() === ayer.toDateString()) return 'Ayer';
    return d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });
  }

  function inicial(c) {
    var p = String(c.nombre || '').trim().split(/\s+/).filter(Boolean);
    if (!p.length) return '#';
    return (p[0].charAt(0) + (p[1] ? p[1].charAt(0) : '')).toUpperCase();
  }
  // Avatar pastel (dos iniciales) con el mismo color siempre para el mismo
  // cliente: lavanda, durazno, menta, cielo o rosa (maqueta aprobada).
  function tonoAvatar(nombre) {
    var s = String(nombre || ''), h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return 'av-p' + (h % 5);
  }
  window.tonoAvatar = tonoAvatar;
  function avatar(c, extra) {
    return '<span class="wa-av ' + tonoAvatar(c.nombre || c.id) + (extra ? ' ' + extra : '') + '">' + window.esc(inicial(c)) + '</span>';
  }

  function toast(msg, tipo) {
    if (typeof window.showToast === 'function') window.showToast(msg, tipo || 'info');
  }

  // Chime de dos tonos (mismo estilo que remisiones), sin archivos.
  function chime() {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!window._slAudioCtx) window._slAudioCtx = new Ctx();
      var ctx = window._slAudioCtx;
      if (ctx.state === 'suspended') ctx.resume();
      [[659.25, 0], [987.77, 0.12]].forEach(function (t) {
        var osc = ctx.createOscillator(), g = ctx.createGain();
        osc.type = 'sine'; osc.frequency.value = t[0];
        g.gain.setValueAtTime(0.0001, ctx.currentTime + t[1]);
        g.gain.exponentialRampToValueAtTime(0.16, ctx.currentTime + t[1] + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t[1] + 0.45);
        osc.connect(g); g.connect(ctx.destination);
        osc.start(ctx.currentTime + t[1]); osc.stop(ctx.currentTime + t[1] + 0.5);
      });
    } catch (e) { /* best-effort */ }
  }

  // ── Estructura del panel ────────────────────────────────────
  function panelHtml() {
    return '' +
      '<div class="wa-box" id="waBox">' +
        '<aside class="wa-list">' +
          '<div class="wa-list-hdr">' +
            '<div class="wa-list-title"><span>Chats</span></div>' +
            '<span class="wa-live" id="waEsperan" title="Chats con mensajes sin leer · se actualiza en vivo"><span class="wa-live-dot"></span>En vivo</span>' +
            '<button type="button" class="wa-avisos" id="waAvisos" data-accion="avisos" aria-pressed="false" aria-label="Avisos de escritorio" hidden>' +
              '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 01-3.4 0"/></svg></button>' +
          '</div>' +
          '<div class="wa-aviso" id="waAvisoCifrado" hidden>' + ico('lock', 14) +
            '<span>Los mensajes de WhatsApp no van cifrados con la llave de la empresa: los guarda el servidor.</span></div>' +
          // Buscador y filtros: en celular los esconde styles/chats-pc.css
          '<label class="wa-buscar">' + ico('buscar', 16) +
            '<input id="waBuscar" type="search" placeholder="Buscar cliente o número" autocomplete="off" aria-label="Buscar cliente o número"></label>' +
          '<div class="wa-filtros" id="waFiltros" role="tablist" aria-label="Filtrar chats"></div>' +
          '<div class="wa-convs" id="waConvs"><div class="wa-vacio">Cargando conversaciones…</div></div>' +
        '</aside>' +
        '<section class="wa-hilo" id="waHilo">' +
          '<div class="wa-hilo-vacio">' + ico('wa', 40) +
            '<p>Elige una conversación</p><span>Los mensajes nuevos aparecen solos, sin recargar.</span></div>' +
        '</section>' +
        '<div class="wa-ctx-backdrop" data-accion="cerrar-ficha" aria-hidden="true"></div>' +
        '<aside class="wa-ctx" id="waCtx" aria-label="Datos del cliente"></aside>' +
      '</div>';
  }

  // ── Lista de conversaciones ─────────────────────────────────
  function renderLista() {
    var cont = $('waConvs');
    if (!cont) return;
    if (!_convs.length) {
      cont.innerHTML = '<div class="wa-vacio">Todavía no hay mensajes.<br>Cuando un cliente escriba al WhatsApp de la tienda, aparece acá al instante.</div>';
      return;
    }
    var esc = window.esc;
    renderFiltros();
    var q = _busqueda.trim();
    var visibles = listaVisible();
    if (!visibles.length) {
      var VACIO = { atender: 'Nadie espera respuesta. Al día.', esperando: 'Ningún chat esperando al cliente.', pospuesto: 'No hay chats pospuestos.', cerrado: 'No hay chats cerrados.', listos: 'Nada listo para responder.', todos: 'No hay chats.' };
      cont.innerHTML = '<div class="wa-vacio">' + (q ? 'Ningún chat coincide con «' + esc(q) + '».' : (_soloMios ? 'Ninguno tuyo aquí. ' : '') + VACIO[_filtro]) + '</div>';
      return;
    }
    cont.innerHTML = visibles.map(function (c) {
      var nl = c.noLeidos > 0 && c.id !== _sel ? c.noLeidos : 0;
      // Etapa de la venta: la propuesta abierta (ui/propuesta.js) manda; si no, la ficha
      var etP = propuestaActiva() ? window.PropuestaUI.etiqueta(c.id) : null;
      var et = etP || (window.FichaCliente && window.FichaCliente.etapa ? window.FichaCliente.etapa(c) : null);
      var pide = pideAsesor(c), ia = enIa(c);
      return '<button type="button" class="wa-conv' + (c.id === _sel ? ' sel' : '') + (nl ? ' nuevo' : '') +
          (c._flash ? ' flash' : '') + '" data-wa="' + esc(c.id) + '">' +
        avatar(c) +
        '<span class="wa-conv-main">' +
          '<span class="wa-conv-top"><b>' + esc(c.nombre || telefono(c.id)) + '</b>' +
            '<time>' + esc(horaCorta(ms(c.ultimoAt))) + '</time></span>' +
          '<span class="wa-conv-bot"><span class="wa-conv-txt">' + esc(c.ultimoTexto || '') + '</span></span>' +
          (et || nl || c.asignado || pide || ia ? '<span class="wa-conv-tags">' + (et ? '<span class="wa-etapa wa-et-' + et[1] + '">' + esc(et[0]) + '</span>' : '') +
            (pide ? '<span class="wa-etapa wa-et-dur" title="' + esc(c.humanoMotivo || 'La IA pasó este chat a una persona') + '">Pide asesor</span>'
              : ia ? '<span class="wa-etapa wa-et-lav" title="Atendido por el Asesor IA">Asesor IA</span>'
              : sinRespuesta(c) ? '<span class="wa-etapa wa-et-ros" title="Lo atiende ' + esc(c.asignadoNombre || '') + '">Sin respuesta</span>'
              : (c.asignado && !esMio(c) ? '<span class="wa-atiende">' + esc(c.asignadoNombre || 'Otro asesor') + '</span>' : '')) +
            (nl ? '<span class="wa-nl">' + (nl > 99 ? '99+' : nl) + '</span>' : '') + '</span>' : '') +
          etiquetasLista(c) +
        '</span>' +
      '</button>';
    }).join('');
    _convs.forEach(function (c) { c._flash = false; });
  }

  // Bandeja de cada chat (domain/bandeja.js). En "Por atender" no se ven los
  // chats que otro asesor atiende al día (salvo para el jefe).
  function bandejaDe(c) { return window.Bandeja ? window.Bandeja.bandeja(c, Date.now()) : (c.noLeidos > 0 ? 'atender' : 'esperando'); }
  function enFiltro(c, f) {
    var b = bandejaDe(c);
    if (f === 'todos') return true;
    if (f === 'listos') return b !== 'cerrado' && esListo(c);
    if (f === 'atender') return b === 'atender' && (pideAsesor(c) || !c.asignado || esMio(c) || sinRespuesta(c) || soyJefe());
    return b === f;
  }
  function listaVisible() {
    var q = _busqueda.trim();
    var mios = _soloMios && !soyJefe();
    return _convs.filter(function (c) {
      if (c.id === _sel) return true;
      if (q) return window.Bandeja ? window.Bandeja.coincide(c, q) : String(c.nombre || '').toLowerCase().indexOf(q.toLowerCase()) >= 0;
      if (mios && !esMio(c)) return false;
      return enFiltro(c, _filtro);
    });
  }
  function etiquetasLista(c) {
    var e = window.Bandeja ? window.Bandeja.etiquetas(c.etiquetas) : [];
    if (!e.length) return '';
    var esc = window.esc;
    return '<span class="wa-conv-etqs">' + e.slice(0, 2).map(function (t) { return '<span class="bj-etq bj-etq-mini">' + esc(t) + '</span>'; }).join('') +
      (e.length > 2 ? '<span class="bj-etq bj-etq-mini">+' + (e.length - 2) + '</span>' : '') + '</span>';
  }

  function renderFiltros() {
    var f = $('waFiltros');
    if (!f) return;
    var mios = _soloMios && !soyJefe();
    var cuenta = function (val) { return _convs.filter(function (c) { return (!mios || esMio(c)) && enFiltro(c, val); }).length; };
    var porAtender = _convs.filter(function (c) { return c.id !== _sel && enFiltro(c, 'atender'); }).length;
    var esp = $('waEsperan');
    if (esp) esp.innerHTML = '<span class="wa-live-dot"></span>' + (porAtender ? porAtender + (porAtender === 1 ? ' espera respuesta' : ' esperan respuesta') : 'Al día');
    var b = function (val, txt, n, siempre) {
      if (!siempre && !n && _filtro !== val) return '';
      return '<button type="button" role="tab" class="wa-filtro' + (_filtro === val ? ' on' : '') + '" data-filtro="' + val + '" aria-selected="' + (_filtro === val) + '">' + txt + (n ? ' <span>' + n + '</span>' : '') + '</button>';
    };
    if (_filtro === 'listos' && !cuenta('listos')) _filtro = 'atender';
    f.innerHTML = b('atender', 'Por atender', cuenta('atender'), true) + b('esperando', 'Esperando', cuenta('esperando'), true) +
      b('listos', 'Listos', cuenta('listos')) + b('pospuesto', 'Pospuestos', cuenta('pospuesto')) + b('cerrado', 'Cerrados', cuenta('cerrado'), true) +
      b('todos', 'Todos', 0, true) +
      (soyJefe() ? '' : '<button type="button" class="wa-filtro wa-filtro-mios' + (mios ? ' on' : '') + '" data-mios="1" aria-pressed="' + mios + '" title="Solo los chats que atiendes tú">Míos</button>');
  }
  // Propuesta con algo nuevo confirmado: listo para responderle (ui/propuesta.js)
  function esListo(c) {
    var e = propuestaActiva() ? window.PropuestaUI.etiqueta(c.id) : null;
    return !!(e && e[0] === window.Propuesta.ESTADOS.listo[0]);
  }

  // Columna derecha (PC): quién es el cliente y qué hacer con él.
  // La columna reúne la ficha y las acciones comerciales.
  function pintarContexto() {
    var ctx = $('waCtx');
    if (!ctx) return;
    var c = convSel();
    var esc = window.esc;
    if (!c) {
      ctx.innerHTML = '<div class="wa-ctx-vacio">Elige un chat para ver los datos del cliente.</div>';
      return;
    }
    // Ficha completa del cliente (ui/ficha-cliente.js): siguiente paso,
    // datos leídos de sus mensajes, cotización y venta con un clic.
    if (window.FichaCliente) { window.FichaCliente.pintar(ctx, c, _mensajes); return; }
    var hasta = ms(c.ventanaHasta);
    var abierta = window.WhatsApp && window.WhatsApp.ventanaAbierta(hasta, Date.now());
    var primera = ms(c.creadoAt);
    ctx.innerHTML =
      '<div class="wa-ctx-quien"><span class="wa-av wa-av-xl">' + esc(inicial(c)) + '</span>' +
        '<b>' + esc(c.nombre || 'Sin nombre en WhatsApp') + '</b><span>' + esc(telefono(c.id)) + '</span></div>' +
      '<div class="wa-ctx-datos">' +
        '<div><span>Ventana de respuesta</span><b>' + (abierta ? 'Abierta hasta ' + esc(new Date(hasta).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })) : 'Cerrada') + '</b></div>' +
        (primera ? '<div><span>Escribió por primera vez</span><b>' + esc(new Date(primera).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' })) + '</b></div>' : '') +
        '<div><span>Último mensaje</span><b>' + esc(horaCorta(ms(c.ultimoAt))) + '</b></div>' +
      '</div>' +
      '<div class="wa-ctx-acciones">' +
        '<button type="button" class="wa-ctx-btn wa-ctx-principal" data-accion="cotizar">' + ico('cotizar', 16) + 'Cotizar para este cliente</button>' +
        '<button type="button" class="wa-ctx-btn" data-accion="copiar-num">' + ico('copiar', 16) + 'Copiar número</button>' +
        '<a class="wa-ctx-btn" href="https://wa.me/' + encodeURIComponent(c.id) + '" target="_blank" rel="noopener noreferrer">' + ico('ext', 16) + 'Abrir en WhatsApp</a>' +
      '</div>';
  }

  // Lleva al cliente a una cotización nueva: nombre y WhatsApp prellenados.
  function cotizarParaCliente() {
    var c = convSel();
    if (!c) return;
    var cli = $('cliente');
    if (cli && c.nombre && !cli.value) { cli.value = c.nombre; cli.dispatchEvent(new Event('input', { bubbles: true })); }
    var tab = $('tab-q');
    if (tab) tab.click(); else if (window.switchTab) switchTab('q');
    toast('Cotización para ' + (c.nombre || telefono(c.id)), 'info');
  }

  function copiarNumero() {
    var c = convSel();
    if (!c) return;
    if (/[A-Za-z]/.test(String(c.id))) { toast('Este cliente usa nombre de usuario de WhatsApp: no comparte su número', 'info'); return; }
    var num = '+' + c.id;
    var ok = function () { toast('Número copiado: ' + telefono(c.id), 'success'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(num).then(ok, function () { toast(num, 'info'); });
    else toast(num, 'info');
  }

  function renderBadge() {
    var b = $('waBadge');
    if (!b) return;
    var total = 0;
    _convs.forEach(function (c) { if (c.id !== _sel) total += c.noLeidos > 0 ? c.noLeidos : 0; });
    b.textContent = total > 99 ? '99+' : String(total);
    b.hidden = !total;
  }

  function escucharLista() {
    var col = window._slDb.collection('wa_conversations');
    _desdeArranque = Date.now();
    escuchar('recientes', col.orderBy('ultimoAt', 'desc').limit(LIMITE_LISTA), errorLista);
    // Las dos consultas extra son de un solo campo: no necesitan índice compuesto.
    // Si fallan, la lista sigue con los recientes.
    var avisar = function (nombre) {
      return function (err) {
        if (window.console) console.warn('Chats: consulta ' + nombre + ' sin cargar', err && err.code);
        _fuentes[nombre] = {};
        unirLista([]);
      };
    };
    escuchar('espera', col.where('esperaDesde', '>=', _desdeArranque - DIAS_ESPERA * 86400000)
      .orderBy('esperaDesde').limit(LIMITE_ESPERA), avisar('espera'));
    escuchar('pospuestos', col.where('pospuestoHasta', '>', window.firebase.firestore.Timestamp.fromMillis(_desdeArranque))
      .limit(LIMITE_ESPERA), avisar('pospuestos'));
  }

  function escuchar(nombre, consulta, alFallar) {
    var primera = true;
    consulta.onSnapshot(function (snap) {
      var docs = {}, nuevas = [];
      snap.forEach(function (doc) {
        var d = doc.data() || {};
        d.id = doc.id;
        docs[d.id] = d;
        // Nuevo = un mensaje que llegó después de abrir la app; avisa la
        // primera consulta que lo trae (las demás ya ven la misma hora).
        var t = ms(d.ultimoAt), antes = _ultimoPorConv[d.id];
        if (!primera && nombre !== 'pospuestos' && t > (antes === undefined ? _desdeArranque : antes)) nuevas.push(d);
        if (antes === undefined || t > antes) _ultimoPorConv[d.id] = t;
      });
      primera = false;
      _fuentes[nombre] = docs;
      unirLista(nuevas);
    }, alFallar);
  }

  // Une las consultas, sin repetir, en orden de ultimoAt desc.
  function unirLista(nuevas) {
    var porId = {};
    ['pospuestos', 'espera', 'recientes'].forEach(function (n) {
      var f = _fuentes[n];
      if (f) Object.keys(f).forEach(function (id) { porId[id] = f[id]; });
    });
    var flash = {};
    nuevas.forEach(function (d) { flash[d.id] = true; });
    _convs = Object.keys(porId).map(function (id) { var c = porId[id]; if (flash[id]) c._flash = true; return c; })
      .sort(function (a, b) { return ms(b.ultimoAt) - ms(a.ultimoAt); });
    // La primera vez, si hay chats sin leer, la lista abre filtrada en
    // ellos: lo pendiente es lo primero que ve el asesor.
    if (_primeraLista && _fuentes.recientes && _fuentes.espera) {
      if (!_convs.some(function (c) { return enFiltro(c, 'atender'); })) _filtro = 'todos';
      _primeraLista = false;
    }
    renderLista();
    renderBadge();
    if (_sel) { pintarCabecera(); renderHilo(); pintarContexto(); }
    if (nuevas.length) avisarNuevas(nuevas);
    document.dispatchEvent(new CustomEvent('sl:wa-convs'));
  }

  function errorLista(err) {
    // Sin permiso = reglas sin publicar o cuenta sin acceso: la pestaña se
    // esconde para el equipo y solo la ve el admin, con el motivo.
    var em = ((window._slAuth.currentUser || {}).email || '').toLowerCase();
    var esAdmin = (window.SUPER_ADMINS || []).indexOf(em) >= 0;
    if (err && err.code === 'permission-denied' && !esAdmin) {
      var tab = $('tab-wa');
      if (tab) tab.hidden = true;
      return;
    }
    var cont = $('waConvs');
    if (cont) cont.innerHTML = '<div class="wa-vacio">No se pudo leer el buzón' +
      (err && err.code === 'permission-denied' ? ' (faltan las reglas de Firestore o permisos de tu cuenta).' : '.') + '</div>';
  }

  function avisarNuevas(nuevas) {
    chime();
    var visible = $('panel-wa') && $('panel-wa').style.display !== 'none';
    var c = nuevas[0];
    avisarEscritorio(nuevas, visible);
    if (c.id === _sel && visible) return; // ya lo está viendo
    var quien = c.nombre || telefono(c.id);
    toast('WhatsApp de ' + quien + ': ' + (c.ultimoTexto || ''), 'info');
  }

  // ── Avisos de escritorio ────────────────────────────────────
  // Con la pestaña en segundo plano, cada mensaje nuevo sale como aviso del
  // sistema (si el asesor los activó). Solo los chats que le tocan: libres,
  // suyos o, para el jefe, todos. Un clic en el aviso abre ese chat.
  var PREF_AVISOS = 'wa_avisos_escritorio';
  function avisosSoportados() { return typeof window.Notification === 'function'; }
  function avisosActivos() {
    if (!avisosSoportados() || Notification.permission !== 'granted') return false;
    try { return localStorage.getItem(PREF_AVISOS) !== '0'; } catch (e) { return true; }
  }
  function avisarEscritorio(nuevas, visible) {
    if (!avisosActivos() || (!document.hidden && visible)) return;
    nuevas.slice(0, 3).forEach(function (c) {
      if (c.asignado && !esMio(c) && !soyJefe()) return;
      try {
        var n = new Notification('WhatsApp de ' + (c.nombre || telefono(c.id)), { body: String(c.ultimoTexto || '').slice(0, 140), tag: 'wa-' + c.id });
        n.onclick = function () { window.focus(); if (window.WaInbox) window.WaInbox.abrir(c.id); n.close(); };
      } catch (e) { /* el navegador no dejó mostrarlo */ }
    });
  }
  function pintarBotonAvisos() {
    var b = $('waAvisos');
    if (!b) return;
    if (!avisosSoportados()) { b.hidden = true; return; }
    var on = avisosActivos(), neg = Notification.permission === 'denied';
    b.hidden = false;
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Avisos de escritorio activos (clic para apagarlos)' : neg ? 'El navegador bloqueó los avisos: actívalos en la configuración del sitio' : 'Avisarme en el escritorio cuando llegue un mensaje';
    b.classList.toggle('on', on);
  }
  function alternarAvisos() {
    if (!avisosSoportados()) return;
    if (Notification.permission === 'granted') {
      var on = avisosActivos();
      try { localStorage.setItem(PREF_AVISOS, on ? '0' : '1'); } catch (e) {}
      toast(on ? 'Avisos de escritorio apagados' : 'Avisos de escritorio activos', 'info');
      pintarBotonAvisos();
      return;
    }
    if (Notification.permission === 'denied') { toast('El navegador bloqueó los avisos de este sitio. Actívalos desde el candado de la barra de direcciones.', 'warn'); return; }
    Notification.requestPermission().then(function (p) {
      if (p === 'granted') { try { localStorage.setItem(PREF_AVISOS, '1'); } catch (e) {} toast('Listo: te aviso en el escritorio cuando llegue un mensaje', 'success'); }
      pintarBotonAvisos();
    });
  }

  // ── Hilo ────────────────────────────────────────────────────
  function convSel() {
    for (var i = 0; i < _convs.length; i++) if (_convs[i].id === _sel) return _convs[i];
    return null;
  }

  function propuestaActiva() { return !!(window.PropuestaUI && window.PropuestasDB && window.Propuesta); }
  function pintarPropuesta() {
    if (propuestaActiva()) window.PropuestaUI.pintar($('waPropuestaWrap'), convSel(), _mensajes);
    if (window.FichaCliente && window.FichaCliente.pintarPaso) window.FichaCliente.pintarPaso();
  }

  function pintarBorrador() {
    pintarBorradorEn();
    if (window.FichaCliente && window.FichaCliente.pintarPaso) window.FichaCliente.pintarPaso();
  }
  function pintarBorradorEn() {
    var wrap = $('waBorradorWrap');
    if (!wrap) return;
    var c = convSel();
    // Con una propuesta armada, el borrador del asistente entra ahí (su texto
    // como opción); al enviar la propuesta se resuelve el borrador. Sin
    // propuesta todavía, se ve aquí como siempre (sus productos ya salen
    // primero en la consulta de la propuesta).
    var pr = propuestaActiva() && c ? window.PropuestasDB.de(c.id) : null;
    if (pr && pr.lineas && pr.lineas.length) { wrap.innerHTML = ''; return; }
    var b = c && c.borrador && c.borrador.estado === 'pendiente' ? c.borrador : null;
    if (!b) { wrap.innerHTML = ''; return; }
    if (_borradorPlegado[c.id]) {
      wrap.innerHTML = '<section class="wa-borrador wa-borrador-mini" aria-label="Borrador del asistente">'
        + '<div class="wa-borrador-cab"><b>Borrador del asistente</b>' + (b.motivo ? '<small>' + esc(b.motivo) + '</small>' : '') + '</div>'
        + '<div class="wa-borrador-acc">'
          + '<button type="button" class="wa-borrador-btn" data-accion="borrador-abrir">Ver</button>'
          + '<button type="button" class="wa-borrador-btn" data-accion="borrador-descartar">Descartar</button>'
        + '</div></section>';
      return;
    }
    var prev = $('waBorradorTxt');
    if (prev && prev.dataset.wamid === String(b.wamidOrigen || '') && document.activeElement === prev) return;
    var nivTxt = { A: 'En bodega', B: 'Confirmado hoy', C: 'Por confirmar', D: 'Sin dato' };
    var items = Array.isArray(b.items) ? b.items : [];
    var itemsHtml = items.length
      ? '<ul class="wa-borrador-items">' + items.map(function (it) {
        var pr = Number(it.precio) > 0 ? ' · $' + Math.round(Number(it.precio)).toLocaleString('es-CO') : '';
        // Equivalente del copiloto: qué había pedido el cliente
        return '<li>' + esc(it.nombre || it.sku || '') + esc(pr) + (it.nivel ? ' · ' + esc(nivTxt[it.nivel] || it.nivel) : '') +
          (it.pedido ? '<small class="wa-borrador-pedido">en vez de ' + esc(it.pedido) + '</small>' : '') + '</li>';
      }).join('') + '</ul>'
      : '';
    wrap.innerHTML = '<section class="wa-borrador" aria-label="Borrador del asistente">'
      + '<div class="wa-borrador-cab"><b>Borrador del asistente</b>' + (b.motivo ? '<small>' + esc(b.motivo) + '</small>' : '')
      + '<button type="button" class="wa-panel-x" data-accion="borrador-plegar" aria-label="Minimizar borrador" title="Minimizar">×</button></div>'
      + itemsHtml
      + '<textarea id="waBorradorTxt" data-wamid="' + esc(b.wamidOrigen || '') + '" rows="3" aria-label="Texto del borrador">' + esc(b.texto || '') + '</textarea>'
      + '<div class="wa-borrador-acc">'
        + '<button type="button" class="wa-borrador-btn" data-accion="borrador-descartar">Descartar</button>'
        + (items.some(function (it) { return Number(it.precio) > 0; }) && window.CotizacionImagen ? '<button type="button" class="wa-borrador-btn" data-accion="borrador-cotizar">Enviar + guardar cotización</button>' : '')
        + '<button type="button" class="wa-borrador-btn wa-borrador-btn-tinta" data-accion="borrador-aprobar">Solo enviar texto</button>'
      + '</div></section>';
  }

  function resolverBorrador(c, estado, textoFinal) {
    if (!c || !c.borrador || !window._slDb || !window.firebase) return Promise.resolve();
    var b = c.borrador;
    var nuevo = {
      estado: estado,
      texto: String(textoFinal != null ? textoFinal : (b.texto || '')).slice(0, 1500),
      motivo: String(b.motivo || '').slice(0, 200),
      wamidOrigen: String(b.wamidOrigen || '').slice(0, 120),
      items: Array.isArray(b.items) ? b.items.slice(0, 20) : [],
      resueltoPor: miCorreo(),
      resueltoAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    if (b.creadoAt !== undefined) nuevo.creadoAt = b.creadoAt;
    return window._slDb.collection('wa_conversations').doc(c.id).update({ borrador: nuevo }).catch(function () {});
  }

  // Mensajes rápidos según la etapa del chat (ui/ficha-cliente.js rapidosDe):
  // uno o dos a la vista; el resto, escribiendo "/".
  var RAPIDOS = { pedirDatos: 'Pedir datos', datosPago: 'Datos para pagar', pagoRecibido: 'Pago recibido', imagen: 'Enviar cotización', seguimiento: 'Seguimiento' };
  function pintarRapidos() {
    var w = $('waRapidos'), c = convSel();
    if (!w || !c || !window.FichaCliente) return;
    var esperando = window.Bandeja && window.Bandeja.bandeja(c, Date.now()) === 'esperando';
    var claves = window.FichaCliente.rapidosDe ? window.FichaCliente.rapidosDe(c, esperando) : [];
    var h = claves.map(function (k) { return '<button type="button" class="wa-rapido" data-rapido="' + k + '">' + RAPIDOS[k] + '</button>'; }).join('')
      + (window.AI && window.AI.chat ? '<button type="button" class="wa-rapido wa-rapido-ia" data-rapido="ia" title="La IA escribe una respuesta con tus productos, precios y existencias">Sugerir respuesta</button>' : '')
      + (window.RespuestasRapidas ? '<button type="button" class="wa-rapido wa-rapido-barra" data-rapido="barra" title="Todas las respuestas guardadas">/ Respuestas</button>' : '');
    if (w.innerHTML !== h && !w.querySelector('[disabled]')) w.innerHTML = h;
  }

  // ── Plantilla de Meta cuando la ventana de 24 h está cerrada ──
  var _plClave = 'retomar', _plParams = null, _plPara = '';
  function pintarPlantilla() {
    var w = $('waPlantilla'), c = convSel(), W = window.WhatsAppEnvio;
    if (!w || !c || !W || !W.VISTA) return;
    var cerrada = !(window.WhatsApp && window.WhatsApp.ventanaAbierta(ms(c.ventanaHasta), Date.now()));
    var api = window.WaApi && window.WaApi.activa && window.WaApi.activa();
    if (!cerrada) { w.hidden = true; w.innerHTML = ''; return; }
    if (w.contains(document.activeElement)) return; // no se redibuja mientras escribe
    if (_plPara !== c.id) {
      _plPara = c.id; _plClave = 'retomar';
      _plParams = null;
    }
    var v = window.FichaCliente && window.FichaCliente.variables ? window.FichaCliente.variables(c) : {};
    var datos = Object.assign({ tienda: (window._slBranding && window._slBranding.brandName) || '' }, v);
    if (!_plParams) _plParams = W.paramsSugeridos(_plClave, datos);
    var vista = W.VISTA[_plClave], esc = window.esc;
    w.hidden = false;
    w.innerHTML = '<div class="wa-pl-cab"><b>Pasaron 24 h desde su último mensaje</b><span>WhatsApp solo deja escribirle con una plantilla aprobada.</span></div>'
      + (api
        ? '<div class="wa-pl-cuerpo"><label class="wa-pl-sel"><span>Plantilla</span><select id="waPlClave">' + Object.keys(W.VISTA).map(function (k) { return '<option value="' + k + '"' + (k === _plClave ? ' selected' : '') + '>' + esc(W.VISTA[k].etiqueta) + '</option>'; }).join('') + '</select></label>'
          + vista.campos.map(function (k, i) { return '<label class="wa-pl-campo"><span>' + esc(W.NOMBRE_CAMPO[k] || k) + '</span><input data-pl-i="' + i + '" maxlength="60" value="' + esc(_plParams[i] || '') + '"></label>'; }).join('')
          + '<p class="wa-pl-vista" id="waPlVista">' + esc(W.textoPlantilla(_plClave, _plParams)) + '</p>'
          + '<button type="button" class="wa-pl-enviar" data-accion="enviar-plantilla"' + (_plParams.some(function (x) { return !String(x || '').trim(); }) ? ' disabled' : '') + '>Enviar plantilla</button></div>'
        : '<p class="wa-pl-vista">Con el envío por la API apagado, escríbele desde WhatsApp en el celular de la tienda.</p>');
  }
  function enviarPlantillaElegida(btn) {
    var c = convSel();
    if (!c || !window.WaApi || !window.WaApi.enviarPlantilla) return;
    btn.disabled = true; btn.textContent = 'Enviando…';
    window.WaApi.enviarPlantilla(c.id, _plClave, _plParams).then(function () {
      marcarRespondido(c.id);
    }, function (e) { toast(e.message || 'No se pudo enviar la plantilla', 'warn'); })
      .then(function () { if (document.body.contains(btn)) { btn.disabled = false; btn.textContent = 'Enviar plantilla'; } });
  }

  function pintarCabecera() {
    pintarRapidos();
    pintarPlantilla();
    pintarBorrador();
    pintarPropuesta();
    var hdr = $('waHiloHdr');
    var c = convSel();
    if (!hdr || !c) return;
    var esc = window.esc;
    var hasta = ms(c.ventanaHasta);
    var abierta = window.WhatsApp && window.WhatsApp.ventanaAbierta(hasta, Date.now());
    var hRest = Math.max(1, Math.round((hasta - Date.now()) / 3600000));
    var esManana = new Date(hasta).toDateString() !== new Date().toDateString();
    var horaVent = new Date(hasta).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
    // Texto largo en escritorio, corto en móvil (styles.css decide cuál se ve).
    var ventana = abierta
      ? '<span class="wa-ventana ok" title="WhatsApp deja escribirle libremente durante 24 h después de su último mensaje">' +
          '<span class="wa-v-largo">Puedes responder hasta ' + (esManana ? 'mañana ' : 'hoy ') + esc(horaVent) + '</span><span class="wa-v-corto">' + hRest + ' h</span></span>'
      : '<span class="wa-ventana" title="Pasaron más de 24 h desde el último mensaje del cliente">' +
          '<span class="wa-v-largo">Pasaron 24 h: escríbele por WhatsApp</span><span class="wa-v-corto">24 h</span></span>';
    var cot = window.FichaCliente && window.FichaCliente.cotizacionDe ? window.FichaCliente.cotizacionDe(c) : null;
    var pide = pideAsesor(c), ia = enIa(c);
    // "Pasar a la IA" y "Reiniciar bot" van en el menú ⋯ (se usan poco)
    var btnIa = '';
    var atiendeCab = '';
    if (c.asignado && !esMio(c)) {
      atiendeCab = '<span class="wa-atiende-cab">Lo atiende ' + esc(c.asignadoNombre || 'otro asesor') +
        (sinRespuesta(c) || soyJefe() ? ' · <button type="button" class="wa-tomar" data-accion="tomar">Tomarlo</button> ' + btnIa : '') + '</span>';
    } else if (esMio(c)) {
      atiendeCab = '<span class="wa-atiende-cab wa-cab-ia">' + btnIa + '</span>';
    } else if (pide) {
      atiendeCab = '<span class="wa-atiende-cab wa-cab-ia" title="' + esc(c.humanoMotivo || 'La IA pasó este chat a una persona') + '">' +
        '<span class="wa-etapa wa-et-dur">Pide asesor</span>' +
        (c.humanoMotivo ? '<span class="wa-cab-motivo">' + esc(c.humanoMotivo) + '</span>' : '') +
        btnIa + '<button type="button" class="wa-tomar-btn" data-accion="tomar">Atenderlo</button></span>';
    } else if (ia) {
      atiendeCab = '<span class="wa-atiende-cab wa-cab-ia">' +
        '<span class="wa-etapa wa-et-lav wa-et-buddy" title="Responde el Asesor IA">' + mascotaIa(!!c.iaPensando, true) + (c.iaPensando ? 'Pensando…' : 'Asesor IA') + '</span>' +
        '<button type="button" class="wa-tomar-btn" data-accion="tomar">Atenderlo</button></span>';
    } else if (!c.asignado) {
      atiendeCab = '<span class="wa-atiende-cab wa-cab-ia">Sin asignar ' + btnIa + '<button type="button" class="wa-tomar-btn" data-accion="tomar">Atenderlo</button></span>';
    }
    var bar = $('waBandejaBar');
    if (bar && window.BandejaChat) {
      if (!bar.querySelector('.bj-menu') && !(document.activeElement && document.activeElement.id === 'bjEtqIn')) bar.innerHTML = window.BandejaChat.barraHtml(c, _convs);
      window.BandejaChat.fijar(c);
    }
    hdr.innerHTML =
      '<button type="button" class="wa-volver" data-accion="volver" aria-label="Volver a la lista">' + ico('back', 18) + '</button>' +
      avatar(c) +
      '<div class="wa-hilo-quien"><b>' + esc(c.nombre || telefono(c.id)) + '</b><span>' + esc(telefono(c.id)) + (cot ? ' · cotización #' + esc(cot.num) : '') + (c.contextoDesde ? ' · bot reiniciado' : '') + '</span></div>' +
      atiendeCab +
      ventana +
      '<button type="button" class="wa-ficha-btn" data-accion="ficha" aria-label="Ver ficha del cliente">Ficha</button>' +
      '<button type="button" class="wa-menu-btn" data-accion="buscar-hilo" aria-label="Buscar en este chat" title="Buscar en este chat"><svg viewBox="0 0 24 24" aria-hidden="true" style="fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/></svg></button>' +
      '<span class="wa-menu-wrap"><button type="button" class="wa-menu-btn" data-accion="menu-chat" aria-haspopup="true" aria-expanded="false" aria-label="Más acciones del chat" title="Más acciones">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button></span>';
  }

  // Reacciones del cliente pegadas al mensaje (m._reacciones lo arma renderHilo)
  function reaccionesHtml(m) {
    if (!m._reacciones || !m._reacciones.length) return '';
    return '<span class="cm-reac" title="Reacción del cliente">' + window.esc(m._reacciones.join(' ')) + '</span>';
  }
  function botonResponder(m) {
    if (!window.ChatMedios || !/^wamid\./.test(String(m.id || ''))) return '';
    return '<button type="button" class="cm-responder" data-accion="responder" data-msg-id="' + window.esc(m.id) + '" aria-label="Responder citando este mensaje">Responder</button>';
  }

  function burbujaHtml(m, nueva) {
    var esc = window.esc;
    // Lo que el asesor mandó desde aquí (se abrió en WhatsApp con el texto):
    // burbuja verde a la derecha, como en la maqueta aprobada.
    if (m.saliente) {
      var img = m.imagen && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(m.imagen) ? '<img class="wa-msg-img" src="' + m.imagen + '" alt="Imagen enviada" data-accion="ver-img" title="Clic para ampliar">' : '';
      // Fase 2 (API de Meta): enviado, entregado, leído o fallido
      var EST = { sent: 'Enviado', delivered: 'Entregado', read: 'Leído', failed: 'No se entregó' };
      var est = m.estado ? '<span class="wa-estado wa-estado-' + esc(m.estado) + '">' + esc(EST[m.estado] || '') + '</span>' : '';
      // Por qué no se entregó, en palabras del asesor (domain/whatsapp-envio.js)
      var motivo = m.estado === 'failed' && m.errorCodigo && window.WhatsAppEnvio ? '<span class="wa-motivo">' + esc(window.WhatsAppEnvio.explicarError(m.errorCodigo).mensaje) + '</span>' : '';
      var esIa = m.enviadoPor === 'Asesor IA';
      var btnCartas = m.opciones && Array.isArray(m.opciones.opciones) && m.opciones.opciones.length
        ? '<button type="button" class="wa-ver-cartas" data-accion="ver-cartas" data-msg-id="' + esc(m.id) + '">Ver ' + m.opciones.opciones.length + ' opciones en cartas</button>'
        : (m.productos && Array.isArray(m.productos) && m.productos.length >= 2
          ? '<button type="button" class="wa-ver-cartas" data-accion="enviar-opciones" data-msg-id="' + esc(m.id) + '">Enviar imagen comparativa (' + m.productos.length + ')</button>'
          : '');
      var medioOut = m.mediaId && window.ChatMedios ? window.ChatMedios.html(m) : '';
      return '<div class="wa-msg out' + (esIa ? ' wa-msg-ia-out' : '') + (m.estado === 'failed' ? ' wa-msg-fallo' : '') + '" title="' + (esIa ? 'Respondido automáticamente por el Asesor IA' : m.estado ? 'Enviado por la API de WhatsApp' : 'Abierto en WhatsApp para enviarlo') + '">' +
        (window.ChatMedios ? window.ChatMedios.citaHtml(m, _mensajes) : '') +
        (esIa ? '<span class="wa-msg-ia">Asesor IA</span>' : '') + img + medioOut + reaccionesHtml(m) + botonResponder(m) + motivo +
        (m.texto ? '<span class="wa-msg-txt">' + esc(m.texto) + '</span>' : '') + btnCartas + '<time>' + esc(horaCorta(ms(m.at))) + est + '</time></div>';
    }
    var etiqueta = '';
    var medio = m.mediaId && window.ChatMedios ? window.ChatMedios.html(m) : '';
    if (m.tipo && m.tipo !== 'text' && !medio) {
      var res = window.WhatsApp ? window.WhatsApp.resumen({ tipo: m.tipo, texto: '' }) : '';
      etiqueta = '<span class="wa-tipo">' + esc(res) + '</span>';
    }
    var cita = window.ChatMedios ? window.ChatMedios.citaHtml(m, _mensajes) : '';
    // Mensaje con los datos para facturar: borde lavanda, etiqueta y lo que
    // la app leyó de él (la ficha ya los usó).
    var leidos = '', datos = false;
    if (m.texto && window.ExtraerDatos && window.ExtraerDatos.pareceDatos(m.texto)) {
      datos = true;
      etiqueta += '<span class="wa-tag-datos">Datos para la venta</span>';
      var r = window.ExtraerDatos.cliente(m.texto);
      var nombres = [['nombre', 'Nombre'], ['documento', r.tipoDoc === 'NIT' ? 'NIT' : 'Cédula'], ['direccion', 'Dirección'], ['correo', 'Correo'], ['telefono', 'Celular']];
      leidos = '<span class="wa-leidos">' + nombres.filter(function (n) { return r[n[0]]; }).map(function (n) { return '<span>' + n[1] + '</span>'; }).join('') + '</span>';
    }
    return '<div class="wa-msg in' + (datos ? ' wa-msg-datos' : '') + (nueva ? ' nueva' : '') + '">' + cita + etiqueta + medio +
      (m.texto && !(m.tipo === 'document' && medio) ? '<span class="wa-msg-txt">' + esc(m.texto) + '</span>' : '') + leidos +
      reaccionesHtml(m) + botonResponder(m) +
      '<time>' + esc(horaCorta(ms(m.at))) + '</time></div>';
  }

  // Resumen solo cuando un chat se pasa a un humano o se toma de otro asesor
  // (no cuando el Asesor IA lo sigue atendiendo). Se cierra con la X.
  var _resumenVisto = {};
  var _borradorPlegado = {};
  function pintarResumen() {
    var w = $('waResumen'), c = convSel();
    if (!w || !c || !window.FichaCliente || !window.FichaCliente.resumen) return;
    var hereda = pideAsesor(c) || (c.asignado && !esMio(c));
    var r = hereda && !_resumenVisto[c.id] && _mensajes.length >= 3 ? window.FichaCliente.resumen(c, _mensajes) : null;
    if (!r || (!r.pidio && !r.ofrecido)) { w.hidden = true; w.innerHTML = ''; return; }
    var esc = window.esc;
    w.hidden = false;
    w.innerHTML = '<div class="wa-res-txt"><b>Resumen</b>'
      + (r.pidio ? '<span><i>Pidió</i>' + esc(r.pidio) + '</span>' : '')
      + (r.ofrecido ? '<span><i>Último de ' + esc(r.ofrecido.por) + '</i>' + esc(r.ofrecido.texto) + '</span>' : '')
      + (r.falta.length ? '<span><i>Falta</i>' + esc(r.falta.join(' · ')) + '</span>' : '')
      + '</div><button type="button" class="wa-panel-x" data-accion="resumen-ok" aria-label="Cerrar resumen" title="Cerrar">×</button>';
  }

  function renderHilo() {
    pintarResumen();
    var cuerpo = $('waMsgs');
    if (!cuerpo) return;
    var abajo = cuerpo.scrollHeight - cuerpo.scrollTop - cuerpo.clientHeight < 80;
    // Mensajes del cliente + los que el asesor mandó desde la ficha, en orden.
    var salientes = window.FichaCliente && window.FichaCliente.enviados ? window.FichaCliente.enviados(_sel) : [];
    // Fase 2: lo que salió por la API está en Firestore (dir 'out', con su
    // estado); la copia de la ficha (con la miniatura) se une a ese mensaje.
    var porApi = _mensajes.filter(function (m) { return m.dir === 'out'; });
    // Si el Asesor IA dejó una comparativa con autoImagen, se genera y envía la
    // imagen PNG con su texto como pie de foto automáticamente (una sola vez).
    porApi.forEach(function (a) {
      if (a.autoImagen && a.productos && a.productos.length >= 2 && !_autoImgEnviadas[a.id] && Date.now() - ms(a.at) < 30000) {
        _autoImgEnviadas[a.id] = true;
        if (window.CotizacionImagen && window.CotizacionImagen.enviarOpciones && window.WaApi && window.WaApi.activa()) {
          window.CotizacionImagen.enviarOpciones({
            waId: _sel,
            cliente: a.cliente || (convSel() && convSel().nombre) || '',
            productos: a.productos,
            texto: a.texto || '',
            autoId: a.id,
            alListo: function (r) {
              if (window.FichaCliente && window.FichaCliente.registrarEnviado) window.FichaCliente.registrarEnviado(_sel, a.texto || '', r.miniatura);
            }
          }).catch(function () {});
        }
      }
    });
    // Las reacciones del cliente se pegan al mensaje que reaccionó
    var reac = {};
    _mensajes.forEach(function (m) { if (m.tipo === 'reaction' && m.reaccionA && m.texto) (reac[m.reaccionA] = reac[m.reaccionA] || []).push(m.texto); });
    _mensajes.forEach(function (m) { m._reacciones = reac[m.id] || null; });
    var hayDestino = {};
    _mensajes.forEach(function (m) { hayDestino[m.id] = true; });
    var entrantes = _mensajes.filter(function (m) { return m.dir !== 'out' && !(m.tipo === 'reaction' && m.reaccionA && hayDestino[m.reaccionA]); });
    var deFicha = salientes.map(function (s, k) {
      // Para imágenes locales (autoImagen o manuales), emparejar SIEMPRE contra el mensaje
      // real tipo 'image' devuelto por la API — nunca contra el placeholder autoImagen
      // (si se emparejaba con autoImagen, el mensaje real quedaba duplicado como "[Ver foto]").
      var gemelo = porApi.filter(function (a) {
        return !a._usado && !a.autoImagen && Math.abs(ms(a.at) - s.at) < 120000 && (s.imagen ? a.tipo === 'image' : a.texto === s.texto);
      })[0] || porApi.filter(function (a) {
        return !a._usado && !a.autoImagen && Math.abs(ms(a.at) - s.at) < 120000 && (a.texto === s.texto || (s.imagen && a.tipo === 'image'));
      })[0];
      if (gemelo) gemelo._usado = true;
      return { id: 'out-' + s.at + '-' + k, saliente: true, texto: s.texto, at: s.at, imagen: s.imagen, estado: gemelo ? gemelo.estado : '' };
    });
    var soloApi = porApi.filter(function (a) {
      var u = a._usado; delete a._usado;
      if (u) return false;
      if (a.autoImagen && (deFicha.some(function (f) { return f.imagen && Math.abs(ms(a.at) - f.at) < 60000; }) || porApi.some(function (b) { return b.id !== a.id && b.tipo === 'image' && Math.abs(ms(a.at) - ms(b.at)) < 60000; }))) return false;
      return true;
    }).map(function (a) { return { id: a.id, saliente: true, dir: 'out', tipo: a.tipo, texto: a.texto, at: a.at, estado: a.estado, enviadoPor: a.enviadoPor || '', opciones: a.opciones || null, productos: a.productos || null, respondeA: a.respondeA || '', mediaId: a.mediaId || '', archivo: a.archivo || '', _reacciones: a._reacciones || null, errorCodigo: a.errorCodigo || 0 }; });
    var notas = window.BandejaChat ? window.BandejaChat.notas().map(function (n) { return { id: 'nota-' + n.id, nota: n, at: n.at || Date.now() }; }) : [];
    var todos = entrantes.concat(deFicha, soloApi, notas)
      .sort(function (a, b) { return (ms(a.at) || Date.now()) - (ms(b.at) || Date.now()); });
    var cSel = convSel();
    var pensandoHtml = cSel && (cSel.iaPensando || _pasandoIa === cSel.id)
      ? '<div class="wa-msg out wa-msg-ia-out wa-msg-pensando">' + mascotaIa(true, false) + '<div class="wa-pensando-txt"><b>Asesor IA pensando…</b><span>Revisando catálogo y armando la respuesta</span></div></div>'
      : '';
    cuerpo.innerHTML = (todos.length
      ? todos.map(function (m) {
          var nueva = !_vistos[m.id];
          _vistos[m.id] = true;
          if (m.nota) return window.BandejaChat.notaHtml(m.nota);
          return burbujaHtml(m, nueva && cuerpo.dataset.listo === '1');
        }).join('')
      : '<div class="wa-vacio">Sin mensajes.</div>') + pensandoHtml;
    if (_mensajes.length >= _limiteHilo) cuerpo.insertAdjacentHTML('afterbegin', '<button type="button" class="wa-anteriores" data-accion="ver-anteriores">Ver mensajes anteriores</button>');
    cuerpo.dataset.listo = '1';
    if (_mantenerScroll) { _mantenerScroll(); _mantenerScroll = null; }
    else if ((abajo && !_buscarHilo) || !cuerpo.dataset.bajado) { cuerpo.scrollTop = cuerpo.scrollHeight; cuerpo.dataset.bajado = '1'; }
    if (_buscarHilo) marcarHits(false);
    pintarPropuesta(); // un mensaje nuevo puede cambiar lo que pide (cantidad, pago)
  }

  function marcarLeida() {
    var c = convSel();
    if (!c || !(c.noLeidos > 0)) return;
    window._slDb.collection('wa_conversations').doc(_sel).update({ noLeidos: 0 })
      .catch(function () { /* sin permiso: se queda el contador, no rompe nada */ });
  }

  function abrir(waId) {
    if (!waId || waId === _sel && _cancelarHilo) return;
    if (_cancelarHilo) { _cancelarHilo(); _cancelarHilo = null; }
    _sel = waId;
    var cAbre = convSel();
    if (_repartoActivo === false && cAbre && !cAbre.asignado && !soyJefe() && !enIa(cAbre) && !pideAsesor(cAbre)) tomar(cAbre, false);
    _mensajes = [];
    _vistos = {};
    if (window.BandejaChat) { window.BandejaChat.alternarNota(false); window.BandejaChat.escucharNotas(waId); }
    if (window.ChatMedios && window.ChatMedios.respondiendo()) window.ChatMedios.soltarCita();
    var hilo = $('waHilo');
    var box = $('waBox');
    if (box) { box.classList.add('con-hilo'); box.classList.remove('mob-ficha-abierta'); }
    document.body.classList.add('mob-en-hilo');
    var waEnc = encodeURIComponent(waId);
    hilo.innerHTML =
      '<header class="wa-hilo-hdr" id="waHiloHdr"></header>' +
      '<div class="bj-barra" id="waBandejaBar"></div>' +
      '<div class="wa-resumen" id="waResumen" hidden></div>' +
      '<div class="wa-buscar-hilo" id="waBuscarHilo" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/></svg>' +
        '<input id="waBuscarHiloIn" type="search" placeholder="Buscar en este chat" aria-label="Buscar en este chat" autocomplete="off">' +
        '<span id="waBuscarHiloN" aria-live="polite"></span>' +
        '<button type="button" data-accion="hilo-ant" aria-label="Resultado anterior">↑</button><button type="button" data-accion="hilo-sig" aria-label="Resultado siguiente">↓</button>' +
        '<button type="button" data-accion="hilo-cerrar" aria-label="Cerrar la búsqueda">Cerrar</button></div>' +
      '<div class="wa-msgs" id="waMsgs"><div class="wa-vacio">Cargando…</div></div>' +
      // La venta en curso de este chat (ui/propuesta.js): fija sobre el redactor
      '<div id="waPropuestaWrap" class="pr-wrap"></div>' +
      '<div id="waBorradorWrap"></div>' +
      // El siguiente paso de la venta (ui/ficha-cliente.js), uno solo
      '<div id="waPaso" class="wa-paso" hidden></div>' +
      // Pasaron 24 h: solo con plantilla de Meta
      '<div id="waPlantilla" class="wa-plantilla" hidden></div>' +
      // El redactor prepara el mensaje para la API o para abrir WhatsApp.
      '<footer class="wa-hilo-pie wa-redactor">' +
        (window.FichaCliente ? '<div class="wa-rapidos" id="waRapidos" role="group" aria-label="Mensajes rápidos"></div>' : '') +
        '<div class="cm-cita-redactor" id="waCita" hidden></div>' +
        '<div class="wa-caja" id="waCaja">' +
        (window.ChatMedios ? '<button type="button" class="cm-clip" data-accion="adjuntar" aria-label="Adjuntar foto o PDF" title="Adjuntar foto o PDF (lo que escribas va de pie)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11l-8.5 8.5a5 5 0 01-7-7L14 4a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L15 7"/></svg></button>' : '') +
        (window.BandejaChat ? '<button type="button" class="bj-nota-btn" data-accion="modo-nota" aria-pressed="false" title="Escribir una nota que solo ve el equipo">Nota</button>' : '') +
        '<textarea id="waTexto" rows="1" placeholder="Escribe un mensaje o / para respuestas rápidas" aria-label="Mensaje para el cliente"></textarea>' +
        '<button type="button" class="wa-enviar" data-accion="enviar" title="Se abre su chat de WhatsApp con el mensaje listo">' + ico('wa', 16) + 'Enviar</button></div>' +
      '</footer>';
    pintarCabecera();
    pintarContexto();
    renderLista();
    renderBadge();

    _limiteHilo = LIMITE_HILO;
    _buscarHilo = '';
    escucharHilo(waId);
    marcarLeida();
  }

  // El hilo en vivo con los últimos _limiteHilo mensajes ("Ver anteriores" sube el tope)
  var _limiteHilo = LIMITE_HILO;
  function escucharHilo(waId) {
    if (_cancelarHilo) { _cancelarHilo(); _cancelarHilo = null; }
    _cancelarHilo = window._slDb.collection('wa_conversations').doc(waId).collection('mensajes')
      .orderBy('at').limitToLast(_limiteHilo)
      .onSnapshot(function (snap) {
        if (_sel !== waId) return;
        _mensajes = [];
        snap.forEach(function (doc) { var d = doc.data() || {}; d.id = doc.id; _mensajes.push(d); });
        renderHilo();
        pintarContexto(); // la ficha lee los datos que el cliente acaba de mandar
        marcarLeida();
      }, function () {
        var cuerpo = $('waMsgs');
        if (cuerpo) cuerpo.innerHTML = '<div class="wa-vacio">No se pudieron leer los mensajes.</div>';
      });
  }
  function verAnteriores() {
    var cuerpo = $('waMsgs');
    if (!_sel || !cuerpo) return;
    var alto = cuerpo.scrollHeight, arriba = cuerpo.scrollTop;
    _limiteHilo += LIMITE_HILO;
    _mantenerScroll = function () { cuerpo.scrollTop = cuerpo.scrollHeight - alto + arriba; };
    escucharHilo(_sel);
  }
  var _mantenerScroll = null;

  // ── Buscar dentro del chat ──────────────────────────────────
  var _buscarHilo = '', _hitActual = 0;
  function sinTildes(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function abrirBuscarHilo() {
    var b = $('waBuscarHilo');
    if (!b) return;
    b.hidden = false;
    var inp = $('waBuscarHiloIn'); if (inp) { inp.focus(); inp.select(); }
  }
  function cerrarBuscarHilo() {
    var b = $('waBuscarHilo'); if (b) b.hidden = true;
    _buscarHilo = ''; marcarHits();
  }
  function marcarHits(mover) {
    var cuerpo = $('waMsgs'), info = $('waBuscarHiloN');
    if (!cuerpo) return;
    var q = sinTildes(_buscarHilo).trim();
    var hits = [];
    [].forEach.call(cuerpo.querySelectorAll('.wa-msg, .bj-nota'), function (el) {
      var t = el.querySelector('.wa-msg-txt, .bj-nota-txt');
      var si = !!q && !!t && sinTildes(t.textContent).indexOf(q) >= 0;
      el.classList.toggle('wa-hit', si);
      el.classList.remove('wa-hit-on');
      if (si) hits.push(el);
    });
    if (info) info.textContent = q ? (hits.length ? (Math.min(_hitActual, hits.length - 1) + 1) + ' de ' + hits.length : 'Sin resultados') : '';
    if (!hits.length) return;
    _hitActual = (_hitActual + hits.length) % hits.length;
    var on = hits[hits.length - 1 - _hitActual]; // el más reciente primero
    on.classList.add('wa-hit-on');
    if (mover !== false) cuerpo.scrollTop += on.getBoundingClientRect().top - cuerpo.getBoundingClientRect().top - (cuerpo.clientHeight - on.offsetHeight) / 2;
    if (info) info.textContent = (_hitActual + 1) + ' de ' + hits.length + (_mensajes.length >= _limiteHilo ? ' · en lo cargado' : '');
  }

  // ── Quién atiende cada chat ─────────────────────────────────
  // Sin reparto automático, el asesor que abre un chat libre se lo queda.
  // Si lo deja 10 minutos sin
  // responder desde el último mensaje del cliente, cualquiera lo puede tomar
  // (y al dueño le aparece en rojo en Supervisar chats). El dueño transfiere.
  var LIBERA_MS = 10 * 60000;
  function miCorreo() { var u = window._slAuth && window._slAuth.currentUser; return u ? String(u.email || '').toLowerCase() : ''; }
  function miNombre() {
    var u = window._slAuth && window._slAuth.currentUser;
    var n = (u && (u.displayName || u.email)) || '';
    n = String(n).split(/[\s@]/)[0];
    return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : 'Asesor';
  }
  function soyJefe() { return ['jefe', 'admin'].indexOf(window._slUserRol) >= 0; }
  function esMio(c) { return !!c && String(c.asignado || '').toLowerCase() === miCorreo(); }
  function pideAsesor(c) { return !!c && c.humano === true && !c.asignado; }
  function enIa(c) { return !!c && !c.asignado && !c.humano && !!(c.ia && (Number(c.ia.usos) > 0 || c.ia.ultimaAt)); }
  // ¿Lleva 10 minutos el cliente esperando respuesta de quien lo atiende?
  function sinRespuesta(c) {
    if (!c || !c.asignado) return false;
    var ult = ms(c.ultimoAt), resp = ms(c.respondidoAt) || ms(c.asignadoAt);
    return resp < ult && Date.now() - Math.max(ult, ms(c.asignadoAt)) > LIBERA_MS;
  }
  function tomar(c, avisar) {
    if (!c || !window._slDb || !window.firebase) return;
    var eraIa = enIa(c);
    var FV = firebase.firestore.FieldValue;
    window._slDb.collection('wa_conversations').doc(c.id).update({ asignado: miCorreo(), asignadoNombre: miNombre(), asignadoAt: FV.serverTimestamp() })
      .then(function () { if (avisar) toast('Ahora atiendes a ' + (c.nombre || telefono(c.id)) + (eraIa ? ' · La IA dejó de responder aquí' : ''), 'success'); }, function () { if (avisar) toast('No se pudo tomar el chat (otro asesor lo está atendiendo)', 'warn'); });
  }
  var _pasandoIa = '';
  function pasarAIa(c, btn) {
    if (!c) return;
    var u = window._slAuth && window._slAuth.currentUser;
    if (!u) { toast('Inicia sesión para pasar el chat a la IA', 'warn'); return; }
    if (btn) { btn.disabled = true; btn.textContent = 'Pasando…'; }
    _pasandoIa = c.id;
    renderHilo();
    u.getIdToken().then(function (tk) {
      return fetch('/api/asesor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk },
        body: JSON.stringify({ waId: c.id, manual: true })
      });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || ('El servidor respondió ' + r.status));
        return j;
      });
    }).then(function (j) {
      if (j.respondio) toast('El Asesor IA ya respondió este chat', 'success');
      else if (j.asignadoIa) toast('Chat asignado a la IA: responderá al próximo mensaje del cliente', 'info');
      else toast('La IA no respondió: ' + (j.motivo || 'revisa Mi empresa → Asesor IA'), 'warn');
    }, function (e) {
      toast(e && e.message ? e.message : 'No se pudo pasar el chat a la IA', 'warn');
    }).then(function () {
      _pasandoIa = '';
      renderHilo();
      if (btn && document.body.contains(btn)) { btn.disabled = false; btn.textContent = 'Pasar a la IA'; }
    });
  }
  function marcarRespondido(waId) {
    var c = null;
    for (var i = 0; i < _convs.length; i++) if (_convs[i].id === waId) c = _convs[i];
    if (!c || !window._slDb || !window.firebase) return;
    if (!c.asignado && (!soyJefe() || enIa(c) || pideAsesor(c))) { tomar(c, false); return; }
    if (!esMio(c)) return;
    window._slDb.collection('wa_conversations').doc(waId).update({ respondidoAt: firebase.firestore.FieldValue.serverTimestamp() }).catch(function () {});
  }

  // ── Redactor ────────────────────────────────────────────────
  var _rapidoUsado = '';
  function usarRapido(clave) {
    if (clave === 'imagen') { if (window.FichaCliente) window.FichaCliente.enviarImagen(); return; }
    if (clave === 'barra') {
      var tb = $('waTexto');
      if (!tb) return;
      tb.value = '/' + tb.value.replace(/^\//, '');
      tb.focus(); tb.setSelectionRange(1, 1);
      tb.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (clave === 'ia') {
      var ta0 = $('waTexto'), b = document.querySelector('[data-rapido="ia"]');
      if (!window.FichaCliente || !ta0) return;
      if (b) { b.disabled = true; b.textContent = 'Pensando…'; }
      window.FichaCliente.sugerirRespuesta().then(function (t) {
        if (t) { ta0.value = t; _rapidoUsado = ''; autoAlto(ta0); ta0.focus(); }
      }, function (e) { toast(e && e.message ? e.message : 'No se pudo sugerir una respuesta', 'warn'); })
        .then(function () { var b2 = document.querySelector('[data-rapido="ia"]'); if (b2) { b2.disabled = false; b2.textContent = 'Sugerir respuesta'; } });
      return;
    }
    var t = window.FichaCliente ? window.FichaCliente.texto(clave) : '';
    if (!t) {
      toast(clave === 'datosPago' ? 'Escribe tus datos de pago en Mi empresa → Mensajes rápidos' : clave === 'cotizacion' ? 'Este cliente todavía no tiene cotización' : 'No hay texto para ese mensaje', 'warn');
      return;
    }
    var ta = $('waTexto');
    if (!ta) return;
    ta.value = t;
    _rapidoUsado = clave;
    autoAlto(ta);
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
  function autoAlto(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(180, ta.scrollHeight) + 'px'; }
  function enviarTexto() {
    var c = convSel(); if (!c) return;
    var ta = $('waTexto');
    var t = ta ? ta.value.trim() : '';
    if (window.BandejaChat && window.BandejaChat.modoNota()) {
      if (!t) return;
      window.BandejaChat.guardarNota(c, t).then(function (ok) { if (ok && ta) { ta.value = ''; autoAlto(ta); } });
      return;
    }
    var cita = window.ChatMedios && window.ChatMedios.respondiendo();
    var rapido = _rapidoUsado;
    function enviado() {
      if (t && window.FichaCliente && window.FichaCliente.registrarEnviado) window.FichaCliente.registrarEnviado(c.id, t);
      marcarRespondido(c.id);
      if (t && rapido && window.FichaCliente) window.FichaCliente.enviado(rapido);
      renderHilo();
    }
    if (cita && t && window.WaApi && window.WaApi.activa()) {
      // Responder citando solo se puede por la API (wa.me no lleva la cita).
      // Se marca enviado solo cuando la API responde; si falla, el texto queda.
      var envio = window.WaApi.enviarTexto(c.id, t, c.nombre || '', cita.id);
      window.ChatMedios.soltarCita();
      _rapidoUsado = '';
      if (ta) { ta.value = ''; autoAlto(ta); }
      Promise.resolve(envio).then(enviado, function (e) {
        toast(e && e.message || 'No se pudo enviar', 'warn');
        if (ta && !ta.value) { ta.value = t; autoAlto(ta); }
      });
      return;
    }
    window.open('https://wa.me/' + encodeURIComponent(c.id) + (t ? '?text=' + encodeURIComponent(t) : ''), '_blank', 'noopener');
    if (cita) window.ChatMedios.soltarCita();
    enviado();
    _rapidoUsado = '';
    if (ta) { ta.value = ''; autoAlto(ta); }
  }

  // Menú ⋯ de la cabecera: lo que se usa poco
  function menuChat(btn) {
    var wrap = btn.parentNode, viejo = wrap.querySelector('.bj-menu');
    if (viejo) { viejo.remove(); btn.setAttribute('aria-expanded', 'false'); return; }
    var c = convSel(); if (!c) return;
    var conNumero = !/[A-Za-z]/.test(String(c.id));
    var m = document.createElement('div');
    m.className = 'bj-menu wa-menu';
    m.setAttribute('role', 'menu');
    m.innerHTML = (!c.asignado || soyJefe() || esMio(c) ? '<button type="button" role="menuitem" data-accion="pasar-ia"><span>Pasar a la IA</span><small>responde ahora</small></button>' : '') +
      '<button type="button" role="menuitem" data-accion="reiniciar-ctx"><span>Reiniciar bot</span><small>sin borrar el historial</small></button>' +
      (conNumero ? '<button type="button" role="menuitem" data-accion="copiar-num"><span>Copiar número</span><small>' + window.esc(telefono(c.id)) + '</small></button>' +
        '<a role="menuitem" href="https://wa.me/' + encodeURIComponent(c.id) + '" target="_blank" rel="noopener noreferrer"><span>Abrir en WhatsApp</span></a>' : '');
    wrap.appendChild(m);
    btn.setAttribute('aria-expanded', 'true');
    var primero = m.querySelector('button, a'); if (primero) primero.focus();
    setTimeout(function () {
      document.addEventListener('click', function fuera(e) {
        if (!m.contains(e.target) || e.target.closest('button, a')) { m.remove(); btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', fuera); }
      });
    }, 0);
  }

  function volver() {
    var box = $('waBox');
    if (box) { box.classList.remove('con-hilo'); box.classList.remove('mob-ficha-abierta'); }
    document.body.classList.remove('mob-en-hilo');
  }

  function alternarFicha(abrirForzado) {
    var box = $('waBox');
    if (!box) return;
    var on = typeof abrirForzado === 'boolean' ? abrirForzado : !box.classList.contains('mob-ficha-abierta');
    box.classList.toggle('mob-ficha-abierta', on);
  }

  // ── Eventos (delegación, sin onclick inline) ────────────────
  function enlazar(panel) {
    panel.addEventListener('click', function (ev) {
      var conv = ev.target.closest('[data-wa]');
      if (conv) { abrir(conv.getAttribute('data-wa')); return; }
      var rap = ev.target.closest('[data-rapido]');
      if (rap) { usarRapido(rap.getAttribute('data-rapido')); return; }
      var fil = ev.target.closest('[data-filtro]');
      if (fil) { _filtro = fil.getAttribute('data-filtro'); renderLista(); return; }
      if (ev.target.closest('[data-mios]')) { _soloMios = !_soloMios; renderLista(); return; }
      var bj = ev.target.closest('[data-bandeja]');
      if (bj && window.BandejaChat) { window.BandejaChat.accion(bj.getAttribute('data-bandeja'), bj, convSel()); return; }
      var acc = ev.target.closest('[data-accion]');
      if (!acc) return;
      var a = acc.getAttribute('data-accion');
      if (a === 'volver') volver();
      else if (a === 'ficha') alternarFicha();
      else if (a === 'cerrar-ficha') alternarFicha(false);
      else if (a === 'enviar') enviarTexto();
      else if (a === 'modo-nota' && window.BandejaChat) window.BandejaChat.alternarNota();
      else if (a === 'menu-chat') menuChat(acc);
      else if (a === 'avisos') alternarAvisos();
      else if (a === 'ver-anteriores') verAnteriores();
      else if (a === 'enviar-plantilla') enviarPlantillaElegida(acc);
      else if (a === 'buscar-hilo') abrirBuscarHilo();
      else if (a === 'hilo-cerrar') cerrarBuscarHilo();
      else if (a === 'hilo-ant' || a === 'hilo-sig') { _hitActual += a === 'hilo-ant' ? 1 : -1; marcarHits(); }
      else if (a === 'resumen-ok') { if (_sel) _resumenVisto[_sel] = true; pintarResumen(); }
      else if (a === 'adjuntar' && window.ChatMedios && _sel) window.ChatMedios.adjuntar(_sel);
      else if (a === 'responder' && window.ChatMedios) {
        var idR = acc.getAttribute('data-msg-id');
        window.ChatMedios.responderA(_mensajes.filter(function (x) { return x.id === idR; })[0]);
      }
      else if (a === 'soltar-cita' && window.ChatMedios) window.ChatMedios.soltarCita();
      else if (a === 'tomar') tomar(convSel(), true);
      else if (a === 'pasar-ia') pasarAIa(convSel(), acc);
      else if (a === 'borrador-plegar') { if (_sel) _borradorPlegado[_sel] = true; pintarBorrador(); }
      else if (a === 'borrador-abrir') { if (_sel) delete _borradorPlegado[_sel]; pintarBorrador(); }
      else if (a === 'borrador-descartar') {
        var cbD = convSel();
        if (cbD && cbD.borrador) resolverBorrador(cbD, 'descartado', cbD.borrador.texto).then(function () { toast('Borrador descartado', 'info'); });
      }
      else if (a === 'borrador-aprobar' || a === 'borrador-cotizar') {
        var cbA = convSel();
        var tbA = $('waBorradorTxt');
        var txtA = tbA ? tbA.value.trim() : '';
        if (!cbA || !cbA.borrador || !txtA) { toast('Escribe o revisa el texto antes de enviar', 'warn'); return; }
        var editado = txtA !== String(cbA.borrador.texto || '').trim();
        var estadoFin = editado ? 'corregido' : 'aprobado';
        if (a === 'borrador-cotizar' && window.CotizacionImagen) {
          var prodsCot = (Array.isArray(cbA.borrador.items) ? cbA.borrador.items : [])
            .filter(function (it) { return Number(it.precio) > 0; })
            .map(function (it) {
              return { sku: String(it.sku || ''), name: String(it.nombre || ''), price: Math.round(Number(it.precio) / 1000), qty: 1, nivel: it.nivel || 'C', fuente: 'lista' };
            });
          if (prodsCot.length) {
            var cotId = window.CotizacionImagen.armar({ cliente: cbA.nombre || '', tel: cbA.id, productos: prodsCot });
            if (cotId && window.ClientesNube) {
              try {
                var fLoc = JSON.parse(localStorage.getItem('pc_ficha:' + cbA.id) || '{}');
                fLoc.cotId = cotId; fLoc._t = Date.now();
                localStorage.setItem('pc_ficha:' + cbA.id, JSON.stringify(fLoc));
                window.ClientesNube.subir(cbA.id, fLoc);
              } catch (e) {}
            }
          }
        }
        var taMain = $('waTexto');
        if (taMain) taMain.value = txtA;
        resolverBorrador(cbA, estadoFin, txtA);
        enviarTexto();
      }
      else if (a === 'ver-cartas') {
        var mid = acc.getAttribute('data-msg-id');
        var msg = _mensajes.filter(function (x) { return x.id === mid; })[0];
        if (msg && msg.opciones && window.FichaCliente && window.FichaCliente.mostrarOpciones) {
          window.FichaCliente.mostrarOpciones(msg.opciones);
        }
      }
      else if (a === 'enviar-opciones') {
        var midOp = acc.getAttribute('data-msg-id');
        var msgOp = _mensajes.filter(function (x) { return x.id === midOp; })[0];
        var cOp = convSel();
        if (msgOp && msgOp.productos && cOp && window.CotizacionImagen && window.CotizacionImagen.enviarOpciones) {
          acc.disabled = true; acc.textContent = 'Generando imagen…';
          var pie = 'Aquí tienes las opciones con su precio de hoy. Dime cuál prefieres y te confirmo disponibilidad.';
          window.CotizacionImagen.enviarOpciones({
            waId: cOp.id,
            cliente: cOp.nombre || '',
            productos: msgOp.productos,
            texto: pie,
            alListo: function (r) {
              if (window.FichaCliente && window.FichaCliente.registrarEnviado) window.FichaCliente.registrarEnviado(cOp.id, pie, r.miniatura);
            }
          }).catch(function (e) { toast(e && e.message ? e.message : 'No se pudo enviar la imagen', 'warn'); })
            .then(function () { if (document.body.contains(acc)) { acc.disabled = false; acc.textContent = 'Enviar imagen comparativa (' + msgOp.productos.length + ')'; } });
        }
      }
      else if (a === 'reiniciar-ctx') {
        var cR = convSel();
        if (!cR || !window._slDb) return;
        var ahora = Date.now();
        var resetData = { contextoDesde: ahora, humano: false, humanoMotivo: '', ia: { dia: '', usos: 0 } };
        window._slDb.collection('wa_conversations').doc(cR.id).update(resetData).then(function () {
          cR.contextoDesde = ahora;
          cR.humano = false;
          cR.humanoMotivo = '';
          cR.ia = { dia: '', usos: 0 };
          pintarCabecera();
          toast('Bot reiniciado (contexto y límite diario). El historial sigue intacto.', 'success');
        }, function () {
          toast('No se pudo reiniciar el bot', 'warn');
        });
      }
      else if (a === 'ver-img') {
        var src = acc.getAttribute('src');
        if (src && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(src)) {
          var lb = document.createElement('div');
          lb.className = 'wa-img-modal';
          lb.innerHTML = '<button type="button" class="wa-img-cerrar" aria-label="Cerrar">Cerrar</button><img src="' + src + '" alt="Cotización ampliada">';
          var cerrar = function () { lb.remove(); document.removeEventListener('keydown', onEsc); };
          var onEsc = function (e) { if (e.key === 'Escape') cerrar(); };
          lb.addEventListener('click', function (e) { if (e.target === lb || e.target.classList.contains('wa-img-cerrar')) cerrar(); });
          document.addEventListener('keydown', onEsc);
          document.body.appendChild(lb);
        }
      }
      else if (a === 'cotizar') cotizarParaCliente();
      else if (a === 'copiar-num') copiarNumero();
    });
    panel.addEventListener('change', function (ev) {
      if (ev.target && ev.target.id === 'waPlClave') { _plClave = ev.target.value; _plParams = null; ev.target.blur(); pintarPlantilla(); }
    });
    panel.addEventListener('input', function (ev) {
      if (ev.target && ev.target.id === 'waBuscar') { _busqueda = ev.target.value || ''; renderLista(); }
      if (ev.target && ev.target.id === 'waBuscarHiloIn') { _buscarHilo = ev.target.value || ''; _hitActual = 0; marcarHits(); }
      if (ev.target && ev.target.hasAttribute && ev.target.hasAttribute('data-pl-i') && _plParams) {
        _plParams[Number(ev.target.getAttribute('data-pl-i'))] = ev.target.value;
        var vi = $('waPlVista'); if (vi && window.WhatsAppEnvio) vi.textContent = window.WhatsAppEnvio.textoPlantilla(_plClave, _plParams);
        var be = document.querySelector('[data-accion="enviar-plantilla"]'); if (be) be.disabled = _plParams.some(function (x) { return !String(x || '').trim(); });
      }
      if (ev.target && ev.target.id === 'waTexto') { autoAlto(ev.target); if (!ev.target.value) _rapidoUsado = ''; }
    });
    // Enter envía; Shift + Enter, salto de línea (como en WhatsApp Web).
    panel.addEventListener('keydown', function (ev) {
      if (ev.target && ev.target.id === 'waTexto' && ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); enviarTexto(); }
      if (ev.target && ev.target.id === 'waBuscarHiloIn') {
        if (ev.key === 'Enter') { ev.preventDefault(); _hitActual += ev.shiftKey ? -1 : 1; marcarHits(); }
        else if (ev.key === 'Escape') { ev.preventDefault(); cerrarBuscarHilo(); }
      }
    });
    // Atajos fuera de los campos de texto: E cerrar, P posponer, J/K siguiente
    // y anterior, / buscar.
    document.addEventListener('keydown', function (ev) {
      if (ev.metaKey || ev.ctrlKey || ev.altKey || panel.hidden || !panel.offsetParent) return;
      var t = ev.target, tag = t && t.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
      if (document.querySelector('.wa-img-modal, .fc-cartas-fondo, .bj-menu')) return;
      var k = ev.key.toLowerCase();
      if (k === '/') { var bus = $('waBuscar'); if (bus) { ev.preventDefault(); bus.focus(); } return; }
      if (k === 'j' || k === 'k') {
        var vis = listaVisible();
        if (!vis.length) return;
        var i = -1;
        for (var n = 0; n < vis.length; n++) if (vis[n].id === _sel) i = n;
        var sig = vis[Math.min(vis.length - 1, Math.max(0, i + (k === 'j' ? 1 : -1)))] || vis[0];
        ev.preventDefault();
        if (sig && sig.id !== _sel) abrir(sig.id);
        return;
      }
      var c = convSel();
      if (!c || !window.BandejaChat) return;
      if (k === 'e') { ev.preventDefault(); if (bandejaDe(c) === 'cerrado') window.BandejaChat.accion('reabrir', null, c); else window.BandejaChat.cerrar(c); }
      else if (k === 'p') { var bp = document.querySelector('[data-bandeja="posponer-menu"]'); if (bp) { ev.preventDefault(); window.BandejaChat.accion('posponer-menu', bp, c); } }
    });
  }

  function avisoCifrado() {
    var av = $('waAvisoCifrado');
    if (!av || !window.PiiCrypto) return;
    try { av.hidden = !window.PiiCrypto.status().enabled; } catch (e) {}
  }

  // ── Montaje ─────────────────────────────────────────────────
  window._mountWhatsApp = function () {
    if (_montado) return;
    if (!window._slDb || !window._slAuth || !window._slAuth.currentUser) return;
    if (window._slUserIsLite) return;
    var panel = $('panel-wa');
    var tab = $('tab-wa');
    if (!panel || !tab) return;
    _montado = true;

    tab.hidden = false;
    panel.innerHTML = panelHtml();
    enlazar(panel);
    pintarBotonAvisos();
    pintarContexto();
    avisoCifrado();
    if (window.PiiCrypto && window.PiiCrypto.onChange) window.PiiCrypto.onChange(avisoCifrado);

    // Las horas relativas ("Ayer") y el estado de la ventana se refrescan solos.
    setInterval(function () { if (_convs.length) { renderLista(); if (_sel) pintarCabecera(); } }, 60000);

    window._slDb.collection('config').doc('reparto').onSnapshot(function (snap) {
      _repartoActivo = !!(snap.exists && snap.data().activo === true);
    }, function () { _repartoActivo = null; });
    escucharLista();
    if (window.RespuestasRapidas) window.RespuestasRapidas.escuchar();
    // Propuestas abiertas del equipo y confirmaciones de hoy, en vivo: la lista
    // marca "Listo para responder" y avisa cuando se cierra un pendiente.
    if (window.PropuestasDB) window.PropuestasDB.escuchar();
    if (window.VecinosDB && window.VecinosDB.escuchar) window.VecinosDB.escuchar();
  };
  // Un archivo se descargó o cambió la cita (ui/chat-medios.js)
  document.addEventListener('sl:wa-medios', function () {
    if (!_montado || !_sel) return;
    var box = $('waCita'), ci = window.ChatMedios && window.ChatMedios.respondiendo();
    if (box) {
      box.hidden = !ci;
      box.innerHTML = ci ? '<span><b>Respondiendo a</b> ' + window.esc(ci.texto) + '</span><button type="button" data-accion="soltar-cita" aria-label="Quitar la cita">Quitar</button>' : '';
    }
    renderHilo();
  });
  // Notas o modo "Nota" (ui/bandeja-chat.js)
  document.addEventListener('sl:wa-bandeja', function () {
    if (!_montado || !_sel) return;
    var nota = window.BandejaChat && window.BandejaChat.modoNota();
    var caja = $('waCaja'), ta = $('waTexto'), bn = document.querySelector('[data-accion="modo-nota"]'), env = document.querySelector('[data-accion="enviar"]');
    if (caja) caja.classList.toggle('bj-en-nota', !!nota);
    if (ta) ta.placeholder = nota ? 'Nota para el equipo (el cliente no la ve)…' : 'Escribe un mensaje o / para respuestas rápidas';
    if (bn) bn.setAttribute('aria-pressed', String(!!nota));
    if (env) env.innerHTML = nota ? 'Guardar nota' : ico('wa', 16) + 'Enviar';
    pintarCabecera();
    renderHilo();
  });
  ['sl:propuestas', 'sl:vecinos'].forEach(function (n) {
    document.addEventListener(n, function () { if (_montado && _convs.length) { renderLista(); if (_sel) pintarBorrador(); } });
  });

  // La ficha del cliente cambió (datos leídos, venta, pago): la etiqueta de
  // etapa de la lista se pone al día.
  document.addEventListener('sl:ficha', function () { if (_montado) { renderLista(); if (_sel) renderHilo(); } });

  // Para ui/seguimiento.js: los chats que nadie ha abierto y abrir uno.
  window.WaInbox = {
    mascotaIa: mascotaIa,
    marcarRespondido: marcarRespondido,
    resolverBorrador: resolverBorrador, // ui/propuesta.js al enviar
    sinRespuesta: sinRespuesta,
    convs: function () { return _convs.slice(); },
    actual: function () { return convSel(); },
    soyJefe: function () { return soyJefe(); },
    abrir: function (waId) {
      var tab = $('tab-wa');
      if (tab) tab.click(); else if (window.switchTab) switchTab('wa');
      abrir(waId);
    }
  };
})();
