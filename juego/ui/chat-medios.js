// ============================================================
// MEDIOS EN CHATS — fotos, audios, PDF y video; citas; adjuntar
// ============================================================
// Lo que el cliente manda (foto, nota de voz, PDF, video) se ve dentro del
// hilo. Se descarga al tocarlo, no al pintar la lista: el archivo lo trae
// api/whatsapp-media.js con el token de la tienda (Meta lo guarda 30 días).
// Las notas de voz se pueden transcribir con la key de Gemini del usuario
// (la misma de "escanear imagen"). Además: responder citando un mensaje y
// adjuntar una foto o un PDF propio desde el redactor.
//
// Globales que expone (window.*):
//   ChatMedios.html(m)               — contenido de un mensaje con mediaId
//   ChatMedios.citaHtml(m, mensajes) — el recuadro "respondió a …"
//   ChatMedios.responderA(m)         — empieza a responder citando
//   ChatMedios.respondiendo()        — { id, texto } o null
//   ChatMedios.soltarCita()
//   ChatMedios.adjuntar(waId)        — abre el selector de archivo
//
// Avisa con 'sl:wa-medios' cuando algo cambió y hay que repintar el hilo.
//
// Depende de: domain.js (esc), firebase-auth.js (_slAuth),
//             infrastructure/whatsapp-api.js (WaApi), ui.js (showToast),
//             application/services.js (_getOwnApiKey, opcional)
// ============================================================
(function () {
  'use strict';

  var _cache = {};      // mediaId -> { url, mime } | { error } | { cargando: true }
  var _texto = {};      // mediaId -> transcripción | { cargando } | { error }
  var _cita = null;     // { id, texto }

  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s); }
  function toast(m, t) { if (window.showToast) window.showToast(m, t || 'info'); }
  function avisar() { document.dispatchEvent(new CustomEvent('sl:wa-medios')); }
  function keyGemini() { try { return typeof window._getOwnApiKey === 'function' ? window._getOwnApiKey() : ''; } catch (e) { return ''; } }

  var NOMBRE = { image: 'foto', sticker: 'sticker', audio: 'nota de voz', video: 'video', document: 'documento' };

  function cargar(id) {
    if (!id || _cache[id]) return;
    var u = window._slAuth && window._slAuth.currentUser;
    if (!u) return;
    _cache[id] = { cargando: true };
    avisar();
    u.getIdToken().then(function (t) {
      return fetch('/api/whatsapp-media?id=' + encodeURIComponent(id), { headers: { Authorization: 'Bearer ' + t } });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j.base64) throw new Error(j.error || 'No se pudo traer el archivo');
        var bin = atob(j.base64), arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        _cache[id] = { url: URL.createObjectURL(new Blob([arr], { type: j.mime })), mime: j.mime, base64: /^audio\//.test(j.mime) ? j.base64 : '' };
      });
    }).catch(function (e) { _cache[id] = { error: e.message || 'No se pudo traer el archivo' }; })
      .then(avisar);
  }

  function transcribir(id) {
    var c = _cache[id], key = keyGemini();
    if (!c || !c.base64 || !key || (_texto[id] && _texto[id].cargando)) return;
    _texto[id] = { cargando: true };
    avisar();
    fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key=' + encodeURIComponent(key.trim()), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ inlineData: { mimeType: c.mime.split(';')[0], data: c.base64 } }, { text: 'Transcribe esta nota de voz en español tal como se dice, sin agregar nada. Solo el texto.' }] }] })
    }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error((j.error && j.error.message) || 'Gemini no respondió'); return j; }); })
      .then(function (j) {
        var p = j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts;
        var t = p ? p.map(function (x) { return x.text || ''; }).join(' ').trim() : '';
        _texto[id] = t || { error: 'No se entendió el audio' };
      }, function (e) { _texto[id] = { error: e.message || 'No se pudo transcribir' }; })
      .then(avisar);
  }

  // Contenido de un mensaje con archivo (entrante o saliente)
  function html(m) {
    if (!m || !m.mediaId || !NOMBRE[m.tipo]) return '';
    var id = m.mediaId, c = _cache[id];
    var archivo = m.archivo || (m.tipo === 'document' && /\.\w{2,5}$/.test(String(m.texto || '')) ? m.texto : '');
    var dId = ' data-medio="' + esc(id) + '"';
    if (!c) {
      return '<button type="button" class="cm-cargar" data-accion="medio-ver"' + dId + '>' + icono(m.tipo) +
        '<span>Ver ' + NOMBRE[m.tipo] + (archivo ? ' · ' + esc(archivo) : '') + '</span></button>';
    }
    if (c.cargando) return '<span class="cm-cargar cm-esperando">' + icono(m.tipo) + '<span>Trayendo ' + NOMBRE[m.tipo] + '…</span></span>';
    if (c.error) return '<span class="cm-error">' + esc(c.error) + '</span>';
    var mime = c.mime || '';
    if (/^image\//.test(mime)) return '<img class="cm-img" src="' + esc(c.url) + '" alt="Foto del cliente" data-accion="medio-ampliar" data-src="' + esc(c.url) + '">';
    if (/^audio\//.test(mime)) {
      var t = _texto[id], tr = '';
      if (typeof t === 'string') tr = '<span class="cm-trans">' + esc(t) + '</span>';
      else if (t && t.cargando) tr = '<span class="cm-trans cm-esperando">Transcribiendo…</span>';
      else if (t && t.error) tr = '<span class="cm-error">' + esc(t.error) + '</span>';
      else if (keyGemini()) tr = '<button type="button" class="cm-btn" data-accion="medio-transcribir"' + dId + '>Transcribir</button>';
      else tr = '<span class="cm-nota">Para transcribir, guarda tu key de Gemini (la de escanear imágenes).</span>';
      return '<audio class="cm-audio" controls preload="metadata" src="' + esc(c.url) + '"></audio>' + tr;
    }
    if (/^video\//.test(mime)) return '<video class="cm-video" controls preload="metadata" src="' + esc(c.url) + '"></video>';
    if (mime === 'application/pdf') return '<a class="cm-doc" href="' + esc(c.url) + '" target="_blank" rel="noopener">' + icono('document') + '<span>Abrir PDF' + (archivo ? ' · ' + esc(archivo) : '') + '</span></a>';
    return '<span class="cm-error">Ese archivo no se puede ver aquí.</span>';
  }

  function icono(tipo) {
    var d = {
      image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
      sticker: '<circle cx="12" cy="12" r="9"/><path d="M9 14c1 1 5 1 6 0"/>',
      audio: '<path d="M12 3a3 3 0 00-3 3v6a3 3 0 006 0V6a3 3 0 00-3-3z"/><path d="M19 11a7 7 0 01-14 0M12 18v3"/>',
      video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/>',
      document: '<path d="M7 3h8l4 4v14H7z"/><path d="M15 3v4h4"/>'
    }[tipo] || '';
    return '<svg class="cm-ico" viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
  }

  // "Respondió a: …" sobre la burbuja
  function citaHtml(m, mensajes) {
    if (!m || !m.respondeA) return '';
    var o = (mensajes || []).filter(function (x) { return x.id === m.respondeA; })[0];
    var txt = o ? (o.texto || (NOMBRE[o.tipo] ? '[' + NOMBRE[o.tipo] + ']' : '')) : 'un mensaje anterior';
    var quien = o ? (o.dir === 'out' ? 'Tú' : 'Cliente') : '';
    return '<span class="cm-cita">' + (quien ? '<b>' + quien + '</b>' : '') + '<span>' + esc(String(txt).slice(0, 140)) + '</span></span>';
  }

  // ── Responder citando ──────────────────────────────────────
  function responderA(m) {
    if (!m || !/^wamid\./.test(String(m.id || ''))) return;
    _cita = { id: m.id, texto: String(m.texto || (NOMBRE[m.tipo] ? '[' + NOMBRE[m.tipo] + ']' : '')).slice(0, 140) };
    avisar();
    var ta = document.getElementById('waTexto'); if (ta) ta.focus();
  }

  // ── Adjuntar foto o PDF ────────────────────────────────────
  function adjuntar(waId) {
    if (!window.WaApi || !window.WaApi.activa()) { toast('Adjuntar archivos necesita el envío por la API de WhatsApp activo.', 'warn'); return; }
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/jpeg,image/png,image/webp,application/pdf';
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      var ta = document.getElementById('waTexto');
      var pie = ta ? ta.value.trim() : '';
      var limpiar = function () { if (ta) { ta.value = ''; ta.dispatchEvent(new Event('input', { bubbles: true })); } };
      if (f.type === 'application/pdf') {
        if (f.size > 1024 * 1024) { toast('El PDF pesa más de 1 MB. Mándalo desde WhatsApp.', 'warn'); return; }
        var rd = new FileReader();
        rd.onload = function () {
          var b64 = String(rd.result).split(',')[1] || '';
          window.WaApi.enviarDocumento(waId, b64, f.name, pie).then(limpiar, function (e) { toast(e.message || 'No se pudo enviar el PDF', 'warn'); });
        };
        rd.readAsDataURL(f);
        return;
      }
      // Foto: se reduce a 1600 px como máximo antes de enviarla
      var img = new Image(), url = URL.createObjectURL(f);
      img.onload = function () {
        var k = Math.min(1, 1600 / Math.max(img.width, img.height));
        var cv = document.createElement('canvas');
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(url);
        window.WaApi.enviarImagen(waId, cv, pie).then(limpiar, function (e) { toast(e.message || 'No se pudo enviar la foto', 'warn'); });
      };
      img.onerror = function () { URL.revokeObjectURL(url); toast('No se pudo leer esa imagen', 'warn'); };
      img.src = url;
    });
    inp.click();
  }

  // Clics del hilo (delegación): ver, transcribir, ampliar
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-accion^="medio-"]');
    if (!b) return;
    var a = b.getAttribute('data-accion'), id = b.getAttribute('data-medio');
    if (a === 'medio-ver') cargar(id);
    else if (a === 'medio-transcribir') transcribir(id);
    else if (a === 'medio-ampliar') {
      var lb = document.createElement('div');
      lb.className = 'wa-img-modal';
      lb.innerHTML = '<button type="button" class="wa-img-cerrar" aria-label="Cerrar">Cerrar</button><img src="' + esc(b.getAttribute('data-src')) + '" alt="Foto ampliada">';
      var cerrar = function () { lb.remove(); document.removeEventListener('keydown', onEsc); };
      var onEsc = function (ev) { if (ev.key === 'Escape') cerrar(); };
      lb.addEventListener('click', function (ev) { if (ev.target === lb || ev.target.classList.contains('wa-img-cerrar')) cerrar(); });
      document.addEventListener('keydown', onEsc);
      document.body.appendChild(lb);
    }
  });

  window.ChatMedios = {
    html: html,
    citaHtml: citaHtml,
    responderA: responderA,
    respondiendo: function () { return _cita; },
    soltarCita: function () { _cita = null; avisar(); },
    adjuntar: adjuntar,
    _cache: _cache
  };
})();
