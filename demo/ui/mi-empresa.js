// ============================================================
// MI EMPRESA (PC, jefe y admin)
// ============================================================
// Pantalla donde el jefe ajusta la app a su empresa: si cobra IVA (y a qué
// tarifa), con qué medios de pago le pagan, los mensajes rápidos y las
// tarifas del envío estimado (domain/envio.js, config/envios). Se edita un
// borrador y nada cambia para el equipo hasta "Guardar cambios".
//
// Se recorre por pasos: a la izquierda un índice con lo que falta y un anillo
// de progreso; a la derecha, una sección a la vez (SECCIONES). En móvil, el
// índice es la primera pantalla y cada sección entra completa.
//
// El modelo y sus reglas están en domain/empresa.js; guardar y aplicar, en
// infrastructure/empresa-config.js. Las reglas de Firestore solo dejan
// escribir config/empresa a jefe y admin.
//
// Globales que expone (window.*):
//   MiEmpresa.abrir()
//
// Es también la pantalla de Configuración (el engranaje la abre): ahí
// cuelga #meAjustes (index.html) con los datos de la empresa, la cuenta
// bancaria, los textos del PDF, el asistente IA y los ajustes de cada
// cuenta. Todos los usuarios la ven; las tarjetas de arriba, solo el jefe.
//
// Depende de: domain/empresa.js (Empresa), infrastructure/empresa-config.js
//             (EmpresaConfig), ui.js (switchTab, showToast), domain.js (esc,
//             fmtCOP), riel.js (navegación)
// Estilos: styles/mi-empresa.css
// ============================================================
(function () {
  'use strict';

  var _borrador = null;
  var _env = null;          // borrador de tarifas de envío
  var _envSucio = false;
  var _asesor = null;       // borrador del asesor IA de WhatsApp (config/asesor)
  var _asesorSucio = false;
  var _piloto = null;       // borrador de reglas del piloto automático (config/piloto)
  var _pilotoSucio = false;
  var _prueba = { ciudad: 'Medellín', cat: 'PORTÁTIL', precio: 2890000 };
  var _sucio = false;
  var _localSucio = false;  // campos de #meAjustes (datos, banco, textos, asistente IA): se guardan en este navegador
  var _ajustes = null;      // #meAjustes (index.html): de ahí se toman sus secciones
  var _guardando = false;
  var _errores = [];

  var ICO = {
    quitar: '<path d="M6 6l12 12M18 6L6 18"/>',
    mas: '<path d="M12 5v14M5 12h14"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    flecha: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    atras: '<path d="M15 6l-6 6 6 6"/>',
    asa: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>'
  };
  function svg(n) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICO[n] + '</svg>'; }

  function $(id) { return document.getElementById(id); }
  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s); }
  function pesos(n) { return window.fmtCOP ? fmtCOP(n) : '$ ' + Math.round(n).toLocaleString('es-CO'); }
  function toast(m, t) { if (window.showToast) showToast(m, t || 'info', null, 2800); }
  function esJefe() { return ['jefe', 'admin'].indexOf(window._slUserRol) >= 0; }

  function copiaActual() { return window.Empresa ? window.Empresa.actual() : null; }

  function panel() {
    var p = $('panel-empresa');
    if (p) return p;
    var pv = document.querySelector('.pv');
    if (!pv) return null;
    p = document.createElement('div');
    p.id = 'panel-empresa';
    p.className = 'ivapanel me';
    p.style.display = 'none';
    pv.appendChild(p);
    estructura(p);
    enlazar(p);
    return p;
  }

  // ── Pintar ───────────────────────────────────────────────
  function ejemplo() {
    var b = _borrador;
    var t = Number(b.iva.tarifa);
    if (!b.iva.responsable) {
      return '<span>Así se cobra un producto de ' + esc(pesos(1000000)) + '</span><b>Precio final ' + esc(pesos(1000000)) + ' · sin IVA</b>';
    }
    if (!window.Empresa || !(t > 0 && t <= window.Empresa.TARIFA_MAX)) return '<span>Escribe una tarifa para ver el ejemplo.</span>';
    var precio = Math.round(1000000 * (1 + t / 100));
    return '<span>Así se separa un producto de ' + esc(pesos(precio)) + '</span><b>Base ' + esc(pesos(1000000)) + ' · IVA ' + esc(pesos(precio - 1000000)) + '</b>';
  }

  function pruebaTxt() {
    if (!window.Envio || !_env) return '';
    var e = window.Envio.estimar({ ciudad: _prueba.ciudad, items: [{ categoria: _prueba.cat, cantidad: 1, precio: _prueba.precio }], cfg: _env });
    if (!e) return '<span>Escribe una ciudad para probar.</span>';
    return '<span>' + esc(e.zona) + ' · ' + e.kg + ' kg · flete ' + esc(pesos(e.flete)) + ' + seguro ' + esc(pesos(e.seguro)) + '</span><b>' + esc(pesos(e.desde)) + ' a ' + esc(pesos(e.hasta)) + (e.dias ? ' · ' + esc(e.dias) : '') + '</b>';
  }

  function zonaResumen(x) {
    var partes = [x.base > 0 ? pesos(x.base) + ' el primer kilo' : 'Sin tarifa'];
    if (x.dias) partes.push(x.dias);
    partes.push(x.ciudades.length ? x.ciudades.length + (x.ciudades.length === 1 ? ' ciudad' : ' ciudades') : 'Resto del país');
    return partes.join(' · ');
  }

  // Cada zona es una fila corta; la que se toca se abre para editarla.
  function enviosHtml() {
    if (!window.Envio) return '';
    if (!_env) _env = window.Envio.actual();
    if (_zonaAbierta >= _env.zonas.length) _zonaAbierta = -1;
    var z = _env.zonas.map(function (x, i) {
      var ab = i === _zonaAbierta;
      return '<li class="me-zona' + (ab ? ' abierta' : '') + '">'
        + '<button type="button" class="me-zona-fila" data-me-zona-abrir="' + i + '" aria-expanded="' + ab + '">'
          + '<b>' + esc(x.nombre || 'Zona ' + (i + 1)) + '</b><span>' + esc(zonaResumen(x)) + '</span>' + svg('chevron')
        + '</button>'
        + (ab ? '<div class="me-zona-edit">'
          + '<label class="me-zona-nom"><span>Nombre de la zona</span><input data-me-zona="' + i + '" data-campo="nombre" value="' + esc(x.nombre) + '" maxlength="40" autocomplete="off"></label>'
          + '<div class="me-zona-num">'
            + '<label><span>Primer kilo</span><input data-me-zona="' + i + '" data-campo="base" inputmode="numeric" value="' + x.base + '"></label>'
            + '<label><span>Kilo adicional</span><input data-me-zona="' + i + '" data-campo="porKg" inputmode="numeric" value="' + x.porKg + '"></label>'
            + '<label><span>Tiempo de entrega</span><input data-me-zona="' + i + '" data-campo="dias" maxlength="30" value="' + esc(x.dias) + '" placeholder="1 a 2 días"></label>'
          + '</div>'
          + '<label class="me-zona-ciu"><span>' + (x.ciudades.length ? 'Ciudades' : 'Ciudades (vacío = todas las que no estén en otra zona)') + '</span><textarea data-me-zona="' + i + '" data-campo="ciudades" rows="2">' + esc(x.ciudades.join(', ')) + '</textarea></label>'
          + (_env.zonas.length > 1 ? '<button type="button" class="me-enlace me-zona-quitar" data-me-zona-quitar="' + i + '">Quitar esta zona</button>' : '')
        + '</div>' : '')
        + '</li>';
    }).join('');
    var cats = Object.keys(_env.pesos).sort();
    return '<section class="me-tarjeta" aria-labelledby="meEnvT">'
      + '<h2 id="meEnvT">Envíos</h2>'
      + '<ol class="me-zonas">' + z + '</ol>'
      + (_env.zonas.length < 12 ? '<button type="button" class="me-btn me-btn-mas" data-me-acc="zona">' + svg('mas') + 'Agregar zona</button>' : '')
      + '<div class="me-env-prueba"><b>Pruébalo</b><div class="me-env-pr-campos"><input data-me-prueba="ciudad" value="' + esc(_prueba.ciudad) + '" aria-label="Ciudad de prueba" autocomplete="off">'
        + '<select data-me-prueba="cat" aria-label="Producto de prueba">' + cats.map(function (c) { return '<option' + (c === _prueba.cat ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div>'
        + '<div class="me-ejemplo me-ejemplo-blanco" id="meEnvPrueba">' + pruebaTxt() + '</div></div>'
      + '<details class="me-pesos"><summary>' + svg('chevron') + 'Avanzado: seguro y pesos por categoría</summary>'
        + '<div class="me-env-seg"><label><span>Seguro (manejo)</span><div class="me-num-campo"><input data-me-env="seguroPct" inputmode="decimal" value="' + esc(String(_env.seguroPct).replace('.', ',')) + '"><span>%</span></div></label>'
        + '<label><span>Seguro mínimo</span><input data-me-env="seguroMin" inputmode="numeric" value="' + _env.seguroMin + '"></label></div>'
        + '<p class="me-nota">Peso con caja y volumen, en kg: un monitor de 27" pesa 5 kg pero la transportadora lo cobra como 9.</p><div class="me-pesos-rej">'
        + cats.map(function (c) { return '<label><span>' + esc(c) + '</span><input data-me-peso="' + esc(c) + '" inputmode="decimal" value="' + esc(String(_env.pesos[c]).replace('.', ',')) + '"></label>'; }).join('')
      + '</div></details>'
      + '</section>';
  }

  // ── Conexión con WhatsApp (api/whatsapp-conexion.js) ──
  // Meta pide dos cosas para que los mensajes lleguen: el webhook (ya está) y
  // la cuenta de WhatsApp suscrita a la app. Esto lo revisa y lo conecta.
  var _wa = { cargando: false, datos: null, error: '' };
  function waLlamar(metodo, cuerpo) {
    var u = window._slAuth && window._slAuth.currentUser;
    if (!u) return Promise.reject(new Error('Inicia sesión'));
    return u.getIdToken().then(function (tk) {
      var op = { method: metodo, headers: { Authorization: 'Bearer ' + tk } };
      if (cuerpo) { op.headers['Content-Type'] = 'application/json'; op.body = JSON.stringify(cuerpo); }
      return fetch('/api/whatsapp-conexion', op);
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || ('El servidor respondió ' + r.status)); return j; }); });
  }
  function waAccion(metodo, cuerpo) {
    _wa.cargando = true; _wa.error = ''; pintarWa();
    waLlamar(metodo, cuerpo).then(function (d) {
      _wa.cargando = false; _wa.datos = d; pintarWa();
      if (cuerpo && cuerpo.accion === 'suscribir' && d.suscrita) toast('Listo: la cuenta de WhatsApp quedó conectada a la app.', 'success');
      if (cuerpo && cuerpo.accion === 'conectar') {
        toast('WhatsApp conectado' + (d.numero && d.numero.mostrar ? ': ' + d.numero.mostrar : '') + '.', 'success');
        if (d.avisos && d.avisos.length) { _wa.error = d.avisos.join(' '); pintarWa(); }
      }
      if (cuerpo && cuerpo.accion === 'desconectar') toast('WhatsApp desconectado.', 'success');
    }, function (e) { _wa.cargando = false; _wa.error = e.message; pintarWa(); });
  }
  // Botón "Conectar WhatsApp": ventana de Meta (ui/whatsapp-conectar.js,
  // diferido) y el servidor termina con el código que devuelve.
  function waConectarBoton() {
    var reg = (_wa.datos && _wa.datos.registro) || {};
    var coex = !!($('meWaCoex') && $('meWaCoex').checked);
    _wa.cargando = true; _wa.error = ''; pintarWa();
    window.CargaDiferida.modulo('waConectar')
      .then(function () { return window.WaConectar.iniciar({ appId: reg.appId, configId: reg.configId, coexistencia: coex }); })
      .then(function (r) { waAccion('POST', { accion: 'conectar', code: r.code, wabaId: r.wabaId, phoneNumberId: r.phoneNumberId, coexistencia: r.coexistencia }); },
        function (e) { _wa.cargando = false; _wa.error = e.message; pintarWa(); });
  }
  function waDesconectar() {
    if (!window.confirm('La app dejará de recibir y enviar mensajes de WhatsApp. Las conversaciones guardadas se quedan. ¿Desconectar?')) return;
    waAccion('POST', { accion: 'desconectar' });
  }
  var HISTORIAL = { pendiente: 'Esperando que Meta mande el historial', recibiendo: 'Recibiendo chats anteriores', listo: 'Historial recibido', rechazado: 'El historial no se autorizó en el celular', no: '' };
  function waFila(ok, titulo, detalle) {
    return '<li class="me-wa-fila"><span class="me-wa-est ' + (ok === true ? 'ok' : ok === false ? 'no' : '') + '">' + (ok === true ? 'Bien' : ok === false ? 'Falta' : 'Sin dato') + '</span><span><b>' + esc(titulo) + '</b>' + (detalle ? '<small>' + esc(detalle) + '</small>' : '') + '</span></li>';
  }
  function waHtml() {
    var d = _wa.datos, filas = '';
    if (d) {
      var n = d.numero || {};
      filas += waFila(!!d.listo, d.origen === 'conectado' ? 'Número conectado con el botón' : 'Token y número', d.listo ? (d.origen === 'env' ? 'Configurados a mano en Vercel.' : '') : 'Todavía no hay un número de WhatsApp conectado.');
      if (d.coexistencia) filas += waFila(true, 'También en el celular', 'El número sigue funcionando en WhatsApp Business del celular.');
      if (d.historial && HISTORIAL[d.historial]) filas += waFila(d.historial === 'listo' ? true : d.historial === 'rechazado' ? false : null, HISTORIAL[d.historial], d.historialProgreso != null && d.historial === 'recibiendo' ? d.historialProgreso + ' %' : '');
      if (d.numero) filas += waFila(n.estado ? /CONNECTED/i.test(n.estado) : null, 'Número ' + (n.mostrar || ''), [n.nombre, n.estado, n.calidad ? 'calidad ' + n.calidad : ''].filter(Boolean).join(' · '));
      if (d.faltaWaba) filas += waFila(false, 'Identificador de la cuenta de WhatsApp', 'Falta WA_WABA_ID en Vercel.');
      else if ('suscrita' in d) {
        filas += waFila(d.enCuenta, 'El número pertenece a la cuenta', d.enCuenta ? '' : 'WA_PHONE_NUMBER_ID no está en esa cuenta de WhatsApp.');
        filas += waFila(d.suscrita, 'Cuenta conectada a ' + (d.app || 'la app'), d.suscrita ? 'Recibe mensajes en: ' + d.apps.join(', ') : 'Sin esto, Meta no le manda a la app los mensajes que escriben los clientes.' + (d.apps && d.apps.length ? ' Hoy los recibe: ' + d.apps.join(', ') + '.' : ''));
      }
    }
    var puedeConectar = d && 'suscrita' in d && !d.suscrita;
    var reg = (d && d.registro) || {};
    var boton = d && !d.listo && reg.puede;
    var botonHtml = boton
      ? '<label class="me-wa-coex"><input type="checkbox" id="meWaCoex"> Ya uso este número en WhatsApp Business del celular y quiero seguir usándolo ahí (trae también los chats de los últimos meses)</label>'
      : (d && !d.listo && reg.motivo ? '<p class="me-nota">' + esc(reg.motivo) + '</p>' : '');
    return '<section class="me-tarjeta me-ancha" aria-labelledby="meWaT" id="meWa">'
      + '<h2 id="meWaT">Conexión con WhatsApp</h2>'
      + '<p class="me-nota me-nota-top">Conecta el número de WhatsApp de la empresa y revisa que los mensajes de los clientes lleguen a Chats.</p>'
      + (filas ? '<ul class="me-wa">' + filas + '</ul>' : '')
      + botonHtml
      + (_wa.error ? '<p class="me-wa-error" role="alert">' + esc(_wa.error) + '</p>' : '')
      + '<div class="me-wa-acc"><button type="button" class="me-btn" data-me-acc="wa-revisar"' + (_wa.cargando ? ' disabled' : '') + '>' + (_wa.cargando ? 'Revisando…' : 'Revisar conexión') + '</button>'
      + (puedeConectar ? '<button type="button" class="me-guardar" data-me-acc="wa-conectar"' + (_wa.cargando ? ' disabled' : '') + '>Conectar la cuenta a la app</button>' : '')
      + (boton ? '<button type="button" class="me-guardar" data-me-acc="wa-boton"' + (_wa.cargando ? ' disabled' : '') + '>Conectar WhatsApp</button>' : '')
      + (d && d.origen === 'conectado' ? '<button type="button" class="me-btn" data-me-acc="wa-desconectar"' + (_wa.cargando ? ' disabled' : '') + '>Desconectar</button>' : '')
      + '</div></section>';
  }
  function pintarWa() { var el = $('meWa'); if (el) el.outerHTML = waHtml(); if ($('meCuerpo')) refrescarProgreso(); }

  // ── Asesor IA de WhatsApp (config/asesor, domain/asesor.js) ──
  function asesorHtml() {
    if (!window.Asesor) return '';
    if (!_asesor) _asesor = window.Asesor.actual();
    var a = _asesor;
    var on = a.activo === true;
    return '<section class="me-tarjeta me-ancha" aria-labelledby="meAseT">'
      + '<h2 id="meAseT">Asesor IA de WhatsApp</h2>'
      + '<p class="me-nota me-nota-top">Responde automáticamente por WhatsApp con precios del catálogo, PCs compatibles y envío estimado. Se detiene apenas alguien del equipo atiende el chat o cuando el cliente pide hablar con una persona.</p>'
      + '<div class="me-opciones me-ase-opciones" role="radiogroup" aria-labelledby="meAseT">'
        + '<button type="button" role="radio" class="me-opcion' + (!on ? ' on' : '') + '" data-me-ase-on="no" aria-checked="' + !on + '"><i aria-hidden="true"></i><span><b>Apagado</b><small>Solo el equipo responde los chats de WhatsApp.</small></span></button>'
        + '<button type="button" role="radio" class="me-opcion' + (on ? ' on' : '') + '" data-me-ase-on="si" aria-checked="' + on + '"><i aria-hidden="true"></i><span><b>Encendido</b><small>Responde automáticamente dentro del horario y límite diario de abajo.</small></span></button>'
      + '</div>'
      + '<div class="me-ase-campos">'
        + '<label><span>Nombre del asesor</span><input data-me-ase="nombre" maxlength="40" value="' + esc(a.nombre) + '" autocomplete="off"></label>'
        + '<label><span>Horario desde (Colombia)</span><input type="time" data-me-ase="desde" value="' + esc(a.desde) + '"></label>'
        + '<label><span>Horario hasta (Colombia)</span><input type="time" data-me-ase="hasta" value="' + esc(a.hasta) + '"></label>'
        + '<label><span>Respuestas al día por cliente</span><input data-me-ase="maxPorCliente" inputmode="numeric" value="' + esc(String(a.maxPorCliente)) + '"></label>'
      + '</div>'
      + '<label class="me-msg"><b>Notas de la tienda para el asesor</b>'
        + '<textarea data-me-ase="notas" rows="5" maxlength="3000" placeholder="Ej.: Estamos en Unilago local 123, Bogotá. Horario lunes a sábado de 9 a. m. a 7 p. m. Garantía de 1 año en piezas y portátiles.">' + esc(a.notas) + '</textarea>'
      + '</label>'
      + '<p class="me-nota">Solo envía mensajes cuando el servidor tiene WhatsApp en modo real. Al llegar al límite diario con un cliente, le avisa y pasa el chat al equipo.</p>'
      + '</section>';
  }

  // ── Piloto automático y reglas de venta (config/piloto, domain/piloto.js) ──
  function pilotoHtml() {
    if (!window.Piloto) return '';
    if (!_piloto) _piloto = window.Piloto.actual();
    var p = _piloto;
    var modos = [
      ['apagado', 'Apagado', 'Solo tu equipo responde los chats.'],
      ['supervisado', 'Con supervisión', 'Prepara borrador con fuentes y espera aprobación antes de enviar.'],
      ['parcial', 'Autonomía parcial', 'Envía solo en las tareas marcadas abajo dentro de tus reglas.'],
      ['auto', 'En automático', 'Responde dentro de tus reglas y pasa excepciones al equipo.']
    ];
    var tareas = [
      ['precios', 'Responder precios del catálogo'],
      ['bodega', 'Confirmar lo que hay en bodega'],
      ['armarPc', 'Armar PCs compatibles por presupuesto'],
      ['envios', 'Estimar costo y tiempo de envío']
    ];
    return '<section class="me-tarjeta me-ancha" aria-labelledby="mePilT">'
      + '<h2 id="mePilT">Piloto automático y reglas de venta</h2>'
      + '<p class="me-nota me-nota-top">Define cuánta autonomía tiene el asistente y qué límites nunca puede cruzar sin aprobación.</p>'
      + '<div class="me-opciones me-pil-modos" role="radiogroup" aria-labelledby="mePilT">'
        + modos.map(function (m) {
          var on = p.modo === m[0];
          return '<button type="button" role="radio" class="me-opcion' + (on ? ' on' : '') + '" data-me-pil-modo="' + m[0] + '" aria-checked="' + on + '"><i aria-hidden="true"></i><span><b>' + m[1] + '</b><small>' + m[2] + '</small></span></button>';
        }).join('')
      + '</div>'
      + (p.modo === 'parcial'
        ? '<div class="me-pil-tareas"><b>Tareas en automático</b><div class="me-pil-checks">'
          + tareas.map(function (t) {
            return '<label><input type="checkbox" data-me-pil-tarea="' + t[0] + '"' + (p.tareas[t[0]] ? ' checked' : '') + '> ' + t[1] + '</label>';
          }).join('')
          + '</div></div>'
        : '')
      + '<div class="me-pil-campos">'
        + '<label><span>Tope para cotizar solo ($ COP, 0 = sin tope)</span><input data-me-pil="maxCotizacionAuto" inputmode="numeric" value="' + esc(String(p.maxCotizacionAuto)) + '"></label>'
        + '<label><span>Descuento máximo autorizado (%)</span><input data-me-pil="descuentoMaxPct" inputmode="decimal" value="' + esc(String(p.descuentoMaxPct).replace('.', ',')) + '"></label>'
      + '</div>'
      + '<div class="me-pil-checks">'
        + '<label><input type="checkbox" data-me-pil-bool="soloEnBodega"' + (p.soloEnBodega ? ' checked' : '') + '> Solo cotizar en automático si hay en bodega o confirmado hoy</label>'
        + '<label><input type="checkbox" data-me-pil-bool="pedirAclaracion"' + (p.pedirAclaracion ? ' checked' : '') + '> Pedir aclaración antes de cotizar una referencia ambigua</label>'
      + '</div>'
      + '<label class="me-msg"><b>Palabras que siempre pasan a un vendedor</b>'
        + '<input data-me-pil="escalarPalabras" maxlength="400" value="' + esc((p.escalarPalabras || []).join(', ')) + '" placeholder="garantia, reclamo, devolucion, credito, mayorista">'
      + '</label>'
      + '</section>';
  }

  // ── Secciones y progreso ─────────────────────────────────
  // Una sección a la vez, con un índice que dice qué falta. Las de #meAjustes
  // (index.html) se mueven aquí tal cual: sus campos los leen fillSettings y
  // saveSettingsSilent por id, así que nunca se destruyen, solo se cambian de
  // lugar (las que no se ven esperan en #meGuarda, oculto).
  var SECCIONES = [
    { id: 'empresa', g: 'Lo básico', t: 'Tu empresa', s: 'Nombre, NIT y logo: salen en cada cotización y en los PDF.', aj: 'meDatosT' },
    { id: 'iva', g: 'Lo básico', t: 'Impuestos', s: 'Cómo separa la app el IVA en cotizaciones, ventas y facturación.', jefe: true },
    { id: 'medios', g: 'Lo básico', t: 'Medios de pago', s: 'Los que aparecen al registrar una venta, en este orden. Arrastra para ordenarlos.', jefe: true },
    { id: 'banco', g: 'Lo básico', t: 'Cuenta bancaria', s: 'A dónde transfiere el cliente. Sale en la cotización.', aj: 'meBancoT' },
    { id: 'envios', g: 'Vender', t: 'Envíos', s: 'La guía la hace tu empresa con su transportadora. Con estas tarifas el asesor le dice al cliente cuánto le sale el envío antes de vender.', jefe: true },
    { id: 'mensajes', g: 'Vender', t: 'Mensajes rápidos', s: 'Se mandan con un clic desde el chat. Escribe {nombre} donde va el nombre del cliente.', jefe: true },
    { id: 'garantia', g: 'Vender', t: 'Garantías', s: 'Monitores y portátiles salen en la cotización con garantía directa del fabricante.', aj: 'meGarT', opc: true },
    { id: 'empresas', g: 'Vender', t: 'Cotización a empresas', s: 'Textos de la cotización formal. Vacío = se usa el texto por defecto.', aj: 'meEmpT', opc: true },
    { id: 'margenes', g: 'Vender', t: 'Márgenes de venta', s: 'Para productos que consigues con un vecino: el precio de venta es el costo más este margen, redondeado hacia arriba a 1.000 pesos.', jefe: true, opc: true, si: function () { return !!(window.VecinosUI && window.VecinosDB); } },
    { id: 'fotos', g: 'Vender', t: 'Fotos de productos', s: 'Asocia fotos reales por SKU. El bot solo envía fotos aprobadas aquí y nunca inventa imágenes.', jefe: true, opc: true, si: function () { return !!window.FotosProductosUI; } },
    { id: 'whatsapp', g: 'WhatsApp e IA', t: 'WhatsApp', s: 'Conecta el número de la empresa para que los mensajes de los clientes lleguen a Chats.', jefe: true },
    { id: 'asistente', g: 'WhatsApp e IA', t: 'Lo que sabe el asistente', s: 'Lo que el asistente sabe del negocio para responder a los clientes.', aj: 'meIaT' },
    { id: 'piloto', g: 'WhatsApp e IA', t: 'Asesor automático', s: 'Cuánta autonomía tiene el asistente en WhatsApp y qué límites nunca cruza sin aprobación.', jefe: true, opc: true, si: function () { return !!(window.Asesor || window.Piloto); } },
    { id: 'cuenta', g: 'Tu cuenta', t: 'Mi cuenta', s: 'Sonidos, vibración, tu clave de Gemini y el cifrado de datos.', aj: 'meCuentaT', opc: true }
  ];

  var _sec = null;          // sección abierta
  var _enSec = false;       // en móvil: viendo una sección (si no, el índice)
  var _animar = true;       // la sección entra con relevo solo al cambiar
  var _zonaAbierta = -1;
  var _nuevoMedio = -1;
  var _hechos = null;       // estado anterior de cada sección, para notar cuándo se completa
  var _pctAntes = null;
  var _guarda = null;       // #meGuarda: donde esperan las secciones de #meAjustes
  var _ajSecs = {};

  function visibles() {
    var jefe = esJefe();
    return SECCIONES.filter(function (s) {
      if (s.jefe && !jefe) return false;
      if (s.aj && !_ajSecs[s.id]) return false;
      return !s.si || s.si();
    });
  }
  function seccion(id) { for (var i = 0; i < SECCIONES.length; i++) if (SECCIONES[i].id === id) return SECCIONES[i]; return null; }

  function val(id) { var el = $(id); return el ? String(el.value || '').trim() : ''; }
  function hayLogo() { var img = $('logoPreviewImg'); return !!(img && img.getAttribute('src') && img.style.display !== 'none'); }

  // Lo que le falta a cada sección obligatoria; vacío = completa.
  function faltan(id) {
    var f = [], b = _borrador;
    if (id === 'empresa') {
      if (!val('cfgEmpresa')) f.push('nombre');
      if (!val('cfgNit')) f.push('NIT');
      if (!val('cfgTel')) f.push('teléfono');
      if (!hayLogo()) f.push('logo');
    } else if (id === 'iva' && b) {
      var t = Number(b.iva.tarifa);
      if (b.iva.responsable && !(window.Empresa && t > 0 && t <= window.Empresa.TARIFA_MAX)) f.push('tarifa');
    } else if (id === 'medios' && b) {
      if (!b.mediosPago.some(function (m) { return String(m).trim(); })) f.push('un medio de pago');
    } else if (id === 'banco') {
      if (!val('cfgBanco')) f.push('banco');
      if (!val('cfgCuenta')) f.push('número de cuenta');
      if (!val('cfgTitular')) f.push('titular');
    } else if (id === 'envios') {
      if (!_env || !_env.zonas.some(function (z) { return z.base > 0; })) f.push('una tarifa');
    } else if (id === 'mensajes' && b) {
      if (!String((b.mensajes && b.mensajes.datosPago) || '').trim()) f.push('datos para pagar');
    } else if (id === 'whatsapp') {
      if (!(_wa.datos && _wa.datos.listo)) f.push('conectar el número');
    } else if (id === 'asistente') {
      if (!val('cfgHorarios')) f.push('horarios');
      if (!val('cfgUbicacion')) f.push('ubicación');
    }
    return f;
  }

  function progreso() {
    var oblig = visibles().filter(function (s) { return !s.opc; });
    var pend = oblig.filter(function (s) { return faltan(s.id).length; });
    var total = oblig.length;
    return { total: total, hechas: total - pend.length, pct: total ? Math.round((total - pend.length) / total * 100) : 100, pend: pend };
  }

  var CIRC = 150.8; // 2·π·24
  function arteTxt(pr) {
    var otra = pr.pend.filter(function (s) { return s.id !== _sec; })[0];
    if (!pr.pend.length) return '<b class="me-arte-t">Todo listo</b><p>Tu empresa está configurada. Lo opcional lo ajustas cuando quieras.</p>';
    var nombres = pr.pend.map(function (s) { return s.t; });
    return '<b class="me-arte-t">' + (pr.pend.length === 1 ? 'Te falta 1 paso' : 'Te faltan ' + pr.pend.length + ' pasos') + '</b>'
      + '<p>' + esc(nombres.slice(0, 3).join(', ') + (nombres.length > 3 ? ' y ' + (nombres.length - 3) + ' más' : '')) + '</p>'
      + (otra ? '<button type="button" class="me-arte-btn" data-me-ir="' + otra.id + '">' + esc(otra.t) + svg('flecha') + '</button>' : '');
  }
  function arteHtml(pr) {
    if (!pr.total) return '';
    return '<div class="me-arte" id="meArte">'
      + '<div class="me-anillo" role="img" aria-label="' + pr.pct + ' % configurado">'
        + '<svg viewBox="0 0 56 56" aria-hidden="true"><circle cx="28" cy="28" r="24" class="pista"/><circle cx="28" cy="28" r="24" class="valor" id="meAnillo" style="stroke-dashoffset:' + (CIRC * (1 - pr.pct / 100)).toFixed(1) + '"/></svg>'
        + '<span class="me-pct" id="mePct" data-valor="' + pr.pct + '">' + pr.pct + '</span>'
      + '</div>'
      + '<div class="me-arte-txt" id="meArteTxt">' + arteTxt(pr) + '</div>'
      + '</div>';
  }

  function marcaSvg() { return '<span class="me-marca" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6.5 12.5l3.5 3.5 7.5-8"/></svg></span>'; }

  function estadoFila(s) { return s.opc ? 'opc' : (faltan(s.id).length ? 'falta' : 'hecho'); }

  function indiceHtml(vs) {
    var html = '', grupo = '';
    vs.forEach(function (s) {
      if (s.g !== grupo) {
        if (grupo) html += '</ul>';
        grupo = s.g;
        html += '<p class="me-grupo">' + esc(grupo) + '</p><ul class="me-filas">';
      }
      var est = estadoFila(s);
      html += '<li><button type="button" class="me-fila-sec ' + est + (s.id === _sec ? ' on' : '') + '" data-me-ir="' + s.id + '"' + (s.id === _sec ? ' aria-current="page"' : '') + '>'
        + marcaSvg() + '<span class="me-fila-t">' + esc(s.t) + '</span>'
        + (s.opc ? '<small>Opcional</small>' : '<small class="me-solo-lector">' + (est === 'hecho' ? 'Completo' : 'Falta') + '</small>')
        + svg('chevron') + '</button></li>';
    });
    return html + (grupo ? '</ul>' : '');
  }

  function estadoSecHtml(s) {
    if (s.opc) return '';
    var f = faltan(s.id);
    return f.length
      ? '<span class="me-chip falta">Falta: ' + esc(f.join(', ')) + '</span>'
      : '<span class="me-chip hecho">' + marcaSvg() + 'Completo</span>';
  }

  // Cambios que no redibujan: el índice, el anillo y el estado de la sección.
  function refrescarProgreso() {
    var vs = visibles(), pr = progreso();
    var antes = _hechos || {};
    var recien = null;
    _hechos = {};
    vs.forEach(function (s) {
      var est = estadoFila(s);
      _hechos[s.id] = est;
      var fila = document.querySelector('[data-me-ir="' + s.id + '"].me-fila-sec');
      if (fila) {
        fila.classList.toggle('hecho', est === 'hecho');
        fila.classList.toggle('falta', est === 'falta');
        var sl = fila.querySelector('.me-solo-lector');
        if (sl) sl.textContent = est === 'hecho' ? 'Completo' : 'Falta';
        if (est === 'hecho' && antes[s.id] === 'falta') {
          fila.classList.remove('recien'); void fila.offsetWidth; fila.classList.add('recien');
          recien = s;
        }
      }
    });
    var es = $('meEstSec'), s = seccion(_sec);
    if (es && s) {
      es.innerHTML = estadoSecHtml(s);
      if (recien && recien.id === s.id) { var ch = es.firstChild; if (ch) ch.classList.add('recien'); }
    }
    var an = $('meAnillo'), pc = $('mePct'), tx = $('meArteTxt');
    if (an) an.style.strokeDashoffset = (CIRC * (1 - pr.pct / 100)).toFixed(1);
    if (pc && String(pr.pct) !== pc.getAttribute('data-valor')) {
      if (window.tacto && window.tacto.cifra) window.tacto.cifra(pc, String(pr.pct));
      else pc.textContent = pr.pct;
      pc.setAttribute('data-valor', pr.pct);
    }
    var ar = $('meArte');
    if (ar) ar.querySelector('.me-anillo').setAttribute('aria-label', pr.pct + ' % configurado');
    if (tx) tx.innerHTML = arteTxt(pr);
    if (_pctAntes !== null && window.tacto) {
      if (pr.pct === 100 && _pctAntes < 100) window.tacto.sentir('exito');
      else if (recien) window.tacto.sentir('encaje');
    }
    _pctAntes = pr.pct;
  }

  // ── Cuerpo de cada sección ───────────────────────────────
  var SUGERIDOS = ['Efectivo', 'Transferencia', 'Nequi', 'Daviplata', 'Bancolombia QR', 'Tarjeta débito', 'Tarjeta crédito', 'Addi', 'Sistecrédito', 'PSE'];

  function ivaHtml() {
    var b = _borrador, si = b.iva.responsable;
    return '<section class="me-tarjeta" aria-labelledby="meIvaT"><h2 id="meIvaT">Impuestos</h2>'
      + '<p class="me-preg" id="meIvaP">¿Tu empresa es responsable de IVA?</p>'
      + '<div class="me-seg' + (si ? '' : ' der') + '" role="radiogroup" aria-labelledby="meIvaP">'
        + '<button type="button" role="radio" class="' + (si ? 'on' : '') + '" data-me-iva="si" aria-checked="' + si + '">Sí, cobro IVA</button>'
        + '<button type="button" role="radio" class="' + (!si ? 'on' : '') + '" data-me-iva="no" aria-checked="' + !si + '">No soy responsable</button>'
      + '</div>'
      + '<p class="me-nota">' + (si ? 'Los precios incluyen IVA y la app lo separa en cotizaciones, ventas y facturación.' : 'Los precios son finales. La app no calcula ni muestra IVA.') + '</p>'
      + (si ? '<div class="me-tarifa"><label for="meTarifa">Tarifa general</label><div class="me-num-campo"><input id="meTarifa" inputmode="decimal" autocomplete="off" value="' + esc(isNaN(b.iva.tarifa) ? '' : String(b.iva.tarifa).replace('.', ',')) + '"><span>%</span></div>'
          + '<p class="me-nota">Los productos marcados como excluidos siguen sin IVA.</p></div>' : '')
      + '<div class="me-ejemplo" id="meEjemplo">' + ejemplo() + '</div>'
      + '</section>';
  }

  function mediosHtml() {
    var b = _borrador, n = b.mediosPago.length;
    var lleno = n >= window.Empresa.MAX_MEDIOS;
    var ya = b.mediosPago.map(function (m) { return String(m).trim().toLowerCase(); });
    var sug = SUGERIDOS.filter(function (s) { return ya.indexOf(s.toLowerCase()) < 0; });
    var filas = b.mediosPago.map(function (m, i) {
      return '<li class="me-medio' + (i === _nuevoMedio ? ' nuevo' : '') + '" data-i="' + i + '">'
        + '<button type="button" class="me-asa" data-me-asa="' + i + '" aria-label="Mover ' + esc(m) + ', posición ' + (i + 1) + ' de ' + n + '. Usa las flechas arriba y abajo">' + svg('asa') + '</button>'
        + '<span class="me-num" aria-hidden="true">' + (i + 1) + '</span>'
        + '<input data-me-medio="' + i + '" value="' + esc(m) + '" maxlength="' + window.Empresa.MAX_NOMBRE + '" aria-label="Medio de pago ' + (i + 1) + '" autocomplete="off">'
        + '<button type="button" class="me-ico" data-me-quitar="' + i + '" aria-label="Quitar ' + esc(m) + '"' + (n === 1 ? ' disabled' : '') + '>' + svg('quitar') + '</button>'
        + '</li>';
    }).join('');
    _nuevoMedio = -1;
    return '<section class="me-tarjeta" aria-labelledby="meMedT"><h2 id="meMedT">Medios de pago</h2>'
      + '<ol class="me-medios" id="meMedios">' + filas + '</ol>'
      + (lleno ? '<p class="me-nota">Llegaste al máximo de ' + window.Empresa.MAX_MEDIOS + ' medios de pago.</p>'
        : (sug.length ? '<div class="me-sug"><p class="me-sug-t">Agrega con un toque</p><div class="me-chips">'
            + sug.map(function (s) { return '<button type="button" class="me-chip-sug" data-me-sug="' + esc(s) + '">' + svg('mas') + esc(s) + '</button>'; }).join('')
            + '</div></div>' : '')
          + '<div class="me-agregar"><input id="meNuevo" maxlength="' + window.Empresa.MAX_NOMBRE + '" placeholder="Otro: Bold, Wompi, crédito de la tienda…" aria-label="Nuevo medio de pago" autocomplete="off"><button type="button" class="me-btn" data-me-acc="agregar">Agregar</button></div>')
      + '<p class="me-nota">Las ventas ya registradas conservan su medio de pago aunque lo quites de aquí.</p>'
      + '</section>';
  }

  function mensajesHtml() {
    var b = _borrador;
    return '<section class="me-tarjeta" aria-labelledby="meMsgT"><h2 id="meMsgT">Mensajes rápidos</h2>'
      + '<div class="me-msgs">'
        + '<label class="me-msg"><b>Datos para pagar</b><textarea data-me-msg="datosPago" rows="6" maxlength="' + window.Empresa.MAX_MENSAJE + '" placeholder="Ej.: Puedes pagar a Bancolombia ahorros 123-456789-00 a nombre de Tienda SAS, NIT 900.123.456-7, o por Nequi al 300 123 4567. Cuando pagues, mándame el pantallazo.">' + esc(b.mensajes.datosPago) + '</textarea></label>'
        + '<label class="me-msg"><b>Pedir datos para la factura</b><textarea data-me-msg="pedirDatos" rows="6" maxlength="' + window.Empresa.MAX_MENSAJE + '">' + esc(b.mensajes.pedirDatos) + '</textarea></label>'
      + '</div></section>';
  }

  function cuerpoHtml(id) {
    if (id === 'iva') return ivaHtml();
    if (id === 'medios') return mediosHtml();
    if (id === 'envios') return enviosHtml();
    if (id === 'mensajes') return mensajesHtml();
    if (id === 'margenes') return window.VecinosUI ? window.VecinosUI.margenesHtml() : '';
    if (id === 'fotos') return window.FotosProductosUI ? window.FotosProductosUI.html() : '';
    if (id === 'whatsapp') return waHtml();
    if (id === 'piloto') return asesorHtml() + pilotoHtml();
    return '';
  }

  function estadoTxt() {
    if (_guardando) return 'Guardando…';
    return 'Cambios sin guardar';
  }

  // Las secciones de #meAjustes se recogen una vez, por el id de su título.
  function recogerAjustes() {
    if (!_guarda) return;
    if (!_ajustes) _ajustes = $('meAjustes');
    if (!_ajustes) return;
    SECCIONES.forEach(function (s) {
      if (!s.aj || _ajSecs[s.id]) return;
      var el = _ajustes.querySelector('[aria-labelledby="' + s.aj + '"]');
      if (el) { _ajSecs[s.id] = el; _guarda.appendChild(el); }
    });
  }

  function estructura(p) {
    if (!$('meVista')) p.innerHTML = '<div id="meVista"></div><div id="meGuarda" hidden></div>';
    _guarda = $('meGuarda');
  }

  function guardarSec(id) { try { localStorage.setItem('me:sec', id); } catch (e) {} }
  function secGuardada() { try { return localStorage.getItem('me:sec'); } catch (e) { return null; } }

  function pintar() {
    var p = panel();
    if (!p) return;
    estructura(p);
    recogerAjustes();
    var jefe = esJefe();
    if (jefe && !_borrador) _borrador = copiaActual();
    if (jefe && !_borrador) return;
    if (jefe && !_env && window.Envio) _env = window.Envio.actual();

    var vs = visibles();
    if (!vs.length) return;
    if (!_sec || !vs.some(function (s) { return s.id === _sec; })) {
      var g = secGuardada();
      var pr0 = progreso();
      _sec = vs.some(function (s) { return s.id === g; }) ? g : (pr0.pend[0] ? pr0.pend[0].id : vs[0].id);
    }
    var s = seccion(_sec);
    var idx = vs.indexOf(s);
    var sig = vs[idx + 1], ant = vs[idx - 1];
    var delGrupo = vs.filter(function (x) { return x.g === s.g; });

    // Devolver a #meGuarda la sección de #meAjustes que estaba a la vista
    for (var k in _ajSecs) if (_ajSecs[k].parentNode !== _guarda) _guarda.appendChild(_ajSecs[k]);

    var vista = $('meVista');
    var pr = progreso();
    vista.innerHTML = '<div class="me-in' + (_enSec ? ' me-en-sec' : '') + '">'
      + '<aside class="me-lado">'
        + '<header class="me-cab"><p class="me-eti">Configuración</p><h1>Mi empresa</h1>'
        + '<p class="me-sub">' + (jefe ? 'Lo que pongas aquí cambia la app para todo tu equipo.' : 'Tus datos y preferencias en este navegador.') + '</p></header>'
        + arteHtml(pr)
        + '<nav class="me-indice" aria-label="Secciones de Mi empresa">' + indiceHtml(vs) + '</nav>'
      + '</aside>'
      + '<div class="me-cont' + (_animar ? ' entra' : '') + '">'
        + '<button type="button" class="me-volver" data-me-acc="volver">' + svg('atras') + 'Mi empresa</button>'
        + '<header class="me-sec-cab">'
          + '<p class="me-eti">' + esc(s.g) + ' · ' + (delGrupo.indexOf(s) + 1) + ' de ' + delGrupo.length + '</p>'
          + '<h2 class="me-sec-t" id="meSecT" tabindex="-1">' + esc(s.t) + '</h2>'
          + (s.s ? '<p class="me-sub">' + esc(s.s) + '</p>' : '')
          + '<div class="me-est-sec" id="meEstSec" aria-live="polite">' + estadoSecHtml(s) + '</div>'
        + '</header>'
        + (_errores.length ? '<div class="me-errores" role="alert">' + _errores.map(function (e) { return '<p>' + esc(e) + '</p>'; }).join('') + '</div>' : '')
        + '<div class="me-cuerpo" id="meCuerpo">' + (s.aj ? '' : cuerpoHtml(s.id)) + '</div>'
        + '<nav class="me-pasos" aria-label="Pasos">'
          + (ant ? '<button type="button" class="me-enlace me-ant" data-me-ir="' + ant.id + '">' + svg('atras') + esc(ant.t) + '</button>' : '<span></span>')
          + (sig ? '<button type="button" class="me-btn me-sig" data-me-ir="' + sig.id + '">Siguiente: ' + esc(sig.t) + svg('flecha') + '</button>' : '')
        + '</nav>'
      + '</div>'
      + '<div class="me-barra' + (_sucio ? ' ver' : '') + '" id="meBarra"' + (_sucio ? '' : ' aria-hidden="true"') + '>'
        + '<span id="meEstado">' + estadoTxt() + '</span>'
        + '<button type="button" class="me-barra-des" data-me-acc="descartar"' + (_sucio && !_guardando ? '' : ' disabled') + '>Descartar</button>'
        + '<button type="button" class="me-guardar" data-me-acc="guardar"' + (_sucio && !_guardando ? '' : ' disabled') + '>Guardar cambios</button>'
      + '</div>'
      + '</div>';
    if (s.aj && _ajSecs[s.id]) $('meCuerpo').appendChild(_ajSecs[s.id]);
    _animar = false;
    refrescarProgreso();
  }

  function ir(id, foco) {
    if (!seccion(id)) return;
    var cambia = id !== _sec;
    _sec = id; _enSec = true; _animar = cambia; _errores = [];
    guardarSec(id);
    pintar();
    var p = $('panel-empresa');
    if (cambia && p) p.scrollTop = 0;
    if (foco) { var t = $('meSecT'); if (t) t.focus({ preventScroll: true }); }
  }

  function ajustesCambio(e) {
    var el = e.target;
    if (!el || String(el.id).indexOf('cfg') !== 0 || !$('meCuerpo') || !$('meCuerpo').contains(el)) return;
    _localSucio = true;
    marcarSucio();
  }

  // Cambios que no redibujan todo (para no perder el foco al escribir).
  function marcarSucio() {
    _sucio = true;
    var e = $('meEstado');
    if (e) e.textContent = estadoTxt();
    var barra = $('meBarra');
    if (barra && !barra.classList.contains('ver')) { barra.classList.add('ver'); barra.removeAttribute('aria-hidden'); }
    var bs = document.querySelectorAll('[data-me-acc="descartar"],[data-me-acc="guardar"]');
    for (var i = 0; i < bs.length; i++) bs[i].disabled = false;
    var ej = $('meEjemplo');
    if (ej) ej.innerHTML = ejemplo();
    refrescarProgreso();
  }

  function envCambio() {
    _envSucio = true;
    marcarSucio();
    var pr = $('meEnvPrueba'); if (pr) pr.innerHTML = pruebaTxt();
  }

  function cambiar(fn) { fn(_borrador); _errores = []; _sucio = true; pintar(); }

  function agregar(nombre) {
    var inp = $('meNuevo');
    var desdeCampo = nombre == null;
    var n = String(desdeCampo ? (inp && inp.value || '') : nombre).replace(/\s+/g, ' ').trim();
    if (!n) { if (inp) inp.focus(); return; }
    if (_borrador.mediosPago.length >= window.Empresa.MAX_MEDIOS) return;
    var ya = _borrador.mediosPago.some(function (m) { return String(m).trim().toLowerCase() === n.toLowerCase(); });
    if (ya) { toast('«' + n + '» ya está en la lista', 'warn'); return; }
    _nuevoMedio = _borrador.mediosPago.length;
    cambiar(function (b) { b.mediosPago.push(n); });
    if (window.tacto) window.tacto.sentir('encaje');
    if (desdeCampo) { var otro = $('meNuevo'); if (otro) otro.focus(); }
  }

  function moverMedio(i, j, foco) {
    var n = _borrador.mediosPago.length;
    if (j < 0 || j >= n || i === j) return;
    cambiar(function (b) { var x = b.mediosPago.splice(i, 1)[0]; b.mediosPago.splice(j, 0, x); });
    if (foco) { var a = document.querySelector('[data-me-asa="' + j + '"]'); if (a) a.focus(); }
  }

  // Arrastrar un medio de pago por su asa: la fila sigue al dedo y las demás
  // se apartan; al soltar se guarda el orden nuevo.
  function arrastrar(e, asa) {
    var li = asa.closest('.me-medio'), lista = $('meMedios');
    if (!li || !lista) return;
    e.preventDefault();
    var filas = Array.prototype.slice.call(lista.children);
    var i = filas.indexOf(li), n = filas.length;
    var paso = li.offsetHeight + 6, y0 = e.clientY, destino = i;
    try { asa.setPointerCapture(e.pointerId); } catch (x) {}
    li.classList.add('arrastra');
    function mover(ev) {
      var dy = Math.max(-i * paso, Math.min((n - 1 - i) * paso, ev.clientY - y0));
      li.style.transform = 'translateY(' + dy + 'px) scale(1.02)';
      var d = Math.max(0, Math.min(n - 1, i + Math.round(dy / paso)));
      if (d !== destino) { destino = d; if (window.tacto) window.tacto.sentir('seleccion'); }
      filas.forEach(function (f, k) {
        if (k === i) return;
        var s = 0;
        if (i < destino && k > i && k <= destino) s = -paso;
        if (i > destino && k < i && k >= destino) s = paso;
        f.style.transform = s ? 'translateY(' + s + 'px)' : '';
      });
    }
    function soltar() {
      asa.removeEventListener('pointermove', mover);
      asa.removeEventListener('pointerup', soltar);
      asa.removeEventListener('pointercancel', soltar);
      if (destino !== i) { moverMedio(i, destino); if (window.tacto) window.tacto.sentir('encaje'); }
      else { li.classList.remove('arrastra'); filas.forEach(function (f) { f.style.transform = ''; }); }
    }
    asa.addEventListener('pointermove', mover);
    asa.addEventListener('pointerup', soltar);
    asa.addEventListener('pointercancel', soltar);
  }

  function guardarLocal() {
    if (!_localSucio) return;
    if (typeof window.saveSettingsSilent === 'function') window.saveSettingsSilent();
    _localSucio = false;
  }

  function guardar() {
    if (_guardando) return;
    if (!esJefe()) {
      guardarLocal(); _sucio = false; pintar();
      toast('Guardado', 'success');
      return;
    }
    if (!window.EmpresaConfig) return;
    var v = window.Empresa.validar(_borrador);
    if (!v.ok) { _errores = v.errores; pintar(); return; }
    _guardando = true; _errores = [];
    pintar();
    guardarLocal();
    var pasos = [window.EmpresaConfig.guardar(_borrador)];
    if (_envSucio && window.EmpresaConfig.guardarEnvios) pasos.push(window.EmpresaConfig.guardarEnvios(_env));
    if (_asesorSucio && window.EmpresaConfig.guardarAsesor) pasos.push(window.EmpresaConfig.guardarAsesor(_asesor));
    if (_pilotoSucio && window.EmpresaConfig.guardarPiloto) pasos.push(window.EmpresaConfig.guardarPiloto(_piloto));
    var guardoPiloto = _pilotoSucio;
    Promise.all(pasos).then(function () {
      _guardando = false; _sucio = false; _envSucio = false; _asesorSucio = false; _pilotoSucio = false;
      _borrador = copiaActual();
      _env = window.Envio ? window.Envio.actual() : null;
      _asesor = window.Asesor ? window.Asesor.actual() : null;
      _piloto = window.Piloto ? window.Piloto.actual() : null;
      pintar();
      toast('Guardado. Tu equipo ya lo ve.', 'success');
      if (window.Registro) {
        Registro.anotar('empresa.guardada', 'IVA, medios de pago, mensajes, envíos o asesor IA', 'config/empresa');
        if (guardoPiloto && _piloto) Registro.anotar('piloto.guardado', 'Modo ' + _piloto.modo + ' · tope $' + _piloto.maxCotizacionAuto + ' · desc ' + _piloto.descuentoMaxPct + '%', 'config/piloto');
      }
    }, function (err) {
      _guardando = false;
      var permiso = err && (err.code === 'permission-denied' || /permission/i.test(err.message || ''));
      _errores = err && err.errores ? err.errores
        : [permiso ? 'No se pudo guardar: falta publicar las reglas nuevas de Firestore o tu cuenta no es de jefe.' : 'No se pudo guardar. Revisa la conexión e intenta de nuevo.'];
      pintar();
    });
  }

  function descartar() {
    _borrador = copiaActual(); _env = window.Envio ? window.Envio.actual() : null; _asesor = window.Asesor ? window.Asesor.actual() : null; _piloto = window.Piloto ? window.Piloto.actual() : null;
    _sucio = false; _envSucio = false; _asesorSucio = false; _pilotoSucio = false; _localSucio = false; _errores = [];
    if (window.fillSettings) window.fillSettings();
    pintar();
  }

  function enlazar(p) {
    p.addEventListener('pointerdown', function (e) {
      var asa = e.target.closest('[data-me-asa]');
      if (asa && e.button === 0) arrastrar(e, asa);
    });
    p.addEventListener('click', function (e) {
      var t = e.target.closest('[data-me-ir],[data-me-sug],[data-me-zona-abrir],[data-me-iva],[data-me-ase-on],[data-me-pil-modo],[data-me-quitar],[data-me-acc],[data-me-zona-quitar]');
      if (!t || t.disabled) return;
      if (t.hasAttribute('data-me-ir')) { ir(t.getAttribute('data-me-ir'), e.detail === 0); return; }
      if (t.hasAttribute('data-me-sug')) { agregar(t.getAttribute('data-me-sug')); return; }
      if (t.hasAttribute('data-me-zona-abrir')) {
        var zi = Number(t.getAttribute('data-me-zona-abrir'));
        _zonaAbierta = _zonaAbierta === zi ? -1 : zi;
        pintar();
        if (e.detail === 0) { var zf = document.querySelector('[data-me-zona-abrir="' + zi + '"]'); if (zf) zf.focus(); }
        return;
      }
      if (t.hasAttribute('data-me-pil-modo') && _piloto) {
        var modo = t.getAttribute('data-me-pil-modo');
        if (modo !== _piloto.modo) {
          _piloto.modo = modo;
          _pilotoSucio = true;
          if (_asesor) { _asesor.activo = modo !== 'apagado'; _asesorSucio = true; }
          _sucio = true; _errores = []; pintar();
        }
        return;
      }
      if (t.hasAttribute('data-me-iva')) {
        var si = t.getAttribute('data-me-iva') === 'si';
        if (si === _borrador.iva.responsable) return;
        // La píldora viaja al instante; el resto de la tarjeta llega detrás.
        var seg = t.parentNode;
        seg.classList.toggle('der', !si);
        Array.prototype.forEach.call(seg.children, function (b) { var on = b === t; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
        if (window.tacto) window.tacto.sentir('seleccion');
        setTimeout(function () {
          cambiar(function (b) { b.iva.responsable = si; });
          var f = document.querySelector('[data-me-iva="' + (si ? 'si' : 'no') + '"]'); if (f) f.focus();
        }, 200);
        return;
      }
      if (t.hasAttribute('data-me-ase-on') && _asesor) {
        var on = t.getAttribute('data-me-ase-on') === 'si';
        if (on !== (_asesor.activo === true)) { _asesor.activo = on; _asesorSucio = true; _sucio = true; _errores = []; pintar(); }
        return;
      }
      if (t.hasAttribute('data-me-zona-quitar')) {
        _env.zonas.splice(Number(t.getAttribute('data-me-zona-quitar')), 1);
        _zonaAbierta = -1;
        _envSucio = true; _sucio = true; pintar();
        return;
      }
      if (t.hasAttribute('data-me-quitar')) {
        var k = Number(t.getAttribute('data-me-quitar'));
        var li = t.closest('.me-medio');
        var quitar = function () { cambiar(function (b) { b.mediosPago.splice(k, 1); }); };
        if (li && !matchMedia('(prefers-reduced-motion: reduce)').matches) { li.classList.add('sale'); setTimeout(quitar, 160); } else quitar();
        return;
      }
      var acc = t.getAttribute('data-me-acc');
      if (acc === 'agregar') agregar();
      else if (acc === 'guardar') guardar();
      else if (acc === 'descartar') descartar();
      else if (acc === 'volver') { _enSec = false; pintar(); var fl = document.querySelector('.me-fila-sec.on'); if (fl) fl.focus(); }
      else if (acc === 'wa-revisar') waAccion('GET');
      else if (acc === 'wa-conectar') waAccion('POST', { accion: 'suscribir' });
      else if (acc === 'wa-boton') waConectarBoton();
      else if (acc === 'wa-desconectar') waDesconectar();
      else if (acc === 'zona') { _env.zonas.push({ nombre: 'Zona nueva', ciudades: [], base: 0, porKg: 0, dias: '' }); _zonaAbierta = _env.zonas.length - 1; _envSucio = true; _sucio = true; pintar(); }
    });
    p.addEventListener('input', function (e) {
      var el = e.target;
      if (!el || !_borrador) return;
      if (el.id === 'meTarifa') {
        var n = Number(String(el.value).replace(',', '.'));
        _borrador.iva.tarifa = el.value.trim() === '' ? NaN : n;
        marcarSucio();
      } else if (el.hasAttribute('data-me-msg')) {
        _borrador.mensajes = _borrador.mensajes || {};
        _borrador.mensajes[el.getAttribute('data-me-msg')] = el.value;
        marcarSucio();
      } else if (el.hasAttribute('data-me-medio')) {
        _borrador.mediosPago[Number(el.getAttribute('data-me-medio'))] = el.value;
        marcarSucio();
      } else if (el.hasAttribute('data-me-zona') && _env) {
        var zona = _env.zonas[Number(el.getAttribute('data-me-zona'))];
        var campo = el.getAttribute('data-campo');
        if (!zona) return;
        if (campo === 'ciudades') zona.ciudades = el.value.split(/[,\n]/).map(function (c) { return c.trim(); }).filter(Boolean);
        else if (campo === 'base' || campo === 'porKg') zona[campo] = Number(String(el.value).replace(/\D/g, '')) || 0;
        else zona[campo] = el.value;
        envCambio();
      } else if (el.hasAttribute('data-me-env') && _env) {
        var k = el.getAttribute('data-me-env');
        _env[k] = k === 'seguroPct' ? Number(String(el.value).replace(',', '.')) || 0 : Number(String(el.value).replace(/\D/g, '')) || 0;
        envCambio();
      } else if (el.hasAttribute('data-me-peso') && _env) {
        _env.pesos[el.getAttribute('data-me-peso')] = Number(String(el.value).replace(',', '.')) || 0;
        envCambio();
      } else if (el.hasAttribute('data-me-prueba')) {
        _prueba[el.getAttribute('data-me-prueba')] = el.value;
        var pr = $('meEnvPrueba'); if (pr) pr.innerHTML = pruebaTxt();
      } else if (el.hasAttribute('data-me-ase') && _asesor) {
        var ka = el.getAttribute('data-me-ase');
        _asesor[ka] = ka === 'maxPorCliente' ? Number(String(el.value).replace(/\D/g, '')) || 0 : el.value;
        _asesorSucio = true;
        marcarSucio();
      } else if (el.hasAttribute('data-me-pil') && _piloto) {
        var kp = el.getAttribute('data-me-pil');
        if (kp === 'maxCotizacionAuto') _piloto.maxCotizacionAuto = Number(String(el.value).replace(/\D/g, '')) || 0;
        else if (kp === 'descuentoMaxPct') _piloto.descuentoMaxPct = Number(String(el.value).replace(',', '.')) || 0;
        else if (kp === 'escalarPalabras') _piloto.escalarPalabras = window.Piloto.limpiarPalabras(el.value);
        _pilotoSucio = true;
        marcarSucio();
      }
    });
    p.addEventListener('change', function (e) {
      var el = e.target;
      if (!el || !_piloto) return;
      if (el.hasAttribute('data-me-pil-tarea')) {
        _piloto.tareas[el.getAttribute('data-me-pil-tarea')] = !!el.checked;
        _pilotoSucio = true; marcarSucio();
      } else if (el.hasAttribute('data-me-pil-bool')) {
        _piloto[el.getAttribute('data-me-pil-bool')] = !!el.checked;
        _pilotoSucio = true; marcarSucio();
      }
    });
    p.addEventListener('input', ajustesCambio);
    p.addEventListener('change', ajustesCambio);
    p.addEventListener('keydown', function (e) {
      if (e.target && e.target.id === 'meNuevo' && e.key === 'Enter') { e.preventDefault(); agregar(); }
      var asa = e.target && e.target.closest && e.target.closest('[data-me-asa]');
      if (asa && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        var i = Number(asa.getAttribute('data-me-asa'));
        moverMedio(i, e.key === 'ArrowUp' ? i - 1 : i + 1, true);
      }
    });
  }

  // El logo se sube y se quita fuera de este archivo (application/services.js):
  // se nota cuando cambia la vista previa.
  function vigilarLogo() {
    var img = $('logoPreviewImg');
    if (!img || !window.MutationObserver || img._meVigila) return;
    img._meVigila = true;
    new MutationObserver(function () { if ($('meCuerpo')) refrescarProgreso(); }).observe(img, { attributes: true, attributeFilter: ['src', 'style'] });
  }

  // La conexión de WhatsApp cuenta en el progreso: se revisa sola una vez.
  function revisarWaCallado() {
    if (_wa.datos || _wa.cargando || !esJefe() || !(window._slAuth && window._slAuth.currentUser)) return;
    waLlamar('GET').then(function (d) { _wa.datos = d; pintarWa(); refrescarProgreso(); }, function () {});
  }

  // Si otro jefe guarda mientras esta pantalla está abierta sin cambios
  // propios, se muestra lo nuevo.
  document.addEventListener('sl:asesor', function () {
    if (_asesorSucio || _guardando) return;
    _asesor = window.Asesor ? window.Asesor.actual() : null;
    var p = $('panel-empresa');
    if (p && p.style.display !== 'none') pintar();
  });
  document.addEventListener('sl:piloto', function () {
    if (_pilotoSucio || _guardando) return;
    _piloto = window.Piloto ? window.Piloto.actual() : null;
    var p = $('panel-empresa');
    if (p && p.style.display !== 'none') pintar();
  });
  // Márgenes de venta de los vecinos (ui/vecinos-ui.js): su sección se guarda aparte
  document.addEventListener('sl:vecinos', function () {
    if (_sucio || _envSucio || _asesorSucio || _guardando) return;
    var p = $('panel-empresa');
    if (p && p.style.display !== 'none') pintar();
  });
  document.addEventListener('sl:envios', function () {
    if (_envSucio || _guardando) return;
    _env = window.Envio ? window.Envio.actual() : null;
    var p = $('panel-empresa');
    if (p && p.style.display !== 'none') pintar();
  });
  document.addEventListener('sl:empresa', function () {
    if (_sucio || _guardando) return;
    _borrador = copiaActual();
    var p = $('panel-empresa');
    if (p && p.style.display !== 'none') pintar();
  });

  if (typeof window.switchTab === 'function') {
    var original = window.switchTab;
    var envuelta = function (t) {
      if (t === 'empresa') panel();
      var r = original.apply(this, arguments);
      if (t === 'empresa') { if (!_localSucio && window.fillSettings) window.fillSettings(); var tc = $('cfgTipoCuenta'); if (tc && !tc.value) tc.selectedIndex = 0; pintar(); vigilarLogo(); revisarWaCallado(); if (window.VecinosUI) window.VecinosUI.cargar(); if (window.FotosProductosUI) window.FotosProductosUI.cargar(); }
      return r;
    };
    envuelta._riel = original._riel;
    window.switchTab = envuelta;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', panel);
  else panel();

  window.MiEmpresa = { abrir: function () { switchTab('empresa'); } };
})();
