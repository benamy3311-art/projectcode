// ============================================================
// CARGA DIFERIDA — scripts y estilos que se bajan al usarlos
// ============================================================
// Lo que no hace falta al abrir la app (lector de QR, importadores, Cierre
// de caja, Errores, panel de admin, tour) ya no va como <script> en
// index.html: se pide la primera vez que alguien abre esa pantalla o acción.
// Los reemplazos mínimos que lo piden viven en ui/diferidos.js.
//
// - Cada URL se baja una sola vez (caché de promesas por URL).
// - Lleva el mismo ?v= que este archivo en index.html, así que
//   bump-version.ps1 también rompe la caché de lo diferido.
// - Un módulo carga sus archivos en orden (el dominio antes que la UI).
//
// Globales que expone (window.*):
//   CargaDiferida.modulo(nombre)  — Promise; carga un módulo de MODULOS
//   CargaDiferida.script(url)     — Promise; un script suelto
//   CargaDiferida.estilo(url)     — Promise; una hoja de estilos (nunca falla)
//   CargaDiferida.listo(nombre)   — bool, ¿ya cargó?
//   CargaDiferida.precargar(nombre, ms) — lo baja en segundo plano tras el arranque
//   CargaDiferida.version
//
// Librerías de CDN (pdf.js, html2canvas) van con su integrity (SRI) y
// crossorigin, igual que cuando eran <script> en index.html. Al cambiar de
// versión hay que recalcular el hash aquí:
//   curl -s URL | openssl dgst -sha384 -binary | openssl base64 -A
//
// Depende de: nada (se carga antes que el resto)
// ============================================================
(function () {
  'use strict';

  var VERSION = (function () {
    var s = document.currentScript;
    var m = s && /[?&]v=([^&#]+)/.exec(s.getAttribute('src') || '');
    return m ? m[1] : '';
  })();

  var PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';

  // Nombre → archivos, en el orden en que se ejecutan. { css: url } es estilo;
  // { src, integrity } es un script de CDN con SRI.
  var MODULOS = {
    // Lector de PDF: el parser del admin (index.html) y «Subir lista».
    // integrity = hash oficial publicado por cdnjs para esta versión.
    pdfjs: [{ src: PDFJS + 'pdf.min.js', integrity: 'sha512-q+4liFwdPC/bNdhUpZx6aXDx/h77yEQtn4I1slHydcbZK34nLaR3cAeYSJshoxIOq3mjEf7xJE8YWIUHMn+oCQ==' }],
    // Imagen de la cotización, de las opciones y del recibo de Vender.
    html2canvas: [{ src: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js', integrity: 'sha384-ZZ1pncU3bQe8y31yfZdMFdSpttDoPmOZg2wguVK9almUodir1PghgT0eY7Mrty8H' }],
    // Excel (.xlsx) para «Descargar en Excel» de Inventario. SheetJS 0.18.5;
    // integrity = hash publicado por cdnjs (api.cdnjs.com/libraries/xlsx/0.18.5).
    xlsx: [{ src: 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js', integrity: 'sha512-r22gChDnGvBylk90+2e/ycr3RVrDi8DIOkIGNhJlKfuyQM4tIRAI062MaV8sfjQKYVGjOBaZBOA87z+IhZE9DA==' }],
    lectorQr: ['infrastructure/vendor/jsqr.js'],
    importarLista: ['domain/importar-lista.js', 'ui/importar-lista-ui.js'],
    importadorCatalogo: [{ css: 'styles/catalog-importer.css' }, 'ui/catalog-importer-ui.js'],
    admin: ['ui/admin-panel.js'],
    cierre: ['domain/cierre-caja.js', 'ui/cierre-caja.js'],
    errores: ['ui/errores.js'],
    tour: ['ui/tour.js'],
    // Botón "Conectar WhatsApp" (Configuración). Baja a su vez el SDK de
    // Facebook, sin SRI: ver el encabezado de ui/whatsapp-conectar.js.
    waConectar: ['ui/whatsapp-conectar.js']
  };

  // Lo que se hace una vez que el módulo terminó de cargar
  var DESPUES = {
    pdfjs: function () {
      if (typeof pdfjsLib !== 'undefined') pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
    }
  };

  var _urls = {}, _modulos = {}, _listos = {};

  function conVersion(u) {
    if (!VERSION || /^https?:/i.test(u) || u.indexOf('?') >= 0) return u;
    return u + '?v=' + VERSION;
  }

  function script(u, integrity) {
    var k = conVersion(u);
    if (_urls[k]) return _urls[k];
    _urls[k] = new Promise(function (ok, falla) {
      var s = document.createElement('script');
      if (integrity) { s.integrity = integrity; s.crossOrigin = 'anonymous'; }
      s.src = k;
      s.async = false;
      s.onload = function () { ok(); };
      s.onerror = function () {
        delete _urls[k]; // sin internet: se puede reintentar al volver a hacer clic
        if (s.parentNode) s.parentNode.removeChild(s);
        falla(new Error('No se pudo cargar ' + u));
      };
      document.head.appendChild(s);
    });
    return _urls[k];
  }

  function estilo(u) {
    var k = conVersion(u);
    if (_urls[k]) return _urls[k];
    _urls[k] = new Promise(function (ok) {
      var l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = k;
      // Sin estilos la pantalla igual funciona: nunca bloquea el script
      l.onload = l.onerror = function () { ok(); };
      document.head.appendChild(l);
    });
    return _urls[k];
  }

  function modulo(nombre, opts) {
    if (_modulos[nombre]) return _modulos[nombre];
    var silencioso = !!(opts && opts.silencioso);
    var archivos = MODULOS[nombre];
    if (!archivos) return Promise.reject(new Error('Módulo diferido desconocido: ' + nombre));
    _modulos[nombre] = archivos.reduce(function (cadena, a) {
      return cadena.then(function () {
        if (a && a.css) return estilo(a.css);
        if (a && a.src) return script(a.src, a.integrity);
        return script(a);
      });
    }, Promise.resolve()).then(function () {
      if (DESPUES[nombre]) DESPUES[nombre]();
      _listos[nombre] = true;
    }, function (e) {
      delete _modulos[nombre];
      if (!silencioso && typeof window.showToast === 'function') window.showToast('No se pudo abrir esta parte de la app. Revisa la conexión e intenta de nuevo.', 'warn');
      throw e;
    });
    return _modulos[nombre];
  }

  // html2canvas se pide al hacer clic en «Copiar imagen», pero copiar al
  // portapapeles necesita que el clic sea reciente: se baja también en
  // segundo plano, lejos del arranque, para que casi siempre ya esté.
  function precargar(nombre, espera) {
    var ir = function () { modulo(nombre, { silencioso: true }).catch(function () {}); };
    var luego = function () {
      setTimeout(function () {
        if (window.requestIdleCallback) window.requestIdleCallback(ir, { timeout: 5000 }); else ir();
      }, espera || 0);
    };
    if (document.readyState === 'complete') luego(); else window.addEventListener('load', luego);
  }
  precargar('html2canvas', 4000);

  window.CargaDiferida = {
    precargar: precargar,
    modulo: modulo,
    script: script,
    estilo: estilo,
    listo: function (nombre) { return !!_listos[nombre]; },
    version: VERSION,
    _modulos: MODULOS
  };
})();
