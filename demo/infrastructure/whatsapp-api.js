// ============================================================
// WHATSAPP FASE 2 EN LA APP — enviar sin abrir WhatsApp Web
// ============================================================
// Pregunta una vez al servidor (api/whatsapp-enviar.js) si la API está en
// modo real. Si lo está:
//   - todo lo que la app abría con wa.me/{número}?text=… (mensajes rápidos,
//     el cuadro del chat, Seguimiento, recordatorios, garantías) sale por la
//     API: aquí se atrapa window.open y se envía el texto;
//   - la imagen de la cotización y el recibo de la venta salen como imagen
//     (WaApi.enviarImagen), sin copiar y pegar.
// Si no (modo prueba, sin configurar o sin conexión), la app sigue igual que
// en la fase 1: abre WhatsApp con el texto escrito.
//
// Globales que expone (window.*):
//   WaApi.activa()                          — ¿se envía por la API?
//   WaApi.enviarTexto(to, texto, nombre)    — Promise<{ ok, wamid }>
//   WaApi.enviarImagen(to, canvas, pie, autoId) — Promise<{ ok, wamid }>
//   WaApi.enviarDocumento(to, base64, nombre, pie) — PDF de hasta ~1 MB
//
// Depende de: firebase-auth.js (_slAuth, evento sl:rol), ui.js (showToast)
// ============================================================
(function () {
  'use strict';

  var _estado = null; // { modo, listo }
  function activa() { return !!(_estado && _estado.modo === 'real' && _estado.listo); }
  function toast(m, t) { if (window.showToast) showToast(m, t || 'info', null, 4500); }

  function token() {
    var u = window._slAuth && window._slAuth.currentUser;
    return u ? u.getIdToken() : Promise.reject(new Error('Sin sesión'));
  }
  function llamar(cuerpo) {
    return token().then(function (t) {
      return fetch('/api/whatsapp-enviar', { method: cuerpo ? 'POST' : 'GET', headers: Object.assign({ Authorization: 'Bearer ' + t }, cuerpo ? { 'Content-Type': 'application/json' } : {}), body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw Object.assign(new Error(j.error || 'No se pudo enviar'), { ventana: !!j.ventana, yaSalio: !!j.yaSalio });
        return j;
      });
    });
  }

  // Si la consulta falla (red, Firestore ocupado), se vuelve a intentar a los
  // 20 s en vez de quedar "apagado" hasta recargar la página.
  function consultar() {
    if (_estado !== null) return;
    _estado = { modo: 'prueba', listo: false };
    llamar(null).then(function (j) { _estado = { modo: j.modo, listo: !!j.listo }; }, function () {
      _estado = { modo: 'prueba', listo: false };
      setTimeout(function () { _estado = null; consultar(); }, 20000);
    });
  }
  // Cliente sin número a la vista (BSUID): el teléfono que el asesor puso en su ficha
  function telefonoDe(to) {
    if (!/[A-Za-z]/.test(String(to)) || !window.FichaCliente || !FichaCliente.telefono) return '';
    return FichaCliente.telefono(String(to)) || '';
  }

  function nombreDe(to) {
    var c = window.WaInbox && WaInbox.convs ? WaInbox.convs().filter(function (x) { return x.id === String(to); })[0] : null;
    return c && c.nombre ? String(c.nombre).split(' ')[0] : '';
  }

  // respondeA: wamid del mensaje que se cita (opcional)
  function enviarTexto(to, texto, nombre, respondeA) {
    return llamar({ to: to, telefono: telefonoDe(to), tipo: 'texto', texto: texto, nombre: nombre || nombreDe(to), respondeA: respondeA || undefined }).then(function (j) {
      toast(j.conPlantilla ? 'Pasaron 24 h: se le escribió con la plantilla para retomar la conversación' : 'Enviado por WhatsApp', 'success');
      return j;
    });
  }

  // autoId: mensaje del Asesor IA con comparativa; si el servidor ya mandó
  // su texto, no se envía la imagen y la promesa falla con yaSalio.
  function enviarImagen(to, canvas, pie, autoId) {
    var mime = 'image/png';
    var b64 = canvas.toDataURL(mime).split(',')[1];
    if (b64.length > 1200 * 1024) { mime = 'image/jpeg'; b64 = canvas.toDataURL(mime, 0.94).split(',')[1]; }
    return llamar({ to: to, telefono: telefonoDe(to), tipo: 'imagen', imagen: b64, mime: mime, texto: pie || '', autoId: autoId || undefined }).then(function (j) { toast('Imagen enviada por WhatsApp', 'success'); return j; });
  }

  // Plantilla aprobada por Meta (fuera de las 24 h), elegida por el asesor
  function enviarPlantilla(to, clave, params, callado) {
    return llamar({ to: to, telefono: telefonoDe(to), tipo: 'plantilla', clave: clave, params: params || [] })
      .then(function (j) { if (!callado) toast('Plantilla enviada por WhatsApp', 'success'); return j; });
  }

  // PDF que adjunta el asesor (hasta ~1 MB), con pie opcional
  function enviarDocumento(to, base64, nombre, pie) {
    return llamar({ to: to, telefono: telefonoDe(to), tipo: 'documento', base64: base64, mime: 'application/pdf', archivo: nombre || 'documento.pdf', texto: pie || '' })
      .then(function (j) { toast('PDF enviado por WhatsApp', 'success'); return j; });
  }

  // Lo que se abría con wa.me sale por la API (solo en modo real)
  var abrirReal = window.open;
  window.open = function (url) {
    // Número, o BSUID ("CO.1349…") de quien usa nombre de usuario de WhatsApp
    var m = /^https:\/\/wa\.me\/(\d{8,15}|[A-Za-z]{2,3}\.[A-Za-z0-9_-]{4,100})(?:\?text=([\s\S]*))?$/.exec(String(url || ''));
    var sinNumero = m && /[A-Za-z]/.test(m[1]);
    // Sin número no hay chat de wa.me que abrir: solo se le puede escribir por la API
    if (m && sinNumero && !activa()) { toast('Este cliente usa nombre de usuario de WhatsApp: solo se le puede responder desde la app con el envío por API activo.', 'warn'); return null; }
    if (m && m[2] && activa()) {
      var texto = '';
      try { texto = decodeURIComponent(m[2]); } catch (e) { texto = m[2]; }
      var args = arguments;
      enviarTexto(m[1], texto).catch(function (e) {
        toast(e.message + (e.ventana && !sinNumero ? ' Abriendo WhatsApp para que lo envíes tú.' : ''), 'warn');
        if (e.ventana && !sinNumero) abrirReal.apply(window, args);
      });
      return { closed: false, focus: function () {}, close: function () {} };
    }
    return abrirReal.apply(window, arguments);
  };

  document.addEventListener('sl:rol', consultar);

  window.WaApi = { activa: activa, enviarTexto: enviarTexto, enviarImagen: enviarImagen, enviarDocumento: enviarDocumento, enviarPlantilla: enviarPlantilla };
})();
