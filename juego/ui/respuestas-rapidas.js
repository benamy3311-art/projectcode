// ============================================================
// RESPUESTAS RÁPIDAS — "/" en el redactor de Chats
// ============================================================
// Al escribir "/" al inicio de una línea del redactor se abre la lista de
// respuestas del equipo; flechas para moverse, Enter o Tab para usarla, Esc
// para cerrar. La respuesta entra con las variables ya llenas ({nombre},
// {total}...) y se puede editar antes de enviar. "Administrar" abre la lista
// para crear, editar y (el jefe) borrar. La lógica pura está en
// domain/respuestas.js; los datos, en respuestas_rapidas/{id}.
//
// Globales que expone (window.*):
//   RespuestasRapidas.escuchar()   — empieza a leer la colección (idempotente)
//   RespuestasRapidas.administrar() — abre el administrador
//
// Depende de: domain/respuestas.js (Respuestas), domain.js (esc),
//             ui/ficha-cliente.js (FichaCliente.variables),
//             ui/whatsapp-inbox.js (WaInbox.actual), firebase-auth.js
// Requiere DOM: #waTexto y #waCaja (los arma ui/whatsapp-inbox.js)
// ============================================================
(function () {
  'use strict';

  var _lista = [];
  var _escuchando = false;
  var _cargada = false;
  var _pop = null;      // elemento de la lista abierta
  var _vis = [];        // respuestas visibles en la lista
  var _i = 0;           // la marcada

  function R() { return window.Respuestas; }
  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s); }
  function toast(m, t) { if (window.showToast) window.showToast(m, t || 'info'); }
  function db() { return window._slDb; }
  function col() { return db().collection('respuestas_rapidas'); }
  function miCorreo() { var u = window._slAuth && window._slAuth.currentUser; return u ? String(u.email || '').toLowerCase() : ''; }
  function miNombre() {
    var u = window._slAuth && window._slAuth.currentUser;
    var n = String((u && (u.displayName || u.email)) || '').split(/[\s@]/)[0];
    return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : '';
  }
  function soyJefe() { return ['jefe', 'admin'].indexOf(window._slUserRol) >= 0; }

  function escuchar() {
    if (_escuchando || !db()) return;
    _escuchando = true;
    col().orderBy('orden').limit(200).onSnapshot(function (snap) {
      _lista = [];
      snap.forEach(function (d) { var r = d.data() || {}; r.id = d.id; _lista.push(r); });
      _cargada = true;
      if (_pop) filtrarYPintar();
      pintarAdmin();
    }, function () { _cargada = true; });
  }

  // ── Variables del chat abierto ─────────────────────────────
  function datos() {
    var c = window.WaInbox && window.WaInbox.actual ? window.WaInbox.actual() : null;
    var v = window.FichaCliente && window.FichaCliente.variables && c ? window.FichaCliente.variables(c) : {};
    var emp = window.Empresa ? window.Empresa.actual() : null;
    return Object.assign({
      asesor: miNombre(),
      tienda: (window._slBranding && window._slBranding.brandName) || '',
      cuenta: emp && emp.mensajes ? String(emp.mensajes.datosPago || '').trim() : ''
    }, v, c && !v.nombre ? { nombre: c.nombre || '' } : {});
  }

  // ── La lista que se abre con "/" ───────────────────────────
  function ta() { return document.getElementById('waTexto'); }

  function abrir() {
    escuchar();
    var caja = document.getElementById('waCaja');
    if (!caja) return;
    if (!_pop) {
      _pop = document.createElement('div');
      _pop.className = 'rr-pop';
      _pop.setAttribute('role', 'listbox');
      _pop.setAttribute('aria-label', 'Respuestas rápidas');
      caja.appendChild(_pop);
      _pop.addEventListener('mousedown', function (e) { e.preventDefault(); }); // no quitar el foco del texto
      _pop.addEventListener('click', function (e) {
        var it = e.target.closest('[data-rr-i]');
        if (it) { elegir(_vis[Number(it.getAttribute('data-rr-i'))]); return; }
        if (e.target.closest('[data-rr="admin"]')) { cerrar(); administrar(); return; }
        if (e.target.closest('[data-rr="sembrar"]')) sembrar();
      });
    }
    filtrarYPintar();
  }
  function cerrar() { if (_pop) { _pop.remove(); _pop = null; } }

  function consultaActual() {
    var t = ta();
    return t && R() ? R().consulta(t.value, t.selectionStart) : null;
  }

  function filtrarYPintar() {
    if (!_pop) return;
    var q = consultaActual();
    if (q === null) { cerrar(); return; }
    _vis = R().filtrar(_lista, q).slice(0, 8);
    if (_i >= _vis.length) _i = 0;
    var d = null;
    var h = '';
    if (!_cargada) h = '<p class="rr-vacio">Cargando respuestas…</p>';
    else if (!_lista.length) h = '<p class="rr-vacio">Todavía no hay respuestas guardadas.</p><button type="button" class="rr-sembrar" data-rr="sembrar">Crear las de siempre</button>';
    else if (!_vis.length) h = '<p class="rr-vacio">Ninguna respuesta con «' + esc(q) + '».</p>';
    else {
      d = datos();
      h = _vis.map(function (r, i) {
        var prev = R().llenar(r.texto, d).texto.replace(/\s+/g, ' ');
        return '<button type="button" role="option" class="rr-item' + (i === _i ? ' on' : '') + '" aria-selected="' + (i === _i) + '" data-rr-i="' + i + '">' +
          '<span class="rr-cab"><b>' + esc(r.titulo) + '</b><kbd>/' + esc(r.atajo) + '</kbd></span>' +
          '<span class="rr-prev">' + esc(prev.slice(0, 110)) + (prev.length > 110 ? '…' : '') + '</span></button>';
      }).join('');
    }
    _pop.innerHTML = '<div class="rr-lista">' + h + '</div>' +
      '<div class="rr-pie"><span>↑↓ para moverte · Enter para usar · Esc</span><button type="button" data-rr="admin">Administrar</button></div>';
  }

  function elegir(r) {
    var t = ta();
    if (!r || !t) return;
    var lleno = R().llenar(r.texto, datos());
    var ins = R().insertar(t.value, t.selectionStart, lleno.texto);
    cerrar();
    t.value = ins.texto;
    t.dispatchEvent(new Event('input', { bubbles: true })); // ajusta el alto
    t.focus();
    var k = t.value.indexOf('[falta:');
    if (k >= 0) {
      t.setSelectionRange(k, t.value.indexOf(']', k) + 1);
      toast('Completa lo que falta: ' + lleno.faltan.join(', '), 'warn');
    } else t.setSelectionRange(ins.cursor, ins.cursor);
  }

  document.addEventListener('input', function (e) {
    if (!e.target || e.target.id !== 'waTexto') return;
    if (consultaActual() !== null) { if (!_pop) _i = 0; abrir(); } else cerrar();
  });
  // Antes que el Enter que envía (ui/whatsapp-inbox.js): fase de captura
  document.addEventListener('keydown', function (e) {
    if (!_pop || !e.target || e.target.id !== 'waTexto') return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!_vis.length) return;
      e.preventDefault();
      _i = (_i + (e.key === 'ArrowDown' ? 1 : _vis.length - 1)) % _vis.length;
      filtrarYPintar();
      var on = _pop && _pop.querySelector('.rr-item.on');
      if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
    } else if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
      if (!_vis.length) return;
      e.preventDefault(); e.stopPropagation();
      elegir(_vis[_i]);
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      cerrar();
    }
  }, true);
  document.addEventListener('focusout', function (e) { if (e.target && e.target.id === 'waTexto') setTimeout(function () { if (document.activeElement !== ta()) cerrar(); }, 120); });

  // ── Crear las de siempre ───────────────────────────────────
  var _sembrando = false;
  function sembrar() {
    if (_sembrando || _lista.length || !db() || !window.firebase) return;
    _sembrando = true;
    var lote = db().batch();
    R().SEMILLA.forEach(function (r) { lote.set(col().doc(), firmar(r)); });
    lote.commit().then(function () { toast('Listas las respuestas de siempre. Edítalas en Administrar.', 'success'); },
      function (e) { toast(e && e.code === 'permission-denied' ? 'Faltan las reglas nuevas de Firestore (respuestas_rapidas)' : 'No se pudieron crear', 'warn'); })
      .then(function () { _sembrando = false; });
  }
  function firmar(r) {
    var x = R().limpiar(r);
    x.actualizadoPor = miCorreo();
    x.actualizadoAt = window.firebase.firestore.FieldValue.serverTimestamp();
    return x;
  }

  // ── Administrar ────────────────────────────────────────────
  var _modal = null, _editando = null; // null = lista; {} = nueva; {id...} = editar

  function administrar() {
    escuchar();
    if (_modal) return;
    _modal = document.createElement('div');
    _modal.className = 'rr-modal';
    _modal.setAttribute('role', 'dialog');
    _modal.setAttribute('aria-modal', 'true');
    _modal.setAttribute('aria-label', 'Respuestas rápidas');
    document.body.appendChild(_modal);
    _editando = null;
    _modal.addEventListener('click', alClicModal);
    document.addEventListener('keydown', escModal);
    pintarAdmin();
  }
  function cerrarAdmin() {
    if (!_modal) return;
    _modal.remove(); _modal = null; _editando = null;
    document.removeEventListener('keydown', escModal);
  }
  function escModal(e) { if (e.key === 'Escape' && _modal && !_pop) { e.preventDefault(); if (_editando) { _editando = null; pintarAdmin(); } else cerrarAdmin(); } }

  function pintarAdmin() {
    if (!_modal) return;
    var h = '<div class="rr-caja"><header><h3>Respuestas rápidas</h3><button type="button" class="rr-x" data-rr="cerrar" aria-label="Cerrar">Cerrar</button></header>';
    if (_editando) {
      var r = _editando;
      h += '<form class="rr-form" id="rrForm" novalidate>' +
        '<label><span>Título</span><input id="rrTitulo" maxlength="40" value="' + esc(r.titulo || '') + '" placeholder="Garantía"></label>' +
        '<label><span>Atajo</span><input id="rrAtajo" maxlength="20" value="' + esc(r.atajo || '') + '" placeholder="garantia"></label>' +
        '<label class="rr-ancho"><span>Texto</span><textarea id="rrTexto" rows="6" maxlength="1000" placeholder="Hola {nombre}, ...">' + esc(r.texto || '') + '</textarea></label>' +
        '<div class="rr-vars rr-ancho">' + R().VARIABLES.map(function (v) { return '<button type="button" data-rr-var="' + v + '" title="' + esc(R().AYUDA[v]) + '">{' + v + '}</button>'; }).join('') + '</div>' +
        '<p class="rr-err rr-ancho" id="rrErr" hidden></p>' +
        '<div class="rr-acc rr-ancho">' + (r.id && soyJefe() ? '<button type="button" class="rr-btn rr-btn-peligro" data-rr="borrar">Borrar</button>' : '<span></span>') +
          '<span><button type="button" class="rr-btn" data-rr="volver">Cancelar</button><button type="submit" class="rr-btn rr-btn-tinta">Guardar</button></span></div>' +
        '</form>';
    } else {
      h += '<p class="rr-ayuda">Escribe <kbd>/</kbd> en el chat para usarlas. Las variables como {nombre} o {total} se llenan solas con los datos del cliente.</p>';
      h += _lista.length
        ? '<ul class="rr-lista-adm">' + _lista.map(function (r) {
            return '<li><button type="button" data-rr-edit="' + esc(r.id) + '"><span class="rr-cab"><b>' + esc(r.titulo) + '</b><kbd>/' + esc(r.atajo) + '</kbd></span><span class="rr-prev">' + esc(String(r.texto || '').replace(/\s+/g, ' ').slice(0, 120)) + '</span></button></li>';
          }).join('') + '</ul>'
        : '<div class="rr-vacio">Todavía no hay respuestas.<br><button type="button" class="rr-sembrar" data-rr="sembrar">Crear las de siempre</button></div>';
      h += '<footer><button type="button" class="rr-btn rr-btn-tinta" data-rr="nueva">Nueva respuesta</button></footer>';
    }
    _modal.innerHTML = h + '</div>';
    var f = _modal.querySelector('#rrForm');
    if (f) {
      f.addEventListener('submit', function (e) { e.preventDefault(); guardar(); });
      var ti = _modal.querySelector('#rrTitulo'); if (ti && !_editando.id) ti.focus();
    }
  }

  function alClicModal(e) {
    if (e.target === _modal) { cerrarAdmin(); return; }
    var b = e.target.closest('[data-rr],[data-rr-edit],[data-rr-var]');
    if (!b) return;
    if (b.hasAttribute('data-rr-edit')) {
      var id = b.getAttribute('data-rr-edit');
      _editando = Object.assign({}, _lista.filter(function (r) { return r.id === id; })[0] || {});
      pintarAdmin(); return;
    }
    if (b.hasAttribute('data-rr-var')) {
      var tx = _modal.querySelector('#rrTexto');
      if (!tx) return;
      var v = '{' + b.getAttribute('data-rr-var') + '}', p = tx.selectionStart || tx.value.length;
      tx.value = tx.value.slice(0, p) + v + tx.value.slice(tx.selectionEnd || p);
      tx.focus(); tx.setSelectionRange(p + v.length, p + v.length);
      return;
    }
    var a = b.getAttribute('data-rr');
    if (a === 'cerrar') cerrarAdmin();
    else if (a === 'nueva') { _editando = {}; pintarAdmin(); }
    else if (a === 'volver') { _editando = null; pintarAdmin(); }
    else if (a === 'sembrar') sembrar();
    else if (a === 'borrar') borrar();
  }

  function guardar() {
    var g = function (id) { var el = _modal && _modal.querySelector('#' + id); return el ? el.value : ''; };
    var orden = _editando.id ? (_editando.orden || 0) : _lista.reduce(function (m, r) { return Math.max(m, Number(r.orden) || 0); }, -1) + 1;
    var v = R().validar({ titulo: g('rrTitulo'), atajo: g('rrAtajo'), texto: g('rrTexto'), orden: orden });
    var err = _modal.querySelector('#rrErr');
    if (!v.ok) { if (err) { err.hidden = false; err.textContent = v.error; } return; }
    var ref = _editando.id ? col().doc(_editando.id) : col().doc();
    ref.set(firmar(v.valor)).then(function () {
      toast('Respuesta guardada', 'success');
      _editando = null; pintarAdmin();
    }, function (e) {
      if (err) { err.hidden = false; err.textContent = e && e.code === 'permission-denied' ? 'Faltan las reglas nuevas de Firestore (respuestas_rapidas).' : 'No se pudo guardar.'; }
    });
  }

  function borrar() {
    if (!_editando || !_editando.id || !soyJefe()) return;
    if (!window.confirm('¿Borrar la respuesta «' + _editando.titulo + '»? No se puede deshacer.')) return;
    col().doc(_editando.id).delete().then(function () { toast('Respuesta borrada', 'success'); _editando = null; pintarAdmin(); },
      function () { toast('No se pudo borrar', 'warn'); });
  }

  window.RespuestasRapidas = { escuchar: escuchar, administrar: administrar };
})();
