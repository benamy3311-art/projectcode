// ============================================================
// REGISTRO DE CAMBIOS (dueño)
// ============================================================
// Quién hizo qué y cuándo, en las acciones que importan: aprobar o rechazar
// un pago, anular una venta, cambiar el estado de una garantía, transferir un
// chat, cambiar el rol de alguien y guardar Mi empresa. Se escribe en
// auditoria/{id}: cualquiera del equipo anota lo suyo (firmado con su
// correo y la hora del servidor), nadie edita ni borra, y solo el jefe lee.
//
// Globales que expone (window.*):
//   Registro.anotar(accion, detalle, ref)  — no bloquea ni falla en voz alta
//   Registro.abrir()                       — la vista (en "Más", solo jefe)
//
// Depende de: firebase-auth.js (_slDb, _slAuth, _slUserRol), ui.js (switchTab)
// Estilos: styles/supervisar.css (comparte el lenguaje de Supervisar)
// ============================================================
(function () {
  'use strict';

  var ACCIONES = {
    'pago.aprobado': 'Aprobó un pago', 'pago.rechazado': 'Rechazó un pago', 'venta.anulada': 'Anuló una venta', 'venta.corregida': 'Corrigió una venta',
    'garantia.estado': 'Cambió una garantía', 'chat.transferido': 'Transfirió un chat', 'usuario.rol': 'Cambió un rol',
    'empresa.guardada': 'Cambió Mi empresa', 'piloto.guardado': 'Cambió reglas del piloto', 'caja.cerrada': 'Cerró caja', 'caja.revisada': 'Revisó cierre de caja'
  };
  var _lista = [], _escuchando = false, _filtro = '';

  function $(id) { return document.getElementById(id); }
  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s); }
  function correo() { var u = window._slAuth && window._slAuth.currentUser; return u ? String(u.email || '').toLowerCase() : ''; }
  function esJefe() { return ['jefe', 'admin'].indexOf(window._slUserRol) >= 0; }
  function ms(v) { return v && typeof v.toMillis === 'function' ? v.toMillis() : (typeof v === 'number' ? v : 0); }
  function visible() { var p = $('panel-registro'); return !!p && p.style.display !== 'none'; }

  function anotar(accion, detalle, ref) {
    try {
      if (!window._slDb || !correo() || !ACCIONES[accion]) return;
      window._slDb.collection('auditoria').add({
        accion: accion, detalle: String(detalle || '').slice(0, 300), ref: String(ref || '').slice(0, 80),
        por: correo(), at: firebase.firestore.FieldValue.serverTimestamp()
      }).catch(function () {});
    } catch (e) {}
  }

  function escuchar() {
    if (_escuchando || !window._slDb || !esJefe()) return;
    _escuchando = true;
    window._slDb.collection('auditoria').orderBy('at', 'desc').limit(300).onSnapshot(function (s) {
      _lista = []; s.forEach(function (d) { var x = d.data() || {}; x.id = d.id; _lista.push(x); });
      if (visible()) pintar();
    }, function () { _escuchando = false; });
  }

  function panel() {
    var p = $('panel-registro');
    if (p) return p;
    var pv = document.querySelector('.pv');
    if (!pv) return null;
    p = document.createElement('div');
    p.id = 'panel-registro'; p.className = 'ivapanel sv'; p.style.display = 'none';
    pv.appendChild(p);
    p.addEventListener('input', function (e) { if (e.target.id === 'rgFiltro') { _filtro = e.target.value; pintarLista(); } });
    return p;
  }

  function filas() {
    var q = String(_filtro || '').toLowerCase();
    return _lista.filter(function (x) { return !q || (ACCIONES[x.accion] + ' ' + x.detalle + ' ' + x.ref + ' ' + x.por).toLowerCase().indexOf(q) >= 0; }).map(function (x) {
      var t = ms(x.at);
      return '<div class="sv-fila rg-fila"><span class="sv-quien"><b>' + esc(ACCIONES[x.accion] || x.accion) + (x.ref ? ' · ' + esc(x.ref) : '') + '</b><small>' + esc(x.detalle) + '</small></span>'
        + '<span class="sv-hora">' + esc(String(x.por).split('@')[0]) + '</span><span class="sv-hora">' + (t ? esc(new Date(t).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) : 'ahora') + '</span></div>';
    }).join('') || '<p class="sv-vacio">' + (_lista.length ? 'Nada con ese texto.' : 'Todavía no hay cambios registrados.') + '</p>';
  }
  function pintarLista() { var l = $('rgLista'); if (l) l.innerHTML = filas(); }

  function pintar() {
    var p = panel();
    if (!p) return;
    if (!esJefe()) { p.innerHTML = '<div class="sv-in"><p class="sv-sub">El registro de cambios es para el jefe.</p></div>'; return; }
    escuchar();
    p.innerHTML = '<div class="sv-in"><header class="sv-cab"><div><p class="sv-eti">Registro de cambios</p><h1>Quién hizo qué</h1>'
      + '<p class="sv-sub">Pagos aprobados o rechazados, ventas anuladas, garantías, chats transferidos, roles y Mi empresa. Nadie lo puede editar ni borrar.</p></div>'
      + '<input id="rgFiltro" class="rg-filtro" placeholder="Buscar por persona, venta o cliente" value="' + esc(_filtro) + '" autocomplete="off" aria-label="Buscar en el registro"></header>'
      + '<section class="sv-lista" id="rgLista">' + filas() + '</section></div>';
  }

  if (typeof window.switchTab === 'function') {
    var original = window.switchTab;
    var envuelta = function (t) {
      if (t === 'registro') panel();
      var r = original.apply(this, arguments);
      if (t === 'registro') pintar();
      return r;
    };
    envuelta._riel = original._riel;
    window.switchTab = envuelta;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', panel); else panel();

  window.Registro = { anotar: anotar, abrir: function () { switchTab('registro'); } };
})();
