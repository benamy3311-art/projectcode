// ════════════════════════════════════════════════════════════════════
// PROJECTCODE · NAVEGACIÓN MÓVIL NATIVA (Chat-First · ≤ 1024px)
// ────────────────────────────────────────────────────────────────────
// Re-estructuración móvil alineada con ui/riel.js y GUSTO.md / MOVIL.md:
//   - Prioriza Chats (wa) como pantalla principal para asesores y jefes.
//   - Adapta barra inferior y hoja "Ir a" según el rol (asesor, jefe,
//     bodega, Lite) sin duplicar lógica de negocio.
//   - Organiza todas las funciones de PC en listas limpias por grupo
//     (VENTAS, OPERACIÓN, HERRAMIENTAS, EMPRESA Y CUENTA).
//   - En escritorio (≥ 1025px) el chrome móvil está oculto por CSS y
//     manda ui/riel.js sin cambios.
// ════════════════════════════════════════════════════════════════════
(function () {
  'use strict';

  var MOB = window.matchMedia ? window.matchMedia('(max-width: 1024px)') : { matches: false };

  var TITLES = {
    wa: 'Chats',
    seg: 'Seguimiento',
    q: 'Cotización',
    c: 'Catálogo',
    ven: 'Vender',
    jefe: 'Resumen del día',
    bodega: 'Bodega',
    inv: 'Inventario',
    rem: 'Recogidas',
    cuadre: 'Caja',
    cierre: 'Cierre de caja',
    supervision: 'Supervisar chats',
    i: 'Calculadora IVA',
    cmp: 'Comparar',
    cambios: 'Cambios de precios',
    empresa: 'Mi empresa',
    pasos: 'Primeros pasos',
    adminhub: 'Administración',
    registro: 'Registro de cambios',
    errores: 'Errores de la app',
    pdf: 'Parser PDF',
    admin: 'Usuarios',
    metrics: 'Métricas'
  };

  var ICO = {
    wa: '<path d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z"/>',
    seg: '<path d="M12 7v5l3 2"/><circle cx="12" cy="12" r="9"/>',
    q: '<path d="M7 3h8l4 4v14H7z"/><path d="M15 3v4h4M10 12h6M10 16h4"/>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
    c: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    ven: '<path d="M6 6h15l-1.5 9h-12z"/><path d="M6 6L5 3H2"/><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/>',
    more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
    jefe: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    bodega: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
    rem: '<path d="M3 7h13v10H3zM16 10h3l2 3v4h-5"/><circle cx="7" cy="18" r="1.6"/><circle cx="17.5" cy="18" r="1.6"/>',
    cuadre: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/>',
    hist: '<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4M12 8v4l3 2"/>',
    clientes: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c1.2-3.3 3.8-5 7-5s5.8 1.7 7 5"/>',
    iva: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01"/>',
    cmp: '<rect x="3" y="4" width="7" height="16" rx="1.5"/><rect x="14" y="4" width="7" height="16" rx="1.5"/>',
    cambios: '<path d="M9 2h6a1 1 0 011 1v1h1a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2h1V3a1 1 0 011-1z"/><path d="M9 12h6M9 16h4"/>',
    empresa: '<path d="M4 21V5a1 1 0 011-1h9a1 1 0 011 1v16M15 9h4a1 1 0 011 1v11M2 21h20M8 8h3M8 12h3M8 16h3"/>',
    admin: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0113 0M16 4.5a3.5 3.5 0 010 7M18 14a6 6 0 013.5 6"/>',
    errores: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17h.01"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 01-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 010-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 014 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 010 4h-.1a1.7 1.7 0 00-1.5 1z"/>',
    logout: '<path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
    chev: '<polyline points="9 18 15 12 9 6"/>'
  };

  var SIN_PESTANA = ['jefe', 'seg', 'empresa', 'pagos', 'supervision', 'bodega', 'registro', 'errores', 'pasos', 'cierre'];
  var _vistaActual = 'wa';
  var _inicioPuesto = false;

  function $(id) { return document.getElementById(id); }
  function esc2(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s); }
  function rol() { return window._slUserRol || ''; }
  function esJefe() { return rol() === 'jefe' || rol() === 'admin'; }
  function esBodega() { return rol() === 'bodega'; }
  function esLite() { return !!window._slUserIsLite || document.body.classList.contains('lite-user'); }
  function svg(n) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (ICO[n] || ICO.q) + '</svg>'; }

  function nombreRol() {
    var r = rol();
    if (r === 'admin') return 'Administrador';
    if (r === 'jefe') return 'Jefe';
    if (r === 'bodega') return 'Bodega';
    if (esLite()) return 'Lite';
    return r ? 'Asesor' : '';
  }

  // Espeja la misma disponibilidad de ui/riel.js para respetar permisos y plan
  function vistaDisponible(vista) {
    if (vista === 'jefe') return !!rol() && !esBodega();
    if (vista === 'bodega') return (esJefe() || esBodega()) && !!window.Bodega;
    if (vista === 'seg') return !!window.Seguimiento && !esBodega() && !esLite();
    if (vista === 'arranque') return esJefe() && !!window.Arranque;
    if (vista === 'pasos') return !!window.PrimerosPasos && !esBodega();
    if (vista === 'cierre') return !!window.CierreCajaUI && !!rol() && !esBodega() && !esLite();
    if (vista === 'empresa') return esJefe() && !!window.MiEmpresa;
    if (vista === 'registro') return esJefe() && !!window.Registro;
    if (vista === 'errores') return esJefe() && !!window.ErroresPanel;
    if (vista === 'supervision') return esJefe() && !!window.Supervisar && vistaDisponible('wa');
    if (vista === 'i' && typeof window.cobraIva === 'function' && !window.cobraIva()) return false;
    var t = document.getElementById('tab-' + vista);
    if (!t || t.hidden) return false;
    var cs = window.getComputedStyle(t);
    return t.style.display !== 'none' && cs.display !== 'none';
  }

  function leerBadge(id) {
    var el = $(id);
    if (!el || el.hidden || el.style.display === 'none') return 0;
    var n = parseInt((el.textContent || '').trim(), 10);
    return isNaN(n) ? 0 : n;
  }

  function contarBadge(clave) {
    if (clave === 'wa') return leerBadge('waBadge');
    if (clave === 'rem') return leerBadge('remBadge');
    if (clave === 'seg') return window.Seguimiento && window.Seguimiento.contar ? window.Seguimiento.contar() : 0;
    if (clave === 'wa-listos') return window.PropuestaUI && window.PropuestaUI.nuevosListos ? window.PropuestaUI.nuevosListos().length : 0;
    return 0;
  }

  function destinosBarra() {
    if (esBodega()) {
      return [
        { id: 'bodega', ico: 'bodega', lbl: 'Bodega', act: "tab:bodega" },
        { id: 'inv', ico: 'bodega', lbl: 'Inventario', act: "tab:inv" },
        { id: 'rem', ico: 'rem', lbl: 'Recogidas', act: "tab:rem", badge: 'rem' },
        { id: 'c', ico: 'c', lbl: 'Catálogo', act: "tab:c" },
        { id: 'more', ico: 'more', lbl: 'Más', act: 'sheet' }
      ];
    }
    var conWa = !esLite() && (vistaDisponible('wa') || !rol());
    var conSeg = vistaDisponible('seg');
    var conVen = vistaDisponible('ven');
    if (conWa) {
      return [
        { id: 'wa', ico: 'wa', lbl: 'Chats', act: 'tab:wa', badge: 'wa' },
        conSeg
          ? { id: 'seg', ico: 'seg', lbl: 'Seguimiento', act: 'tab:seg', badge: 'seg', soft: true }
          : { id: 'c', ico: 'c', lbl: 'Catálogo', act: 'tab:c' },
        { id: 'form', ico: 'plus', lbl: 'Cotizar', act: 'form', center: true },
        conVen
          ? { id: 'ven', ico: 'ven', lbl: 'Vender', act: 'tab:ven' }
          : { id: 'q', ico: 'q', lbl: 'Cotización', act: 'tab:q' },
        { id: 'more', ico: 'more', lbl: 'Más', act: 'sheet', badge: 'rem', soft: true }
      ];
    }
    return [
      { id: 'q', ico: 'q', lbl: 'Cotización', act: 'tab:q' },
      { id: 'c', ico: 'c', lbl: 'Catálogo', act: 'tab:c' },
      { id: 'form', ico: 'plus', lbl: 'Cotizar', act: 'form', center: true },
      conVen
        ? { id: 'ven', ico: 'ven', lbl: 'Vender', act: 'tab:ven' }
        : { id: 'cuadre', ico: 'cuadre', lbl: 'Caja', act: 'tab:cuadre' },
      { id: 'more', ico: 'more', lbl: 'Más', act: 'sheet', badge: 'rem', soft: true }
    ];
  }

  function pintarBarra() {
    var nav = $('mobNav');
    if (!nav) return;
    var items = destinosBarra();
    nav.innerHTML = items.map(function (it) {
      var cls = 'mobnav-item' + (it.center ? ' mobnav-center' : '');
      var onclick = it.act === 'form'
        ? '_mobOpenForm()'
        : it.act === 'sheet'
          ? '_mobToggleSheet()'
          : "_mobGo('" + it.id + "')";
      var icoHtml = it.center
        ? '<span class="mobnav-fab">' + svg(it.ico) + '</span>'
        : '<span class="mobnav-ico">' + svg(it.ico) + '</span>';
      var badgeHtml = it.badge
        ? '<span class="mobnav-badge' + (it.soft ? ' mobnav-badge-soft' : '') + '" data-mob-badge="' + it.badge + '" style="display:none"></span>'
        : '';
      return '<button class="' + cls + '" type="button" data-nav="' + it.id + '" onclick="' + onclick + '">' +
        icoHtml +
        '<span class="mobnav-lbl">' + esc2(it.lbl) + '</span>' +
        badgeHtml +
        '</button>';
    }).join('');
    syncNav(_vistaActual);
    actualizarBadges();
  }

  function gruposHoja() {
    var rJefe = esJefe();
    var rBodega = esBodega();
    var lite = esLite();
    var grupos = [];

    if (!rBodega) {
      var ventas = [];
      if (vistaDisponible('jefe')) ventas.push({ act: 'tab:jefe', ico: 'jefe', lbl: rJefe ? 'Resumen del día' : 'Mi resumen', vista: 'jefe' });
      if (vistaDisponible('wa')) ventas.push({ act: 'tab:wa', ico: 'wa', lbl: 'Chats', vista: 'wa', badge: 'wa' });
      if (vistaDisponible('seg')) ventas.push({ act: 'tab:seg', ico: 'seg', lbl: 'Seguimiento', vista: 'seg', badge: 'seg' });
      ventas.push({ act: 'tab:q', ico: 'q', lbl: 'Cotización actual', vista: 'q' });
      if (vistaDisponible('c')) ventas.push({ act: 'tab:c', ico: 'c', lbl: 'Catálogo', vista: 'c' });
      if (vistaDisponible('ven')) ventas.push({ act: 'tab:ven', ico: 'ven', lbl: 'Nueva venta', vista: 'ven' });
      if (!lite) {
        ventas.push({ act: 'hist', ico: 'hist', lbl: 'Historial de cotizaciones' });
        if (vistaDisponible('ven')) {
          ventas.push({ act: 'histven', ico: 'hist', lbl: 'Historial de ventas' });
          ventas.push({ act: 'clientes', ico: 'clientes', lbl: 'Clientes' });
        }
      }
      if (ventas.length) grupos.push({ titulo: 'Ventas', items: ventas });
    }

    var op = [];
    if (vistaDisponible('cuadre')) op.push({ act: 'tab:cuadre', ico: 'cuadre', lbl: 'Caja', vista: 'cuadre' });
    if (vistaDisponible('cierre')) op.push({ act: 'tab:cierre', ico: 'cuadre', lbl: 'Cierre de caja', vista: 'cierre' });
    if (vistaDisponible('rem')) op.push({ act: 'tab:rem', ico: 'rem', lbl: 'Recogidas', vista: 'rem', badge: 'rem' });
    if (vistaDisponible('bodega')) op.push({ act: 'tab:bodega', ico: 'bodega', lbl: 'Bodega', vista: 'bodega' });
    if (vistaDisponible('inv')) op.push({ act: 'tab:inv', ico: 'bodega', lbl: 'Inventario', vista: 'inv' });
    if (vistaDisponible('supervision')) op.push({ act: 'tab:supervision', ico: 'wa', lbl: 'Supervisar chats', vista: 'supervision' });
    if (op.length) grupos.push({ titulo: 'Operación', items: op });

    var herr = [];
    if (vistaDisponible('i')) herr.push({ act: 'tab:i', ico: 'iva', lbl: 'Calculadora IVA', vista: 'i' });
    if (vistaDisponible('cmp')) herr.push({ act: 'tab:cmp', ico: 'cmp', lbl: 'Comparar', vista: 'cmp' });
    if (vistaDisponible('cambios')) herr.push({ act: 'tab:cambios', ico: 'cambios', lbl: 'Cambios de precios', vista: 'cambios' });
    if (herr.length) grupos.push({ titulo: 'Herramientas', items: herr });

    var cuenta = [];
    if (vistaDisponible('empresa')) cuenta.push({ act: 'tab:empresa', ico: 'empresa', lbl: 'Mi empresa', vista: 'empresa' });
    if (vistaDisponible('arranque')) cuenta.push({ act: 'tab:arranque', ico: 'empresa', lbl: 'Asistente de arranque' });
    if (vistaDisponible('pasos')) cuenta.push({ act: 'tab:pasos', ico: 'empresa', lbl: 'Primeros pasos', vista: 'pasos' });
    if (vistaDisponible('adminhub')) cuenta.push({ act: 'tab:adminhub', ico: 'admin', lbl: 'Administración', vista: 'adminhub' });
    if (vistaDisponible('registro')) cuenta.push({ act: 'tab:registro', ico: 'cambios', lbl: 'Registro de cambios', vista: 'registro' });
    if (vistaDisponible('errores')) cuenta.push({ act: 'tab:errores', ico: 'errores', lbl: 'Errores de la app', vista: 'errores' });
    cuenta.push({ act: 'settings', ico: 'settings', lbl: 'Ajustes de la app' });
    cuenta.push({ act: 'logout', ico: 'logout', lbl: 'Cerrar sesión', danger: true });
    grupos.push({ titulo: 'Empresa y cuenta', items: cuenta });

    return grupos;
  }

  function pintarHoja() {
    var body = $('mobSheetBody');
    if (!body) return;
    var rolEl = $('mobSheetRol');
    if (rolEl) rolEl.textContent = nombreRol();
    var grupos = gruposHoja();
    body.innerHTML = grupos.map(function (g) {
      var filas = g.items.map(function (it) {
        var activo = it.vista && it.vista === _vistaActual;
        var n = it.badge ? contarBadge(it.badge) : 0;
        var der = n > 0
          ? '<span class="mobsheet-count">' + (n > 99 ? '99+' : n) + '</span>'
          : '<span class="mobsheet-chev">' + svg('chev') + '</span>';
        return '<button type="button" class="mobsheet-row' + (activo ? ' on' : '') + (it.danger ? ' danger' : '') +
          '" onclick="_mobSheet(\'' + it.act + '\')">' +
          '<span class="mobsheet-row-ico">' + svg(it.ico) + '</span>' +
          '<span class="mobsheet-row-lbl">' + esc2(it.lbl) + '</span>' +
          der +
          '</button>';
      }).join('');
      return '<section class="mobsheet-group">' +
        '<div class="mobsheet-group-lbl">' + esc2(g.titulo) + '</div>' +
        '<div class="mobsheet-list">' + filas + '</div>' +
        '</section>';
    }).join('');
  }

  // ── Sincroniza barra inferior + título + estado de vista ──────────
  function syncNav(tab) {
    if (!tab) return;
    _vistaActual = tab;
    document.body.setAttribute('data-vista', tab);
    if (tab !== 'wa') {
      document.body.classList.remove('mob-en-hilo');
    } else {
      var box = $('waBox');
      document.body.classList.toggle('mob-en-hilo', !!(box && box.classList.contains('con-hilo')));
    }
    var items = document.querySelectorAll('.mobnav-item[data-nav]');
    var coincide = false;
    for (var i = 0; i < items.length; i++) {
      var nav = items[i].getAttribute('data-nav');
      var on = nav === tab;
      if (on) coincide = true;
      items[i].classList.toggle('active', on);
    }
    if (!coincide) {
      var mas = document.querySelector('.mobnav-item[data-nav="more"]');
      if (mas) mas.classList.add('active');
    }
    var title = $('mtbTitle');
    if (title) {
      if (tab === 'jefe' && !esJefe()) title.textContent = 'Mi resumen';
      else if (TITLES[tab]) title.textContent = TITLES[tab];
    }
  }

  function wrapSwitchTab() {
    if (typeof window.switchTab !== 'function' || window.switchTab._mobWrapped) return;
    var orig = window.switchTab;
    var wrapped = function (t) {
      var r = orig.apply(this, arguments);
      try { syncNav(t); } catch (e) {}
      return r;
    };
    wrapped._mobWrapped = true;
    window.switchTab = wrapped;
  }

  function wrapCopyImg() {
    if (typeof window.copyImg !== 'function' || window.copyImg._mobWrapped) return;
    var orig = window.copyImg;
    var wrapped = async function () {
      var isMobile = window.matchMedia('(max-width:1024px)').matches;
      var doc = isMobile ? document.getElementById('quoteDoc') : null;
      if (doc) doc.classList.add('qexport');
      try {
        return await orig.apply(this, arguments);
      } finally {
        if (doc) doc.classList.remove('qexport');
      }
    };
    wrapped._mobWrapped = true;
    window.copyImg = wrapped;
  }

  function wrapTopNotice() {
    if (typeof window.showTopNotice === 'function' && !window.showTopNotice._mobWrapped) {
      var origShow = window.showTopNotice;
      var wShow = function () {
        var r = origShow.apply(this, arguments);
        document.body.classList.add('sl-topnotice');
        return r;
      };
      wShow._mobWrapped = true;
      window.showTopNotice = wShow;
    }
    if (typeof window.hideTopNotice === 'function' && !window.hideTopNotice._mobWrapped) {
      var origHide = window.hideTopNotice;
      var wHide = function () {
        var r = origHide.apply(this, arguments);
        document.body.classList.remove('sl-topnotice');
        return r;
      };
      wHide._mobWrapped = true;
      window.hideTopNotice = wHide;
    }
  }

  // ── Acciones de la barra inferior ─────────────────────────────────
  window._mobGo = function (id) {
    closeSheet();
    if (document.querySelector('.sb.open')) { try { closeSidebar(); } catch (e) {} }
    if (id === 'q' && typeof generateQuote === 'function'
        && typeof items !== 'undefined' && items.length) {
      try { generateQuote(true); } catch (e) {}
    }
    if (id === 'ven' && window.TiendaVender && window.TiendaVender.verNueva) {
      try { window.TiendaVender.verNueva(); } catch (e) {}
      return;
    }
    if (SIN_PESTANA.indexOf(id) >= 0) {
      try { switchTab(id); } catch (e) {}
      return;
    }
    var t = document.getElementById('tab-' + id);
    if (t && !t.hidden) { try { t.click(); } catch (e) { try { switchTab(id); } catch (e2) {} } return; }
    try { switchTab(id); } catch (e) {}
  };

  // Botón central "Cotizar": si ya estamos en q o sin productos abre el
  // formulario (.sb); si venimos de Chats y hay cotización a medias, lleva a ella
  window._mobOpenForm = function () {
    closeSheet();
    if (_vistaActual !== 'q' && typeof items !== 'undefined' && items.length) {
      window._mobGo('q');
      return;
    }
    if (_vistaActual !== 'q') {
      try { switchTab('q'); } catch (e) {}
    }
    try { toggleSidebar(); } catch (e) {}
  };

  // ── Hoja "Ir a" ───────────────────────────────────────────────────
  function openSheet() {
    var sheet = $('mobSheet'), bd = $('mobSheetBackdrop');
    if (!sheet) return;
    pintarHoja();
    if (bd) bd.classList.add('on');
    requestAnimationFrame(function () { sheet.classList.add('on'); });
    if (bd) bd.setAttribute('aria-hidden', 'false');
    sheet.setAttribute('aria-hidden', 'false');
  }

  function closeSheet() {
    var sheet = $('mobSheet'), bd = $('mobSheetBackdrop');
    if (sheet) { sheet.classList.remove('on'); sheet.setAttribute('aria-hidden', 'true'); }
    if (bd) { bd.classList.remove('on'); bd.setAttribute('aria-hidden', 'true'); }
  }

  window._mobToggleSheet = function () {
    var sheet = $('mobSheet');
    if (sheet && sheet.classList.contains('on')) closeSheet(); else openSheet();
  };
  window._mobCloseSheet = closeSheet;

  window._mobSheet = function (act) {
    closeSheet();
    setTimeout(function () { dispatch(act); }, 60);
  };

  function dispatch(act) {
    if (act === 'tab:arranque') { if (window.Arranque) window.Arranque.abrir(); return; }
    if (act.indexOf('tab:') === 0) {
      var id = act.slice(4);
      if (id === 'ven' && window.TiendaVender && window.TiendaVender.verNueva) {
        try { window.TiendaVender.verNueva(); } catch (e) {}
        return;
      }
      if (id === 'q' && typeof generateQuote === 'function' && typeof items !== 'undefined' && items.length) {
        try { generateQuote(true); } catch (e) {}
      }
      try { switchTab(id); } catch (e) {}
      if (id === 'cuadre' && window._mountCuadre) window._mountCuadre();
      if (id === 'cambios' && window.PatchNotes && window.PatchNotes.onOpen) window.PatchNotes.onOpen();
      return;
    }
    switch (act) {
      case 'hist': if (window.openHist) openHist(); break;
      case 'histven': if (window.TiendaVender && window.TiendaVender.verHistorial) window.TiendaVender.verHistorial(); break;
      case 'clientes': if (window.TiendaVender && window.TiendaVender.verClientes) window.TiendaVender.verClientes(); break;
      case 'stats': if (window._openVendorStats) _openVendorStats(); break;
      case 'copy': if (window.copyImg) copyImg(); break;
      case 'pdf':
        if (window.closeCurrentQuote) closeCurrentQuote();
        window.print();
        break;
      case 'siigo': if (window.openSiigo) openSiigo(); break;
      case 'settings': if (window.openSettings) openSettings(); break;
      case 'logout': if (window._logout) _logout(); break;
    }
  }

  // ── Badges en vivo ────────────────────────────────────────────────
  function actualizarBadges() {
    var els = document.querySelectorAll('[data-mob-badge]');
    for (var i = 0; i < els.length; i++) {
      var clave = els[i].getAttribute('data-mob-badge');
      var n = contarBadge(clave);
      if (n > 0) {
        els[i].textContent = n > 99 ? '99+' : String(n);
        els[i].style.display = 'flex';
      } else {
        els[i].style.display = 'none';
      }
    }
    var src = $('histBadge'), dst = $('mtbHistBadge');
    if (dst) {
      var nh = src ? parseInt((src.textContent || '0').trim(), 10) : 0;
      if (nh > 0) { dst.textContent = nh; dst.style.display = 'flex'; }
      else dst.style.display = 'none';
    }
  }

  function observe(id, cb) {
    var el = $(id);
    if (!el || !window.MutationObserver) return;
    var mo = new MutationObserver(cb);
    mo.observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style', 'hidden'] });
  }

  // ── Inicio Chat-First en móvil ────────────────────────────────────
  function ponerInicioMovil() {
    if (!MOB.matches || _inicioPuesto) return;
    _inicioPuesto = true;
    if (esBodega()) {
      setTimeout(function () { if (window.Bodega) window._mobGo('bodega'); }, 300);
      return;
    }
    if (esLite()) { syncNav('q'); return; }
    // Esperar un momento a que _mountWhatsApp active #tab-wa
    var intentos = 0;
    function intentarWa() {
      intentos++;
      if (vistaDisponible('wa')) {
        pintarBarra();
        window._mobGo('wa');
        return;
      }
      if (intentos < 12) setTimeout(intentarWa, 250);
      else { pintarBarra(); syncNav('q'); }
    }
    intentarWa();
  }

  // ── Init ──────────────────────────────────────────────────────────
  function init() {
    wrapSwitchTab();
    wrapCopyImg();
    wrapTopNotice();
    pintarBarra();
    observe('waBadge', actualizarBadges);
    observe('remBadge', actualizarBadges);
    observe('histBadge', actualizarBadges);
    observe('tab-wa', function () { pintarBarra(); });
    document.addEventListener('sl:rol', function () { pintarBarra(); ponerInicioMovil(); });
    document.addEventListener('sl:empresa', pintarBarra);
    document.addEventListener('sl:ficha', actualizarBadges);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closeSheet();
        var box = $('waBox');
        if (box && box.classList.contains('mob-ficha-abierta')) box.classList.remove('mob-ficha-abierta');
      }
    });
    setTimeout(pintarBarra, 1600);
    setTimeout(actualizarBadges, 2000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
