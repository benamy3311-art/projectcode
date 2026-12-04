// ============================================================
// ERRORES — qué se anota y cómo se agrupa (navegador y servidor)
// ============================================================
// Un error se guarda UNA vez por firma en errores/{firma} y se cuentan sus
// repeticiones: el jefe ve "pasó 37 veces, la última hace 5 min" y no una
// lista de 37 filas iguales. La firma sale de dónde pasó y del mensaje ya
// limpio, así el mismo fallo con otro número cae en la misma fila.
//
// Nada personal sale de aquí: los correos, los números largos (teléfonos,
// cédulas, referencias) y lo que va después de "?" en una dirección se
// reemplazan antes de guardar.
//
// Globales que expone: ErroresApp (también module.exports)
// ============================================================
(function (root) {
  'use strict';

  // Ruido que no es de la app: extensiones del navegador, avisos benignos
  var IGNORAR = [/^Script error\.?$/i, /ResizeObserver loop/i, /chrome-extension:|moz-extension:|safari-extension:/i, /^Network request failed$/i, /Load failed$/i, /^AbortError/i];

  function limpiar(s, max) {
    return String(s == null ? '' : s)
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[correo]')
      .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, '$1')
      .replace(/wamid\.[A-Za-z0-9_=-]+/g, 'wamid')
      .replace(/\b[0-9a-f]{20,}\b/gi, '[id]')
      .replace(/\d{6,}/g, '#')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max || 300);
  }

  // Solo el archivo y la línea, sin el dominio ni la versión (?v=)
  function donde(fuente, linea) {
    var f = String(fuente || '').replace(/^https?:\/\/[^/]+\//, '').replace(/[?#].*$/, '');
    return limpiar(f + (linea ? ':' + linea : ''), 120);
  }

  function ignorar(mensaje, fuente) {
    var m = String(mensaje || '').trim(), f = String(fuente || '');
    return !m || IGNORAR.some(function (r) { return r.test(m) || r.test(f); });
  }

  // FNV-1a de 32 bits, dos veces con semillas distintas: 16 hex, igual en
  // el navegador y en Node, sin librerías.
  function fnv(s, semilla) {
    var h = semilla >>> 0;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  function firma(origen, lugar, mensaje) {
    var s = origen + '|' + lugar + '|' + limpiar(mensaje).replace(/\d+/g, '0');
    return origen.charAt(0) + fnv(s, 2166136261) + fnv(s, 33554467);
  }

  var api = { limpiar: limpiar, donde: donde, ignorar: ignorar, firma: firma };
  root.ErroresApp = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
