// ============================================================
// PROPUESTAS EN FIRESTORE — la venta en curso de cada chat
// ============================================================
// Lee y escribe propuestas/{waId} (regla propuestaOk en firestore.rules).
// Es la memoria compartida de la venta: si otro asesor toma el chat, o el
// mismo asesor vuelve horas después desde otro computador, encuentra lo que
// se ofreció, lo que recibió el cliente y lo que falta.
//
// - Escucha en vivo TODAS las propuestas abiertas (para la bandeja: "Listo
//   para responder", "Esperando Órbita") y la del chat abierto.
// - Cada guardado pasa por Propuesta.limpiar() (la forma exacta que aceptan
//   las reglas) y lleva por / porNombre / t (hora del servidor).
// - Sin nombre del cliente ni texto armado: textoEditado solo si el asesor
//   cambió el mensaje, y se borra al enviar (decisión de cifrado: va en claro
//   como el resto de WhatsApp; ver la regla).
//
// Globales que expone (window.PropuestasDB):
//   escuchar()            — inicia la escucha de las abiertas (tras login)
//   de(waId)              — propuesta en memoria (copia) o null
//   todas()               — { waId: propuesta } de las abiertas
//   guardar(waId, prop)   — Promise; guarda (gana la última escritura)
//   obtener(waId)         — Promise<propuesta | null>: la de memoria o la de la nube
//                           (una aceptada que ya no se escucha, p. ej. al registrar la venta)
// Evento: 'sl:propuestas' en document cuando cambia alguna ({ detail: { waId } }).
//
// Depende de: domain/propuesta.js (Propuesta), firebase-auth.js (_slDb, _slAuth)
// ============================================================
(function () {
  'use strict';

  var COL = 'propuestas';
  var _todas = {};       // waId -> propuesta (abiertas y la del chat abierto)
  var _cancelar = null;
  var _uno = {};         // waId -> unsubscribe de una propuesta ya cerrada que se está mirando

  function db() { return window._slDb; }
  function email() { var u = window._slAuth && window._slAuth.currentUser; return u ? String(u.email || '').toLowerCase() : ''; }
  function nombre() {
    var u = window._slAuth && window._slAuth.currentUser;
    var n = String((u && (u.displayName || u.email)) || '').split(/[\s@]/)[0];
    return n ? (n.charAt(0).toUpperCase() + n.slice(1).toLowerCase()).slice(0, 60) : 'Asesor';
  }
  function avisar(waId) { document.dispatchEvent(new CustomEvent('sl:propuestas', { detail: { waId: waId || '' } })); }
  function ms(v) { return v && v.toMillis ? v.toMillis() : (typeof v === 'number' ? v : 0); }
  function leer(d) {
    var x = d.data() || {};
    x.t = ms(x.t);
    return x;
  }

  function escuchar() {
    if (_cancelar || !db()) return;
    _cancelar = db().collection(COL).where('estado', '==', 'abierta').onSnapshot(function (s) {
      var cambiados = [];
      s.docChanges().forEach(function (ch) {
        if (ch.type === 'removed') { if (!_uno[ch.doc.id]) delete _todas[ch.doc.id]; }
        else _todas[ch.doc.id] = leer(ch.doc);
        cambiados.push(ch.doc.id);
      });
      cambiados.forEach(avisar);
    }, function () { _cancelar = null; /* sin permiso (Lite) o sin reglas: la app sigue sin propuestas */ });
  }

  // La del chat abierto aunque ya no esté abierta (aceptada o "no compró")
  function mirar(waId) {
    if (!db() || !waId || _uno[waId]) return;
    _uno[waId] = db().collection(COL).doc(String(waId)).onSnapshot(function (d) {
      if (d.exists) _todas[waId] = leer(d); else delete _todas[waId];
      avisar(waId);
    }, function () { delete _uno[waId]; });
  }
  function dejar(waId) {
    if (_uno[waId]) { _uno[waId](); delete _uno[waId]; }
    if (_todas[waId] && _todas[waId].estado !== 'abierta') delete _todas[waId];
  }

  function de(waId) { return _todas[waId] ? JSON.parse(JSON.stringify(_todas[waId])) : null; }
  function obtener(waId) {
    if (_todas[waId]) return Promise.resolve(de(waId));
    if (!db() || !/^[0-9]{6,20}$/.test(String(waId || ''))) return Promise.resolve(null);
    return db().collection(COL).doc(String(waId)).get().then(function (d) { return d.exists ? leer(d) : null; });
  }
  function todas() { return _todas; }

  function guardar(waId, prop) {
    if (!db()) return Promise.reject(new Error('Sin conexión con la base de datos.'));
    if (!/^[0-9]{6,20}$/.test(String(waId || ''))) return Promise.reject(new Error('Chat sin número válido'));
    var limpia = window.Propuesta.limpiar(prop);
    var d = Object.assign({}, limpia, { por: email(), porNombre: nombre(), t: firebase.firestore.FieldValue.serverTimestamp() });
    // Se pinta ya; el oyente trae la versión de la nube un instante después
    _todas[waId] = Object.assign({}, limpia, { por: d.por, porNombre: d.porNombre, t: Date.now() });
    avisar(waId);
    return db().collection(COL).doc(String(waId)).set(d);
  }

  window.PropuestasDB = { escuchar: escuchar, mirar: mirar, dejar: dejar, de: de, obtener: obtener, todas: todas, guardar: guardar, yo: function () { return { email: email(), nombre: nombre() }; } };
})();
