// ============================================================
// CONECTAR WHATSAPP (Embedded Signup de Meta)
// ============================================================
// Abre la ventana de Meta donde la empresa entra con su Facebook, elige o
// crea su cuenta de WhatsApp Business y su número. Devuelve lo que el
// servidor necesita para terminar (api/whatsapp-conexion.js, accion
// 'conectar'): el código de un solo uso y los IDs de la cuenta y el número.
// Con `coexistencia` el número sigue en la app WhatsApp Business del
// celular y Meta puede mandar el historial. Ver WHATSAPP_CONEXION.md.
//
// El SDK de Facebook no admite SRI (Meta lo cambia sin versión fija): es la
// excepción a la regla de scripts de CDN. Se baja solo aquí, solo al dar el
// botón, y no corre en ninguna otra pantalla.
//
// Globales que expone (window.*):
//   WaConectar.iniciar({ appId, configId, coexistencia }) — Promise<{ code,
//     wabaId, phoneNumberId, coexistencia }>; rechaza si se cancela.
//
// Depende de: infrastructure/carga-diferida.js (CargaDiferida.script)
// Requiere DOM: ninguno (Meta abre su propia ventana)
// ============================================================
(function () {
  'use strict';

  var SDK = 'https://connect.facebook.net/es_LA/sdk.js';
  var VERSION_GRAPH = 'v21.0';
  var ESPERA_MS = 10 * 60 * 1000;
  var _sdk = null;

  function cargarSdk(appId) {
    if (_sdk) return _sdk;
    _sdk = new Promise(function (ok, falla) {
      window.fbAsyncInit = function () {
        window.FB.init({ appId: appId, autoLogAppEvents: false, xfbml: false, version: VERSION_GRAPH });
        ok(window.FB);
      };
      window.CargaDiferida.script(SDK).catch(function (e) { _sdk = null; falla(e); });
    });
    return _sdk;
  }

  // Solo se aceptan mensajes de Facebook: cualquier otra ventana podría
  // mandar IDs falsos.
  function deFacebook(origen) {
    try { return /(^|\.)facebook\.com$/.test(new URL(origen).hostname) && /^https:/.test(origen); }
    catch (e) { return false; }
  }

  function iniciar(o) {
    o = o || {};
    if (!o.appId || !o.configId) return Promise.reject(new Error('Falta configurar la app de Meta en el servidor.'));
    return cargarSdk(String(o.appId)).then(function (FB) {
      return new Promise(function (ok, falla) {
        var code = null, sesion = null, listo = false;
        var reloj = setTimeout(function () { terminar(new Error('Se acabó el tiempo para conectar. Vuelve a intentarlo.')); }, ESPERA_MS);

        function terminar(err) {
          if (listo) return;
          listo = true;
          clearTimeout(reloj);
          window.removeEventListener('message', alMensaje);
          if (err) falla(err);
          else ok({ code: code, wabaId: sesion.wabaId, phoneNumberId: sesion.phoneNumberId, coexistencia: sesion.coexistencia });
        }
        function quizaListo() { if (code && sesion) terminar(null); }

        function alMensaje(ev) {
          if (!deFacebook(ev.origin)) return;
          var d = null;
          try { d = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data; } catch (e) { return; }
          if (!d || d.type !== 'WA_EMBEDDED_SIGNUP') return;
          var ev2 = String(d.event || '');
          if (ev2 === 'CANCEL') { terminar(new Error('Se canceló la conexión' + (d.data && d.data.current_step ? ' (paso: ' + d.data.current_step + ')' : '') + '.')); return; }
          if (ev2 === 'ERROR') { terminar(new Error('Meta reportó un error: ' + String((d.data && d.data.error_message) || 'sin detalle'))); return; }
          if (/^FINISH/.test(ev2)) {
            var x = d.data || {};
            if (!x.waba_id || !x.phone_number_id) { terminar(new Error('Meta no devolvió el número elegido. Vuelve a intentarlo.')); return; }
            sesion = { wabaId: String(x.waba_id), phoneNumberId: String(x.phone_number_id), coexistencia: ev2 === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' || o.coexistencia === true };
            quizaListo();
          }
        }
        window.addEventListener('message', alMensaje);

        var extras = { setup: {}, sessionInfoVersion: '3' };
        if (o.coexistencia) extras.featureType = 'whatsapp_business_app_onboarding';
        FB.login(function (r) {
          if (r && r.authResponse && r.authResponse.code) { code = r.authResponse.code; quizaListo(); }
          else terminar(new Error('No se completó el inicio de sesión con Facebook.'));
        }, { config_id: String(o.configId), response_type: 'code', override_default_response_type: true, extras: extras });
      });
    });
  }

  window.WaConectar = { iniciar: iniciar };
})();
