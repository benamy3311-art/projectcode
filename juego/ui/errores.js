// ============================================================
// ERRORES DE LA APP (jefe)
// ============================================================
// Lo que falló en los navegadores del equipo y en el servidor, agrupado:
// una fila por error con cuántas veces pasó, la última vez, dónde y en qué
// versión. Lo escriben infrastructure/monitor-errores.js (navegador) y
// api/_lib/errores.js (servidor) en errores/{firma}. Solo el jefe lee; el
// jefe marca "Revisado" y, si el error vuelve a pasar, la fila reaparece.
//
// Globales que expone (window.*):
//   ErroresPanel.abrir()   — la vista (en "Más", solo jefe)
//
// Depende de: firebase-auth.js (_slDb, _slUserRol), ui.js (switchTab)
// Estilos: styles/supervisar.css (comparte el lenguaje de Supervisar)
// ============================================================
(function () {
  'use strict';

  var _lista = [], _escuchando = false, _todos = false;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s); }
  function esJefe() { return ['jefe', 'admin'].indexOf(window._slUserRol) >= 0; }
  function ms(v) { return v && typeof v.toMillis === 'function' ? v.toMillis() : (typeof v === 'number' ? v : 0); }
  function visible() { var p = $('panel-errores'); return !!p && p.style.display !== 'none'; }

  function hace(t) {
    if (!t) return 'ahora';
    var m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'ahora';
    if (m < 60) return 'hace ' + m + ' min';
    var h = Math.round(m / 60);
    if (h < 24) return 'hace ' + h + ' h';
    return new Date(t).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });
  }

  function escuchar() {
    if (_escuchando || !window._slDb || !esJefe()) return;
    _escuchando = true;
    window._slDb.collection('errores').orderBy('ultimaVez', 'desc').limit(200).onSnapshot(function (s) {
      _lista = []; s.forEach(function (d) { var x = d.data() || {}; x.id = d.id; _lista.push(x); });
      if (visible()) pintarLista();
      avisarRiel();
    }, function () { _escuchando = false; });
  }

  // Cuántos sin revisar: el riel lo puede mostrar como número
  function pendientes() { return _lista.filter(function (x) { return !x.revisado; }).length; }
  function avisarRiel() { try { document.dispatchEvent(new CustomEvent('sl:errores', { detail: { pendientes: pendientes() } })); } catch (e) {} }

  function panel() {
    var p = $('panel-errores');
    if (p) return p;
    var pv = document.querySelector('.pv');
    if (!pv) return null;
    p = document.createElement('div');
    p.id = 'panel-errores'; p.className = 'ivapanel sv'; p.style.display = 'none';
    pv.appendChild(p);
    p.addEventListener('click', function (e) {
      var b = e.target.closest('[data-er]');
      if (!b) return;
      if (b.dataset.er === 'todos') { _todos = !_todos; pintar(); return; }
      if (b.dataset.er === 'revisado') revisar(b.dataset.id, b);
    });
    return p;
  }

  function revisar(id, boton) {
    if (!window._slDb || !id) return;
    if (boton) boton.disabled = true;
    window._slDb.collection('errores').doc(id).update({ revisado: true }).catch(function () {
      if (boton) boton.disabled = false;
      if (window.showToast) window.showToast('No se pudo marcar. Revisa que las reglas de Firestore estén publicadas.', 'warn');
    });
  }

  function filas() {
    var l = _lista.filter(function (x) { return _todos || !x.revisado; });
    if (!l.length) {
      return '<p class="sv-vacio">' + (_lista.length ? 'Todo revisado. Si algo vuelve a fallar, aparece aquí.' : 'Sin errores registrados. Cuando algo falle en un computador del equipo o en el servidor, aparece aquí.') + '</p>';
    }
    return l.map(function (x) {
      var servidor = x.origen === 'servidor';
      var veces = Number(x.veces) || 1;
      return '<div class="sv-fila er-fila' + (x.revisado ? ' er-revisado' : '') + '">'
        + '<span class="sv-est ' + (servidor ? 'sv-cie' : 'sv-dur') + '">' + (servidor ? 'Servidor' : 'App') + '</span>'
        + '<span class="sv-quien"><b>' + esc(x.mensaje || 'Error sin mensaje') + '</b><small>' + esc(x.donde || '') + (x.version ? ' · v' + esc(x.version) : '') + (x.ultimoPor ? ' · ' + esc(String(x.ultimoPor).split('@')[0]) : '') + '</small></span>'
        + '<span class="sv-hora er-veces">' + veces + (veces === 1 ? ' vez' : ' veces') + '</span>'
        + '<span class="sv-hora">' + esc(hace(ms(x.ultimaVez))) + '</span>'
        + (x.revisado ? '<span class="sv-hora">Revisado</span>' : '<button type="button" class="sv-btn" data-er="revisado" data-id="' + esc(x.id) + '">Marcar revisado</button>')
        + '</div>';
    }).join('');
  }
  function pintarLista() {
    var l = $('erLista');
    if (l) l.innerHTML = filas();
    var b = $('erTodos');
    if (b) b.textContent = _todos ? 'Solo sin revisar' : 'Ver también los revisados';
  }

  function pintar() {
    var p = panel();
    if (!p) return;
    if (!esJefe()) { p.innerHTML = '<div class="sv-in"><p class="sv-sub">Los errores de la app son para el jefe.</p></div>'; return; }
    escuchar();
    p.innerHTML = '<div class="sv-in"><header class="sv-cab"><div><p class="sv-eti">Errores de la app</p><h1>Qué está fallando</h1>'
      + '<p class="sv-sub">Lo que falló en los computadores del equipo y en el servidor, agrupado y sin datos de clientes. Un error que se repite suma veces en la misma fila.</p></div>'
      + '<button type="button" class="sv-btn" id="erTodos" data-er="todos"></button></header>'
      + '<section class="sv-lista" id="erLista"></section></div>';
    pintarLista();
  }

  if (typeof window.switchTab === 'function') {
    var original = window.switchTab;
    var envuelta = function (t) {
      if (t === 'errores') panel();
      var r = original.apply(this, arguments);
      if (t === 'errores') pintar();
      return r;
    };
    envuelta._riel = original._riel;
    window.switchTab = envuelta;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', panel); else panel();
  // La escucha (hasta 200 errores) se abre al entrar a Errores, no al iniciar
  // sesión: pintar() llama a escuchar(). Nadie más usa el conteo al arrancar.

  window.ErroresPanel = { abrir: function () { switchTab('errores'); }, pendientes: pendientes };
})();
