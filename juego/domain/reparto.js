// ============================================================
// REPARTO AUTOMÁTICO DE CHATS — lógica pura
// ============================================================
// A quién le toca un chat que nadie atiende. El jefe lo configura en
// Supervisar (config/reparto); el servidor lo aplica al llegar un mensaje
// (api/_lib/reparto.js). Tests: tests/reparto.test.js.
//
//   config/reparto: { activo, cuando, reglas: [{ palabras, email, nombre }] }
//     cuando: 'humano'  -> solo los chats que el Asesor IA pasa a una persona
//             'siempre' -> todo chat nuevo sin dueño (la IA no responde
//                          chats asignados)
//     reglas: si el mensaje trae alguna de las palabras, va a ese asesor
//             ("garantía, devolución" -> Beto). Sin regla, al asesor con
//             menos chats esperando respuesta.
//
// Globales que expone: Reparto (también module.exports)
// ============================================================
(function (root) {
  'use strict';

  var MAX_REGLAS = 10, MAX_PALABRAS = 12;

  function sinTildes(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function correo(s) { var c = String(s || '').trim().toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c) && c.length <= 120 ? c : ''; }

  // "garantía, Devolución,  " -> ['garantía', 'devolución']
  function palabras(txt) {
    var lista = Array.isArray(txt) ? txt : String(txt || '').split(',');
    var vistas = {}, out = [];
    lista.forEach(function (p) {
      var x = String(p || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 30);
      if (x.length < 3 || vistas[sinTildes(x)] || out.length >= MAX_PALABRAS) return;
      vistas[sinTildes(x)] = 1; out.push(x);
    });
    return out;
  }

  function normalizar(raw) {
    raw = raw || {};
    var reglas = (Array.isArray(raw.reglas) ? raw.reglas : []).map(function (r) {
      return { palabras: palabras(r && r.palabras), email: correo(r && r.email), nombre: String((r && r.nombre) || '').trim().slice(0, 60) };
    }).filter(function (r) { return r.palabras.length && r.email; }).slice(0, MAX_REGLAS);
    return { activo: raw.activo === true, cuando: raw.cuando === 'siempre' ? 'siempre' : 'humano', reglas: reglas };
  }

  // ¿Le toca repartir este chat? conv: el documento de la conversación
  function aplica(config, conv) {
    var c = normalizar(config);
    if (!c.activo || !conv || conv.asignado) return false;
    return c.cuando === 'siempre' || conv.humano === true;
  }

  // o: { texto, asesores: [{ email, nombre }], carga: { email: n } }
  // -> { email, nombre, motivo } o null si no hay a quién
  function elegir(config, o) {
    var c = normalizar(config);
    o = o || {};
    var t = sinTildes(o.texto);
    var asesores = (o.asesores || []).filter(function (a) { return correo(a.email); });
    for (var i = 0; i < c.reglas.length; i++) {
      var r = c.reglas[i];
      var p = r.palabras.filter(function (w) { return t.indexOf(sinTildes(w)) >= 0; })[0];
      if (p) {
        var a0 = asesores.filter(function (a) { return correo(a.email) === r.email; })[0];
        return { email: r.email, nombre: (a0 && a0.nombre) || r.nombre || r.email.split('@')[0], motivo: 'Regla: «' + p + '»' };
      }
    }
    if (!asesores.length) return null;
    var carga = o.carga || {};
    var a = asesores.slice().sort(function (x, y) {
      return (carga[correo(x.email)] || 0) - (carga[correo(y.email)] || 0) || String(x.email).localeCompare(String(y.email));
    })[0];
    return { email: correo(a.email), nombre: a.nombre || correo(a.email).split('@')[0], motivo: 'Menos chats esperando' };
  }

  var api = { normalizar: normalizar, aplica: aplica, elegir: elegir, palabras: palabras, MAX_REGLAS: MAX_REGLAS };
  root.Reparto = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
