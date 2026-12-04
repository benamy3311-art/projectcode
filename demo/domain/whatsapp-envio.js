// ============================================================
// WHATSAPP FASE 2 — armar lo que se le envía a Meta
// ============================================================
// Cuerpos para la API de WhatsApp Cloud (POST /{phone-number-id}/messages):
// texto, imagen (por id de media subido antes) y plantilla. Lo usa el
// servidor (api/whatsapp-enviar.js); aquí no hay credenciales ni llamadas.
//
// Ventana de 24 horas: dentro de ella se responde con texto libre; fuera,
// Meta solo acepta plantillas aprobadas (error 131047 si se intenta texto).
//
// Plantillas: los nombres son los que se crean y aprueban en Meta
// (WHATSAPP_FASE2.md). Cada una lleva sus parámetros en orden.
//
// Globales que expone (window.* y globalThis.*):
//   WhatsAppEnvio.texto(to, cuerpo)            → cuerpo de Meta
//   WhatsAppEnvio.imagen(to, mediaId, pie)     → cuerpo de Meta
//   WhatsAppEnvio.plantilla(to, clave, params) → cuerpo de Meta
//   WhatsAppEnvio.validar({ to, tipo, texto }) → { ok, error }
//   WhatsAppEnvio.ventanaAbierta(hastaMs, ahora)
//   WhatsAppEnvio.datosSaliente({ wamid, tipo, texto, at, por }) → doc de Firestore
//   WhatsAppEnvio.PLANTILLAS
//
// Depende de: nada (se prueba en tests/whatsapp-envio.test.js)
// ============================================================
(function (root) {
  'use strict';

  var MAX_TEXTO = 4096, MAX_PIE = 1024;

  // Nombre en Meta, idioma y cuántos parámetros lleva el cuerpo
  var PLANTILLAS = {
    retomar: { nombre: 'retomar_conversacion', idioma: 'es', params: 2 },   // Hola {{1}}, te escribe {{2}}. ¿Seguimos con tu solicitud?
    pedirDatos: { nombre: 'pedir_datos_factura', idioma: 'es', params: 1 }, // Hola {{1}}, para tu factura y envío…
    seguimiento: { nombre: 'seguimiento_cotizacion', idioma: 'es', params: 2 }, // Hola {{1}}, ¿pudiste revisar la cotización {{2}}?
    recordarPago: { nombre: 'recordatorio_pago', idioma: 'es', params: 2 },  // Hola {{1}}, tu pedido {{2}} está listo para pago…
    comoLlego: { nombre: 'como_te_llego', idioma: 'es', params: 1 },        // Hola {{1}}, ¿cómo te llegó tu pedido?
    garantiaLista: { nombre: 'garantia_lista', idioma: 'es', params: 2 }     // Hola {{1}}, tu {{2}} ya está listo…
  };

  // Lo que ve el asesor al elegir una plantilla a mano (ui/whatsapp-inbox.js).
  // El texto debe coincidir con la plantilla aprobada en Meta.
  var VISTA = {
    retomar: { etiqueta: 'Retomar la conversación', texto: 'Hola {{1}}, te escribe {{2}}. ¿Seguimos con tu solicitud?', campos: ['nombre', 'tienda'] },
    pedirDatos: { etiqueta: 'Pedir datos para la factura', texto: 'Hola {{1}}, para tu factura y envío envíanos nombre completo, cédula, dirección con ciudad y correo.', campos: ['nombre'] },
    seguimiento: { etiqueta: 'Seguimiento de cotización', texto: 'Hola {{1}}, ¿pudiste revisar la cotización {{2}}?', campos: ['nombre', 'cotizacion'] },
    recordarPago: { etiqueta: 'Recordar el pago', texto: 'Hola {{1}}, tu pedido {{2}} está listo para pago.', campos: ['nombre', 'pedido'] },
    comoLlego: { etiqueta: '¿Cómo te llegó?', texto: 'Hola {{1}}, ¿cómo te llegó tu pedido?', campos: ['nombre'] },
    garantiaLista: { etiqueta: 'Garantía lista', texto: 'Hola {{1}}, tu {{2}} ya está listo.', campos: ['nombre', 'producto'] }
  };
  var NOMBRE_CAMPO = { nombre: 'Nombre del cliente', tienda: 'Nombre de la tienda', cotizacion: 'Número de cotización', pedido: 'Número de pedido', producto: 'Producto' };

  // Parámetros sugeridos con los datos del chat: { nombre, tienda, cotizacion, pedido, producto }
  function paramsSugeridos(clave, datos) {
    var v = VISTA[clave]; datos = datos || {};
    if (!v) return [];
    return v.campos.map(function (k) {
      var x = String(datos[k] == null ? '' : datos[k]).trim();
      return k === 'nombre' ? (x.split(/\s+/)[0] || '') : x;
    });
  }
  // El texto que le llega al cliente, para mostrarlo y guardarlo en el hilo
  function textoPlantilla(clave, params) {
    var v = VISTA[clave];
    if (!v) return '';
    return v.texto.replace(/\{\{(\d)\}\}/g, function (t, n) { var x = (params || [])[Number(n) - 1]; return String(x == null || x === '' ? '-' : x); });
  }

  function digitos(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }
  // Destino: número (solo dígitos) o BSUID de quien usa nombre de usuario
  // ("CO.1349…"): a ese se le escribe con "recipient" en vez de "to".
  function esUsuario(to) { return /^[A-Za-z]{2,3}\.[A-Za-z0-9_-]{4,100}$/.test(String(to || '')); }
  function toValido(to) { if (esUsuario(to)) return String(to); var d = digitos(to); return /^\d{8,15}$/.test(d) ? d : ''; }
  function destino(to) { var v = toValido(to); return esUsuario(v) ? { recipient: v } : { to: v }; }
  function cortar(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) : s; }

  // respondeA: wamid del mensaje que se cita (responder citando)
  function conContexto(o, respondeA) {
    if (respondeA && /^wamid\.[A-Za-z0-9_=+\/-]{10,200}$/.test(String(respondeA))) o.context = { message_id: String(respondeA) };
    return o;
  }
  function texto(to, cuerpo, respondeA) {
    return conContexto(Object.assign({ messaging_product: 'whatsapp', recipient_type: 'individual' }, destino(to), { type: 'text', text: { body: cortar(cuerpo, MAX_TEXTO), preview_url: false } }), respondeA);
  }

  // PDF u otro documento ya subido a Meta (mediaId), con nombre de archivo
  function documento(to, mediaId, nombre, pie) {
    var d = { id: String(mediaId), filename: cortar(String(nombre || 'documento.pdf').replace(/[\\/\n\r]+/g, ' '), 120) };
    if (pie) d.caption = cortar(pie, MAX_PIE);
    return Object.assign({ messaging_product: 'whatsapp', recipient_type: 'individual' }, destino(to), { type: 'document', document: d });
  }

  function imagen(to, mediaId, pie) {
    var img = { id: String(mediaId) };
    if (pie) img.caption = cortar(pie, MAX_PIE);
    return Object.assign({ messaging_product: 'whatsapp', recipient_type: 'individual' }, destino(to), { type: 'image', image: img });
  }

  function plantilla(to, clave, params) {
    var p = PLANTILLAS[clave];
    if (!p) throw new Error('Plantilla desconocida: ' + clave);
    var lista = (params || []).slice(0, p.params).map(function (x) { return { type: 'text', text: cortar(String(x == null ? '' : x).replace(/[\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim() || '-', 60) }; });
    while (lista.length < p.params) lista.push({ type: 'text', text: '-' });
    var t = { name: p.nombre, language: { code: p.idioma } };
    if (p.params) t.components = [{ type: 'body', parameters: lista }];
    return Object.assign({ messaging_product: 'whatsapp', recipient_type: 'individual' }, destino(to), { type: 'template', template: t });
  }

  function validar(o) {
    o = o || {};
    if (!toValido(o.to)) return { ok: false, error: 'El número del cliente no es válido.' };
    if (o.tipo === 'texto') {
      if (!String(o.texto || '').trim()) return { ok: false, error: 'El mensaje está vacío.' };
      if (String(o.texto).length > MAX_TEXTO) return { ok: false, error: 'El mensaje es muy largo (máximo ' + MAX_TEXTO + ' letras).' };
      return { ok: true };
    }
    if (o.tipo === 'imagen' || o.tipo === 'documento') return { ok: true };
    if (o.tipo === 'plantilla') return PLANTILLAS[o.clave] ? { ok: true } : { ok: false, error: 'Plantilla desconocida.' };
    return { ok: false, error: 'Tipo de mensaje desconocido.' };
  }

  function ventanaAbierta(hastaMs, ahora) { return Number(hastaMs) > (ahora || Date.now()); }

  // wa_conversations/{waId}/mensajes/{wamid} de un mensaje que salió de la tienda
  function datosSaliente(o) {
    var d = { dir: 'out', tipo: o.tipo || 'text', texto: cortar(o.texto || '', MAX_TEXTO), at: o.at || Date.now(), estado: 'sent', enviadoPor: String(o.por || '').slice(0, 120) };
    if (o.respondeA) d.respondeA = String(o.respondeA).slice(0, 220);
    if (o.mediaId) d.mediaId = String(o.mediaId).slice(0, 64);
    if (o.archivo) d.archivo = cortar(o.archivo, 120);
    return d;
  }

  // Código de error de Meta → explicación para el asesor
  function explicarError(codigo) {
    var c = Number(codigo);
    if (c === 131047) return { ventana: true, mensaje: 'Pasaron más de 24 horas desde el último mensaje del cliente: solo se le puede escribir con una plantilla.' };
    if (c === 131026) return { mensaje: 'Ese número no tiene WhatsApp o no puede recibir mensajes.' };
    if (c === 131030) return { mensaje: 'Con el número de prueba de Meta solo puedes responder a los números autorizados en la lista de Meta. Si el cliente usa nombre de usuario de WhatsApp, pon su teléfono en sus datos para responderle a ese número.' };
    if (c === 131056 || c === 130429) return { mensaje: 'Demasiados mensajes seguidos a este cliente. Espera un momento.' };
    if (c === 132001) return { mensaje: 'La plantilla no existe o no está aprobada en Meta.' };
    if (c === 190) return { mensaje: 'El token de WhatsApp venció: hay que renovarlo en Vercel.' };
    return { mensaje: 'WhatsApp no aceptó el mensaje (código ' + (codigo || '?') + ').' };
  }

  root.WhatsAppEnvio = { PLANTILLAS: PLANTILLAS, texto: texto, imagen: imagen, documento: documento, plantilla: plantilla, VISTA: VISTA, NOMBRE_CAMPO: NOMBRE_CAMPO, paramsSugeridos: paramsSugeridos, textoPlantilla: textoPlantilla, validar: validar, ventanaAbierta: ventanaAbierta, datosSaliente: datosSaliente, explicarError: explicarError, _toValido: toValido };
})(typeof window !== 'undefined' ? window : globalThis);
