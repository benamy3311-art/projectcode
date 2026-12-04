// ============================================================
// RESPUESTAS RÁPIDAS — lógica pura (sin DOM, sin Firestore)
// ============================================================
// Biblioteca de respuestas del equipo (garantía, horarios, envío...). En el
// redactor de Chats se escribe "/" y se elige una; sus variables se llenan con
// los datos del chat abierto. Lo usa ui/respuestas-rapidas.js; tests en
// tests/respuestas.test.js. Colección: respuestas_rapidas/{id}.
//
// Variables: {nombre} {asesor} {tienda} {total} {cotizacion} {cuenta}
//            {envio} {direccion}
// Una variable sin dato NO se manda vacía: queda como [falta: total] para que
// el asesor la complete antes de enviar (llenar() devuelve cuáles faltan).
//
// Globales que expone: Respuestas (window / globalThis)
// ============================================================
(function (root) {
  'use strict';

  var MAX_TITULO = 40;
  var MAX_ATAJO = 20;
  var MAX_TEXTO = 1000;
  var VARIABLES = ['nombre', 'asesor', 'tienda', 'total', 'cotizacion', 'cuenta', 'envio', 'direccion'];
  var AYUDA = {
    nombre: 'primer nombre del cliente', asesor: 'tu nombre', tienda: 'nombre de la tienda',
    total: 'total de su cotización', cotizacion: 'número de su cotización', cuenta: 'datos para pagar (Mi empresa)',
    envio: 'envío estimado a su ciudad', direccion: 'dirección que dio el cliente'
  };

  function sinTildes(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }

  function atajoDe(s) {
    return sinTildes(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_ATAJO);
  }

  // Lo que se guarda en Firestore: solo campos conocidos y con tamaño
  function limpiar(r) {
    r = r || {};
    var titulo = String(r.titulo || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITULO);
    var texto = String(r.texto || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXTO);
    var atajo = atajoDe(r.atajo || titulo);
    var orden = Math.max(0, Math.min(9999, Math.round(Number(r.orden) || 0)));
    return { titulo: titulo, atajo: atajo, texto: texto, orden: orden };
  }

  function validar(r) {
    var x = limpiar(r);
    if (!x.titulo) return { ok: false, error: 'Ponle un título' };
    if (!x.texto) return { ok: false, error: 'Escribe el texto de la respuesta' };
    var malas = (x.texto.match(/\{[^}]*\}/g) || []).filter(function (v) { return VARIABLES.indexOf(v.slice(1, -1).toLowerCase()) === -1; });
    if (malas.length) return { ok: false, error: 'No conozco ' + malas[0] + '. Usa: ' + VARIABLES.map(function (v) { return '{' + v + '}'; }).join(' ') };
    return { ok: true, valor: x };
  }

  // datos: { nombre, asesor, tienda, total, cotizacion, cuenta, envio, direccion }
  // -> { texto, faltan: ['total', ...] }
  function llenar(texto, datos) {
    datos = datos || {};
    var faltan = [];
    var t = String(texto || '').replace(/\{([a-zA-Z]+)\}/g, function (todo, v) {
      var k = v.toLowerCase();
      if (VARIABLES.indexOf(k) === -1) return todo;
      var val = datos[k] == null ? '' : String(datos[k]).trim();
      if (k === 'nombre') val = val.split(/\s+/)[0] || '';
      if (k === 'nombre' && val) val = val.charAt(0).toUpperCase() + val.slice(1).toLowerCase();
      if (val) return val;
      if (k === 'nombre') return '';
      if (faltan.indexOf(k) === -1) faltan.push(k);
      return '[falta: ' + k + ']';
    });
    // "Hola {nombre}," sin nombre -> "Hola,"
    t = t.replace(/[ \t]+([,.!?])/g, '$1').replace(/[ \t]{2,}/g, ' ');
    return { texto: t, faltan: faltan };
  }

  // Lo que escribió después de "/" -> respuestas que coinciden, las mejores primero
  function filtrar(lista, q) {
    var qq = sinTildes(q).trim();
    var arr = (lista || []).slice().sort(function (a, b) { return (a.orden || 0) - (b.orden || 0) || String(a.titulo).localeCompare(String(b.titulo)); });
    if (!qq) return arr;
    return arr.map(function (r) {
      var at = sinTildes(r.atajo), ti = sinTildes(r.titulo), tx = sinTildes(r.texto);
      var p = at.indexOf(qq) === 0 ? 4 : ti.indexOf(qq) === 0 ? 3 : (at.indexOf(qq) >= 0 || ti.indexOf(qq) >= 0) ? 2 : tx.indexOf(qq) >= 0 ? 1 : 0;
      return { r: r, p: p };
    }).filter(function (x) { return x.p; }).sort(function (a, b) { return b.p - a.p; }).map(function (x) { return x.r; });
  }

  // ¿El cursor está en un "/algo" al inicio de una línea? -> 'algo' o null
  function consulta(texto, cursor) {
    var antes = String(texto || '').slice(0, typeof cursor === 'number' ? cursor : String(texto || '').length);
    var m = /(?:^|\n)\/([^\s/]{0,30})$/.exec(antes);
    return m ? m[1] : null;
  }

  // Reemplaza el "/algo" que está antes del cursor por el texto elegido
  function insertar(texto, cursor, elegido) {
    texto = String(texto || '');
    if (typeof cursor !== 'number') cursor = texto.length;
    var antes = texto.slice(0, cursor), despues = texto.slice(cursor);
    var i = antes.lastIndexOf('/');
    var nuevo = antes.slice(0, i) + elegido;
    return { texto: nuevo + despues, cursor: nuevo.length };
  }

  // La primera vez: los mensajes de siempre más los típicos de la tienda
  var SEMILLA = [
    { titulo: 'Saludo', atajo: 'hola', texto: 'Hola {nombre}, soy {asesor} de {tienda}. ¿Qué estás buscando?' },
    { titulo: 'Datos para pagar', atajo: 'pago', texto: 'Para pagar:\n{cuenta}\n\nCuando pagues, mándame el pantallazo del comprobante por aquí.' },
    { titulo: 'Total de la cotización', atajo: 'total', texto: 'Tu cotización #{cotizacion} queda en {total}. ¿Lo recoges en la tienda o te lo envío?' },
    { titulo: 'Envío', atajo: 'envio', texto: 'El envío te sale {envio}. Llega con transportadora y te paso la guía apenas salga.' },
    { titulo: 'Garantía', atajo: 'garantia', texto: 'Todos los productos tienen garantía directa con nosotros. Si algo falla, nos escribes por aquí con la factura y lo revisamos.' },
    { titulo: 'Horario', atajo: 'horario', texto: 'Atendemos de lunes a sábado. Si vienes a recoger, avísame antes y te lo dejo listo.' },
    { titulo: 'Separado', atajo: 'separar', texto: 'Te lo puedo separar con un abono. Mándame tus datos y el comprobante y queda a tu nombre.' },
    { titulo: 'Seguimiento', atajo: 'seguimiento', texto: 'Hola {nombre}, ¿pudiste revisar la cotización #{cotizacion}? Si quieres le ajustamos algo.' }
  ].map(function (r, i) { var x = limpiar(r); x.orden = i; return x; });

  root.Respuestas = {
    VARIABLES: VARIABLES.slice(),
    AYUDA: AYUDA,
    SEMILLA: SEMILLA,
    MAX_TEXTO: MAX_TEXTO,
    limpiar: limpiar,
    validar: validar,
    llenar: llenar,
    filtrar: filtrar,
    consulta: consulta,
    insertar: insertar,
    atajoDe: atajoDe
  };
})(typeof window !== 'undefined' ? window : globalThis);
