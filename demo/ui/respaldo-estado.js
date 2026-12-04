// ============================================================
// ESTADO DEL RESPALDO — aviso en la barra de arriba
// ============================================================
// Un chip pequeño que solo aparece cuando algo pide atención, para que nadie
// se entere tarde de que sus datos no están a salvo:
//   - "N sin subir": ventas o cambios que este equipo todavía no mandó al
//     servidor (sin internet, o el servidor falló). Se suben solos.
//   - "Error al subir": el último intento falló; el detalle va en el título.
//   - "Sin copia hace N días" (solo jefe y admin): hace más de 2 días que no
//     se descarga una copia (Inventario → Descargar en Excel / copia técnica).
// Si todo está al día, no se ve nada.
//
// Globales que expone (window.*):
//   RespaldoEstado.pintar()  — recalcula y dibuja el chip (#barraEstado)
//   RespaldoEstado.calcular(estadoSync, ultimaCopia, esJefe, ahora, enLinea)
//                            — { tipo, texto, titulo } | null (lógica pura)
//
// Depende de: infrastructure/tienda-sync.js (TiendaSync), ui/riel.js (el
//             chip #barraEstado lo dibuja la barra), ui/inventario.js
//             (guarda pc_ultima_copia y avisa con el evento sl:copia)
// Estilos: styles/riel.css (.barra-estado)
// ============================================================
(function () {
  'use strict';

  var LS_COPIA = 'pc_ultima_copia';
  var DIA = 86400000;
  var DIAS_SIN_COPIA = 2;

  // Lógica pura: qué decir, o null si todo está bien
  function calcular(s, ultimaCopia, esJefe, ahora, enLinea) {
    s = s || {};
    var n = Number(s.pendientes) || 0;
    if (s.conServidor && n > 0) {
      return {
        tipo: 'pendiente',
        texto: n + ' sin subir' + (enLinea === false ? ' · sin internet' : ''),
        titulo: 'Ventas y cambios que este equipo aún no mandó al servidor. Se suben solos cuando hay internet; no cierres la sesión sin que esto llegue a cero.'
      };
    }
    if (s.conServidor && s.ultimoError) {
      return { tipo: 'error', texto: 'Error al subir', titulo: 'El último intento de subir al servidor falló: ' + String(s.ultimoError).slice(0, 160) };
    }
    if (esJefe) {
      var t = Number(ultimaCopia) || 0;
      var dias = t ? Math.floor(((Number(ahora) || Date.now()) - t) / DIA) : null;
      if (dias === null) return { tipo: 'copia', texto: 'Sin copia', titulo: 'Todavía no has descargado una copia en este equipo. Inventario → Caja y copia de seguridad.' };
      if (dias >= DIAS_SIN_COPIA) return { tipo: 'copia', texto: 'Sin copia hace ' + dias + ' días', titulo: 'Descarga una copia en Inventario → Caja y copia de seguridad.' };
    }
    return null;
  }

  function leerCopia() { try { return Number(localStorage.getItem(LS_COPIA)) || 0; } catch (e) { return 0; } }
  function esJefe() { var r = window._slUserRol; return r === 'jefe' || r === 'admin'; }

  function pintar() {
    var el = document.getElementById('barraEstado');
    if (!el) return;
    var s = window.TiendaSync ? window.TiendaSync.estado() : null;
    var r = calcular(s, leerCopia(), esJefe(), Date.now(), navigator.onLine);
    if (!r) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.textContent = r.texto;
    el.title = r.titulo;
    el.className = 'barra-estado barra-estado-' + r.tipo;
  }

  document.addEventListener('sl:copia', pintar);
  document.addEventListener('sl:rol', function () { setTimeout(pintar, 500); });
  window.addEventListener('online', pintar);
  window.addEventListener('offline', pintar);
  // TiendaSync existe solo después de abrir la tienda: se engancha cuando aparece
  var _enganchado = false;
  setInterval(function () {
    if (!_enganchado && window.TiendaSync && window.TiendaSync.alCambiar) { window.TiendaSync.alCambiar(pintar); _enganchado = true; }
    pintar();
  }, 15000);

  window.RespaldoEstado = { pintar: pintar, calcular: calcular };
})();
