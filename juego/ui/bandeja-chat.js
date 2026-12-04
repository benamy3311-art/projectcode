// ============================================================
// BANDEJA DE CHATS — cerrar, posponer, etiquetas y notas internas
// ============================================================
// La barra bajo la cabecera de cada chat (Cerrar / Reabrir, Posponer,
// etiquetas) y las notas del equipo dentro del hilo, que el cliente nunca ve.
// La lógica pura está en domain/bandeja.js; el buzón (ui/whatsapp-inbox.js)
// arma la lista por bandeja y llama a esto para la barra, las notas y el
// modo "Nota" del redactor.
//
// Globales que expone (window.*):
//   BandejaChat.barraHtml(c, convs)    — HTML de la barra del chat abierto
//   BandejaChat.accion(a, el, c)       — clic en un [data-bandeja]
//   BandejaChat.escucharNotas(waId)    — notas en vivo del chat abierto
//   BandejaChat.notas()                — notas del chat abierto [{id,texto,...}]
//   BandejaChat.notaHtml(n)            — burbuja de una nota
//   BandejaChat.modoNota()             — ¿el redactor escribe una nota?
//   BandejaChat.alternarNota(on)       — cambia entre mensaje y nota
//   BandejaChat.guardarNota(c, texto)  — Promise
//   BandejaChat.cerrar(c) / posponer(c, opcion)
//
// Avisa con el evento 'sl:wa-bandeja' cuando cambian las notas o el modo.
//
// Depende de: domain/bandeja.js (Bandeja), domain.js (esc),
//             firebase-auth.js (_slDb, _slAuth), ui.js (showToast)
// Requiere DOM: lo arma ui/whatsapp-inbox.js (#waBandejaBar, #waTexto)
// ============================================================
(function () {
  'use strict';

  var _notas = [];
  var _cancelar = null;
  var _waNotas = '';
  var _modoNota = false;
  var _etqAbierta = false;

  function B() { return window.Bandeja; }
  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s); }
  function toast(m, t) { if (window.showToast) window.showToast(m, t || 'info'); }
  function db() { return window._slDb; }
  function FV() { return window.firebase && window.firebase.firestore.FieldValue; }
  function avisar() { document.dispatchEvent(new CustomEvent('sl:wa-bandeja')); }
  function miCorreo() { var u = window._slAuth && window._slAuth.currentUser; return u ? String(u.email || '').toLowerCase() : ''; }
  function miNombre() {
    var u = window._slAuth && window._slAuth.currentUser;
    var n = String((u && (u.displayName || u.email)) || '').split(/[\s@]/)[0];
    return n ? (n.charAt(0).toUpperCase() + n.slice(1).toLowerCase()).slice(0, 80) : 'Asesor';
  }
  function ms(v) { return v && typeof v.toMillis === 'function' ? v.toMillis() : (typeof v === 'number' ? v : 0); }
  function cuando(t) {
    var d = new Date(t), hoy = new Date();
    var hora = d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
    var manana = new Date(hoy); manana.setDate(hoy.getDate() + 1);
    if (d.toDateString() === hoy.toDateString()) return 'hoy ' + hora;
    if (d.toDateString() === manana.toDateString()) return 'mañana ' + hora;
    return d.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + hora;
  }
  function doc(c) { return db().collection('wa_conversations').doc(c.id); }

  var ICO = {
    cerrar: '<path d="M20 6L9 17l-5-5"/>',
    reabrir: '<path d="M3 12a9 9 0 109-9"/><path d="M3 4v5h5"/>',
    reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    etq: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L3 13V3h10l7.6 7.6a2 2 0 010 2.8z"/><circle cx="7.5" cy="7.5" r="1.2"/>',
    x: '<path d="M18 6L6 18M6 6l12 12"/>'
  };
  function ico(n) { return '<svg class="bj-ico" viewBox="0 0 24 24" aria-hidden="true">' + ICO[n] + '</svg>'; }

  // ── Barra del chat abierto ─────────────────────────────────
  function barraHtml(c, convs) {
    if (!c || !B()) return '';
    var ahora = Date.now();
    var band = B().bandeja(c, ahora);
    var etqs = B().etiquetas(c.etiquetas);
    var h = '<div class="bj-etqs">';
    h += etqs.map(function (e, i) {
      return '<span class="bj-etq">' + esc(e) + '<button type="button" data-bandeja="etq-quitar" data-i="' + i + '" aria-label="Quitar etiqueta ' + esc(e) + '">' + ico('x') + '</button></span>';
    }).join('');
    if (_etqAbierta) {
      var sug = B().sugerencias(convs).filter(function (s) { return etqs.indexOf(s) === -1; }).slice(0, 12);
      h += '<input class="bj-etq-in" id="bjEtqIn" list="bjEtqSug" maxlength="24" placeholder="Etiqueta y Enter" aria-label="Nueva etiqueta">' +
        '<datalist id="bjEtqSug">' + sug.map(function (s) { return '<option value="' + esc(s) + '">'; }).join('') + '</datalist>';
    } else if (etqs.length < B().MAX_ETIQUETAS) {
      h += '<button type="button" class="bj-btn bj-btn-plano" data-bandeja="etq-abrir">' + ico('etq') + (etqs.length ? '' : 'Etiqueta') + '</button>';
    }
    h += '</div><div class="bj-acc">';
    if (band === 'pospuesto') {
      h += '<span class="bj-pos">' + ico('reloj') + 'Vuelve ' + esc(cuando(ms(c.pospuestoHasta))) + '</span>' +
        '<button type="button" class="bj-btn bj-btn-plano" data-bandeja="despertar">Quitar</button>';
    } else if (band !== 'cerrado') {
      h += '<span class="bj-menu-wrap"><button type="button" class="bj-btn" data-bandeja="posponer-menu" aria-haspopup="true" title="Posponer (P)">' + ico('reloj') + 'Posponer</button></span>';
    }
    h += band === 'cerrado'
      ? '<button type="button" class="bj-btn" data-bandeja="reabrir">' + ico('reabrir') + 'Reabrir</button>'
      : '<button type="button" class="bj-btn" data-bandeja="cerrar" title="Cerrar (E). Si el cliente escribe, vuelve solo.">' + ico('cerrar') + 'Cerrar</button>';
    return h + '</div>';
  }

  function menuPosponer(btn) {
    var wrap = btn.parentNode;
    var viejo = wrap.querySelector('.bj-menu');
    if (viejo) { viejo.remove(); return; }
    var m = document.createElement('div');
    m.className = 'bj-menu';
    m.setAttribute('role', 'menu');
    var ahora = Date.now();
    var ops = [['hora', 'En 1 hora'], ['tarde', 'Esta tarde'], ['manana', 'Mañana'], ['lunes', 'El lunes']];
    m.innerHTML = ops.map(function (o) {
      return '<button type="button" role="menuitem" data-bandeja="posponer" data-op="' + o[0] + '"><span>' + o[1] + '</span><small>' + esc(cuando(B().posponerHasta(o[0], ahora))) + '</small></button>';
    }).join('') +
      '<label class="bj-menu-fecha"><span>Elegir</span><input type="datetime-local" id="bjFecha"></label>';
    wrap.appendChild(m);
    var primero = m.querySelector('button');
    if (primero) primero.focus();
    setTimeout(function () {
      document.addEventListener('click', function fuera(e) {
        if (!m.contains(e.target)) { m.remove(); document.removeEventListener('click', fuera); }
      });
    }, 0);
    var f = m.querySelector('#bjFecha');
    if (f) f.addEventListener('change', function () {
      var t = new Date(f.value).getTime();
      if (t > Date.now()) { m.remove(); posponer(_cActual, t); }
    });
  }

  var _cActual = null;

  function cerrar(c) {
    if (!c || !db() || !FV()) return Promise.resolve();
    return doc(c).update({ estado: 'cerrado', cerradoAt: FV().serverTimestamp(), cerradoPor: miCorreo(), pospuestoHasta: null })
      .then(function () { toast('Chat cerrado. Si el cliente escribe, vuelve a Por atender.', 'success'); },
        function () { toast('No se pudo cerrar el chat', 'warn'); });
  }
  function reabrir(c) {
    return doc(c).update({ estado: 'abierto', cerradoAt: null })
      .then(function () { toast('Chat reabierto', 'success'); }, function () { toast('No se pudo reabrir', 'warn'); });
  }
  function posponer(c, opcion) {
    var t = B().posponerHasta(opcion, Date.now());
    if (!c || !t) return Promise.resolve();
    return doc(c).update({ pospuestoHasta: window.firebase.firestore.Timestamp.fromMillis(t) })
      .then(function () { toast('Pospuesto: vuelve ' + cuando(t), 'success'); }, function () { toast('No se pudo posponer', 'warn'); });
  }
  function guardarEtiquetas(c, lista) {
    return doc(c).update({ etiquetas: B().etiquetas(lista) }).catch(function () { toast('No se pudo guardar la etiqueta', 'warn'); });
  }

  function accion(a, el, c) {
    _cActual = c;
    if (!c || !B()) return;
    if (a === 'cerrar') cerrar(c);
    else if (a === 'reabrir') reabrir(c);
    else if (a === 'posponer-menu') menuPosponer(el);
    else if (a === 'posponer') { var m = el.closest('.bj-menu'); if (m) m.remove(); posponer(c, el.getAttribute('data-op')); }
    else if (a === 'despertar') doc(c).update({ pospuestoHasta: null }).catch(function () {});
    else if (a === 'etq-abrir') {
      _etqAbierta = true; avisar();
      setTimeout(function () { var i = document.getElementById('bjEtqIn'); if (i) i.focus(); }, 0);
    }
    else if (a === 'etq-quitar') {
      var lista = B().etiquetas(c.etiquetas);
      lista.splice(Number(el.getAttribute('data-i')), 1);
      guardarEtiquetas(c, lista);
    }
  }

  // Enter en el campo de etiqueta guarda; Esc o salir del campo cancela
  document.addEventListener('keydown', function (e) {
    if (!e.target || e.target.id !== 'bjEtqIn') return;
    if (e.key === 'Escape') { _etqAbierta = false; avisar(); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    var v = B().limpiarEtiqueta(e.target.value);
    _etqAbierta = false;
    if (v && _cActual) guardarEtiquetas(_cActual, B().etiquetas(_cActual.etiquetas).concat([v]));
    avisar();
  });
  document.addEventListener('focusout', function (e) {
    if (e.target && e.target.id === 'bjEtqIn' && _etqAbierta) setTimeout(function () { if (_etqAbierta) { _etqAbierta = false; avisar(); } }, 150);
  });

  // ── Notas internas ─────────────────────────────────────────
  function escucharNotas(waId) {
    if (waId === _waNotas && _cancelar) return;
    if (_cancelar) { _cancelar(); _cancelar = null; }
    _waNotas = waId || '';
    _notas = [];
    _etqAbierta = false;
    if (!waId || !db()) { avisar(); return; }
    _cancelar = db().collection('wa_conversations').doc(waId).collection('notas')
      .orderBy('at').limitToLast(50)
      .onSnapshot(function (snap) {
        if (_waNotas !== waId) return;
        _notas = [];
        snap.forEach(function (d) { var n = d.data() || {}; n.id = d.id; _notas.push(n); });
        avisar();
      }, function () { _notas = []; avisar(); });
  }
  function notaHtml(n) {
    var hora = ms(n.at) ? new Date(ms(n.at)).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' }) : 'guardando…';
    return '<div class="bj-nota" title="Solo la ve el equipo">' +
      '<span class="bj-nota-cab"><b>' + esc(n.porNombre || 'Equipo') + '</b> · nota interna</span>' +
      '<span class="bj-nota-txt">' + esc(n.texto) + '</span><time>' + esc(hora) + '</time></div>';
  }
  function guardarNota(c, texto) {
    var t = B().limpiarNota(texto);
    if (!c || !t) return Promise.resolve(false);
    return db().collection('wa_conversations').doc(c.id).collection('notas').add({
      texto: t, por: miCorreo(), porNombre: miNombre(), at: FV().serverTimestamp()
    }).then(function () { return true; }, function () { toast('No se pudo guardar la nota', 'warn'); return false; });
  }
  function alternarNota(on) {
    _modoNota = typeof on === 'boolean' ? on : !_modoNota;
    avisar();
  }

  window.BandejaChat = {
    barraHtml: barraHtml,
    accion: accion,
    escucharNotas: escucharNotas,
    notas: function () { return _notas.slice(); },
    notaHtml: notaHtml,
    modoNota: function () { return _modoNota; },
    alternarNota: alternarNota,
    guardarNota: guardarNota,
    cerrar: cerrar,
    posponer: posponer,
    fijar: function (c) { _cActual = c; }
  };
})();
