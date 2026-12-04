// ============================================================
// PRIMEROS PASOS — las carpetas de tu asistente
// ============================================================
// El asistente de la tienda necesita "carpetas" para trabajar: la lista de
// precios, lo que hay en bodega, las listas de los vecinos, la marca y los
// medios de pago, y el WhatsApp. Cada carpeta le enseña algo que se ve
// (cotizar, decir "lo tengo", conseguir con un vecino…). El estado de cada
// una sale de los datos reales de la app, nunca de una marca a mano: si la
// lista se pone vieja, la carpeta lo dice.
//
// Se abre sola la primera vez que alguien entra con el catálogo vacío;
// después, desde Más → Primeros pasos.
//
// Globales que expone (window.*):
//   PrimerosPasos.abrir()      — abre la vista
//   PrimerosPasos.estado()     — [{ id, estado, dias }] de las 5 carpetas
//   PrimerosPasos.carpetas()   — las 5 carpetas completas (las usa el asistente de arranque)
//   PrimerosPasos.ir(id)       — lleva a donde se entrega esa carpeta
//
// Depende de: ui.js (switchTab, showToast), domain.js (esc),
//             services.js (CATALOG), ui/oferta-ui.js (fecha de la lista),
//             infrastructure/vecinos-db.js, ui/tienda-app.js, domain/empresa.js,
//             infrastructure/whatsapp-api.js, ui/bodega.js, ui/mi-empresa.js
// Requiere DOM: .pv (crea #panel-pasos)
// Estilos: styles/primeros-pasos.css
// ============================================================
(function () {
  'use strict';

  var DIA = 86400000;
  var LS_OMITIR = 'pc_pasos_omitir';
  var LS_VISTO = 'pc_pasos_visto';
  var _stock = null; // { contados: n } del inventario local

  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function $(id) { return document.getElementById(id); }
  function rol() { return window._slUserRol || ''; }
  function esJefe() { return rol() === 'jefe' || rol() === 'admin'; }
  function leer(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function guardar(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function dias(fecha) {
    var t = typeof fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? Date.parse(fecha + 'T12:00:00-05:00') : Date.parse(fecha);
    return isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / DIA)) : null;
  }
  function nProductos() {
    var c = typeof CATALOG !== 'undefined' && Array.isArray(CATALOG) ? CATALOG : [];
    return c.filter(function (p) { return p && p.sku !== '55002'; }).length;
  }

  // ── Las carpetas y su estado real ───────────────────────────
  // estado: 'falta' | 'vieja' | 'lista' | 'despues' | 'jefe'
  function carpetas() {
    var omitir = leer(LS_OMITIR);
    var out = [];

    var n = nProductos();
    var dl = window.OfertaUI && OfertaUI.fechaLista ? dias(OfertaUI.fechaLista()) : null;
    out.push({
      id: 'lista', titulo: 'Tu lista de precios', ensena: 'Con ella cotizo y respondo precios.',
      estado: !n ? 'falta' : dl !== null && dl > 7 ? 'vieja' : 'lista', dias: dl,
      detalle: n ? n.toLocaleString('es-CO') + ' productos' + (dl === null ? '' : dl === 0 ? ' · de hoy' : ' · de hace ' + dl + (dl === 1 ? ' día' : ' días')) : 'PDF, Excel o una foto de la lista',
      accion: 'Darle mi lista', sabe: n ? 'Cotizar tus ' + n.toLocaleString('es-CO') + ' productos' : ''
    });

    var cont = _stock ? _stock.contados : 0;
    out.push({
      id: 'bodega', titulo: 'Lo que tienes en bodega', ensena: 'Así puedo decir "lo tengo" solo cuando es cierto.',
      estado: cont ? 'lista' : omitir.indexOf('bodega') >= 0 ? 'despues' : 'falta',
      detalle: cont ? cont + (cont === 1 ? ' producto contado' : ' productos contados') : 'Cuéntalo cuando quieras, o al vender',
      accion: 'Contar mi bodega', omitible: true, sabe: cont ? 'Decir "lo tengo" en ' + cont + ' productos' : ''
    });

    var ls = window.VecinosDB ? VecinosDB.listas() : [];
    var dv = ls.reduce(function (m, l) { var d = dias(l.fecha); return d === null ? m : m === null ? d : Math.min(m, d); }, null);
    out.push({
      id: 'vecinos', titulo: 'Listas de tus vecinos', ensena: 'Sé dónde conseguir lo que no tienes.',
      estado: !ls.length ? 'falta' : dv !== null && dv > 2 ? 'vieja' : 'lista', dias: dv,
      detalle: ls.length ? ls.length + (ls.length === 1 ? ' lista' : ' listas') + (dv === null ? '' : dv === 0 ? ' · la más nueva es de hoy' : ' · la más nueva tiene ' + dv + (dv === 1 ? ' día' : ' días')) : 'Las que te mandan por WhatsApp',
      accion: 'Darle una lista', sabe: ls.length ? 'Conseguir con ' + ls.length + (ls.length === 1 ? ' vecino' : ' vecinos') : ''
    });

    var logo = !!leer('sl_custom_logo');
    var medios = window.Empresa && Empresa.mediosPago ? Empresa.mediosPago() : [];
    out.push({
      id: 'marca', titulo: 'Tu marca y cómo te pagan', ensena: 'Mis cotizaciones salen con tu logo y sé cómo te pagan.',
      estado: logo ? 'lista' : 'falta',
      detalle: (logo ? 'Logo listo' : 'Falta el logo') + ' · ' + medios.length + (medios.length === 1 ? ' medio de pago' : ' medios de pago'),
      accion: 'Subir mi logo', sabe: logo ? 'Cotizar con tu marca' : ''
    });

    var wa = !!(window.WaApi && WaApi.activa && WaApi.activa());
    out.push({
      id: 'whatsapp', titulo: 'Tu WhatsApp', ensena: 'Atiendo a tus clientes cuando tú no puedes.',
      estado: wa ? 'lista' : esJefe() ? 'falta' : 'jefe',
      detalle: wa ? 'Conectado' : esJefe() ? 'Se conecta una vez, en Mi empresa' : 'Lo conecta el dueño de la tienda',
      accion: 'Conectar WhatsApp', sabe: wa ? 'Responder por WhatsApp' : ''
    });
    return out;
  }

  // Lo que el asistente dice, según la primera carpeta que falta
  function frase(cs) {
    var f = cs.filter(function (c) { return c.estado === 'falta' || c.estado === 'vieja'; })[0];
    if (!f) return 'Tengo todo lo que necesito. Te aviso cuando una carpeta se ponga vieja.';
    if (f.estado === 'vieja') return f.id === 'lista' ? 'Tu lista tiene ' + f.dias + ' días. Con precios viejos no le doy precio a nadie. ¿Me pasas la nueva?' : 'Las listas de tus vecinos ya tienen ' + f.dias + ' días. ¿Me pasas las de hoy?';
    return {
      lista: 'Pásame tu lista de precios y empiezo a cotizar.',
      bodega: 'Cuéntame qué tienes en bodega para decir "lo tengo" sin mentirle a nadie.',
      vecinos: 'Si me das las listas de tus vecinos, sé dónde conseguir lo que no tienes.',
      marca: 'Dame tu logo y tus cotizaciones salen con tu marca.',
      whatsapp: 'Conecta tu WhatsApp y atiendo a tus clientes cuando tú no puedes.'
    }[f.id];
  }

  // ── El personaje (diseño propio: una carpeta con cara) ──────
  function personaje(cls) {
    return '<svg class="pp-asis' + (cls ? ' ' + cls : '') + '" viewBox="0 0 96 96" aria-hidden="true">' +
      '<path class="pp-asis-pest" d="M20 26c0-4.4 3.6-8 8-8h14c2.4 0 4.6 1.1 6.1 2.9L52 26z"/>' +
      '<rect class="pp-asis-cuerpo" x="14" y="24" width="68" height="56" rx="16"/>' +
      '<g class="pp-asis-cara"><circle class="pp-asis-ojo" cx="38" cy="50" r="4.2"/><circle class="pp-asis-ojo" cx="58" cy="50" r="4.2"/>' +
      '<path class="pp-asis-boca" d="M41 62c4.2 3.4 9.8 3.4 14 0" fill="none" stroke-width="3.2" stroke-linecap="round"/></g>' +
    '</svg>';
  }

  var TXT_ESTADO = { falta: 'Falta', vieja: '', lista: 'Al día', despues: 'Después', jefe: 'La conecta el jefe' };
  function chip(c) {
    var t = c.estado === 'vieja' ? 'Tiene ' + c.dias + (c.dias === 1 ? ' día' : ' días') : TXT_ESTADO[c.estado];
    return '<span class="pp-chip pp-chip-' + c.estado + '">' + esc(t) + '</span>';
  }

  // ── Pintar ─────────────────────────────────────────────────
  function panel() {
    var p = $('panel-pasos');
    if (p) return p;
    var pv = document.querySelector('.pv');
    if (!pv) return null;
    p = document.createElement('div');
    p.id = 'panel-pasos';
    p.className = 'ivapanel pp';
    p.style.display = 'none';
    pv.appendChild(p);
    p.addEventListener('click', alClic);
    return p;
  }

  var _antes = -1;
  function pintar() {
    var p = panel();
    if (!p) return;
    var cs = carpetas();
    var listas = cs.filter(function (c) { return c.estado === 'lista'; }).length;
    var sigue = cs.filter(function (c) { return c.estado === 'falta' || c.estado === 'vieja'; })[0];
    var sabe = cs.map(function (c) { return c.sabe; }).filter(Boolean);
    var subio = _antes >= 0 && listas > _antes;
    _antes = listas;
    p.innerHTML =
      '<div class="pp-caja">' +
        '<aside class="pp-arte">' +
          '<div class="pp-quien">' + personaje(subio ? 'pp-asiente' : '') + '<div><b>Tu asistente</b><small>Trabaja con lo que le das</small></div></div>' +
          '<p class="pp-frase" aria-live="polite">' + esc(frase(cs)) + '</p>' +
          '<div class="pp-progreso"><div class="pp-prog-txt"><span>Me has dado</span><b>' + listas + ' de ' + cs.length + ' carpetas</b></div>' +
            '<div class="pp-barra" role="progressbar" aria-valuemin="0" aria-valuemax="' + cs.length + '" aria-valuenow="' + listas + '"><i style="--pp-avance:' + (listas / cs.length) + '"></i></div></div>' +
          (sabe.length ? '<ul class="pp-sabe" aria-label="Lo que ya sé hacer">' + sabe.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>' : '<p class="pp-sabe-vacio">Todavía no sé hacer nada por ti.</p>') +
        '</aside>' +
        '<section class="pp-carpetas" aria-labelledby="ppTitulo">' +
          '<header class="pp-cab"><h2 id="ppTitulo">Dale tus carpetas</h2><p>Cada una le enseña algo nuevo. Las puedes cambiar cuando quieras.</p></header>' +
          '<ul class="pp-lista">' + cs.map(function (c) {
            var prota = sigue && sigue.id === c.id;
            var puede = c.estado !== 'jefe';
            return '<li class="pp-carpeta pp-' + c.estado + (prota ? ' pp-prota' : '') + '">' +
              '<button type="button" class="pp-carpeta-btn" data-pp="' + esc(c.id) + '"' + (puede ? '' : ' disabled') + '>' +
                '<span class="pp-carpeta-top"><b>' + esc(c.titulo) + '</b>' + chip(c) + '</span>' +
                '<span class="pp-ensena">' + esc(c.ensena) + '</span>' +
                '<span class="pp-detalle">' + esc(c.detalle) + '</span>' +
              '</button>' +
              (prota ? '<div class="pp-acciones"><button type="button" class="pp-btn pp-btn-tinta" data-pp="' + esc(c.id) + '">' + esc(c.estado === 'vieja' ? 'Darle la nueva' : c.accion) + '</button>' +
                (c.omitible && c.estado === 'falta' ? '<button type="button" class="pp-btn pp-btn-suave" data-pp-omitir="' + esc(c.id) + '">Lo cuento después</button>' : '') + '</div>' : '') +
            '</li>';
          }).join('') + '</ul>' +
        '</section>' +
      '</div>' +
      (sigue ? '<div class="pp-pulgar"><button type="button" class="pp-btn pp-btn-tinta" data-pp="' + esc(sigue.id) + '">' + esc(sigue.estado === 'vieja' ? 'Darle la nueva' : sigue.accion) + '</button></div>' : '');
  }

  // ── Acciones: cada carpeta lleva a donde se entrega ────────
  function ir(id) {
    var toast = window.showToast || function () {};
    if (id === 'lista') {
      if (window.ImportarListaUI && ImportarListaUI.abrir) { ImportarListaUI.abrir({ modo: 'catalogo' }); return; }
      switchTab('c');
      setTimeout(function () { var b = $('ci-import-trigger'); if (b) b.focus(); }, 300);
      toast('Sube tu lista con "Subir lista" o el lector de PDF', 'info');
    } else if (id === 'bodega') {
      switchTab('inv');
    } else if (id === 'vecinos') {
      if (window.ImportarListaUI && ImportarListaUI.abrir) { ImportarListaUI.abrir({ modo: 'vecino' }); return; }
      if (window.Bodega && Bodega.abrir) Bodega.abrir('proveedores');
      else toast('Las listas de vecinos se cargan en Bodega → Proveedores', 'info');
    } else if (id === 'marca') {
      if (!leer('sl_custom_logo') && typeof window.openSettings === 'function') openSettings();
      else if (esJefe()) switchTab('empresa');
      else toast('Los medios de pago los configura el jefe en Mi empresa', 'info');
    } else if (id === 'whatsapp') {
      if (esJefe()) switchTab('empresa');
    }
  }
  function alClic(e) {
    var om = e.target.closest('[data-pp-omitir]');
    if (om) { var o = leer(LS_OMITIR); guardar(LS_OMITIR, o + ' ' + om.getAttribute('data-pp-omitir')); pintar(); return; }
    var b = e.target.closest('[data-pp]');
    if (b && !b.disabled) ir(b.getAttribute('data-pp'));
  }

  // ── Datos que cambian solos ────────────────────────────────
  function leerStock() {
    if (!window.TiendaApp || !TiendaApp.listo) return;
    TiendaApp.listo.then(function (db) {
      var n = 0;
      try {
        if (db.contados) n = Object.keys(db.contados() || {}).length;
        else { var s = db.stock() || {}; n = Object.keys(s).filter(function (k) { return s[k] > 0; }).length; }
      } catch (e) {}
      _stock = { contados: n };
      if (visible()) pintar();
    }, function () {});
  }
  function visible() { var p = $('panel-pasos'); return !!p && p.style.display !== 'none'; }

  function abrir() { guardar(LS_VISTO, '1'); switchTab('pasos'); }

  if (typeof window.switchTab === 'function') {
    var original = window.switchTab;
    var envuelta = function (t) {
      if (t === 'pasos') panel();
      var r = original.apply(this, arguments);
      if (t === 'pasos') {
        pintar();
        leerStock();
        if (window.OfertaUI && OfertaUI.cargar) OfertaUI.cargar().then(function () { if (visible()) pintar(); }, function () {});
        if (window.VecinosUI && VecinosUI.cargar) VecinosUI.cargar();
      }
      return r;
    };
    envuelta._riel = original._riel;
    envuelta._cotCat = original._cotCat;
    window.switchTab = envuelta;
  }
  document.addEventListener('sl:vecinos', function () { if (visible()) pintar(); });
  document.addEventListener('sl:existencias', function () { leerStock(); });
  document.addEventListener('sl:catalogo', function () { if (visible()) pintar(); });

  // La primera vez, con el catálogo vacío, se abre sola
  function quizasAbrir() {
    if (leer(LS_VISTO) || !rol() || rol() === 'bodega') return;
    setTimeout(function () {
      // El jefe nuevo empieza por el asistente de arranque (ui/arranque.js)
      if (window.Arranque && window.Arranque.pendiente()) return;
      if (!nProductos() && !leer(LS_VISTO)) abrir();
    }, 2500);
  }
  document.addEventListener('sl:rol', quizasAbrir);

  // En celular: una entrada en la hoja "Más" (ui/mobile-nav.js), con listener, sin onclick
  function entradaMovil() {
    var g = document.querySelector('.mobsheet-grid');
    if (!g || document.getElementById('mobPasos')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'mobsheet-item'; b.id = 'mobPasos';
    b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/></svg>Primeros pasos';
    b.addEventListener('click', function () { if (window._mobSheet) window._mobSheet('tab:pasos'); else abrir(); });
    g.insertBefore(b, g.firstChild);
  }
  function iniciar() { panel(); entradaMovil(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();

  window.PrimerosPasos = { abrir: abrir, carpetas: carpetas, ir: ir, estado: function () { return carpetas().map(function (c) { return { id: c.id, estado: c.estado, dias: c.dias }; }); } };
})();
