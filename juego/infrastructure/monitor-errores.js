// ============================================================
// MONITOR DE ERRORES — lo que falla en el navegador, al panel del jefe
// ============================================================
// Oye los errores sin atrapar (window 'error') y las promesas rechazadas sin
// manejar ('unhandledrejection'), los limpia y agrupa con domain/errores.js
// y los deja en errores/{firma} sumando repeticiones. El jefe los ve en
// "Más > Errores de la app" (ui/errores.js) junto con los del servidor.
//
// Topes para no gastar la cuota gratuita de Firestore: cada firma se envía
// una vez por sesión y como mucho 15 firmas distintas por sesión. Antes de
// iniciar sesión se guardan en espera (hasta 15) y se envían al entrar.
//
// Globales que expone (window.*):
//   MonitorErrores.anotar(error, donde)  — para un catch que quiera reportar
//   MonitorErrores._enviados()            — para pruebas
//
// Depende de: domain/errores.js (ErroresApp), firebase-auth.js (_slDb, _slAuth)
// ============================================================
(function () {
  'use strict';

  var MAX = 15;
  var _vistos = {}, _cuenta = 0, _espera = [], _enviados = [];

  function E() { return window.ErroresApp; }
  function correo() { var u = window._slAuth && window._slAuth.currentUser; return u ? String(u.email || '').toLowerCase() : ''; }
  function version() { var el = document.getElementById('sbVersion'); return el ? String(el.textContent || '').trim().replace(/^v/i, '').slice(0, 20) : ''; }
  function listo() { return !!(window._slDb && correo() && window._slUserRol && window.firebase && window.firebase.firestore); }

  function enviar(x) {
    try {
      var FV = window.firebase.firestore.FieldValue;
      window._slDb.collection('errores').doc(x.id).set({
        origen: 'app', mensaje: x.mensaje, donde: x.donde, version: version(), revisado: false,
        veces: FV.increment(1), ultimaVez: FV.serverTimestamp(), ultimoPor: correo()
      }, { merge: true }).catch(function () {});
      _enviados.push(x.id);
    } catch (e) {}
  }

  function anotar(error, fuente, linea) {
    try {
      if (!E()) return;
      var mensaje = error && error.message ? error.message : String(error || '');
      if (E().ignorar(mensaje, fuente)) return;
      // Sin fuente, la primera línea útil de la pila dice dónde pasó
      if (!fuente && error && error.stack) {
        var m = /(?:https?:\/\/[^\s)]+?\/)?((?:ui|infrastructure|domain|tools)\/[^\s):]+):(\d+)/.exec(String(error.stack));
        if (m) { fuente = m[1]; linea = m[2]; }
      }
      var donde = E().donde(fuente || location.pathname, linea);
      var limpio = E().limpiar((error && error.name && error.name !== 'Error' ? error.name + ': ' : '') + mensaje);
      var id = E().firma('app', donde, limpio);
      if (_vistos[id] || _cuenta >= MAX) return;
      _vistos[id] = true; _cuenta++;
      var x = { id: id, mensaje: limpio, donde: donde };
      if (listo()) enviar(x); else _espera.push(x);
    } catch (e) { /* el monitor nunca falla en voz alta */ }
  }

  window.addEventListener('error', function (ev) {
    // Errores de carga de un recurso (imagen, script) no traen mensaje: se omiten
    if (!ev || !ev.message) return;
    anotar(ev.error || ev.message, ev.filename, ev.lineno);
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var r = ev && ev.reason;
    // Errores de permisos de Firestore sí interesan: dicen que falta publicar reglas
    anotar(r && (r.message || r.code) ? r : String(r || 'Promesa rechazada'), '', 0);
  });
  document.addEventListener('sl:rol', function () {
    if (!listo()) return;
    var l = _espera; _espera = [];
    l.forEach(enviar);
  });

  window.MonitorErrores = { anotar: anotar, _enviados: function () { return _enviados.slice(); } };
})();
