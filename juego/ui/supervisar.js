// ============================================================
// SUPERVISAR CHATS (dueño / jefe, PC)
// ============================================================
// Una sección aparte (en "Más", no lo primero que ve el dueño) para mirar
// todos los chats del equipo de un vistazo:
//   - quién atiende cada uno y si el cliente lleva más de 10 minutos sin
//     respuesta (en rosa),
//   - transferir un chat a otro asesor (o dejarlo libre),
//   - "Repartir los libres": asigna los chats sin dueño por turnos entre los
//     asesores, al que menos chats abiertos tenga,
//   - abrirlo para contestar él mismo (en Chats).
// Las reglas (firestore.rules, wa_conversations) solo dejan transferir al jefe.
//
// Globales que expone (window.*):
//   Supervisar.abrir()
//
// También el bloque "Atención": tiempos de respuesta de hoy y 7 días
// (wa_metricas, domain/metricas-chat.js).
//
// Depende de: whatsapp-inbox.js (WaInbox), firebase-auth.js (_slDb,
//             _slUserRol), domain.js (esc), ui.js (switchTab, showToast)
// Estilos: styles/supervisar.css
// ============================================================
(function () {
  'use strict';

  var _equipo = null; // [{ email, nombre }]
  var _met = { dias: 1, docs: null, at: 0, cargando: false }; // métricas de atención (wa_metricas)

  function $(id) { return document.getElementById(id); }
  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s); }
  function toast(m, t) { if (window.showToast) showToast(m, t || 'info', null, 2600); }
  function ms(v) { return v && typeof v.toMillis === 'function' ? v.toMillis() : (typeof v === 'number' ? v : 0); }
  function esJefe() { return ['jefe', 'admin'].indexOf(window._slUserRol) >= 0; }
  function visible() { var p = $('panel-supervision'); return !!p && p.style.display !== 'none'; }
  function hace(t) {
    if (!t) return '';
    var m = Math.floor((Date.now() - t) / 60000);
    return m < 1 ? 'ahora' : m < 60 ? 'hace ' + m + ' min' : m < 1440 ? 'hace ' + Math.floor(m / 60) + ' h' : 'hace ' + Math.floor(m / 1440) + ' d';
  }
  function nombreDe(email, datos) {
    var n = datos && (datos.nombre || datos.displayName);
    if (n) return String(n).split(' ')[0];
    var l = String(email || '').split('@')[0].split(/[._-]/)[0];
    return l ? l.charAt(0).toUpperCase() + l.slice(1) : email;
  }

  function cargarEquipo() {
    if (_equipo || !window._slDb) return;
    _equipo = [];
    window._slDb.collection('approved_users').get().then(function (snap) {
      var lista = [];
      snap.forEach(function (d) {
        var x = d.data() || {};
        if (x.lite) return;
        lista.push({ email: d.id.toLowerCase(), nombre: nombreDe(d.id, x), rol: x.rol || 'asesor' });
      });
      lista.sort(function (a, b) { return a.nombre.localeCompare(b.nombre); });
      _equipo = lista;
      if (visible()) pintar();
    }, function () { _equipo = []; });
  }

  function panel() {
    var p = $('panel-supervision');
    if (p) return p;
    var pv = document.querySelector('.pv');
    if (!pv) return null;
    p = document.createElement('div');
    p.id = 'panel-supervision';
    p.className = 'ivapanel sv';
    p.style.display = 'none';
    pv.appendChild(p);
    p.addEventListener('input', function (e) {
      var r = e.target.closest('[data-sv-rep-regla]');
      if (r && _rep.borrador) _rep.borrador.reglas[Number(r.getAttribute('data-sv-rep-regla'))][r.getAttribute('data-k')] = r.value;
    });
    p.addEventListener('change', function (e) {
      var c = e.target.closest('[data-sv-rep-campo]');
      if (c && _rep.borrador) { _rep.borrador[c.getAttribute('data-sv-rep-campo')] = c.type === 'checkbox' ? c.checked : c.value; return; }
      var r2 = e.target.closest('[data-sv-rep-regla]');
      if (r2 && _rep.borrador) { _rep.borrador.reglas[Number(r2.getAttribute('data-sv-rep-regla'))][r2.getAttribute('data-k')] = r2.value; return; }
      var s = e.target.closest('[data-sv-asignar]');
      if (s) asignar(s.getAttribute('data-sv-asignar'), s.value);
    });
    p.addEventListener('click', function (e) {
      var a = e.target.closest('[data-sv-abrir]');
      if (a && window.WaInbox) { window.WaInbox.abrir(a.getAttribute('data-sv-abrir')); return; }
      if (e.target.closest('[data-sv-repartir]')) repartir();
      var rp = e.target.closest('[data-sv-rep]');
      if (rp) {
        var ra = rp.getAttribute('data-sv-rep');
        if (ra === 'editar') { _rep.editando = true; _rep.borrador = JSON.parse(JSON.stringify(_rep.cfg)); if (!_rep.borrador.reglas.length) _rep.borrador.reglas.push({ palabras: '', email: '' }); }
        else if (ra === 'cancelar') _rep.editando = false;
        else if (ra === 'agregar') _rep.borrador.reglas.push({ palabras: '', email: '' });
        else if (ra === 'quitar') _rep.borrador.reglas.splice(Number(rp.getAttribute('data-i')), 1);
        else if (ra === 'guardar') { guardarReparto(); return; }
        pintar(); return;
      }
      var d = e.target.closest('[data-sv-dias]');
      if (d) { _met.dias = Number(d.getAttribute('data-sv-dias')) || 1; pintar(); }
    });
    return p;
  }

  function asignar(waId, email) {
    if (!window._slDb || !window.firebase) return Promise.resolve();
    var quien = (_equipo || []).filter(function (x) { return x.email === email; })[0];
    var datos = {
      asignado: email || '', asignadoNombre: quien ? quien.nombre : '', asignadoAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    if (!email) { datos.humano = false; datos.humanoMotivo = ''; }
    return window._slDb.collection('wa_conversations').doc(waId).update(datos).then(function () {
      toast(email ? 'Chat transferido a ' + (quien ? quien.nombre : email) : 'Chat liberado', 'success');
      if (window.Registro) Registro.anotar('chat.transferido', email ? 'A ' + (quien ? quien.nombre : email) : 'Quedó libre', '+' + waId);
    }, function (e) { toast(e && e.code === 'permission-denied' ? 'Solo el jefe puede transferir (o faltan las reglas nuevas).' : 'No se pudo transferir', 'warn'); });
  }

  // El reparto manual usa la misma prioridad y carga que el automático.
  var _repartiendo = false;
  async function repartir() {
    var db = window._slDb, R = window.Reparto, B = window.Bandeja;
    if (_repartiendo || !window.WaInbox || !db || !R || !B) return;
    var asesores = (_equipo || []).filter(function (x) { return x.rol !== 'jefe' && x.rol !== 'bodega'; });
    if (!asesores.length) { toast('No hay asesores en el equipo', 'warn'); return; }
    var ahora = Date.now();
    var convs = window.WaInbox.convs();
    var carga = Object.create(null);
    asesores.forEach(function (a) { carga[a.email] = 0; });
    convs.forEach(function (c) {
      var k = String(c.asignado || '').toLowerCase();
      if (k in carga && B.esperandoRespuesta(c, ahora)) carga[k]++;
    });
    var libres = convs.filter(function (c) { return !c.asignado && B.esperandoRespuesta(c, ahora); });
    if (!libres.length) { toast('No hay chats libres por repartir', 'info'); return; }
    _repartiendo = true;
    var repartidos = 0, fallidos = 0;
    try {
      var snap = await db.collection('config').doc('reparto').get();
      var cfg = R.normalizar(snap.data());
      var correos = new Set(asesores.map(function (a) { return a.email; }));
      cfg.reglas = cfg.reglas.filter(function (r) { return correos.has(r.email); });
      for (var c of libres) {
        var ref = db.collection('wa_conversations').doc(c.id);
        try {
          var quien = await db.runTransaction(async function (tx) {
            var doc = await tx.get(ref);
            var actual = doc.data();
            if (!actual || actual.asignado || !B.esperandoRespuesta(actual, Date.now())) return null;
            var a = R.elegir(cfg, { texto: actual.ultimoTexto, asesores: asesores, carga: carga });
            if (!a) return null;
            tx.update(ref, {
              asignado: a.email, asignadoNombre: a.nombre,
              asignadoAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            return a;
          });
          if (quien) {
            carga[quien.email]++;
            repartidos++;
            if (window.Registro) Registro.anotar('chat.transferido', 'A ' + quien.nombre, '+' + c.id);
          }
        } catch (_) { fallidos++; }
      }
      var resumen = repartidos + (repartidos === 1 ? ' chat repartido' : ' chats repartidos');
      toast(fallidos ? resumen + ' · ' + fallidos + ' sin procesar' : resumen, fallidos ? 'warn' : 'success');
    } catch (_) {
      toast('No se pudo cargar la configuración del reparto', 'warn');
    } finally {
      _repartiendo = false;
    }
  }

  // ── Atención: cuánto esperan los clientes (domain/metricas-chat.js) ──
  function cargarMetricas() {
    var M = window.MetricasChat;
    if (!M || !window._slDb || _met.cargando || (_met.docs && Date.now() - _met.at < 60000)) return;
    _met.cargando = true;
    Promise.all(M.ultimosDias(7).map(function (d) {
      return window._slDb.collection('wa_metricas').doc(d).get().then(function (s) { return s.exists ? s.data() : null; }, function () { return null; });
    })).then(function (docs) {
      _met.docs = docs; _met.at = Date.now();
    }).then(function () { _met.cargando = false; if (visible()) pintar(); });
  }
  function atencionHtml() {
    var M = window.MetricasChat;
    if (!M) return '';
    cargarMetricas();
    var tabs = '<div class="sv-met-tabs" role="tablist">' + [[1, 'Hoy'], [7, '7 días']].map(function (t) {
      return '<button type="button" role="tab" aria-selected="' + (_met.dias === t[0]) + '" class="' + (_met.dias === t[0] ? 'on' : '') + '" data-sv-dias="' + t[0] + '">' + t[1] + '</button>';
    }).join('') + '</div>';
    var cab = '<header class="sv-met-cab"><h2>Atención</h2>' + tabs + '</header>';
    if (!_met.docs) return '<section class="sv-met">' + cab + '<p class="sv-sub">Cargando…</p></section>';
    var r = M.resumen(_met.docs.slice(0, _met.dias).filter(Boolean));
    if (!r.respuestas) return '<section class="sv-met">' + cab + '<p class="sv-sub">Todavía no hay respuestas medidas ' + (_met.dias === 1 ? 'hoy' : 'en estos 7 días') + '. Se cuentan las que salen por la API de WhatsApp y las del Asesor IA.</p></section>';
    var tarjeta = function (v, t, tono) { return '<div class="sv-met-t' + (tono ? ' ' + tono : '') + '"><b>' + esc(v) + '</b><span>' + esc(t) + '</span></div>'; };
    var filas = r.porAsesor.map(function (a) {
      return '<tr><th scope="row">' + esc(a.nombre) + (a.ia ? ' <span class="sv-est sv-lav">IA</span>' : '') + '</th><td>' + a.chats + '</td><td>' + a.respuestas + '</td><td>' + esc(a.primeraMs ? M.duracion(a.primeraMs) : '—') + '</td><td>' + esc(M.duracion(a.promedioMs)) + '</td><td' + (a.mas10 ? ' class="sv-met-mal"' : '') + '>' + a.mas10 + '</td></tr>';
    }).join('');
    return '<section class="sv-met">' + cab
      + '<div class="sv-met-tarjetas">'
      + tarjeta(r.primeraMs ? M.duracion(r.primeraMs) : '—', 'primera respuesta, en promedio')
      + tarjeta(M.duracion(r.promedioMs), 'cada respuesta, en promedio')
      + tarjeta(String(r.mas10), r.mas10 === 1 ? 'esperó más de 10 min' : 'esperaron más de 10 min', r.mas10 ? 'sv-met-ros' : '')
      + tarjeta(r.pctIa + ' %', 'respondido por el Asesor IA', 'sv-met-lav')
      + '</div>'
      + '<div class="sv-met-tabla"><table><thead><tr><th scope="col">Quién</th><th scope="col">Chats</th><th scope="col">Respuestas</th><th scope="col">Primera respuesta</th><th scope="col">Promedio</th><th scope="col">Más de 10 min</th></tr></thead><tbody>' + filas + '</tbody></table></div>'
      + '<p class="sv-nota">Se mide desde el primer mensaje del cliente sin responder hasta que sale la respuesta por la API o del Asesor IA. Lo que se envía abriendo WhatsApp no entra.</p>'
      + '</section>';
  }

  // ── Reparto automático (config/reparto, domain/reparto.js) ──
  // Lo aplica el servidor al llegar un mensaje; aquí solo se configura.
  var _rep = { cfg: null, cargando: false, editando: false, borrador: null };
  function cargarReparto() {
    if (_rep.cfg || _rep.cargando || !window._slDb || !window.Reparto) return;
    _rep.cargando = true;
    window._slDb.collection('config').doc('reparto').get().then(function (s) {
      _rep.cfg = window.Reparto.normalizar(s.exists ? s.data() : null);
    }, function () { _rep.cfg = window.Reparto.normalizar(null); }).then(function () { _rep.cargando = false; if (visible()) pintar(); });
  }
  function repartoHtml() {
    if (!window.Reparto) return '';
    cargarReparto();
    var cab = '<header class="sv-met-cab"><h2>Reparto automático</h2>';
    if (!_rep.cfg) return '<section class="sv-met">' + cab + '</header><p class="sv-sub">Cargando…</p></section>';
    var asesores = (_equipo || []).filter(function (x) { return x.rol !== 'jefe' && x.rol !== 'bodega'; });
    if (!_rep.editando) {
      var c = _rep.cfg;
      var desc = !c.activo ? 'Apagado: los chats libres los toma quien los abra, o los repartes con "Repartir los libres".'
        : (c.cuando === 'siempre' ? 'Todo chat nuevo sin dueño se asigna al llegar (la IA no responde chats asignados).' : 'Solo los chats que el Asesor IA pasa a una persona.')
          + (c.reglas.length ? ' ' + c.reglas.map(function (r) { return '«' + r.palabras.join(', ') + '» → ' + (r.nombre || r.email.split('@')[0]); }).join(' · ') + '.' : '') + ' El resto, a quien tenga menos chats esperando.';
      return '<section class="sv-met">' + cab + '<button type="button" class="sv-btn" data-sv-rep="editar">' + (c.activo ? 'Editar' : 'Configurar') + '</button></header>'
        + '<p class="sv-sub"><span class="sv-est ' + (c.activo ? 'sv-lav' : '') + '">' + (c.activo ? 'Activo' : 'Apagado') + '</span> ' + esc(desc) + '</p></section>';
    }
    var b = _rep.borrador;
    var opcAsesor = function (sel) { return '<option value="">Elige asesor</option>' + asesores.map(function (a) { return '<option value="' + esc(a.email) + '"' + (a.email === sel ? ' selected' : '') + '>' + esc(a.nombre) + '</option>'; }).join(''); };
    return '<section class="sv-met">' + cab + '</header>'
      + '<label class="sv-rep-sw"><input type="checkbox" data-sv-rep-campo="activo"' + (b.activo ? ' checked' : '') + '><span>Repartir solos los chats libres</span></label>'
      + '<label class="sv-rep-fila"><span>Cuándo</span><select data-sv-rep-campo="cuando"><option value="humano"' + (b.cuando === 'humano' ? ' selected' : '') + '>Cuando el Asesor IA pasa el chat a una persona</option><option value="siempre"' + (b.cuando === 'siempre' ? ' selected' : '') + '>Todo chat nuevo (la IA no responde los asignados)</option></select></label>'
      + '<div class="sv-rep-reglas"><b>Reglas por palabra</b><small>Si el mensaje trae alguna de las palabras, va a ese asesor. Separa con comas.</small>'
      + b.reglas.map(function (r, i) {
          return '<div class="sv-rep-regla"><input data-sv-rep-regla="' + i + '" data-k="palabras" maxlength="200" placeholder="garantía, devolución" value="' + esc(Array.isArray(r.palabras) ? r.palabras.join(', ') : r.palabras || '') + '">'
            + '<select data-sv-rep-regla="' + i + '" data-k="email">' + opcAsesor(r.email) + '</select>'
            + '<button type="button" class="sv-btn" data-sv-rep="quitar" data-i="' + i + '" aria-label="Quitar regla">Quitar</button></div>';
        }).join('')
      + (b.reglas.length < window.Reparto.MAX_REGLAS ? '<button type="button" class="sv-btn" data-sv-rep="agregar">Agregar regla</button>' : '') + '</div>'
      + '<div class="sv-rep-acc"><button type="button" class="sv-btn" data-sv-rep="cancelar">Cancelar</button><button type="button" class="sv-btn sv-btn-tinta" data-sv-rep="guardar">Guardar</button></div>'
      + '</section>';
  }
  function guardarReparto() {
    var b = _rep.borrador, eq = _equipo || [];
    var reglas = b.reglas.map(function (r) {
      var a = eq.filter(function (x) { return x.email === r.email; })[0];
      return { palabras: window.Reparto.palabras(r.palabras), email: r.email, nombre: a ? a.nombre : '' };
    });
    var limpio = window.Reparto.normalizar({ activo: b.activo, cuando: b.cuando, reglas: reglas });
    var u = window._slAuth && window._slAuth.currentUser;
    var doc = { activo: limpio.activo, cuando: limpio.cuando, reglas: limpio.reglas, actualizadoPor: u ? String(u.email || '').toLowerCase() : '', actualizadoAt: firebase.firestore.FieldValue.serverTimestamp() };
    window._slDb.collection('config').doc('reparto').set(doc).then(function () {
      _rep.cfg = limpio; _rep.editando = false; pintar();
      toast(limpio.activo ? 'Reparto automático activo' : 'Reparto automático apagado', 'success');
      if (window.Registro) Registro.anotar('chats.reparto', limpio.activo ? 'Activo · ' + limpio.cuando + ' · ' + limpio.reglas.length + ' reglas' : 'Apagado', '');
    }, function (e) { toast(e && e.code === 'permission-denied' ? 'Faltan las reglas nuevas de Firestore (config/reparto)' : 'No se pudo guardar', 'warn'); });
  }

  function pintar() {
    var p = panel();
    if (!p) return;
    if (!esJefe()) { p.innerHTML = '<div class="sv-in"><p class="sv-sub">Solo el jefe supervisa los chats del equipo.</p></div>'; return; }
    cargarEquipo();
    var convs = window.WaInbox ? window.WaInbox.convs() : [];
    var sinResp = convs.filter(function (c) { return window.WaInbox.sinRespuesta(c); });
    var libres = convs.filter(function (c) { return !c.asignado && c.noLeidos > 0; });
    var pideAsesor = function (c) { return c.humano === true && !c.asignado; };
    var enIa = function (c) { return !c.asignado && !c.humano && !!(c.ia && (Number(c.ia.usos) > 0 || c.ia.ultimaAt)); };
    var orden = convs.slice().sort(function (a, b) {
      var pa = window.WaInbox.sinRespuesta(a) ? 0 : pideAsesor(a) ? 1 : (!a.asignado && a.noLeidos > 0) ? 2 : a.noLeidos > 0 ? 3 : 4;
      var pb = window.WaInbox.sinRespuesta(b) ? 0 : pideAsesor(b) ? 1 : (!b.asignado && b.noLeidos > 0) ? 2 : b.noLeidos > 0 ? 3 : 4;
      return pa - pb || ms(b.ultimoAt) - ms(a.ultimoAt);
    });
    var opciones = function (c) {
      var actual = String(c.asignado || '').toLowerCase();
      var lista = (_equipo || []).slice();
      if (actual && !lista.some(function (x) { return x.email === actual; })) lista.push({ email: actual, nombre: c.asignadoNombre || actual });
      return '<option value="">Sin asignar</option>' + lista.map(function (x) { return '<option value="' + esc(x.email) + '"' + (x.email === actual ? ' selected' : '') + '>' + esc(x.nombre) + '</option>'; }).join('');
    };
    var filas = orden.map(function (c) {
      var estado = window.WaInbox.sinRespuesta(c) ? '<span class="sv-est sv-rojo">Sin respuesta ' + esc(hace(Math.max(ms(c.ultimoAt), ms(c.asignadoAt)))) + '</span>'
        : pideAsesor(c) ? '<span class="sv-est sv-dur" title="' + esc(c.humanoMotivo || 'La IA pasó este chat a una persona') + '">Pide asesor</span>'
        : enIa(c) ? '<span class="sv-est sv-lav" title="Atendido por el Asesor IA">Asesor IA</span>'
        : (!c.asignado && c.noLeidos > 0) ? '<span class="sv-est sv-dur">Libre · ' + c.noLeidos + ' sin leer</span>'
        : c.noLeidos > 0 ? '<span class="sv-est sv-cie">' + c.noLeidos + ' sin leer</span>'
        : '<span class="sv-est">Al día</span>';
      var tono = window.tonoAvatar ? window.tonoAvatar(c.nombre || c.id) : '';
      var ini = String(c.nombre || '#').split(/\s+/).map(function (w) { return w.charAt(0); }).join('').slice(0, 2).toUpperCase();
      return '<div class="sv-fila">'
        + '<span class="wa-av ' + tono + '">' + esc(ini) + '</span>'
        + '<span class="sv-quien"><b>' + esc(c.nombre || '+' + c.id) + '</b><small>' + esc(c.ultimoTexto || '') + '</small></span>'
        + '<span class="sv-hora">' + esc(hace(ms(c.ultimoAt))) + '</span>'
        + estado
        + '<label class="sv-atiende"><span class="solo-lector">Quién atiende a ' + esc(c.nombre || c.id) + '</span><select data-sv-asignar="' + esc(c.id) + '">' + opciones(c) + '</select></label>'
        + '<button type="button" class="sv-btn" data-sv-abrir="' + esc(c.id) + '">Abrir chat</button>'
        + '</div>';
    }).join('') || '<p class="sv-vacio">Todavía no hay chats.</p>';

    p.innerHTML = '<div class="sv-in">'
      + '<header class="sv-cab"><div><p class="sv-eti">Supervisar chats</p><h1>' + (sinResp.length ? sinResp.length + (sinResp.length === 1 ? ' cliente espera respuesta' : ' clientes esperan respuesta') : 'El equipo está al día') + '</h1>'
      + '<p class="sv-sub">Quién atiende cada chat. Si alguien lleva 10 minutos sin responder, sale primero y en rosa: transfiérelo o ábrelo y respóndelo tú.</p></div>'
      + '<button type="button" class="sv-btn sv-btn-tinta" data-sv-repartir' + (libres.length ? '' : ' disabled') + '>Repartir los libres' + (libres.length ? ' (' + libres.length + ')' : '') + '</button></header>'
      + atencionHtml()
      + repartoHtml()
      + '<section class="sv-lista">' + filas + '</section>'
      + '</div>';
  }

  if (typeof window.switchTab === 'function') {
    var original = window.switchTab;
    var envuelta = function (t) {
      if (t === 'supervision') panel();
      var r = original.apply(this, arguments);
      if (t === 'supervision') pintar();
      return r;
    };
    envuelta._riel = original._riel;
    window.switchTab = envuelta;
  }
  document.addEventListener('sl:wa-convs', function () { if (visible()) pintar(); });
  setInterval(function () { if (visible()) pintar(); }, 60000);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', panel);
  else panel();

  window.Supervisar = { abrir: function () { switchTab('supervision'); } };
})();
