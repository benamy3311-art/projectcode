// ============================================================
// REEMPLAZOS DE LOS MÓDULOS DIFERIDOS
// ============================================================
// Lo mínimo para que la app se comporte igual mientras los módulos pesados
// no se han bajado (infrastructure/carga-diferida.js). Cada reemplazo pide
// su módulo la primera vez que se usa y le pasa la llamada al de verdad, que
// al cargar pisa el global con el suyo.
//
//   Cierre de caja y Errores  switchTab('cierre'|'errores') carga y reabre.
//                             CierreCajaUI / ErroresPanel existen desde el
//                             arranque (el riel decide con ellos si mostrar
//                             la entrada) y la entrada móvil de Cierre.
//   Importar lista            ImportarListaUI.abrir() y el botón «Subir lista».
//   Importador JSON           openImportModal() (su botón está oculto por CSS).
//   Panel de admin            _mountAdminPanel() solo baja el módulo para el
//                             super admin; los onclick del panel y de
//                             Configuración cargan y siguen.
//   Tour                      Tour.start() / Tour.autoStart() (este solo
//                             baja el tour si la persona no lo ha visto).
//
// Globales que expone (window.*): los reemplazos de arriba, marcados con
//   diferido: true (objetos) o ._diferido = true (funciones).
//
// Depende de: infrastructure/carga-diferida.js (CargaDiferida),
//   ui.js (switchTab), storage.js (_ls)
// Requiere DOM: #panel-c .ctoolbar, .mobsheet-grid
// ============================================================
(function () {
  'use strict';
  var C = window.CargaDiferida;
  if (!C) return;
  function nada() {}

  // Una función que carga el módulo y luego llama a la de verdad (la que el
  // módulo deja en window.nombre). Si el módulo no la definió, no se repite.
  function reemplazo(nombre, modulo) {
    var f = function () {
      var self = this, args = arguments;
      return C.modulo(modulo).then(function () {
        var real = window[nombre];
        if (typeof real === 'function' && real !== f) return real.apply(self, args);
      });
    };
    f._diferido = true;
    return f;
  }

  // ── Pantallas que se abren con switchTab ─────────────────
  var VISTAS = { cierre: 'cierre', errores: 'errores' };
  if (typeof window.switchTab === 'function') {
    var original = window.switchTab;
    var envuelta = function (t) {
      var m = VISTAS[t];
      if (m && !C.listo(m)) {
        // El módulo, al cargar, envuelve switchTab y crea su panel: se vuelve
        // a pedir la vista ya con él puesto.
        var self = this, args = arguments;
        C.modulo(m).then(function () { window.switchTab.apply(self, args); }, nada);
        return;
      }
      return original.apply(this, arguments);
    };
    envuelta._riel = original._riel;
    envuelta._cotCat = original._cotCat;
    window.switchTab = envuelta;
  }
  if (!window.CierreCajaUI) window.CierreCajaUI = { diferido: true, abrir: function () { switchTab('cierre'); } };
  if (!window.ErroresPanel) window.ErroresPanel = { diferido: true, abrir: function () { switchTab('errores'); }, pendientes: function () { return 0; } };

  // ── Importar lista (domain/importar-lista.js + ui/importar-lista-ui.js) ──
  if (!window.ImportarListaUI) {
    var impStub = {
      diferido: true,
      abrir: function (opts) {
        return C.modulo('importarLista').then(function () {
          if (window.ImportarListaUI && window.ImportarListaUI !== impStub) window.ImportarListaUI.abrir(opts);
        }, nada);
      },
      cerrar: nada
    };
    window.ImportarListaUI = impStub;
  }

  // ── Importador de catálogo JSON (ui/catalog-importer-ui.js) ──
  if (typeof window.openImportModal !== 'function') window.openImportModal = reemplazo('openImportModal', 'importadorCatalogo');

  // ── Panel de admin (ui/admin-panel.js) ───────────────────
  ['_approveEmail', '_rejectEmail', '_setUserPlan', '_setUserRol', '_setUserIA', '_setUserSede', '_setUserLetra',
    '_autoAsignarLetras', '_togglePremium', '_removeApproved', '_forceRefreshAll',
    '_adminAddEmail'].forEach(function (n) { if (typeof window[n] !== 'function') window[n] = reemplazo(n, 'admin'); });
  if (typeof window._mountAdminPanel !== 'function') {
    var montarAdmin = function () {
      // firebase-auth.js lo llama con todo usuario aprobado: solo el super
      // admin baja el módulo (el de verdad hace la misma verificación).
      var u = window._slAuth && window._slAuth.currentUser;
      var em = u && u.email ? String(u.email).toLowerCase() : '';
      if (!window._slDb || !em || !window.SUPER_ADMINS || window.SUPER_ADMINS.indexOf(em) < 0) return;
      return C.modulo('admin').then(function () {
        if (window._mountAdminPanel !== montarAdmin) window._mountAdminPanel();
      }, nada);
    };
    montarAdmin._diferido = true;
    window._mountAdminPanel = montarAdmin;
  }

  // ── Tour (ui/tour.js) ────────────────────────────────────
  if (typeof window.Tour === 'undefined') {
    var tourStub = {
      diferido: true,
      start: function () {
        var args = arguments;
        C.modulo('tour').then(function () { if (window.Tour !== tourStub) window.Tour.start.apply(window.Tour, args); }, nada);
      },
      autoStart: function () {
        var visto = typeof _ls !== 'undefined' ? _ls.get('sl_tour_done') : null; // misma clave que ui/tour.js
        if (visto) return;
        C.modulo('tour').then(function () { if (window.Tour !== tourStub) window.Tour.autoStart(); }, nada);
      },
      next: nada, prev: nada, skip: nada
    };
    window.Tour = tourStub;
  }

  // ── Botones que antes ponían los módulos al cargar ───────
  function botones() {
    // «Subir lista» en la barra de Catálogo (igual que ui/importar-lista-ui.js)
    var bar = document.querySelector('#panel-c .ctoolbar');
    if (bar && !document.getElementById('impCatBtn')) {
      var b = document.createElement('button');
      b.type = 'button';
      b.id = 'impCatBtn';
      b.className = 'imp-toolbar-btn';
      b.textContent = 'Subir lista';
      b.title = 'Pegar texto o subir Excel, CSV, PDF o foto';
      b.addEventListener('click', function () { window.ImportarListaUI.abrir({ modo: 'catalogo' }); });
      bar.insertBefore(b, bar.firstChild);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', botones);
  else botones();
})();
