// ============================================================
// VENDER — cliente, productos del inventario, pago y documento
// ============================================================
// El recorrido de una venta, pensado para atender rápido y sin soltar el
// teclado:
//   (En pantalla: 1 Productos, 2 Cliente, 3 Pago. Los productos van primero.)
//   Desde el chat, "Crear la venta" (ui/ficha-cliente.js) la trae armada:
//   la IA lee la conversación por dentro (domain/preparar-venta.js).
//   1. Cliente. Un solo campo: cédula o nombre. Si ya compró, aparece y se
//      elige con Enter. Si no, el mismo texto pasa al formulario (los
//      números al documento, las letras al nombre). Nombre y documento son
//      obligatorios; teléfono, correo y dirección, opcionales.
//   2. Productos. Ya no espera al cliente: se puede empezar por aquí. Busca en el
//      inventario con existencias y precios; Enter añade el primero. Se
//      puede traer la cotización actual entera.
//   3. Pago y documento. Recibo de compra o remisión; uno o varios medios
//      de pago; Ctrl+Enter registra. La venta se guarda en una sola
//      transacción (infrastructure/tienda-db.js) y aparece el documento
//      listo para imprimir o mandar por WhatsApp.
// El borrador vive en sessionStorage: si la página se recarga a mitad de
// una venta, se recupera.
//
// Globales que expone (window.*):
//   TiendaVender.montar(), .desdeCotizacion(), .venderA(cliente)
// Depende de: ui/tienda-app.js, domain/tienda.js, ui.js (switchTab, showToast)
// Requiere DOM: #venRaiz
// ============================================================
(function () {
  var A = window.TiendaApp, T = window.Tienda;
  if (!A || !T) return;
  var esc = A.esc, fmt = A.fmt;
  var db = null, raiz = null, montado = false;
  var CLAVE_BORRADOR = 'tienda:borrador';

  function borradorNuevo() {
    return {
      id: T.nuevoId(),
      clienteModo: 'buscar',          // buscar | nuevo | listo
      cliente: null,
      form: { tipoDoc: 'CC', documento: '', nombre: '', telefono: '', correo: '', direccion: '', ciudad: '', autorizaDatos: false },
      items: [],
      tipo: 'recibo',
      pagos: [{ medio: T.mediosPago()[0], valor: 0 }], // medios de "Mi empresa" (domain/empresa.js)
      pagosAuto: true,
      descuentoPct: 0,
      orden: { numero: '', entrega: '' },
      notas: '',
      recibido: '',
      mostrarIva: false
    };
  }
  var v = borradorNuevo();
  var vista = 'nueva';
  var guardando = false;
  var _colaCli = {}; // { [clienteId]: { id, entidadId, intentos, ultimoError, creado } }
  var _focoAntesModal = null;
  var _guardandoCli = false;
  var _trasEditar = null;
  var _editandoCli = null;

  var TITULOS_VISTA = {
    nueva: 'Nueva venta',
    ventas: 'Historial de ventas',
    clientes: 'Clientes'
  };

  function refrescarColaClientes(repintar) {
    if (!db || !db.estadoClientesCola) return Promise.resolve({});
    return db.estadoClientesCola().then(function (mapa) {
      _colaCli = mapa || {};
      if (repintar) {
        if (vista === 'clientes') pintarClientes();
        else if (vista === 'nueva' && v.clienteModo === 'listo') pintarCliente();
      }
      return _colaCli;
    }, function () { return _colaCli; });
  }

  function estadoNubeClientes() {
    var st = window.TiendaNube && window.TiendaNube.estado ? window.TiendaNube.estado() : null;
    return {
      estado: (st && st.clientesEstado) || 'inactivo',
      error: (st && st.clientesError) || '',
      bloqueados: (st && st.clientesBloqueados) || 0
    };
  }

  function estadoClienteEnDirectorio(tipoDoc, documento) {
    var dir = db ? db.clientePorDocumento(tipoDoc, documento) : null;
    if (!dir) return { enDirectorio: false, cliente: null, pendiente: false, errorSync: '' };
    var p = _colaCli[dir.id];
    return {
      enDirectorio: true,
      cliente: dir,
      pendiente: !!p,
      errorSync: (p && p.ultimoError) || ''
    };
  }

  function puedeEditarDatosCliente() {
    // En modo local sin Firebase cualquiera en el equipo puede corregir; con Firebase,
    // cualquier usuario aprobado (las reglas de Firestore permiten corregir solo datos del cliente).
    if (!window._slAuth || !window._slAuth.currentUser) return true;
    return !!window._slUserRol;
  }

  // El comprobante (_comp, una imagen) no va al borrador: pesa demasiado
  // para sessionStorage y se adjunta otra vez si se recarga la página.
  function guardarBorrador() { try { sessionStorage.setItem(CLAVE_BORRADOR, JSON.stringify(v, function (k, val) { return k === '_comp' ? undefined : val; })); } catch (_) {} }
  function leerBorrador() { try { var b = JSON.parse(sessionStorage.getItem(CLAVE_BORRADOR) || 'null'); if (b && b.id && Array.isArray(b.items)) v = Object.assign(borradorNuevo(), b); v.tipo = 'recibo'; } catch (_) {} }
  function toast(m, t) { if (typeof showToast === 'function') showToast(m, t || 'success'); }
  function $(sel) { return raiz.querySelector(sel); }

  // ── Armazón ────────────────────────────────────────
  function montar() {
    raiz = document.getElementById('venRaiz');
    if (!raiz) return;
    if (montado) { pintarTodo(); enfocarInicio(); return; }
    montado = true;
    raiz.innerHTML = '<div class="tv-cargando">Abriendo la base de la tienda…</div>';
    A.listo.then(function (base) {
      db = base;
      leerBorrador();
      raiz.innerHTML =
        '<header class="tv-cab">' +
          '<div><p class="tv-eyebrow">Vender</p><h2 id="venTitulo">' + esc(TITULOS_VISTA[vista] || 'Nueva venta') + '</h2><p class="tv-estado-guardado" id="venGuardado" role="status" aria-live="polite"></p></div>' +
          // Las tres vistas, a la vista: el historial se notaba poco como "Ventas"
          // en un selector gris (pedido de la tienda, 27-11-2026).
          '<nav class="tv-seg tv-vistas" aria-label="Vistas de ventas">' +
            '<button type="button" data-vista="nueva"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg><span>Nueva venta</span></button>' +
            '<button type="button" data-vista="ventas"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4M12 8v4l3 2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg><span>Historial de ventas</span><em class="tv-vistas-n" id="venConteoHoy" hidden></em></button>' +
            '<button type="button" data-vista="clientes"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="8.5" r="3.5" stroke="currentColor" stroke-width="1.9" fill="none"/><path d="M5 19.5c1.2-3.3 3.8-5 7-5s5.8 1.7 7 5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" fill="none"/></svg><span>Clientes</span></button>' +
          '</nav>' +
        '</header>' +
        '<div class="tv-cuerpo" id="venCuerpo"></div>' +
        '<div class="tv-modal" id="venModal" hidden></div>';
      raiz.addEventListener('click', alClic);
      raiz.addEventListener('input', alEscribir);
      raiz.addEventListener('change', alCambiar);
      raiz.addEventListener('keydown', alTecla);
      document.addEventListener('paste', function (e) { if (raiz && raiz.offsetParent !== null) alPegar(e); });
      raiz.addEventListener('submit', function (e) {
        e.preventDefault();
        if (e.target && e.target.id === 'venEcForm') { guardarClienteEditado(); return; }
        if (e.target && e.target.id === 'venCliForm') { confirmarCliente(); return; }
      });
      // Arrastrar el pantallazo: el hueco se ilumina y lo recibe.
      raiz.addEventListener('dragover', function (e) {
        var z = e.target.closest && e.target.closest('.tv-pago');
        if (!z || !e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') < 0) return;
        e.preventDefault();
        var h = z.querySelector('.tv-comp'); if (h) h.classList.add('tv-comp-encima');
      });
      raiz.addEventListener('dragleave', function (e) { var h = e.target.closest && e.target.closest('.tv-comp'); if (h && !h.contains(e.relatedTarget)) h.classList.remove('tv-comp-encima'); });
      raiz.addEventListener('drop', function (e) {
        var z = e.target.closest && e.target.closest('.tv-pago');
        var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (!z || !f) return;
        e.preventDefault();
        if (!/^image\//.test(f.type)) { toast('Eso no es una imagen', 'warn'); return; }
        var i = Number(z.getAttribute('data-i'));
        if (!pideComprobante(v.pagos[i])) { toast('El efectivo no lleva comprobante', 'warn'); return; }
        adjuntarComprobante(i, f);
      });
      db.alCambiar(function (tipo) {
        refrescarColaClientes(false).then(function () {
          if (vista !== 'nueva') pintarVista();
          else {
            if (tipo === 'inventario' || tipo === 'ventas' || tipo === 'importacion') pintarResultados();
            if ((tipo === 'clientes' || tipo === 'importacion' || tipo === 'sync') && v.clienteModo === 'listo') pintarCliente();
          }
          pintarGuardado();
          if (tipo === 'ventas' || tipo === 'importacion') contarHoy();
        });
      });
      if (window.TiendaSync) TiendaSync.alCambiar(function () { pintarGuardado(); refrescarColaClientes(true); });
      if (window.TiendaNube && window.TiendaNube.alCambiar) {
        TiendaNube.alCambiar(function () { if (vista === 'clientes') pintarClientes(); });
      }
      if (window.TiendaNube && window.TiendaNube.necesitar) TiendaNube.necesitar();
      refrescarColaClientes(false).then(function () {
        pintarTodo();
        enfocarInicio();
      });
    }, function (err) {
      raiz.innerHTML = '<div class="tv-error-grande"><b>No se pudo abrir la base de la tienda.</b><span>' + esc(err.message) + '</span><span>Revisa que el navegador permita guardar datos de este sitio (no en modo incógnito).</span></div>';
    });
  }

  // Ventas de hoy en la pestaña del historial (anuladas no cuentan)
  function contarHoy() {
    var el = document.getElementById('venConteoHoy');
    if (!el || !db) return;
    var hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    db.ventas({ desde: hoy.getTime(), limite: 500 }).then(function (l) {
      var n = l.filter(function (x) { return x.estado !== 'anulada'; }).length;
      el.textContent = n ? n + ' hoy' : '';
      el.hidden = !n;
    }, function () {});
  }

  function pintarTodo() {
    var tit = document.getElementById('venTitulo');
    if (tit) tit.textContent = TITULOS_VISTA[vista] || 'Nueva venta';
    raiz.querySelectorAll('.tv-vistas button').forEach(function (b) {
      var activa = b.dataset.vista === vista;
      b.setAttribute('aria-pressed', String(activa));
      if (activa) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    pintarVista();
    pintarGuardado();
    contarHoy();
  }

  function pintarGuardado() {
    var el = document.getElementById('venGuardado');
    if (!el || !db) return;
    var s = window.TiendaSync ? TiendaSync.estado() : { pendientes: 0, conServidor: false };
    var hoyCaja = 'Caja ' + esc(db.config().caja);
    el.innerHTML = '<span class="tv-punto"></span>Guardado en este equipo · ' + hoyCaja +
      (s.conServidor ? (s.pendientes ? ' · ' + s.pendientes + ' por enviar' : ' · al día con el servidor') : '');
  }

  function pintarVista() {
    var c = document.getElementById('venCuerpo');
    if (vista === 'nueva') {
      c.innerHTML =
        '<div class="tv-nueva">' +
          '<div class="tv-col">' +
            '<section class="tv-paso" id="venPasoProd"></section>' +
            '<section class="tv-paso" id="venPasoCliente"></section>' +
          '</div>' +
          '<aside class="tv-resumen" id="venResumen"></aside>' +
        '</div>';
      pintarProductos(); pintarCliente(); pintarResumen();
    } else if (vista === 'ventas') pintarVentas();
    else pintarClientes();
  }

  // ── 1. Cliente ─────────────────────────────────────
  function pintarCliente() {
    var s = document.getElementById('venPasoCliente');
    if (!s) return;
    var cab = '<header class="tv-paso-cab"><span class="tv-num">2</span><h3>Cliente</h3>' + (v.clienteModo === 'listo' ? '<button type="button" class="tv-link" data-acc="cambiar-cliente">Cambiar en esta venta</button>' : '') + '</header>';
    if (v.clienteModo === 'listo' && v.cliente) {
      var c = v.cliente;
      var est = estadoClienteEnDirectorio(c.tipoDoc, c.documento);
      var chip = est.enDirectorio
        ? (est.errorSync ? '<span class="tv-chip tv-chip-rosa">No se pudo sincronizar</span>'
          : est.pendiente ? '<span class="tv-chip tv-chip-durazno">Pendiente de sincronizar</span>'
          : '<span class="tv-chip tv-chip-menta">En el directorio</span>')
        : (c.autorizaDatos ? '<span class="tv-chip tv-chip-durazno">Se guardará al registrar</span>' : '<span class="tv-chip">Solo en esta venta</span>');
      var accionCli = est.enDirectorio && puedeEditarDatosCliente()
        ? '<button type="button" class="tv-btn tv-btn-suave tv-btn-editar-cli" data-acc="editar-cliente-doc" data-tipo="' + esc(c.tipoDoc) + '" data-doc="' + esc(c.documento) + '">Editar en directorio</button>'
        : (!est.enDirectorio && c.autorizaDatos && puedeEditarDatosCliente()
          ? '<button type="button" class="tv-btn tv-btn-suave tv-btn-editar-cli" data-acc="guardar-borrador-directorio">Guardar en Clientes</button>'
          : '');
      s.innerHTML = cab + '<div class="tv-cliente-listo">' +
        '<span class="tv-avatar" data-esfera="' + esc(esferaDe(c.nombre)) + '">' + esc(iniciales(c.nombre)) + '</span>' +
        '<div><b>' + esc(c.nombre) + '</b><span>' + esc(c.tipoDoc) + ' ' + esc(T.formatearDocumento(c.tipoDoc, c.documento)) + '</span>' +
        '<small>' + [c.telefono, c.correo, [c.direccion, c.ciudad].filter(Boolean).join(', ')].filter(Boolean).map(esc).join(' · ') + '</small></div>' +
        chip + accionCli +
        '</div>';
      s.removeAttribute('data-abierto');
      return;
    }
    s.setAttribute('data-abierto', '');
    if (v.clienteModo === 'buscar') {
      s.innerHTML = cab +
        '<label class="tv-buscar"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' +
        '<input id="venBuscaCli" placeholder="Cédula o nombre del cliente" autocomplete="off" aria-label="Buscar cliente por cédula o nombre"></label>' +
        '<ul class="tv-lista-cli" id="venCliRes"></ul>' +
        '<p class="tv-ayuda">Enter elige el primero. Si no está, se abre el formulario con lo que escribiste.</p>' +
        '<div class="tv-acciones"><button type="button" class="tv-btn tv-btn-suave" data-acc="cliente-nuevo">Cliente nuevo</button>' +
        (window.ExtraerDatos ? '<button type="button" class="tv-btn tv-btn-suave" data-acc="pegar-datos">Pegar mensaje del cliente</button>' : '') + '</div>' +
        pegarHtml();
      pintarResultadosCliente('');
      return;
    }
    var f = v.form;
    var det = v._det || {};
    var marca = function (k) { return det[k] ? ' data-det="' + det[k] + '"' : ''; };
    var opts = Object.keys(T.TIPOS_DOC).map(function (k) { return '<option value="' + k + '"' + (f.tipoDoc === k ? ' selected' : '') + '>' + k + '</option>'; }).join('');
    var yaEnDir = db && f.documento ? db.clientePorDocumento(f.tipoDoc, f.documento) : null;
    var yaEnVentas = !yaEnDir && db && f.documento ? db.clientePorId('venta:' + T.claveCliente(f.tipoDoc, f.documento)) : null;
    s.innerHTML = cab +
      '<form class="tv-form" id="venCliForm" novalidate>' +
        (Object.keys(det).length ? '<p class="tv-leido">Datos leídos del mensaje del cliente. Lo marcado salió del texto: revísalo y confirma para esta venta.</p>' : '') +
        (yaEnDir ? '<p class="tv-aviso-borrador">Este formulario cambia el borrador de la venta en curso. Para corregir al cliente en el directorio y en sus remisiones anteriores, usa <button type="button" class="tv-link" data-acc="editar-cliente-doc" data-tipo="' + esc(yaEnDir.tipoDoc) + '" data-doc="' + esc(yaEnDir.documento) + '">Editar en directorio</button>.</p>' : '') +
        (yaEnVentas ? '<p class="tv-aviso-borrador">Este formulario cambia solo el borrador de la venta en curso. Para corregir sus remisiones anteriores o guardarlo en Clientes, usa <button type="button" class="tv-link" data-acc="editar-cliente-doc" data-tipo="' + esc(yaEnVentas.tipoDoc || 'CC') + '" data-doc="' + esc(yaEnVentas.documento) + '">Corregir datos en remisiones</button>.</p>' : '') +
        '<div class="tv-f tv-f-doc"' + marca('documento') + '><label for="venCliDoc">Documento <em>obligatorio</em></label><div class="tv-doc"><select id="venCliTipo" aria-label="Tipo de documento">' + opts + '</select><input id="venCliDoc" inputmode="numeric" autocomplete="off" value="' + esc(f.documento) + '" placeholder="1.020.304.050" aria-describedby="venCliErrDoc" required></div><small class="tv-err" id="venCliErrDoc" data-err="documento"></small></div>' +
        '<div class="tv-f tv-f-nombre"' + marca('nombre') + '><label for="venCliNombre">Nombre completo <em>obligatorio</em></label><input id="venCliNombre" autocomplete="off" value="' + esc(f.nombre) + '" placeholder="Nombre y apellidos o razón social" aria-describedby="venCliErrNombre" required><small class="tv-err" id="venCliErrNombre" data-err="nombre"></small></div>' +
        '<div class="tv-f"' + marca('telefono') + '><label for="venCliTel">Teléfono</label><input id="venCliTel" type="tel" inputmode="tel" autocomplete="off" value="' + esc(f.telefono) + '" placeholder="300 123 4567" aria-describedby="venCliErrTel"><small class="tv-err" id="venCliErrTel" data-err="telefono"></small></div>' +
        '<div class="tv-f"' + marca('correo') + '><label for="venCliCorreo">Correo</label><input id="venCliCorreo" type="email" autocomplete="off" value="' + esc(f.correo) + '" placeholder="cliente@correo.com" aria-describedby="venCliErrCorreo"><small class="tv-err" id="venCliErrCorreo" data-err="correo"></small></div>' +
        '<div class="tv-f"' + marca('direccion') + '><label for="venCliDir">Dirección</label><input id="venCliDir" autocomplete="off" value="' + esc(f.direccion) + '" placeholder="Para la remisión o el domicilio" aria-describedby="venCliErrDir"><small class="tv-err" id="venCliErrDir" data-err="direccion"></small></div>' +
        '<div class="tv-f"' + marca('ciudad') + '><label for="venCliCiudad">Ciudad</label><input id="venCliCiudad" autocomplete="off" list="venCiudades" value="' + esc(f.ciudad || '') + '" placeholder="Bogotá" aria-describedby="venCliErrCiudad"><small class="tv-err" id="venCliErrCiudad" data-err="ciudad"></small></div>' +
        (window.ExtraerDatos && ExtraerDatos.ciudades ? '<datalist id="venCiudades">' + ExtraerDatos.ciudades().map(function (c) { return '<option value="' + esc(c) + '">'; }).join('') + '</datalist>' : '') +
        '<label class="tv-check"><input type="checkbox" id="venCliAut"' + (f.autorizaDatos ? ' checked' : '') + '><span>El cliente autoriza guardar sus datos para futuras compras (Ley 1581 de 2012). Sin esto, sus datos quedan solo en el documento de esta venta.</span></label>' +
        '<p class="tv-ayuda tv-form-nota">«Usar en esta venta» solo aplica al borrador actual. El cliente se guarda en el directorio al registrar la venta (si autorizó) o con «Guardar en Clientes».</p>' +
        '<div class="tv-acciones"><button type="submit" class="tv-btn tv-btn-tinta" data-acc="cliente-listo">Usar en esta venta</button><button type="button" class="tv-btn tv-btn-suave" data-acc="cliente-buscar">Buscar otro</button>' +
        (window.ExtraerDatos ? '<button type="button" class="tv-btn tv-btn-suave" data-acc="pegar-datos">Pegar mensaje del cliente</button>' : '') + '</div>' +
      '</form>' + pegarHtml();
  }

  // Esfera de vidrio del cliente (ui/esferas.js): la misma siempre para el mismo nombre
  function esferaDe(nombre) { return window.Esferas ? Esferas.de(nombre) : ''; }
  function iniciales(n) { return String(n || '').split(' ').filter(Boolean).slice(0, 2).map(function (p) { return p[0]; }).join('').toUpperCase(); }

  function pintarResultadosCliente(texto) {
    var ul = document.getElementById('venCliRes');
    if (!ul) return;
    var lista = db.buscarClientes(texto, 6, { incluirVentas: true });
    if (!lista.length) { ul.innerHTML = texto ? '<li class="tv-vacio">No hay clientes con «' + esc(texto) + '». Enter para crearlo.</li>' : ''; return; }
    ul.innerHTML = lista.map(function (c, i) {
      return '<li><button type="button" class="tv-cli' + (i === 0 && texto ? ' tv-cli-primero' : '') + '" data-acc="elegir-cliente" data-id="' + esc(c.id) + '">' +
        '<span class="tv-avatar" data-esfera="' + esc(esferaDe(c.nombre)) + '">' + esc(iniciales(c.nombre)) + '</span><span><b>' + esc(c.nombre) + '</b><small>' + esc(c.tipoDoc) + ' ' + esc(T.formatearDocumento(c.tipoDoc, c.documento)) + (c.telefono ? ' · ' + esc(c.telefono) : '') + (c.soloVenta ? ' · de una venta anterior' : '') + '</small></span></button></li>';
    }).join('');
  }

  function leerForm() {
    var g = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
    v.form = { tipoDoc: g('venCliTipo') || 'CC', documento: g('venCliDoc'), nombre: g('venCliNombre'), telefono: g('venCliTel'), correo: g('venCliCorreo'), direccion: g('venCliDir'), ciudad: g('venCliCiudad'), autorizaDatos: !!(document.getElementById('venCliAut') || {}).checked };
  }

  function confirmarCliente() {
    leerForm();
    var r = T.validarCliente(v.form);
    var campoDe = { documento: 'venCliDoc', nombre: 'venCliNombre', telefono: 'venCliTel', correo: 'venCliCorreo', direccion: 'venCliDir', ciudad: 'venCliCiudad' };
    raiz.querySelectorAll('#venCliForm .tv-err').forEach(function (el) {
      var msg = r.errores[el.dataset.err] || '';
      el.textContent = msg;
      var box = el.closest('.tv-f');
      if (box) box.toggleAttribute('data-error', !!msg);
      var inp = campoDe[el.dataset.err] ? document.getElementById(campoDe[el.dataset.err]) : null;
      if (inp) {
        if (msg) inp.setAttribute('aria-invalid', 'true');
        else inp.removeAttribute('aria-invalid');
      }
    });
    if (!r.ok) {
      var primero = r.errores.documento ? 'venCliDoc' : r.errores.nombre ? 'venCliNombre' : r.errores.telefono ? 'venCliTel' : r.errores.correo ? 'venCliCorreo' : r.errores.ciudad ? 'venCliCiudad' : 'venCliDir';
      var elPrimero = document.getElementById(primero);
      if (elPrimero) {
        elPrimero.focus();
        if (window.TactoApp) TactoApp.fallo(elPrimero.closest('.tv-f'));
      }
      return;
    }
    // Si ese documento ya está en el directorio, se usa ese registro (y se
    // completa con lo nuevo que se haya escrito al guardar la venta).
    var existe = db.clientePorDocumento(r.cliente.tipoDoc, r.cliente.documento);
    v.cliente = Object.assign({}, existe || {}, r.cliente, { autorizaDatos: r.cliente.autorizaDatos || !!(existe && existe.autorizaDatos) });
    if (v.tipo === 'remision' && !v.orden.entrega && v.cliente.direccion) v.orden.entrega = dirCompleta(v.cliente);
    v.clienteModo = 'listo';
    v._det = null;
    guardarBorrador();
    pintarCliente(); pintarProductos(); pintarResumen();
    siguienteTrasCliente();
  }
  // Con productos ya puestos, lo siguiente es cobrar; sin productos, buscarlos
  function siguienteTrasCliente() {
    if (v.items.length) { var b = raiz.querySelector('[data-acc="registrar"]'); if (b) setTimeout(function () { b.focus(); }, 20); }
    else enfocar('venBuscaProd');
  }

  function elegirCliente(id) {
    var c = db.clientePorId(id);
    if (!c) return;
    // Uno que solo estaba en una venta anterior sigue "solo para la venta":
    // no entra al directorio sin su autorización.
    var aut = !c.soloVenta;
    v.cliente = Object.assign({}, c, { autorizaDatos: aut });
    if (c.soloVenta) { delete v.cliente.id; delete v.cliente.clave; delete v.cliente.soloVenta; delete v.cliente.ultimaCompra; }
    v.form = { tipoDoc: c.tipoDoc, documento: c.documento, nombre: c.nombre, telefono: c.telefono || '', correo: c.correo || '', direccion: c.direccion || '', ciudad: c.ciudad || '', autorizaDatos: aut };
    v.clienteModo = 'listo';
    guardarBorrador();
    pintarCliente(); pintarProductos(); pintarResumen();
    siguienteTrasCliente();
  }

  // ── Datos pegados del mensaje del cliente ──────────
  // El cliente manda "nombre, cédula, dirección y correo" en un mensaje; se
  // pega aquí (o en cualquier campo del cliente) y domain/extraer-datos.js
  // llena el formulario. Lo leído queda marcado para revisarlo.
  var _pegarAbierto = false;
  function pegarHtml() {
    if (!_pegarAbierto) return '';
    return '<div class="tv-pegar"><label for="venPegarTxt">Pega aquí el mensaje del cliente</label>' +
      '<textarea id="venPegarTxt" rows="4" placeholder="Nombre: ...&#10;Cédula: ...&#10;Dirección: ...&#10;Correo: ..."></textarea>' +
      '<div class="tv-acciones"><button type="button" class="tv-btn tv-btn-tinta" data-acc="leer-datos">Leer datos</button><button type="button" class="tv-btn tv-btn-suave" data-acc="cerrar-pegar">Cancelar</button></div></div>';
  }
  function aplicarDatos(texto) {
    if (!window.ExtraerDatos) return false;
    var r = ExtraerDatos.cliente(texto);
    if (!r.encontrados && !r.telefono) { toast('No encontré datos de cliente en ese texto', 'warn'); return false; }
    var f = v.clienteModo === 'nuevo' ? Object.assign({}, v.form) : borradorNuevo().form;
    var det = {};
    ['nombre', 'documento', 'telefono', 'correo', 'direccion'].forEach(function (k) { if (r[k]) { f[k] = r[k]; det[k] = r.origen[k] || 'patron'; } });
    if (r.documento) f.tipoDoc = r.tipoDoc;
    // La ciudad va en su propio campo: se saca de la dirección leída
    if (r.direccion && ExtraerDatos.separarCiudad) {
      var sep = ExtraerDatos.separarCiudad(r.direccion);
      if (sep.ciudad) { f.direccion = sep.direccion; f.ciudad = sep.ciudad; det.ciudad = det.direccion; }
    }
    v.form = f; v._det = det; v.clienteModo = 'nuevo'; _pegarAbierto = false;
    guardarBorrador();
    pintarCliente();
    var falta = !f.documento ? 'venCliDoc' : !f.nombre ? 'venCliNombre' : null;
    if (falta) enfocar(falta); else { var b = raiz.querySelector('[data-acc="cliente-listo"]'); if (b) b.focus(); }
    if (window.tacto) tacto.sentir('encaje');
    var nombres = { nombre: 'nombre', documento: 'documento', direccion: 'dirección', correo: 'correo' };
    toast(r.faltan.length ? 'Datos leídos. Falta: ' + r.faltan.map(function (k) { return nombres[k]; }).join(', ') : 'Datos leídos: revisa y continúa', r.faltan.length ? 'info' : 'success');
    return true;
  }
  function pegarDatos() {
    // Primero el portapapeles (un clic); si el navegador no lo deja, un recuadro.
    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard.readText().then(function (txt) {
        if (txt && window.ExtraerDatos && (ExtraerDatos.pareceDatos(txt) || ExtraerDatos.cliente(txt).encontrados >= 2)) aplicarDatos(txt);
        else abrirPegar();
      }, abrirPegar);
    } else abrirPegar();
  }
  function abrirPegar() { _pegarAbierto = true; pintarCliente(); enfocar('venPegarTxt'); }

  // Venta armada desde otro lado (la ficha del cliente en Chats): cliente y
  // productos de la cotización de una vez. Todo queda editable.
  //   o: { cliente: {nombre, tipoDoc, documento, telefono, correo, direccion},
  //        detectados: {campo: origen}, items: [ítems de cotización], referencia }
  // Producto que se consigue con un vecino (ui/vecinos-ui.js): { proveedorId, costo } o undefined
  function compraDe(it, sku) {
    if (!window.VecinosUI || !window.VecinosUI.compraDe || sku === '55002') return undefined;
    try { return window.VecinosUI.compraDe(Object.assign({}, it, { sku: sku })) || undefined; } catch (e) { return undefined; }
  }
  function prellenar(o) {
    o = o || {};
    irAVender();
    return A.listo.then(function (base) {
      // El cambio de sección puede llegar un instante después (relevo
      // animado): la venta se arma ya, y se pinta cuando la pantalla exista.
      db = db || base;
      var recienMontado = !montado;
      if (recienMontado) { leerBorrador(); montar(); }
      if (v.items.length && !confirm('Ya hay una venta a medio hacer. ¿Reemplazarla por la del chat?')) return false;
      vista = 'nueva';
      v = borradorNuevo();
      var c = o.cliente || {};
      var sepC = !c.ciudad && c.direccion && window.ExtraerDatos && ExtraerDatos.separarCiudad ? ExtraerDatos.separarCiudad(c.direccion) : { direccion: c.direccion || '', ciudad: c.ciudad || '' };
      v.form = { tipoDoc: c.tipoDoc || 'CC', documento: c.documento || '', nombre: c.nombre || '', telefono: c.telefono || '', correo: c.correo || '', direccion: sepC.direccion || '', ciudad: c.ciudad || sepC.ciudad || '', autorizaDatos: false };
      v._det = o.detectados || {};
      var r = T.validarCliente(v.form);
      if (r.ok) {
        var existe = db.clientePorDocumento(r.cliente.tipoDoc, r.cliente.documento);
        v.cliente = Object.assign({}, existe || {}, r.cliente, { autorizaDatos: !!(existe && existe.autorizaDatos) });
        v.clienteModo = 'listo';
      } else {
        v.clienteModo = 'nuevo';
      }
      var catalogo = A.productos();
      (o.items || []).forEach(function (it) {
        var cat = it._cat || 'ADICIONAL';
        // Producto escrito a mano en la cotización (sin código): se busca por
        // nombre en el catálogo; si no está, va como producto manual que no
        // mueve inventario, con un código estable sacado del nombre.
        var sku = it.sku && String(it.sku) !== 'CUSTOM' ? String(it.sku) : ''; // 'CUSTOM' = producto manual de Cotizar
        var prod = sku ? catalogo.filter(function (p) { return p.sku === sku; })[0] : catalogo.filter(function (p) { return T.textoBusqueda(p.nombre) === T.textoBusqueda(it.name); })[0];
        if (!sku && prod) sku = prod.sku;
        var manual = !sku;
        if (manual) sku = 'MAN-' + codigoDe(it.name);
        v.items.push({ sku: sku, nombre: it.name, categoria: cat, cantidad: Number(it.qty) || 1, precioUnit: Math.round(Number(it.price) * 1000), iva: it.iva !== false, garantia: (prod || {}).garantia || '', noInventariable: manual || sku === '55002' || !!(prod || {}).noInventariable, compra: manual ? undefined : compraDe(it, sku), descripcion: manual ? undefined : it.descripcion || (prod || {}).descripcion || undefined });
      });
      if (o.referencia) v.orden.numero = String(o.referencia).slice(0, 40);
      v._chat = o.chat ? { id: String(o.chat), nombre: o.chatNombre || '' } : null; // venta que salió de un chat
      // El medio que el cliente nombró en el chat (si la empresa lo tiene)
      if (o.medio && T.mediosPago().indexOf(o.medio) >= 0) v.pagos[0].medio = o.medio;
      if (v.cliente && v.cliente.direccion) v.orden.entrega = dirCompleta(v.cliente);
      // Entrega acordada en el chat (recogida con hora y sede): manda sobre la dirección
      if (o.entrega) v.orden.entrega = String(o.entrega).slice(0, 120);
      guardarBorrador();
      var listoPintar = function () {
        if (!document.getElementById('venCuerpo')) { setTimeout(listoPintar, 60); return; }
        pintarTodo();
        if (v.clienteModo === 'nuevo') enfocar(!v.form.documento ? 'venCliDoc' : 'venCliNombre');
        else { var b = raiz.querySelector('[data-acc="registrar"]'); if (b) b.focus(); }
      };
      if (recienMontado) setTimeout(listoPintar, 60); else listoPintar();
      return true;
    });
  }

  // Aparta en la nube las unidades de la venta armada (la del chat de la
  // propuesta) con el mismo id con que se va a guardar: al registrar, el
  // servidor reconoce el apartado como suyo y no lo cuenta dos veces.
  //   → { ok, apartado?, sinNube?, faltan?, mensaje?, ventaId }
  function apartarActual(chatId) {
    if (!v || !v.items || !v.items.length) return Promise.resolve({ ok: false, mensaje: 'No hay una venta armada en Vender.' });
    if (chatId && (!v._chat || v._chat.id !== String(chatId))) return Promise.resolve({ ok: false, mensaje: 'La venta abierta en Vender es de otro cliente.' });
    if (!window.TiendaNube || !window.TiendaNube.apartar) return Promise.resolve({ ok: true, sinNube: true, ventaId: v.id });
    var id = v.id;
    return window.TiendaNube.apartar({ id: id, items: v.items }).then(function (r) { return Object.assign({ ventaId: id }, r); });
  }
  // ¿La venta del chat sigue armada en este equipo?
  function ventaDelChat(chatId) { return !!(v && v.items && v.items.length && v._chat && v._chat.id === String(chatId)); }

  // Código corto y estable a partir de un nombre (mismo nombre, mismo código).
  function codigoDe(nombre) {
    var h = 0, s = T.textoBusqueda(nombre);
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h.toString(36).toUpperCase().slice(0, 6);
  }

  function abrirFormularioCon(texto) {
    var t = T.limpiarEspacios(texto);
    var f = borradorNuevo().form;
    if (/^[\d.\s-]+$/.test(t)) f.documento = t.replace(/\D/g, ''); else f.nombre = t;
    if (!f.nombre) { var q = document.getElementById('cliente'); if (q && q.value.trim()) f.nombre = q.value.trim(); }
    v.form = f;
    v.clienteModo = 'nuevo';
    pintarCliente();
    enfocar(!f.documento ? 'venCliDoc' : 'venCliNombre');
  }

  // ── 2. Productos ───────────────────────────────────
  function pintarProductos() {
    var s = document.getElementById('venPasoProd');
    if (!s) return;
    // Los productos van primero: en mostrador se escanea o se busca y después se pide el cliente
    var bloqueado = false;
    s.removeAttribute('data-bloqueado');
    var cot = (typeof items !== 'undefined' && items.length) ? items.length : 0;
    s.innerHTML = '<header class="tv-paso-cab"><span class="tv-num">1</span><h3>Productos</h3>' +
      (cot && !bloqueado ? '<button type="button" class="tv-link" data-acc="traer-cotizacion">Traer la cotización (' + cot + ')</button>' : '') + '</header>' +
      (bloqueado ? '<p class="tv-bloqueo">Primero el nombre y el documento del cliente.</p>' :
        '<label class="tv-buscar"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' +
        '<input id="venBuscaProd" placeholder="Buscar en el inventario: nombre o código" autocomplete="off" aria-label="Buscar producto en el inventario"></label>' +
        '<ul class="tv-lista-prod" id="venProdRes"></ul>' +
        '<ul class="tv-carrito" id="venCarrito"></ul>');
    if (!bloqueado) { pintarResultados(); pintarCarrito(); }
  }

  var ultimaBusqueda = '';
  function buscarProductos(texto) {
    var fichas = T.textoBusqueda(texto).split(' ').filter(Boolean);
    var todos = A.productos();
    if (!fichas.length) return [];
    var out = [];
    for (var i = 0; i < todos.length && out.length < 40; i++) {
      var p = todos[i], ok = true;
      for (var j = 0; j < fichas.length; j++) if (p._busq.indexOf(fichas[j]) < 0) { ok = false; break; }
      if (ok) out.push(p);
    }
    var q = T.textoBusqueda(texto);
    out.sort(function (a, b) { return (b.sku.toLowerCase() === q) - (a.sku.toLowerCase() === q) || ((db.existencias(b.sku) > 0) - (db.existencias(a.sku) > 0)); });
    return out.slice(0, 8);
  }

  // Producto que viene de la lista del proveedor (no es propio) y no está en bodega
  function esExterno(p) { return !p.propio && !p.noInventariable && db.existencias(p.sku) <= 0; }
  function chipStock(p) {
    if (p.noInventariable) return '<span class="tv-chip">Servicio</span>';
    var n = db.existencias(p.sku);
    if (n > 0) return '<span class="tv-chip tv-chip-menta">' + n + ' en tienda</span>';
    if (n === 0 && !p.propio) return '<span class="tv-chip tv-chip-lista">Lista externa</span>';
    return '<span class="tv-chip ' + (n < 0 ? 'tv-chip-rosa' : 'tv-chip-durazno') + '">' + (n < 0 ? n + ' (revisar)' : 'Sin existencias') + '</span>';
  }

  var _precioEnEdicion = '';
  function pintarResultados() {
    var ul = document.getElementById('venProdRes');
    if (!ul) return;
    var lista = buscarProductos(ultimaBusqueda);
    if (!ultimaBusqueda) { ul.innerHTML = ''; return; }
    if (!lista.length) { ul.innerHTML = '<li class="tv-vacio">Nada con «' + esc(ultimaBusqueda) + '» en el inventario.</li>'; return; }
    ul.innerHTML = lista.map(function (p, i) {
      var ext = esExterno(p);
      var nota = p.ajustado ? '<small class="tv-prod-ajuste">Precio ajustado' + (p.listaCambio ? ' · la lista ahora dice ' + fmt(p.listaCambio) : '') + '</small>' : '';
      return '<li class="tv-prod-fila"><button type="button" class="tv-prod' + (i === 0 ? ' tv-prod-primero' : '') + '" data-acc="agregar" data-sku="' + esc(p.sku) + '">' +
        '<span class="tv-prod-nombre"><b>' + esc(p.nombre) + '</b><small>' + esc(p.sku) + ' · ' + esc(p.categoria) + '</small></span>' +
        chipStock(p) + '<span class="tv-prod-precio">' + fmt(p.precio) + nota + '</span><span class="tv-mas" aria-hidden="true">+</span></button>' +
        (ext ? '<button type="button" class="tv-prod-editar" data-acc="editar-precio" data-sku="' + esc(p.sku) + '" aria-label="Cambiar el precio de ' + esc(p.nombre) + '" title="Cambiar el precio antes de agregarlo"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M13.5 8.5l3 3" stroke="currentColor" stroke-width="1.8"/></svg></button>' : '') +
        (_precioEnEdicion === p.sku ? '<div class="tv-precio-form"><label for="venPrecioNuevo">Precio de venta</label><input id="venPrecioNuevo" inputmode="numeric" autocomplete="off" value="' + esc(Number(p.precio).toLocaleString('es-CO')) + '" aria-label="Nuevo precio de ' + esc(p.nombre) + '"><button type="button" class="tv-btn tv-btn-tinta" data-acc="guardar-precio" data-sku="' + esc(p.sku) + '">Guardar y agregar</button><button type="button" class="tv-link" data-acc="cancelar-precio">Cancelar</button><small>El precio queda guardado para este producto.</small></div>' : '') +
        '</li>';
    }).join('');
    if (_precioEnEdicion) { var inp = document.getElementById('venPrecioNuevo'); if (inp && document.activeElement !== inp) { inp.focus(); inp.select(); } }
  }

  // Guarda el precio ajustado de un producto de la lista del proveedor (queda como
  // producto de la tienda con su origen y el precio que traía la lista) y lo agrega.
  function guardarPrecioYAgregar(sku) {
    var p = A.productos().filter(function (x) { return x.sku === sku; })[0];
    var inp = document.getElementById('venPrecioNuevo');
    if (!p || !inp) return;
    var precio = Math.round(Number(String(inp.value).replace(/\D/g, '')));
    if (!(precio > 0)) { toast('Escribe el precio de venta', 'warn'); inp.focus(); return; }
    var precioLista = p.listaCambio || (p.ajustado ? undefined : p.precio);
    if (p.ajustado && p.listaCambio === undefined) precioLista = (db.productos()[sku] || {}).precioLista;
    db.guardarProducto({ sku: p.sku, nombre: p.nombre, precio: precio, iva: p.iva !== false, categoria: p.categoria, noInventariable: !!p.noInventariable, origen: 'lista', precioLista: precioLista }).then(function () {
      _precioEnEdicion = '';
      agregar(sku);
      pintarResultados();
      toast('Precio de ' + p.nombre + ' guardado: ' + fmt(precio), 'success');
    }, function (e) { toast(e.message || 'No se pudo guardar el precio', 'warn'); });
  }

  function agregar(sku, cantidad) {
    var p = A.productos().filter(function (x) { return x.sku === sku; })[0];
    if (!p) return;
    var ya = v.items.filter(function (x) { return x.sku === sku; })[0];
    if (ya) ya.cantidad += cantidad || 1;
    else v.items.push({ sku: p.sku, nombre: p.nombre, categoria: p.categoria, cantidad: cantidad || 1, precioUnit: p.precio, iva: p.iva, garantia: p.garantia, noInventariable: p.noInventariable, descripcion: p.descripcion || undefined });
    if (!p.noInventariable && db.existencias(p.sku) < (ya ? ya.cantidad : (cantidad || 1))) toast('Sin existencias suficientes de ' + p.nombre + ' en el inventario', 'warn');
    guardarBorrador();
    pintarCarrito(); pintarResumen();
  }

  function pintarCarrito() {
    var ul = document.getElementById('venCarrito');
    if (!ul) return;
    if (!v.items.length) { ul.innerHTML = '<li class="tv-carrito-vacio">Busca un producto y presiona Enter para añadirlo.</li>'; return; }
    ul.innerHTML = v.items.map(function (it, i) {
      var l = T.calcularLinea({ cantidad: it.cantidad, precioUnit: it.precioUnit, iva: it.iva });
      return '<li class="tv-linea" data-i="' + i + '">' +
        '<span class="tv-linea-nombre"><b>' + esc(it.nombre) + '</b><small>' + esc(it.sku) + (it.garantia ? ' · Garantía ' + esc(it.garantia) : '') + (it.iva || !T.tasaIva() ? '' : ' · Excl. IVA') + '</small></span>' +
        '<span class="tv-cant" role="group" aria-label="Cantidad"><button type="button" data-acc="menos" aria-label="Quitar uno">−</button><input data-campo="cantidad" inputmode="numeric" value="' + it.cantidad + '" aria-label="Cantidad de ' + esc(it.nombre) + '"><button type="button" data-acc="mas" aria-label="Agregar uno">+</button></span>' +
        '<label class="tv-precio"><span>c/u</span><input data-campo="precio" inputmode="numeric" value="' + it.precioUnit.toLocaleString('es-CO') + '" aria-label="Precio unitario de ' + esc(it.nombre) + '"></label>' +
        '<b class="tv-linea-total">' + fmt(l.total) + '</b>' +
        '<button type="button" class="tv-quitar" data-acc="quitar" aria-label="Quitar ' + esc(it.nombre) + '">×</button>' +
        // Serial opcional (garantías): sale en la remisión. Los servicios no llevan.
        (it.noInventariable ? '' : '<label class="tv-serial"><span>Serial</span><input data-campo="serial" maxlength="200" autocomplete="off" spellcheck="false" value="' + esc(it.serial || '') + '" placeholder="Opcional' + (it.cantidad > 1 ? ': separa varios con coma' : '') + '" aria-label="Serial de ' + esc(it.nombre) + '"></label>') +
      '</li>';
    }).join('');
  }

  function traerCotizacion() {
    if (typeof items === 'undefined' || !items.length) return;
    var n = 0;
    items.forEach(function (it) {
      var cat = it._cat || 'ADICIONAL';
      // 'CUSTOM' = línea manual de Cotizar: todas comparten ese código, así que
      // cada una toma uno sacado de su nombre (igual que al abrir una orden) y
      // no se juntan dos productos distintos en una línea.
      var manual = !it.sku || String(it.sku) === 'CUSTOM';
      var sku = manual ? 'MAN-' + codigoDe(it.name) : String(it.sku);
      var existe = v.items.filter(function (x) { return x.sku === sku; })[0];
      if (existe) { existe.cantidad += Number(it.qty) || 1; n++; return; }
      // Producto del inventario con ese código (servicio propio: no lleva existencias).
      var prodInv = manual ? null : A.productos().filter(function (p) { return p.sku === sku; })[0] || null;
      v.items.push({ sku: sku, nombre: it.name, categoria: cat, cantidad: Number(it.qty) || 1, precioUnit: Math.round(Number(it.price) * 1000), iva: it.iva !== false, garantia: manual ? '' : (prodInv || {}).garantia || '', noInventariable: manual || sku === '55002' || !!(prodInv || {}).noInventariable, compra: manual ? undefined : compraDe(it, sku), descripcion: manual ? undefined : it.descripcion || (prodInv || {}).descripcion || undefined });
      n++;
    });
    var num = document.getElementById('numCot');
    if (num && num.value && !v.orden.numero && typeof quoteDisplayNum === 'function') v.orden.numero = 'Cot. ' + quoteDisplayNum(num.value, (document.getElementById('asesor') || {}).value, window._slAsesorLetter);
    guardarBorrador();
    pintarCarrito(); pintarResumen();
    toast(n + (n === 1 ? ' producto traído' : ' productos traídos') + ' de la cotización', 'success');
  }

  // ── 3. Pago y documento ────────────────────────────
  function calculo() { return T.calcularVenta(v.items, { descuentoPct: v.descuentoPct }); }

  function pintarResumen() {
    var s = document.getElementById('venResumen');
    if (!s) return;
    var c = calculo();
    if (v.pagosAuto && v.pagos.length === 1) v.pagos[0].valor = v.tipo === 'recibo' ? c.total : v.pagos[0].valor;
    // Pagó todo con varios medios: los valores suman siempre el total (si cambia
    // el total, el último medio absorbe la diferencia).
    if (v.tipo === 'recibo' && v.pagos.length > 1 && c.total > 0) {
      var cuadrados = T.repartirPagos(v.pagos.map(function (p) { return p.valor; }), c.total, -1);
      v.pagos.forEach(function (p, j) { p.valor = cuadrados[j]; });
    }
    var medios = function (sel) { return T.mediosPago().map(function (m) { return '<option' + (m === sel ? ' selected' : '') + '>' + esc(m) + '</option>'; }).join(''); };
    var pagado = v.pagos.reduce(function (a, p) { return a + (Math.round(Number(p.valor)) || 0); }, 0);
    var dif = c.total - pagado;
    var unEfectivo = v.tipo === 'recibo' && v.pagos.length === 1 && v.pagos[0].medio === 'Efectivo' && c.total > 0;
    var recibido = Math.round(Number(String(v.recibido).replace(/\D/g, ''))) || 0;
    s.innerHTML =
      '<header class="tv-paso-cab"><span class="tv-num">3</span><h3>Pago</h3></header>' +
      // Un solo tipo de documento: Remisión (paga todo; no hay «queda debiendo»)
      '<p class="tv-doc-unico"><b>Remisión</b></p>' +
      '<div class="tv-f"><label for="venOrden">Orden de compra / referencia</label><input id="venOrden" data-campo="orden" autocomplete="off" value="' + esc(v.orden.numero) + '" placeholder="Opcional: N.º de orden del cliente o cotización"></div>' +
      (v.tipo === 'remision' ? '<div class="tv-f"><label for="venEntrega">Dirección de entrega</label><input id="venEntrega" data-campo="entrega" autocomplete="off" value="' + esc(v.orden.entrega) + '" placeholder="Dónde se entrega la mercancía"></div>' : '') +
      // Empresa no responsable de IVA: ni interruptor ni base/IVA.
      (T.tasaIva() ? '<button type="button" class="tv-interruptor" data-acc="mostrar-iva" role="switch" aria-checked="' + !!v.mostrarIva + '"><span>Mostrar IVA en el documento</span><i aria-hidden="true"></i></button>' : '') +
      '<dl class="tv-totales">' +
        (v.mostrarIva && T.tasaIva() ? '<div><dt>Base</dt><dd>' + fmt(c.base) + '</dd></div><div><dt>IVA</dt><dd>' + fmt(c.iva) + '</dd></div>' : '') +
        '<div class="tv-desc"><dt><label for="venDesc">Descuento</label></dt><dd><input id="venDesc" data-campo="descuento" inputmode="decimal" value="' + (v.descuentoPct || '') + '" placeholder="0" aria-label="Descuento en porcentaje"><span>%</span>' + (c.descuento ? '<em>−' + fmt(c.descuento) + '</em>' : '') + '</dd></div>' +
        '<div class="tv-total"><dt>Total</dt><dd>' + fmt(c.total) + '</dd></div>' +
      '</dl>' +
      '<div class="tv-pagos"><p class="tv-mini">' + (v.tipo === 'recibo' ? 'Cómo paga' : 'Abono (opcional)') + '</p>' +
        // Un solo pago: los medios de la empresa como botones (un toque); varios: lista con valores
        (v.pagos.length === 1 ? '<div class="tv-medios" role="radiogroup" aria-label="Medio de pago">' + T.mediosPago().map(function (m) {
          return '<button type="button" class="tv-medio" data-acc="medio" data-medio="' + esc(m) + '" aria-pressed="' + (v.pagos[0].medio === m) + '">' + esc(m) + '</button>';
        }).join('') + '</div>' : '') +
        v.pagos.map(function (p, i) {
          return '<div class="tv-pago" data-i="' + i + '"><select data-campo="medio" aria-label="Medio de pago">' + medios(p.medio) + '</select>' +
            '<input data-campo="valor" inputmode="numeric" value="' + (p.valor ? Math.round(p.valor).toLocaleString('es-CO') : '') + '" placeholder="$ 0" aria-label="Valor">' +
            (v.pagos.length > 1 ? '<button type="button" class="tv-quitar" data-acc="quitar-pago" aria-label="Quitar este pago">×</button>' : '') +
            compHtml(p) + '</div>';
        }).join('') +
        '<button type="button" class="tv-link" data-acc="otro-pago">' + (v.pagos.length === 1 ? 'Dividir el pago en varios medios' : '+ Otro medio de pago') + '</button>' +
        (v.tipo === 'recibo' && dif !== 0 && c.total > 0 ? '<p class="tv-dif">' + (dif > 0 ? 'Falta registrar ' + fmt(dif) : 'Sobran ' + fmt(-dif)) + '</p>' : '') +
        (v.tipo === 'remision' && c.total > 0 ? '<p class="tv-dif tv-dif-suave">Saldo pendiente: ' + fmt(Math.max(0, c.total - pagado)) + '</p>' : '') +
        (unEfectivo ? '<div class="tv-cambio"><label for="venRecibido">Con cuánto paga</label><input id="venRecibido" data-campo="recibido" inputmode="numeric" value="' + (recibido ? recibido.toLocaleString('es-CO') : '') + '" placeholder="$ 0">' + (recibido >= c.total ? '<b>Cambio ' + fmt(recibido - c.total) + '</b>' : '') + '</div>' : '') +
      '</div>' +
      '<div class="tv-f"><label for="venNotas">Notas</label><input id="venNotas" data-campo="notas" autocomplete="off" value="' + esc(v.notas) + '" placeholder="Opcional: aparece en el documento"></div>' +
      '<p class="tv-error" id="venError" role="alert"></p>' +
      '<button type="button" class="tv-btn tv-btn-tinta tv-registrar" data-acc="registrar"' + (guardando ? ' disabled' : '') + '>' +
        (guardando ? 'Guardando…' : 'Registrar ' + (v.tipo === 'recibo' ? 'venta' : 'remisión') + (pagoVerificado() ? ' · pago verificado' : '') + '<kbd>Ctrl Enter</kbd>') + '</button>' +
      '<button type="button" class="tv-link tv-descartar" data-acc="descartar">Descartar esta venta</button>';
  }

  // ── Comprobante de pago ────────────────────────────
  // Pantallazo del pago (transferencia, Nequi, QR...) unido a la venta. Se
  // sube al registrarla (infrastructure/comprobantes.js) y el jefe lo revisa
  // en Pagos (ui/pagos.js). Efectivo no lleva comprobante.
  var _compIdx = -1;
  function pideComprobante(p) { return !!p && !/^efectivo$/i.test(String(p.medio || '')); }
  // El hueco tiene forma de pantallazo de celular: se entiende sin leer qué
  // va ahí. Al pegar, la imagen cae y encaja (una vez); cuando la IA confirma
  // el valor, el sello verde es la recompensa de haberlo hecho.
  function compEstado(p) {
    var c = p && p._comp, l = c && c.lectura, val = Math.round(Number(p && p.valor)) || 0;
    if (!c) return 'falta';
    if (c.leyendo) return 'leyendo';
    if (l && l.monto) return Math.abs(l.monto - val) <= 1 ? 'ok' : 'ojo';
    return 'adjunto';
  }
  function compHtml(p) {
    if (!window.Comprobantes || !pideComprobante(p)) return '';
    var mini = p._comp && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p._comp.miniatura) ? p._comp.miniatura : '';
    if (!mini) {
      return '<button type="button" class="tv-comp tv-comp-hueco" data-acc="comprobante">' +
        '<span class="tv-comp-cel" aria-hidden="true"><i></i></span>' +
        '<span class="tv-comp-txt"><b>Pega el pantallazo del pago</b><small>Ctrl V, arrástralo aquí o toca para elegirlo. Queda guardado en esta venta.</small></span></button>';
    }
    var est = compEstado(p), l = p._comp.lectura;
    var sello = est === 'ok' ? '<span class="tv-comp-sello' + (p._comp.selloNuevo ? ' tv-comp-sello-nuevo' : '') + '">' + svgCheck() + 'Valor verificado</span><b class="tv-comp-monto">' + fmt(l.monto) + '</b>'
      : est === 'ojo' ? '<span class="tv-comp-ojo-chip">El comprobante dice ' + fmt(l.monto) + '</span><button type="button" class="tv-link" data-acc="usar-monto-comp">Usar ' + fmt(l.monto) + '</button>'
      : est === 'leyendo' ? '<span class="tv-comp-leyendo">Leyendo el valor…</span>'
      : '<span class="tv-comp-adjunto">Comprobante adjunto</span>';
    return '<div class="tv-comp tv-comp-listo tv-comp-' + est + '">' +
      '<button type="button" class="tv-comp-foto' + (p._comp.nuevo ? ' tv-comp-cae' : '') + '" data-acc="comprobante" aria-label="Cambiar el pantallazo"><img src="' + mini + '" alt=""></button>' +
      '<span class="tv-comp-txt">' + sello + '<small>Queda guardado en esta venta</small></span>' +
      '<button type="button" class="tv-link tv-comp-quitar" data-acc="quitar-comp">Quitar</button></div>';
  }
  // Todos los pagos que piden comprobante lo tienen y la IA confirmó el valor.
  function pagoVerificado() {
    var con = v.pagos.filter(function (p) { return pideComprobante(p) && (Math.round(Number(p.valor)) || 0) > 0; });
    return !!window.Comprobantes && con.length > 0 && con.every(function (p) { return compEstado(p) === 'ok'; });
  }
  function svgCheck() { return '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'; }
  function adjuntarComprobante(i, blob) {
    if (!window.Comprobantes || !v.pagos[i]) return;
    Comprobantes.comprimir(blob).then(function (r) {
      var pago = v.pagos[i];
      if (!pago) return;
      r.leyendo = !!Comprobantes.leer;
      r.nuevo = true;
      pago._comp = r;
      pintarResumen();
      if (window.tacto) tacto.sentir('encaje');
      setTimeout(function () { r.nuevo = false; }, 700);
      // La IA lee valor y referencia mientras tanto (si hay IA en el plan).
      Comprobantes.leer(r.imagen).then(function (l) {
        if (pago._comp !== r) return;
        r.leyendo = false;
        r.lectura = l;
        if (compEstado(pago) === 'ok') {
          r.selloNuevo = true;
          if (window.tacto) tacto.sentir('exito');
          setTimeout(function () { r.selloNuevo = false; }, 900);
        }
        refrescarResumenSinFoco(document.activeElement);
      });
    }, function (e) { toast(e.message || 'No se pudo leer la imagen', 'warn'); });
  }
  function archivoComprobante() {
    var inp = document.getElementById('venCompArchivo');
    if (!inp) {
      inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*'; inp.hidden = true; inp.id = 'venCompArchivo';
      inp.addEventListener('change', function () { if (inp.files && inp.files[0]) adjuntarComprobante(_compIdx, inp.files[0]); inp.value = ''; });
      raiz.appendChild(inp);
    }
    inp.click();
  }
  // Pegar una imagen en Vender: va al primer pago que la pide y no la tiene.
  function alPegar(e) {
    if (!window.Comprobantes || vista !== 'nueva') return;
    var items = (e.clipboardData && e.clipboardData.items) || [];
    var f = null;
    for (var k = 0; k < items.length; k++) if (items[k].kind === 'file' && /^image\//.test(items[k].type)) { f = items[k].getAsFile(); break; }
    if (!f) {
      // Texto con los datos del cliente: se lee aunque se pegue en un solo campo.
      var txt = e.clipboardData && e.clipboardData.getData('text/plain');
      if (txt && window.ExtraerDatos && v.clienteModo !== 'listo' && e.target && e.target.id !== 'venPegarTxt' && ExtraerDatos.pareceDatos(txt)) {
        e.preventDefault();
        aplicarDatos(txt);
      }
      return;
    }
    e.preventDefault();
    var i = -1;
    v.pagos.forEach(function (p, j) { if (i < 0 && pideComprobante(p) && !p._comp) i = j; });
    if (i < 0) v.pagos.forEach(function (p, j) { if (pideComprobante(p)) i = j; });
    if (i < 0) { toast('Elige primero el medio de pago (transferencia, Nequi...) y pega de nuevo', 'warn'); return; }
    adjuntarComprobante(i, f);
  }
  function subirComprobantes(venta, pagos) {
    var con = pagos.filter(function (p) { return p._comp && Number(p.valor) > 0; });
    if (!con.length || !window.Comprobantes) return null;
    return Promise.all(con.map(function (p) {
      return Comprobantes.subir({ ventaId: venta.id, ventaNumero: venta.numero, cliente: (venta.cliente || {}).nombre || '', medio: p.medio, valor: p.valor, imagen: p._comp.imagen, miniatura: p._comp.miniatura, lectura: p._comp.lectura || null });
    })).then(function () {
      toast(con.length === 1 ? 'Comprobante guardado para revisión' : con.length + ' comprobantes guardados para revisión');
    }, function (e) { toast(e.message || 'No se pudo guardar el comprobante', 'warn'); });
  }

  // La venta que sale de una cotización ("Cot. A-1105") la deja como vendida:
  // el panel del dueño y el del asesor la cuentan sin que nadie lo haga a
  // mano, y Seguimiento deja de pedir que se retome.
  // Solo si la venta lleva al menos la mitad de los productos de la cotización:
  // vender un mouse con la referencia de una cotización de un portátil no la
  // da por vendida (el panel sumaba los millones del portátil).
  function marcarCotizacionVendida(ref, venta) {
    var m = /^Cot\.\s*(.+)$/.exec(String(ref || '').trim());
    if (!m || typeof getHist !== 'function') return;
    var enVenta = {};
    ((venta && venta.items) || []).forEach(function (it) { enVenta[String(it.sku)] = true; });
    var h = getHist();
    for (var i = 0; i < h.length; i++) {
      var x = h[i];
      var num = typeof quoteDisplayNum === 'function' ? quoteDisplayNum(x.num, x.asesor, x.letra) : x.num;
      if (String(num) !== m[1].trim()) continue;
      if (x.estado === 'vendida') return;
      var skus = (x.items || []).map(function (it) { return String(it.sku); });
      var cubiertos = skus.filter(function (s) { return enVenta[s]; }).length;
      if (venta && skus.length && cubiertos * 2 < skus.length) return;
      x.estado = 'vendida';
      x.estadoUpdatedAt = Date.now();
      try { _ls.setJSON(histKey(), h); } catch (e) { return; }
      if (x.id && window._slQuotesSync) _slQuotesSync.pushCrm(x.id, { estado: 'vendida' });
      if (typeof updateFollowBadge === 'function') updateFollowBadge();
      return;
    }
  }

  function registrar() {
    if (guardando) return;
    var err = document.getElementById('venError');
    if (v.clienteModo !== 'listo' || !v.cliente) { if (err) err.textContent = 'Falta el cliente: nombre y documento (paso 2).'; enfocar(v.clienteModo === 'nuevo' ? 'venCliDoc' : 'venBuscaCli'); if (window.TactoApp) TactoApp.fallo(err); return; }
    var borrador = {
      id: v.id, tipo: v.tipo, cliente: v.cliente,
      // Specs del equipo guardadas en la línea (si el nombre no las trae), para que la
      // remisión no cambie cuando llegue otra lista de precios.
      items: v.items.map(function (it) {
        var d = typeof desgloseParaVenta === 'function' && A.listasCatalogo ? desgloseParaVenta(it, A.listasCatalogo()) : undefined;
        return d ? Object.assign({}, it, { desglose: d }) : it;
      }),
      pagos: v.pagos, descuentoPct: v.descuentoPct,
      orden: { numero: T.limpiarEspacios(v.orden.numero), entrega: T.limpiarEspacios(v.orden.entrega) },
      notas: v.notas, mostrarIva: !!v.mostrarIva, guardarCliente: true
    };
    var previa = T.validarVenta(borrador, { stock: db.stock(), permitirSinExistencias: db.config().permitirSinExistencias, noInventariables: v.items.reduce(function (o, i) { if (i.noInventariable) o[i.sku] = true; return o; }, {}) });
    if (!previa.ok) { if (err) err.textContent = previa.errores[0]; if (window.TactoApp) TactoApp.fallo(err); return; }
    guardando = true; pintarResumen();
    var pagosConComp = v.pagos.slice();
    var chat = v._chat || null;
    // Con internet, el servidor aparta las unidades primero: si otra caja
    // vendió la última, la venta no se guarda (api/existencias.js).
    var apartar = window.TiendaNube && window.TiendaNube.apartar ? window.TiendaNube.apartar(borrador) : Promise.resolve({ ok: true, sinNube: true });
    apartar.then(function (ap) {
      if (!ap.ok) {
        guardando = false;
        pintarResumen();
        var el = document.getElementById('venError');
        if (el) el.textContent = ap.mensaje || 'Otra caja acaba de vender esas unidades.';
        if (window.TactoApp) TactoApp.fallo(el);
        return;
      }
      if (ap.apartado) borrador.apartado = true;
      guardarVenta(borrador, pagosConComp, chat);
    });
  }

  function guardarVenta(borrador, pagosConComp, chat) {
    db.registrarVenta(borrador, { usuario: A.usuario() }).then(function (r) {
      guardando = false;
      var venta = r.venta;
      var subida = subirComprobantes(venta, pagosConComp);
      // Mientras sube, el detalle muestra "Guardando el comprobante" y no
      // pide pegarlo otra vez.
      if (subida && window.PagosVenta) PagosVenta.subiendo(venta.id, subida);
      // Para la ficha del cliente (ui/ficha-cliente.js): la venta avanza su paso.
      // chat: la venta salió de un chat (ui/propuesta.js marca la propuesta como vendida)
      document.dispatchEvent(new CustomEvent('sl:venta', { detail: { venta: venta, comprobantes: pagosConComp.filter(function (p) { return p._comp; }).length, chat: chat } }));
      marcarCotizacionVendida(venta.orden && venta.orden.numero, venta);
      v = borradorNuevo();
      try { sessionStorage.removeItem(CLAVE_BORRADOR); } catch (_) {}
      pintarVista();
      mostrarDocumento(venta, true, chat);
      if (window.tacto) tacto.sentir('exito');
      if (r.avisos && r.avisos.length) toast('Vendido sin existencias registradas: revisa el inventario', 'warn');
      // Si el cliente llegó con datos corregidos, sus remisiones anteriores también
      if (venta.cliente && venta.cliente.documento && db.actualizarClienteEnVentas) {
        db.actualizarClienteEnVentas(venta.cliente, { usuario: A.usuario(), correo: A.correo() }).then(function (n) {
          if (n) toast(n === 1 ? 'También se corrigió 1 remisión anterior de este cliente.' : 'También se corrigieron ' + n + ' remisiones anteriores de este cliente.');
        }, function () {});
      }
    }, function (e) {
      guardando = false;
      pintarResumen();
      // No se guardó: lo apartado vuelve a estar disponible para las demás cajas
      if (borrador.apartado && window.TiendaNube) window.TiendaNube.liberar(borrador);
      var el = document.getElementById('venError');
      if (el) el.textContent = (e.errores && e.errores[0]) || e.message || 'No se pudo guardar la venta.';
    });
  }

  // ── Documento ──────────────────────────────────────
  var ICONO_IMAGEN = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="10" r="1.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4.5 17l4.5-4.5 3.5 3.5 2.5-2.5 4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function puedeCorregir() { return !!(window.VenderEditar && window.VenderEditar.puede()); }

  // Copia la remisión como imagen de alta resolución (3 veces el tamaño en pantalla)
  // al portapapeles. Si el navegador no deja copiar imágenes, la descarga.
  function copiarImagen(btn) {
    var doc = document.querySelector('#venModal .tv-modal-doc > *');
    var m = document.getElementById('venModal');
    if (!doc || !m._venta) return;
    var rotulo = btn && btn.querySelector('span');
    var poner = function (t) { if (rotulo) rotulo.textContent = t; };
    if (btn) btn.disabled = true;
    poner('Preparando…');
    var asegurar = typeof html2canvas === 'function' ? Promise.resolve() : (window.CargaDiferida ? window.CargaDiferida.modulo('html2canvas') : Promise.reject(new Error('Falta html2canvas')));
    var hacer = asegurar.then(function () { return html2canvas(doc, { scale: 3, backgroundColor: '#ffffff', logging: false }); })
      .then(function (cv) { return new Promise(function (ok, no) { cv.toBlob(function (b) { b ? ok(b) : no(new Error('No se pudo generar la imagen')); }, 'image/png'); }); });
    var terminar = function (t) { poner(t); setTimeout(function () { if (btn) btn.disabled = false; poner('Copiar imagen'); }, 2200); };
    var descargar = function (b) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = String(m._venta.numero || 'remision').replace(/[\\/:*?"<>|]+/g, '-') + '.png';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    };
    if (navigator.clipboard && navigator.clipboard.write && window.ClipboardItem) {
      // La imagen se pasa como promesa: el navegador conserva el permiso del clic mientras se dibuja
      navigator.clipboard.write([new ClipboardItem({ 'image/png': hacer })]).then(function () { toast('Imagen copiada: pégala donde quieras.'); terminar('Imagen copiada'); }, function () {
        hacer.then(function (b) { descargar(b); toast('Tu navegador no deja copiar: se descargó la imagen.', 'info'); terminar('Imagen descargada'); }, function (e) { toast(e.message || 'No se pudo crear la imagen', 'warn'); terminar('Copiar imagen'); });
      });
    } else {
      hacer.then(function (b) { descargar(b); toast('Tu navegador no deja copiar: se descargó la imagen.', 'info'); terminar('Imagen descargada'); }, function (e) { toast(e.message || 'No se pudo crear la imagen', 'warn'); terminar('Copiar imagen'); });
    }
  }

  function corregirVenta(id) {
    if (!puedeCorregir()) { toast('Solo el administrador puede corregir ventas.', 'warn'); return; }
    db.venta(id).then(function (x) {
      if (!x) return;
      window.VenderEditar.abrir(x, function (actualizada) { mostrarDocumento(actualizada || x, false); });
    });
  }

  // Trae el historial de cambios de la venta y luego dibuja el documento con él
  function mostrarDocumento(venta, recien, chat) {
    db.historialDe(venta.id).then(function (h) { return h; }, function () { return []; }).then(function (h) {
      venta._historial = h;
      mostrarDocumentoYa(venta, recien, chat);
    });
  }
  function mostrarDocumentoYa(venta, recien, chat) {
    var m = document.getElementById('venModal');
    var tel = String((venta.cliente || {}).telefono || '').replace(/\D/g, '');
    m.innerHTML = '<div class="tv-modal-caja" role="dialog" aria-modal="true" aria-label="' + esc((T.TIPOS_VENTA[venta.tipo] || {}).documento || 'Remisión') + ' ' + esc(venta.numero) + '">' +
      '<header class="tv-modal-cab">' + (recien ? '<span class="tv-ok"><svg class="tacto-marca" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path pathLength="1" d="M3.5 8.5l3 3 6-7" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>Venta guardada</span>' : '<b>' + esc(venta.numero) + '</b>') +
        '<button type="button" class="tv-x" data-acc="cerrar-modal" aria-label="Cerrar">×</button></header>' +
      // Pagos e historial son internos: van después del documento (lo que se
      // copia como imagen es solo el primer hijo, la remisión).
      '<div class="tv-modal-doc">' + A.documentoHTML(venta) + (window.PagosVenta ? PagosVenta.html(venta) : '') + A.historialHTML(venta) + '</div>' +
      '<footer class="tv-modal-pie">' +
        (recien && window.EquiposCliente ? EquiposCliente.propuestaHtml(venta) : '') +
        '<button type="button" class="tv-btn tv-btn-suave" data-acc="copiar-imagen">' + ICONO_IMAGEN + '<span>Copiar imagen</span></button>' +
        '<button type="button" class="tv-btn tv-btn-suave" data-acc="imprimir" data-id="' + esc(venta.id) + '">Imprimir o PDF</button>' +
        // Venta que salió de un chat: el recibo va a ese mismo chat y se vuelve a la conversación
        (chat ? '<button type="button" class="tv-btn tv-btn-menta" data-acc="doc-chat">Enviar al chat' + (chat.nombre ? ' de ' + esc(String(chat.nombre).split(' ')[0]) : '') + '</button>'
          : '<button type="button" class="tv-btn tv-btn-menta" data-acc="doc-whatsapp"><span>' + (tel ? 'Enviar por WhatsApp' : 'Compartir por WhatsApp') + '</span></button>') +
        (chat && recien ? '<button type="button" class="tv-btn tv-btn-suave" data-acc="volver-chat">Volver al chat</button>' : '') +
        (venta.estado === 'confirmada' && venta.cliente && venta.cliente.documento && puedeEditarDatosCliente() ? '<button type="button" class="tv-btn tv-btn-suave" data-acc="editar-cliente-doc" data-tipo="' + esc(venta.cliente.tipoDoc || 'CC') + '" data-doc="' + esc(venta.cliente.documento) + '" data-venta="' + esc(venta.id) + '">Corregir datos del cliente</button>' : '') +
        (venta.estado === 'confirmada' && !recien && puedeCorregir() ? '<button type="button" class="tv-btn tv-btn-suave" data-acc="corregir" data-id="' + esc(venta.id) + '">Corregir venta</button>' : '') +
        (venta.estado !== 'anulada' && !recien ? '<button type="button" class="tv-btn tv-btn-rosa" data-acc="anular" data-id="' + esc(venta.id) + '">Anular</button>' : '') +
        (recien ? '<button type="button" class="tv-btn tv-btn-suave" data-acc="ver-historial">Ver en el historial</button>' : '') +
        (recien ? '<button type="button" class="tv-btn tv-btn-tinta" data-acc="cerrar-modal">Nueva venta</button>' : '') +
      '</footer>' +
      '<div class="tv-anular" id="venAnular" hidden><label for="venMotivo">Motivo de la anulación</label><input id="venMotivo" placeholder="Ej: el cliente cambió de producto"><button type="button" class="tv-btn tv-btn-rosa" data-acc="confirmar-anular" data-id="' + esc(venta.id) + '">Anular venta</button><small>No se borra para conservar el consecutivo: queda marcada como anulada y el inventario se devuelve.</small></div>' +
    '</div>';
    m.hidden = false;
    m._venta = venta;
    if (window.PagosVenta) PagosVenta.cargar(venta);
    m._chat = chat || null;
    var b = m.querySelector('[data-acc="cerrar-modal"].tv-btn') || m.querySelector('.tv-x');
    if (b) b.focus();
  }
  function volverAlChat(chat) {
    cerrarModal();
    if (!chat || !window.WaInbox) return;
    switchTab('wa');
    setTimeout(function () { WaInbox.abrir(chat.id); }, 120);
  }
  // Imagen del recibo → portapapeles → WhatsApp del mismo cliente; queda en su hilo.
  function enviarAlChat(venta, chat) {
    // html2canvas es diferido (infrastructure/carga-diferida.js): casi siempre
    // ya llegó en segundo plano; si no, se baja antes de dibujar el recibo.
    if (typeof html2canvas !== 'function' && window.CargaDiferida && document.querySelector('#venModal .tv-modal-doc > *') && chat) {
      window.CargaDiferida.modulo('html2canvas').then(function () { enviarAlChatYa(venta, chat); }, function () { enviarAlChatYa(venta, chat); });
      return;
    }
    enviarAlChatYa(venta, chat);
  }
  function enviarAlChatYa(venta, chat) {
    var doc = document.querySelector('#venModal .tv-modal-doc > *');
    if (!doc || !chat || typeof html2canvas !== 'function') { window.open(A.enlaceWhatsApp(venta), '_blank', 'noopener'); return; }
    html2canvas(doc, { scale: 2, backgroundColor: '#ffffff', logging: false }).then(function (cv) {
      // Fase 2: con la API de WhatsApp activa, el recibo sale directo como imagen
      if (window.WaApi && WaApi.activa()) {
        var pie = 'Remisión de tu compra ' + venta.numero;
        return WaApi.enviarImagen(chat.id, cv, pie).then(function () {
          var mini = document.createElement('canvas'); var k = 220 / cv.width; mini.width = 220; mini.height = Math.round(cv.height * k);
          mini.getContext('2d').drawImage(cv, 0, 0, mini.width, mini.height);
          if (window.FichaCliente && FichaCliente.registrarEnviado) FichaCliente.registrarEnviado(chat.id, pie, mini.toDataURL('image/jpeg', 0.6));
          volverAlChat(chat);
          return null;
        });
      }
      return new Promise(function (ok) { cv.toBlob(function (b) { ok({ cv: cv, b: b }); }, 'image/png'); });
    }).then(function (r) {
      if (!r) return; // ya salió por la API
      var copiar = r.b && navigator.clipboard && window.ClipboardItem ? navigator.clipboard.write([new ClipboardItem({ 'image/png': r.b })]).then(function () { return true; }, function () { return false; }) : Promise.resolve(false);
      return copiar.then(function (ok) {
        var texto = 'Hola' + (chat.nombre ? ' ' + String(chat.nombre).split(' ')[0] : '') + ', te envío la remisión de tu compra ' + venta.numero + '.';
        window.open('https://wa.me/' + encodeURIComponent(chat.id) + '?text=' + encodeURIComponent(texto), '_blank', 'noopener');
        var mini = document.createElement('canvas'); var k = 220 / r.cv.width; mini.width = 220; mini.height = Math.round(r.cv.height * k);
        mini.getContext('2d').drawImage(r.cv, 0, 0, mini.width, mini.height);
        if (window.FichaCliente && FichaCliente.registrarEnviado) FichaCliente.registrarEnviado(chat.id, texto, mini.toDataURL('image/jpeg', 0.6));
        toast(ok ? 'Remisión copiada: pégala en su chat de WhatsApp con Ctrl+V.' : 'Abre su chat y adjunta la remisión.');
        volverAlChat(chat);
      });
    }, function () { window.open(A.enlaceWhatsApp(venta), '_blank', 'noopener'); });
  }

  // Enviar o compartir la remisión por WhatsApp con la imagen del documento:
  //   1. Con la API de WhatsApp activa y teléfono del cliente: sale directo como imagen.
  //   2. En celular/tableta con hoja nativa de compartir archivos: abre WhatsApp con el PNG adjunto.
  //   3. En computador: copia la imagen al portapapeles (o la descarga con el número de la remisión)
  //      y abre WhatsApp con el resumen para pegar con Ctrl+V.
  function enviarPorWhatsApp(venta, btn) {
    if (!venta) return;
    var doc = document.querySelector('#venModal .tv-modal-doc > *');
    if (!doc) { window.open(A.enlaceWhatsApp(venta), '_blank', 'noopener'); return; }
    var tel = String((venta.cliente || {}).telefono || '').replace(/\D/g, '');
    var destino = tel.length === 10 ? '57' + tel : tel;
    var nombreArchivo = String(venta.numero || 'remision').replace(/[\\/:*?"<>|]+/g, '-') + '.png';
    var rotulo = btn && btn.querySelector('span');
    var textoBase = rotulo ? rotulo.textContent : (tel ? 'Enviar por WhatsApp' : 'Compartir por WhatsApp');
    var poner = function (t) { if (rotulo) rotulo.textContent = t; };
    var restaurar = function () { if (btn) btn.disabled = false; poner(textoBase); };
    var descargar = function (b) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = nombreArchivo;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    };
    if (btn) btn.disabled = true;
    poner('Preparando…');

    var asegurar = typeof html2canvas === 'function'
      ? Promise.resolve()
      : (window.CargaDiferida ? window.CargaDiferida.modulo('html2canvas') : Promise.reject(new Error('Falta html2canvas')));

    // 1. Envío directo con la API de WhatsApp
    if (destino && window.WaApi && WaApi.activa()) {
      asegurar.then(function () { return html2canvas(doc, { scale: 2, backgroundColor: '#ffffff', logging: false }); })
        .then(function (cv) { return WaApi.enviarImagen(destino, cv, A.textoWhatsApp(venta)); })
        .then(function () { poner('Enviado'); setTimeout(restaurar, 2200); }, function () {
          restaurar();
          window.open(A.enlaceWhatsApp(venta), '_blank', 'noopener');
        });
      return;
    }

    // 2. Celular o tableta: hoja nativa de compartir con el archivo PNG adjunto
    var ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
    var esMovil = /Android|iPhone|iPad|iPod/i.test(ua) || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1 && /Mac/.test(ua));
    if (esMovil && typeof navigator !== 'undefined' && navigator.share && typeof File === 'function') {
      asegurar.then(function () { return html2canvas(doc, { scale: 2, backgroundColor: '#ffffff', logging: false }); })
        .then(function (cv) {
          return new Promise(function (ok, no) {
            cv.toBlob(function (b) { b ? ok({ cv: cv, b: b }) : no(new Error('No se pudo preparar la imagen')); }, 'image/png');
          });
        })
        .then(function (r) {
          var archivo = new File([r.b], nombreArchivo, { type: 'image/png' });
          if (navigator.canShare && navigator.canShare({ files: [archivo] })) {
            return navigator.share({ files: [archivo], title: venta.numero || 'Remisión', text: A.textoWhatsApp(venta) })
              .then(restaurar, function (err) {
                restaurar();
                if (err && err.name === 'AbortError') return;
                if (typeof window._showQuoteImage === 'function') window._showQuoteImage(r.cv.toDataURL('image/png'), r.b, nombreArchivo);
                else window.open(A.enlaceWhatsApp(venta), '_blank', 'noopener');
              });
          }
          restaurar();
          if (typeof window._showQuoteImage === 'function') window._showQuoteImage(r.cv.toDataURL('image/png'), r.b, nombreArchivo);
          else window.open(A.enlaceWhatsApp(venta), '_blank', 'noopener');
        }, function () {
          restaurar();
          window.open(A.enlaceWhatsApp(venta), '_blank', 'noopener');
        });
      return;
    }

    // 3. Computador: copiar PNG al portapapeles en el gesto del clic y luego abrir WhatsApp
    var hacerBlob = asegurar
      .then(function () { return html2canvas(doc, { scale: 2, backgroundColor: '#ffffff', logging: false }); })
      .then(function (cv) {
        return new Promise(function (ok, no) {
          cv.toBlob(function (b) { b ? ok(b) : no(new Error('No se pudo generar la imagen')); }, 'image/png');
        });
      });

    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.write && window.ClipboardItem) {
      navigator.clipboard.write([new ClipboardItem({ 'image/png': hacerBlob })]).then(function () {
        restaurar();
        window.open(A.enlaceWhatsApp(venta), '_blank', 'noopener');
        toast('Imagen de la remisión copiada: pégala en WhatsApp con Ctrl+V y envía.', 'success', 6000);
      }, function () {
        hacerBlob.then(function (b) {
          restaurar();
          descargar(b);
          window.open(A.enlaceWhatsApp(venta), '_blank', 'noopener');
          toast('Se descargó ' + nombreArchivo + ': adjúntala en el chat de WhatsApp.', 'info', 6000);
        }, function () {
          restaurar();
          window.open(A.enlaceWhatsApp(venta), '_blank', 'noopener');
        });
      });
    } else {
      hacerBlob.then(function (b) {
        restaurar();
        descargar(b);
        window.open(A.enlaceWhatsApp(venta), '_blank', 'noopener');
        toast('Se descargó ' + nombreArchivo + ': adjúntala en el chat de WhatsApp.', 'info', 6000);
      }, function () {
        restaurar();
        window.open(A.enlaceWhatsApp(venta), '_blank', 'noopener');
      });
    }
  }

  function cerrarModal() {
    var m = document.getElementById('venModal');
    if (m) { m.hidden = true; m.innerHTML = ''; }
    _editandoCli = null;
    _guardandoCli = false;
    var volver = _focoAntesModal;
    _focoAntesModal = null;
    if (volver && volver.focus && document.contains(volver)) {
      try { volver.focus(); return; } catch (_) {}
    }
    if (vista === 'nueva') enfocarInicio();
  }

  // ── Ventas registradas ─────────────────────────────
  var filtroVentas = { texto: '', rango: 'hoy' };
  function pintarVentas() {
    var c = document.getElementById('venCuerpo');
    if (!c) return;
    c.innerHTML = '<div class="tv-ventas"><div class="tv-filtros">' +
      '<label class="tv-buscar"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><input id="venFiltroVentas" type="search" value="' + esc(filtroVentas.texto) + '" placeholder="Cliente, documento, número o serial" autocomplete="off" aria-label="Buscar ventas por cliente, documento, número o serial"></label>' +
      '<div class="tv-seg">' + [['hoy', 'Hoy'], ['7', '7 días'], ['todo', 'Todas']].map(function (o) { return '<button type="button" data-acc="rango" data-rango="' + o[0] + '" aria-pressed="' + (filtroVentas.rango === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</div>' +
      (typeof window.openHist === 'function' && !document.body.classList.contains('lite-user') ? '<button type="button" class="tv-btn tv-btn-suave tv-ver-cot" data-acc="ver-cotizaciones">Ver cotizaciones</button>' : '') +
      '</div><div id="venVentasRes" class="tv-cargando">Cargando…</div></div>';
    cargarResultadosVentas();
  }
  function cargarResultadosVentas() {
    var hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    var desde = filtroVentas.rango === 'hoy' ? hoy.getTime() : filtroVentas.rango === '7' ? hoy.getTime() - 6 * 864e5 : 0;
    var txt = T.limpiarEspacios(filtroVentas.texto);
    var limite = txt ? 2000 : 500;
    db.ventas({ desde: desde || undefined, limite: limite }).then(function (lista) {
      // Llegó al tope: los totales no incluyen las ventas más viejas, se avisa
      var tope = lista.length >= limite ? '<p class="tv-ayuda">Mostrando las ' + limite + ' ventas más recientes: los totales no incluyen las anteriores.</p>' : '';
      if (txt) lista = lista.filter(function (x) { return T.coincideVenta ? T.coincideVenta(x, txt) : T.textoBusqueda(x.cliente.nombre + ' ' + x.numero).indexOf(T.textoBusqueda(txt)) >= 0; });
      var validas = lista.filter(function (x) { return x.estado !== 'anulada'; });
      var total = validas.reduce(function (a, x) { return a + x.total; }, 0);
      var porMedio = {};
      validas.forEach(function (x) { x.pagos.forEach(function (p) { porMedio[p.medio] = (porMedio[p.medio] || 0) + p.valor; }); });
      var el = document.getElementById('venVentasRes');
      if (!el) return;
      el.className = '';
      var vacio = txt && filtroVentas.rango !== 'todo'
        ? '<p class="tv-vacio-grande">No hay ventas con «' + esc(txt) + '» en este periodo. <button type="button" class="tv-link" data-acc="rango" data-rango="todo">Buscar en todas las ventas</button></p>'
        : txt
          ? '<p class="tv-vacio-grande">No hay ventas que coincidan con «' + esc(txt) + '».</p>'
          : '<p class="tv-vacio-grande">No hay ventas en este periodo.</p>';
      el.innerHTML = '<dl class="tv-kpis"><div><dt>Ventas</dt><dd>' + validas.length + '</dd></div><div><dt>Total vendido</dt><dd>' + fmt(total) + '</dd></div>' +
        Object.keys(porMedio).map(function (m) { return '<div><dt>' + esc(m) + '</dt><dd>' + fmt(porMedio[m]) + '</dd></div>'; }).join('') + '</dl>' + tope +
        (lista.length ? '<ul class="tv-lista-ventas">' + lista.map(function (x) {
          var sr = txt && T.serialCoincidente ? T.serialCoincidente(x, txt) : '';
          return '<li class="tv-venta-fila"><button type="button" class="tv-venta' + (x.estado === 'anulada' ? ' tv-venta-anulada' : '') + '" data-acc="ver-venta" data-id="' + esc(x.id) + '">' +
            '<span class="tv-venta-num">' + esc(x.numero) + '</span>' +
            '<span class="tv-venta-cli"><b>' + esc(x.cliente.nombre) + '</b><small>' + esc(A.fechaHora(x.fecha)) + ' · ' + x.items.length + ' prod.' + (sr ? ' · Serial: ' + esc(sr) : '') + (x.usuario ? ' · ' + esc(x.usuario) : '') + '</small></span>' +
            (x.estado === 'anulada' ? '<span class="tv-chip tv-chip-rosa">Anulada</span>' : x.saldo ? '<span class="tv-chip tv-chip-durazno">Saldo ' + fmt(x.saldo) + '</span>' : '<span class="tv-chip">' + (x.nEdiciones ? 'Corregida' : esc((T.TIPOS_VENTA[x.tipo] || {}).documento || 'Remisión')) + '</span>') +
            '<b class="tv-venta-total">' + fmt(x.total) + '</b></button>' +
            (x.estado === 'confirmada' && puedeCorregir()
              ? '<button type="button" class="tv-venta-editar" data-acc="editar-venta" data-id="' + esc(x.id) + '" aria-label="Corregir venta ' + esc(x.numero) + '" title="Corregir esta venta"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M13.5 8.5l3 3" stroke="currentColor" stroke-width="1.8"/></svg></button>'
              : (x.estado === 'confirmada' && x.cliente && x.cliente.documento && puedeEditarDatosCliente()
                ? '<button type="button" class="tv-venta-editar" data-acc="editar-cliente-doc" data-tipo="' + esc(x.cliente.tipoDoc || 'CC') + '" data-doc="' + esc(x.cliente.documento) + '" data-venta="' + esc(x.id) + '" aria-label="Corregir cliente de ' + esc(x.numero) + '" title="Corregir datos del cliente"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M13.5 8.5l3 3" stroke="currentColor" stroke-width="1.8"/></svg></button>'
                : '')) + '</li>';
        }).join('') + '</ul>' : vacio);
    });
  }

  // ── Clientes ───────────────────────────────────────
  var filtroClientes = '';
  function tarjetaClienteHtml(x, soloVenta) {
    var cola = !soloVenta ? _colaCli[x.id] : null;
    var chip = soloVenta
      ? '<span class="tv-chip">Solo en esta venta</span>'
      : (cola && cola.ultimoError
        ? '<span class="tv-chip tv-chip-rosa">No se pudo sincronizar</span>'
        : cola
          ? '<span class="tv-chip tv-chip-durazno">Pendiente de sincronizar</span>'
          : '<span class="tv-chip tv-chip-menta">En el directorio</span>');
    var errCola = cola && cola.ultimoError
      ? '<small class="tv-err-inline">Error al subir: ' + esc(cola.ultimoError) + '</small>'
      : '';
    var accEditar = soloVenta
      ? '<button type="button" class="tv-btn tv-btn-suave" data-acc="editar-cliente-doc" data-tipo="' + esc(x.tipoDoc || 'CC') + '" data-doc="' + esc(x.documento) + '" aria-label="Corregir datos de ' + esc(x.nombre) + '">Corregir datos</button>'
      : '<button type="button" class="tv-btn tv-btn-suave" data-acc="editar-cliente" data-id="' + esc(x.id) + '" aria-label="Editar a ' + esc(x.nombre) + '">Editar</button>';
    var accReintentar = !soloVenta && cola && cola.ultimoError && window.TiendaSync && TiendaSync.estado().conServidor
      ? '<button type="button" class="tv-btn tv-btn-suave" data-acc="sincronizar-ahora" aria-label="Reintentar sincronización de ' + esc(x.nombre) + '">Reintentar</button>'
      : '';
    return '<li class="tv-cliente-card"><span class="tv-avatar" data-esfera="' + esc(esferaDe(x.nombre)) + '">' + esc(iniciales(x.nombre)) + '</span>' +
      '<div><div class="tv-cliente-tit"><b>' + esc(x.nombre) + '</b>' + chip + '</div><span>' + esc(x.tipoDoc) + ' ' + esc(T.formatearDocumento(x.tipoDoc, x.documento)) + '</span>' +
      '<small>' + [x.telefono, x.correo, [x.direccion, x.ciudad].filter(Boolean).join(', ')].filter(Boolean).map(esc).join(' · ') + '</small>' +
      (x.ultimaCompra ? '<small>Última compra: ' + esc(A.fechaHora(x.ultimaCompra)) + '</small>' : '') +
      errCola + '</div>' +
      '<div class="tv-cliente-acc"><button type="button" class="tv-btn tv-btn-tinta" data-acc="vender-a" data-id="' + esc(x.id) + '" aria-label="Vender a ' + esc(x.nombre) + '">Vender</button>' +
      '<button type="button" class="tv-btn tv-btn-suave" data-acc="compras" data-id="' + esc(x.id) + '" aria-label="Compras de ' + esc(x.nombre) + '">Compras</button>' +
      botonEquipos(x, soloVenta) +
      accEditar + accReintentar + '</div></li>';
  }

  // Equipos del cliente (ui/equipos-cliente.js): solo en las instancias que lo activan.
  function botonEquipos(x, soloVenta) {
    if (!window.EquiposCliente || !EquiposCliente.activo()) return '';
    var n = EquiposCliente.contar(T.claveCliente(x.tipoDoc, x.documento));
    return '<button type="button" class="tv-btn tv-btn-suave" data-acc="equipos" data-id="' + esc(x.id || '') + '" data-tipo="' + esc(x.tipoDoc || 'CC') + '" data-doc="' + esc(x.documento) + '" aria-label="Equipos de ' + esc(x.nombre) + '">Equipos' + (n ? ' <i class="eq-n">' + n + '</i>' : '') + '</button>';
  }

  function pintarClientes() {
    var c = document.getElementById('venCuerpo');
    if (!c) return;
    var todosDir = db.clientes();
    var todosSolo = db.clientesSoloVenta ? db.clientesSoloVenta() : [];
    var lista = filtroClientes ? db.buscarClientes(filtroClientes, 200) : todosDir.slice(0, 200);
    var soloVenta = filtroClientes
      ? todosSolo.filter(function (x) { return T.coincideCliente(x, filtroClientes); }).slice(0, 100)
      : todosSolo.slice(0, 100);
    var nube = estadoNubeClientes();
    var pendSync = Object.keys(_colaCli).length;
    var conServidor = !!(window.TiendaSync && TiendaSync.estado().conServidor);

    var banner = '';
    if (nube.estado === 'cargando') {
      banner += '<div class="tv-aviso-nube" role="status" aria-live="polite"><span>Cargando clientes desde la nube…</span></div>';
    } else if (nube.estado === 'error') {
      banner += '<div class="tv-aviso-nube tv-aviso-nube-err" role="alert"><span>No se pudo cargar el directorio desde la nube (' + esc(nube.error) + ').</span><button type="button" class="tv-btn tv-btn-suave tv-btn-chico" data-acc="reintentar-clientes">Reintentar</button></div>';
    }
    if (nube.bloqueados > 0) {
      banner += '<div class="tv-aviso-nube" role="status"><span>Hay ' + nube.bloqueados + (nube.bloqueados === 1 ? ' cliente cifrado' : ' clientes cifrados') + ' en la nube que requieren la llave de cifrado de la empresa en este equipo.</span></div>';
    }

    var cuerpoDir = '';
    if (lista.length) {
      cuerpoDir = '<ul class="tv-lista-clientes">' + lista.map(function (x) { return tarjetaClienteHtml(x, false); }).join('') + '</ul>';
    } else if (filtroClientes && !soloVenta.length) {
      cuerpoDir = '<p class="tv-vacio-grande" role="status">Sin resultados para «' + esc(filtroClientes) + '». Prueba con otro nombre o número de documento.</p>';
    } else if (!filtroClientes && !todosDir.length) {
      if (nube.estado === 'cargando') {
        cuerpoDir = '<p class="tv-vacio-grande" role="status">Cargando clientes del directorio…</p>';
      } else if (nube.estado === 'error') {
        cuerpoDir = '<div class="tv-vacio-grande" role="alert"><p>No se pudo cargar el directorio desde la nube.</p><button type="button" class="tv-btn tv-btn-suave" data-acc="reintentar-clientes">Reintentar carga</button></div>';
      } else {
        cuerpoDir = '<p class="tv-vacio-grande">El directorio de clientes está vacío. Se guardan al registrar una venta cuando el cliente autoriza sus datos.</p>';
      }
    } else if (filtroClientes) {
      cuerpoDir = '<p class="tv-mini tv-sin-dir-busq">Sin coincidencias en el directorio para «' + esc(filtroClientes) + '».</p>';
    }

    var bloqueSolo = soloVenta.length
      ? '<section class="tv-cli-solo" aria-labelledby="venSoloVentaTit">' +
          '<header class="tv-cli-solo-cab"><h3 id="venSoloVentaTit">Solo en ventas anteriores (' + soloVenta.length + ')</h3>' +
          '<p class="tv-ayuda">Clientes registrados en remisiones sin autorización para el directorio. Puedes corregir sus datos en sus remisiones o guardarlos en Clientes solo si el cliente lo autoriza.</p></header>' +
          '<ul class="tv-lista-clientes">' + soloVenta.map(function (x) { return tarjetaClienteHtml(x, true); }).join('') + '</ul>' +
        '</section>'
      : '';

    var resumen = todosDir.length + (todosDir.length === 1 ? ' en el directorio' : ' en el directorio') +
      (todosSolo.length ? ' · ' + todosSolo.length + ' solo en ventas' : '') +
      (pendSync ? ' · ' + pendSync + ' pendiente' + (pendSync === 1 ? '' : 's') + ' de sincronizar' : '');

    c.innerHTML = '<div class="tv-clientes"><div class="tv-filtros">' +
      '<label class="tv-buscar" for="venFiltroCli"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><input id="venFiltroCli" type="search" value="' + esc(filtroClientes) + '" placeholder="Buscar por nombre o documento" autocomplete="off" aria-label="Buscar clientes por nombre o documento"></label>' +
      '<span class="tv-mini">' + esc(resumen) + '</span>' +
      (pendSync && conServidor ? '<button type="button" class="tv-btn tv-btn-suave tv-btn-chico" data-acc="sincronizar-ahora">Sincronizar ahora</button>' : '') +
      '</div>' + banner + cuerpoDir + bloqueSolo + '</div>';
  }

  // Editar un cliente (del directorio o solo presente en ventas/remisiones):
  // sus remisiones vigentes se corrigen con historial de auditoría, sin tocar
  // productos, importes, pagos ni inventario. Si no estaba en el directorio,
  // solo se guarda allí si se marca explícitamente la autorización.
  function editarCliente(id, despues) {
    var x = db.clientePorId(id);
    if (!x) return;
    editarClientePorDatos(x, despues);
  }

  function editarClientePorDocumento(tipoDoc, documento, despues, fallbackVenta) {
    var dir = db.clientePorDocumento(tipoDoc, documento);
    if (dir) { editarClientePorDatos(dir, despues); return; }
    var clave = T.claveCliente(tipoDoc, documento);
    var solo = db.clientePorId('venta:' + clave);
    if (solo) { editarClientePorDatos(solo, despues); return; }
    if (fallbackVenta && fallbackVenta.cliente) {
      editarClientePorDatos(Object.assign({}, fallbackVenta.cliente, { soloVenta: true }), despues);
      return;
    }
    if (v.cliente && T.claveCliente(v.cliente.tipoDoc, v.cliente.documento) === clave) {
      editarClientePorDatos(Object.assign({}, v.cliente, { soloVenta: true }), despues);
    }
  }

  function editarClientePorDatos(x, despues) {
    if (!puedeEditarDatosCliente()) { toast('No tienes permiso para corregir datos de clientes.', 'warn'); return; }
    _focoAntesModal = document.activeElement;
    _trasEditar = despues || null;
    _guardandoCli = false;
    var est = estadoClienteEnDirectorio(x.tipoDoc || 'CC', x.documento);
    var base = est.enDirectorio ? est.cliente : x;
    _editandoCli = {
      id: est.enDirectorio ? base.id : '',
      enDirectorio: est.enDirectorio,
      tipoDoc: base.tipoDoc || 'CC',
      documento: base.documento || ''
    };
    var chip = est.enDirectorio
      ? (est.pendiente ? '<span class="tv-chip tv-chip-durazno">Pendiente de sincronizar</span>' : '<span class="tv-chip tv-chip-menta">En el directorio</span>')
      : '<span class="tv-chip">Solo en esta venta</span>';
    var m = document.getElementById('venModal');
    var campo = function (k, et, tipo, extra, reqAttr) {
      return '<div class="tv-f"><label for="venEc_' + k + '">' + et + (reqAttr ? ' <em>obligatorio</em>' : '') + '</label>' +
        '<input id="venEc_' + k + '" name="' + k + '" data-ec="' + k + '"' + (tipo ? ' type="' + tipo + '"' : '') + ' autocomplete="off" value="' + esc(base[k] || '') + '" aria-describedby="venEcErr_' + k + '"' + (reqAttr ? ' required' : '') + (extra || '') + '>' +
        '<small class="tv-err" id="venEcErr_' + k + '" data-ec-err="' + k + '"></small></div>';
    };
    m.innerHTML = '<div class="tv-modal-caja tv-modal-chica" role="dialog" aria-modal="true" aria-labelledby="venEcTitulo">' +
      '<header class="tv-modal-cab"><b id="venEcTitulo">' + (est.enDirectorio ? 'Editar cliente' : 'Corregir datos del cliente') + '</b><button type="button" class="tv-x" data-acc="cerrar-modal" aria-label="Cerrar">×</button></header>' +
      '<form class="tv-ec" id="venEcForm" novalidate>' +
      '<div class="tv-ec-doc"><p class="tv-mini">' + esc(base.tipoDoc || 'CC') + ' ' + esc(T.formatearDocumento(base.tipoDoc || 'CC', base.documento)) + ' · el documento no se cambia aquí</p>' + chip + '</div>' +
      campo('nombre', 'Nombre completo', '', '', true) +
      campo('telefono', 'Teléfono', 'tel', ' inputmode="tel"', false) +
      campo('correo', 'Correo', 'email', '', false) +
      campo('direccion', 'Dirección', '', '', false) +
      campo('ciudad', 'Ciudad', '', '', false) +
      (!est.enDirectorio
        ? '<label class="tv-check"><input type="checkbox" id="venEc_aut"><span>Guardar también en el directorio de Clientes (el cliente autoriza guardar sus datos para futuras compras, Ley 1581 de 2012).</span></label>' +
          '<p class="tv-mini">' + (_trasEditar && _trasEditar.venta
            ? 'Sin esta autorización, los cambios solo se guardan en esta remisión.'
            : 'Para guardar en el directorio necesitas su autorización. Para corregir una sola remisión, ábrela desde Historial de ventas.') +
          ' No cambia productos, totales, pagos ni inventario.</p>'
        : '<p class="tv-mini">Sus remisiones vigentes se actualizan con estos datos y cada cambio queda en el historial de la remisión. No cambia productos, totales, pagos ni inventario.</p>') +
      '<p class="tv-err" id="venEcErr" role="alert"></p>' +
      '<div class="tv-acciones"><button type="submit" class="tv-btn tv-btn-tinta" id="venEcGuardar">Guardar cambios</button><button type="button" class="tv-btn tv-btn-suave" data-acc="cerrar-modal">Cancelar</button></div>' +
      '</form></div>';
    m.hidden = false;
    var n = document.getElementById('venEc_nombre'); if (n) n.focus();
  }

  function actualizarBorradorSiCoincide(clienteGuardado, enDirectorio) {
    if (!v.cliente) return;
    if (T.claveCliente(v.cliente.tipoDoc, v.cliente.documento) !== T.claveCliente(clienteGuardado.tipoDoc, clienteGuardado.documento)) return;
    ['nombre', 'telefono', 'correo', 'direccion', 'ciudad'].forEach(function (k) {
      if (enDirectorio || clienteGuardado[k]) {
        v.cliente[k] = clienteGuardado[k] || '';
        if (v.form) v.form[k] = clienteGuardado[k] || '';
      }
    });
    if (enDirectorio) {
      v.cliente.autorizaDatos = true;
      if (v.form) v.form.autorizaDatos = true;
    }
    guardarBorrador();
  }

  function guardarClienteEditado() {
    if (_guardandoCli || !_editandoCli) return;
    var ctx = _editandoCli;
    var autEl = document.getElementById('venEc_aut');
    var quiereDirectorio = ctx.enDirectorio || !!(autEl && autEl.checked);
    var datos = {
      id: ctx.id || undefined,
      tipoDoc: ctx.tipoDoc,
      documento: ctx.documento,
      autorizaDatos: quiereDirectorio
    };
    document.querySelectorAll('#venModal [data-ec]').forEach(function (el) { datos[el.dataset.ec] = el.value; });

    var val = T.validarCliente(datos);
    document.querySelectorAll('#venModal [data-ec-err]').forEach(function (el) {
      var k = el.dataset.ecErr;
      var msg = (val.errores && val.errores[k]) || '';
      el.textContent = msg;
      var box = el.closest('.tv-f');
      if (box) box.toggleAttribute('data-error', !!msg);
      var inp = document.getElementById('venEc_' + k);
      if (inp) {
        if (msg) inp.setAttribute('aria-invalid', 'true');
        else inp.removeAttribute('aria-invalid');
      }
    });
    var err = document.getElementById('venEcErr');
    if (!val.ok) {
      var primero = val.errores.nombre ? 'venEc_nombre' : val.errores.telefono ? 'venEc_telefono' : val.errores.correo ? 'venEc_correo' : val.errores.direccion ? 'venEc_direccion' : 'venEc_ciudad';
      if (err) err.textContent = val.errores.nombre || val.errores.telefono || val.errores.correo || val.errores.direccion || val.errores.ciudad || 'Revisa los campos marcados.';
      var elP = document.getElementById(primero);
      if (elP) elP.focus();
      return;
    }

    var ventaId = _trasEditar && _trasEditar.venta;
    if (!quiereDirectorio && !ventaId) {
      if (err) err.textContent = 'Registra la autorización del cliente o abre la remisión que quieres corregir.';
      return;
    }
    var btn = document.getElementById('venEcGuardar');
    _guardandoCli = true;
    if (err) err.textContent = '';
    if (btn) { btn.disabled = true; btn.textContent = 'Guardando…'; }

    var meta = { usuario: A.usuario(), correo: A.correo() };
    var guardarDir = quiereDirectorio
      ? db.guardarCliente(datos, meta)
      : Promise.resolve(val.cliente);

    guardarDir.then(function (c) {
      var fnVentas = quiereDirectorio
        ? db.actualizarClienteEnVentasDetallado(c, meta)
        : db.editarVenta(ventaId, { cliente: c, motivo: 'Se corrigieron los datos del cliente en esta remisión' }, meta)
          .then(function () { return { actualizadas: 1, fallidas: 0, errores: [] }; });
      return fnVentas.then(function (resV) {
        if (resV.fallidas > 0) {
          throw new Error('No se pudieron corregir ' + resV.fallidas + ' remisión(es): ' + (resV.errores[0] || 'error al guardar'));
        }
        if (quiereDirectorio) actualizarBorradorSiCoincide(c, true);
        var conServidor = !!(window.TiendaSync && TiendaSync.estado().conServidor);
        var syncPaso = conServidor ? TiendaSync.sincronizarAhora().catch(function () { return TiendaSync.estado(); }) : Promise.resolve(null);
        return syncPaso.then(function () {
          return refrescarColaClientes(false).then(function (mapa) {
            var stSync = window.TiendaSync ? TiendaSync.estado() : { pendientes: 0, ultimoError: '' };
            var pendCli = quiereDirectorio && c.id ? mapa[c.id] : null;
            var sinRed = typeof navigator !== 'undefined' && navigator.onLine === false;
            var pendienteNube = !!(pendCli || (stSync && stSync.pendientes > 0) || sinRed);
            var errSync = (pendCli && pendCli.ultimoError) || (conServidor && stSync && stSync.ultimoError) || '';
            var tras = _trasEditar;
            _trasEditar = null;
            _guardandoCli = false;
            cerrarModal();
            pintarVista();

            var sufRem = resV.actualizadas ? ' y ' + resV.actualizadas + (resV.actualizadas === 1 ? ' remisión corregida' : ' remisiones corregidas') : '';
            if (conServidor && (pendienteNube || errSync)) {
              toast('Guardado en este equipo' + sufRem + ', pero pendiente de sincronizar con la nube' + (errSync ? ' (' + errSync + ')' : '') + '.', 'warn');
            } else if (conServidor) {
              toast((quiereDirectorio ? 'Cliente guardado y confirmado en la nube' : 'Datos corregidos y confirmados en la nube') + sufRem + '.');
            } else {
              toast((quiereDirectorio ? 'Cliente guardado en este equipo' : 'Datos corregidos en este equipo') + sufRem + '.');
            }
            if (tras && tras.venta) db.venta(tras.venta).then(function (x2) { if (x2) mostrarDocumento(x2, false); });
          });
        });
      });
    }).catch(function (e) {
      _guardandoCli = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Guardar cambios'; }
      var er = e && e.errores ? (e.errores.nombre || e.errores.telefono || e.errores.correo || e.errores.documento) : '';
      if (err) err.textContent = er || (e && e.message) || 'No se pudo guardar. Tus cambios siguen en el formulario.';
    });
  }

  function guardarBorradorEnDirectorio() {
    if (!v.cliente || !v.cliente.autorizaDatos) return;
    var meta = { usuario: A.usuario(), correo: A.correo() };
    db.guardarCliente(v.cliente, meta).then(function (c) {
      actualizarBorradorSiCoincide(c, true);
      var conServidor = !!(window.TiendaSync && TiendaSync.estado().conServidor);
      var syncPaso = conServidor ? TiendaSync.sincronizarAhora().catch(function () {}) : Promise.resolve();
      return syncPaso.then(function () { return refrescarColaClientes(true); }).then(function (mapa) {
        var stSync = window.TiendaSync ? TiendaSync.estado() : { pendientes: 0, ultimoError: '' };
        var pend = mapa[c.id];
        var sinRed = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (conServidor && (pend || stSync.pendientes > 0 || sinRed)) toast('Guardado en este equipo; pendiente de sincronizar con la nube' + ((pend && pend.ultimoError) ? ' (' + pend.ultimoError + ')' : '') + '.', 'warn');
        else if (conServidor) toast('Cliente guardado en Clientes y confirmado en la nube.');
        else toast('Cliente guardado en Clientes en este equipo.');
      });
    }, function (e) {
      toast((e && e.message) || 'No se pudo guardar el cliente en el directorio.', 'warn');
    });
  }

  function verCompras(id) {
    var x = db.clientePorId(id);
    if (!x) return;
    _focoAntesModal = document.activeElement;
    db.ventasDeCliente(x.tipoDoc, x.documento).then(function (lista) {
      var m = document.getElementById('venModal');
      m.innerHTML = '<div class="tv-modal-caja tv-modal-chica" role="dialog" aria-modal="true" aria-label="Compras de ' + esc(x.nombre) + '"><header class="tv-modal-cab"><b>Compras de ' + esc(x.nombre) + '</b><button type="button" class="tv-x" data-acc="cerrar-modal" aria-label="Cerrar">×</button></header>' +
        (lista.length ? '<ul class="tv-lista-ventas">' + lista.map(function (v2) {
          return '<li><button type="button" class="tv-venta' + (v2.estado === 'anulada' ? ' tv-venta-anulada' : '') + '" data-acc="ver-venta" data-id="' + esc(v2.id) + '"><span class="tv-venta-num">' + esc(v2.numero) + '</span><span class="tv-venta-cli"><b>' + esc(A.fechaHora(v2.fecha)) + '</b><small>' + v2.items.map(function (i) { return esc(i.nombre); }).join(', ') + '</small></span><b class="tv-venta-total">' + fmt(v2.total) + '</b></button></li>';
        }).join('') + '</ul>' : '<p class="tv-vacio-grande">Sin compras registradas.</p>') + '</div>';
      m.hidden = false;
      var xBtn = m.querySelector('.tv-x'); if (xBtn) xBtn.focus();
    });
  }

  // Dirección con ciudad para la entrega: "Calle 84 #22-36, Bogotá"
  function dirCompleta(c) { return [c && c.direccion, c && c.ciudad].filter(Boolean).join(', '); }

  // ── Eventos ────────────────────────────────────────
  function alClic(e) {
    // Solo botones de Vender: <body> también lleva data-vista (riel.js), y
    // sin este límite un clic en vacío cambiaba de vista y repintaba el campo.
    var b = e.target.closest('[data-acc], [data-vista]');
    var m = document.getElementById('venModal');
    if (e.target === m) { cerrarModal(); return; }
    if (!b || !raiz.contains(b)) return;
    if (b.dataset.vista) { vista = b.dataset.vista; pintarTodo(); if (vista === 'nueva') enfocarInicio(); return; }
    var acc = b.dataset.acc, li = b.closest('[data-i]'), i = li ? Number(li.dataset.i) : -1;
    switch (acc) {
      case 'cliente-nuevo': abrirFormularioCon((document.getElementById('venBuscaCli') || {}).value || ''); break;
      case 'cliente-buscar': v.clienteModo = 'buscar'; pintarCliente(); enfocar('venBuscaCli'); break;
      case 'cambiar-cliente': v.clienteModo = v.cliente ? 'nuevo' : 'buscar'; pintarCliente(); pintarProductos(); enfocar('venCliNombre'); break;
      case 'elegir-cliente': elegirCliente(b.dataset.id); break;
      case 'editar-precio': _precioEnEdicion = _precioEnEdicion === b.dataset.sku ? '' : b.dataset.sku; pintarResultados(); break;
      case 'cancelar-precio': _precioEnEdicion = ''; pintarResultados(); break;
      case 'guardar-precio': guardarPrecioYAgregar(b.dataset.sku); break;
      case 'agregar': agregar(b.dataset.sku); var bp = document.getElementById('venBuscaProd'); if (bp) { bp.select(); bp.focus(); } break;
      case 'traer-cotizacion': traerCotizacion(); break;
      case 'mas': v.items[i].cantidad++; guardarBorrador(); pintarCarrito(); pintarResumen(); break;
      case 'menos': if (v.items[i].cantidad > 1) v.items[i].cantidad--; else v.items.splice(i, 1); guardarBorrador(); pintarCarrito(); pintarResumen(); break;
      case 'quitar': v.items.splice(i, 1); guardarBorrador(); pintarCarrito(); pintarResumen(); break;
      case 'tipo': v.tipo = b.dataset.tipo; if (v.tipo === 'remision') { v.pagosAuto = false; if (v.pagos.length === 1) v.pagos[0].valor = 0; if (!v.orden.entrega && v.cliente && v.cliente.direccion) v.orden.entrega = dirCompleta(v.cliente); } else { v.pagosAuto = v.pagos.length === 1; } guardarBorrador(); pintarResumen(); break;
      case 'medio': if (v.pagos[0]) { v.pagos[0].medio = b.dataset.medio; guardarBorrador(); pintarResumen(); } break;
      case 'mostrar-iva': v.mostrarIva = !v.mostrarIva; guardarBorrador(); pintarResumen(); break;
      case 'otro-pago': { // dividir el pago entre varios medios
        var c = calculo(); var pagado = v.pagos.reduce(function (a, p) { return a + (Number(p.valor) || 0); }, 0);
        v.pagosAuto = false; var libre = T.mediosPago().filter(function (m) { return !v.pagos.some(function (p) { return p.medio === m; }); })[0] || T.mediosPago()[0];
        v.pagos.push({ medio: libre, valor: Math.max(0, c.total - pagado) }); guardarBorrador(); pintarResumen(); break;
      }
      case 'comprobante': _compIdx = i; archivoComprobante(); break;
      case 'pegar-datos': pegarDatos(); break;
      case 'leer-datos': { var tx = document.getElementById('venPegarTxt'); if (tx && tx.value.trim()) aplicarDatos(tx.value); break; }
      case 'cerrar-pegar': _pegarAbierto = false; pintarCliente(); break;
      case 'quitar-comp': if (v.pagos[i]) { delete v.pagos[i]._comp; pintarResumen(); } break;
      case 'usar-monto-comp': { var pc = v.pagos[i], lc = pc && pc._comp && pc._comp.lectura; if (lc && lc.monto) { v.pagosAuto = false; asignarPago(i, lc.monto); guardarBorrador(); pintarResumen(); } break; }
      case 'quitar-pago': v.pagos.splice(i, 1); if (v.pagos.length === 1 && v.tipo === 'recibo') v.pagosAuto = true; guardarBorrador(); pintarResumen(); break;
      case 'registrar': registrar(); break;
      case 'descartar': if (!v.items.length && v.clienteModo === 'buscar' || confirm('¿Descartar esta venta? No se guardó nada todavía.')) { v = borradorNuevo(); try { sessionStorage.removeItem(CLAVE_BORRADOR); } catch (_) {} pintarVista(); enfocarInicio(); } break;
      case 'cerrar-modal': cerrarModal(); break;
      case 'ver-cotizaciones': window.openHist(); break;
      case 'ver-historial': cerrarModal(); vista = 'ventas'; filtroVentas.rango = 'hoy'; pintarTodo(); break;
      case 'imprimir': A.imprimir(m._venta); break;
      case 'copiar-imagen': copiarImagen(b); break;
      case 'corregir': corregirVenta(b.dataset.id); break;
      case 'editar-venta': corregirVenta(b.dataset.id); break;
      case 'doc-chat': enviarAlChat(m._venta, m._chat); break;
      case 'doc-whatsapp': enviarPorWhatsApp(m._venta, b); break;
      case 'volver-chat': volverAlChat(m._chat); break;
      case 'anular': document.getElementById('venAnular').hidden = false; enfocar('venMotivo'); break;
      case 'confirmar-anular':
        db.anularVenta(b.dataset.id, (document.getElementById('venMotivo') || {}).value, { usuario: A.usuario(), correo: A.correo() }).then(function (venta) {
          if (window.Registro) Registro.anotar('venta.anulada', (venta.anulacion && venta.anulacion.motivo) || '', venta.numero);
          toast('Venta ' + venta.numero + ' anulada; el inventario se devolvió', 'success'); mostrarDocumento(venta, false);
        }, function (er) { toast(er.message, 'error'); });
        break;
      case 'ver-venta': db.venta(b.dataset.id).then(function (x) { if (x) mostrarDocumento(x, false); }); break;
      case 'rango': filtroVentas.rango = b.dataset.rango; pintarVentas(); break;
      case 'vender-a': { var cli = db.clientePorId(b.dataset.id); if (cli) venderA(cli); break; }
      case 'compras': verCompras(b.dataset.id); break;
      case 'equipos': {
        var cEq = (b.dataset.id && db.clientePorId(b.dataset.id)) || db.clientePorDocumento(b.dataset.tipo, b.dataset.doc) || (db.clientesSoloVenta ? db.clientesSoloVenta().filter(function (z) { return z.tipoDoc === b.dataset.tipo && z.documento === b.dataset.doc; })[0] : null);
        if (cEq && window.EquiposCliente) EquiposCliente.abrir(cEq);
        break;
      }
      case 'editar-cliente': editarCliente(b.dataset.id); break;
      case 'editar-cliente-doc': {
        editarClientePorDocumento(b.dataset.tipo, b.dataset.doc, b.dataset.venta ? { venta: b.dataset.venta } : null, m && m._venta);
        break;
      }
      case 'guardar-borrador-directorio': guardarBorradorEnDirectorio(); break;
      case 'reintentar-clientes': if (window.TiendaNube && TiendaNube.reintentarClientes) TiendaNube.reintentarClientes(); break;
      case 'sincronizar-ahora':
        if (window.TiendaSync && TiendaSync.sincronizarAhora) {
          TiendaSync.sincronizarAhora().then(function (st) {
            refrescarColaClientes(true);
            if (st && st.ultimoError) toast('No se pudo sincronizar: ' + st.ultimoError, 'warn');
            else toast('Sincronización completada.');
          });
        }
        break;
      case 'guardar-cliente': guardarClienteEditado(); break;
    }
  }

  var tCli = null;
  function alEscribir(e) {
    var t = e.target;
    if (t.id === 'venBuscaCli') { clearTimeout(tCli); var val = t.value; tCli = setTimeout(function () { pintarResultadosCliente(val); }, 60); return; }
    if (t.id === 'venBuscaProd') { ultimaBusqueda = t.value; _precioEnEdicion = ''; pintarResultados(); return; }
    if (t.id === 'venFiltroVentas') { filtroVentas.texto = t.value; clearTimeout(tCli); tCli = setTimeout(cargarResultadosVentas, 120); return; }
    if (t.id === 'venFiltroCli') { filtroClientes = t.value; clearTimeout(tCli); tCli = setTimeout(function () { pintarClientes(); var f = document.getElementById('venFiltroCli'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }, 120); return; }
    if (t.closest('#venCliForm')) {
      t.removeAttribute('aria-invalid');
      var boxC = t.closest('.tv-f'); if (boxC) { boxC.removeAttribute('data-error'); var eC = boxC.querySelector('.tv-err'); if (eC) eC.textContent = ''; }
      leerForm(); guardarBorrador(); return;
    }
    if (t.closest('#venEcForm')) {
      t.removeAttribute('aria-invalid');
      var boxE = t.closest('.tv-f'); if (boxE) { boxE.removeAttribute('data-error'); var eE = boxE.querySelector('.tv-err'); if (eE) eE.textContent = ''; }
      return;
    }
    var campo = t.dataset.campo;
    if (!campo) return;
    var li = t.closest('[data-i]'), i = li ? Number(li.dataset.i) : -1;
    var num = function () { return Math.round(Number(String(t.value).replace(/\D/g, ''))) || 0; };
    if (campo === 'cantidad') { var q = num(); if (q > 0) { v.items[i].cantidad = q; actualizarLinea(i); } }
    else if (campo === 'precio') { v.items[i].precioUnit = num(); actualizarLinea(i); }
    else if (campo === 'serial') { if (v.items[i]) v.items[i].serial = t.value; }
    else if (campo === 'valor') { v.pagosAuto = false; asignarPago(i, num()); refrescarResumenSinFoco(t); }
    else if (campo === 'descuento') { v.descuentoPct = Math.max(0, Math.min(50, Number(String(t.value).replace(',', '.')) || 0)); refrescarResumenSinFoco(t); }
    else if (campo === 'recibido') { v.recibido = t.value; refrescarResumenSinFoco(t); }
    else if (campo === 'orden') v.orden.numero = t.value;
    else if (campo === 'entrega') v.orden.entrega = t.value;
    else if (campo === 'notas') v.notas = t.value;
    guardarBorrador();
  }
  // Fija el valor de un medio; en un recibo con varios medios los demás se
  // ajustan para que sumen el total (domain/tienda.js, repartirPagos).
  function asignarPago(i, valor) {
    var total = calculo().total;
    if (v.tipo === 'recibo' && v.pagos.length > 1 && total > 0) {
      var nv = T.repartirPagos(v.pagos.map(function (p) { return p.valor; }), total, i, valor);
      v.pagos.forEach(function (p, j) { p.valor = nv[j]; });
    } else v.pagos[i].valor = valor;
  }
  function alCambiar(e) {
    var t = e.target;
    if (t.dataset.campo === 'medio') { var i = Number(t.closest('[data-i]').dataset.i); v.pagos[i].medio = t.value; guardarBorrador(); pintarResumen(); }
    if (t.dataset.campo === 'precio' || t.dataset.campo === 'cantidad') pintarCarrito();
    if (t.id === 'venCliTipo') { leerForm(); guardarBorrador(); }
  }
  function actualizarLinea(i) {
    var li = raiz.querySelector('.tv-linea[data-i="' + i + '"]');
    if (li) { var it = v.items[i]; li.querySelector('.tv-linea-total').textContent = fmt(T.calcularLinea({ cantidad: it.cantidad, precioUnit: it.precioUnit, iva: it.iva }).total); }
    var foco = document.activeElement;
    refrescarResumenSinFoco(foco);
  }
  // Repinta el resumen sin perder el campo donde se está escribiendo.
  function refrescarResumenSinFoco(campo) {
    var id = campo && campo.id, campoData = campo && campo.dataset && campo.dataset.campo, li = campo && campo.closest && campo.closest('.tv-pago'), pos = campo && campo.selectionStart;
    if (campo && campo.closest && campo.closest('#venResumen')) {
      pintarResumen();
      var nuevo = id ? document.getElementById(id) : (li ? raiz.querySelector('.tv-pago[data-i="' + li.dataset.i + '"] [data-campo="' + campoData + '"]') : null);
      if (nuevo) { nuevo.focus(); try { nuevo.setSelectionRange(nuevo.value.length, nuevo.value.length); } catch (_) {} }
    } else pintarResumen();
  }

  function alTecla(e) {
    if (e.isComposing) return;
    var t = e.target;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && vista === 'nueva') { e.preventDefault(); registrar(); return; }
    if (e.key === 'Escape' && !document.getElementById('venModal').hidden) { e.preventDefault(); cerrarModal(); return; }
    if (e.key !== 'Enter') return;
    if (t.id === 'venPrecioNuevo') { e.preventDefault(); guardarPrecioYAgregar(_precioEnEdicion); return; }
    if (t.id === 'venBuscaCli') {
      e.preventDefault();
      var primero = db.buscarClientes(t.value, 1, { incluirVentas: true })[0];
      if (primero && T.limpiarEspacios(t.value)) elegirCliente(primero.id); else abrirFormularioCon(t.value);
    } else if (t.closest && t.closest('#venCliForm') && t.tagName === 'INPUT' && t.type !== 'checkbox') {
      // Enter avanza al siguiente campo. En un campo opcional vacío (o en el
      // último), confirma: lo más rápido son tres Enter (cédula, nombre, Enter).
      e.preventDefault();
      var orden = ['venCliDoc', 'venCliNombre', 'venCliTel', 'venCliCorreo', 'venCliDir', 'venCliCiudad'];
      var pos = orden.indexOf(t.id);
      var opcional = pos >= 2;
      if ((opcional && !t.value.trim()) || pos === orden.length - 1) { confirmarCliente(); return; }
      enfocar(orden[pos + 1]);
    } else if (t.id === 'venBuscaProd') {
      e.preventDefault();
      var p = buscarProductos(t.value)[0];
      if (p) { agregar(p.sku); t.select(); }
    } else if (t.dataset && (t.dataset.campo === 'cantidad' || t.dataset.campo === 'precio')) {
      e.preventDefault(); pintarCarrito(); enfocar('venBuscaProd');
    }
  }

  function enfocar(id) { setTimeout(function () { var el = document.getElementById(id); if (el) { el.focus(); if (el.select) el.select(); } }, 20); }
  function enfocarInicio() {
    if (vista !== 'nueva') return;
    if (!v.items.length) enfocar('venBuscaProd');
    else if (v.clienteModo === 'buscar') enfocar('venBuscaCli');
    else if (v.clienteModo === 'nuevo') enfocar(v.form.documento ? 'venCliNombre' : 'venCliDoc');
    else enfocar('venBuscaProd');
  }

  // ── Desde afuera ───────────────────────────────────
  function irAVender() { if (typeof switchTab === 'function') switchTab('ven'); }
  function verNueva() {
    vista = 'nueva';
    irAVender();
    if (raiz && document.getElementById('venCuerpo')) { pintarTodo(); enfocarInicio(); }
  }
  // Desde el menú Historial (ui/riel.js) y el del celular: Vender abierto en sus ventas
  function verHistorial() {
    vista = 'ventas';
    irAVender();
    // Si Vender aún se está abriendo, montar() ya pinta con esta vista
    if (raiz && document.getElementById('venCuerpo')) pintarTodo();
  }
  function verClientes() {
    vista = 'clientes';
    irAVender();
    if (window.TiendaNube && window.TiendaNube.necesitar) TiendaNube.necesitar();
    if (raiz && document.getElementById('venCuerpo')) {
      refrescarColaClientes(false).then(function () { pintarTodo(); enfocar('venFiltroCli'); });
    }
  }
  function venderA(cliente) {
    vista = 'nueva';
    var esSoloVenta = !!cliente.soloVenta;
    v.cliente = Object.assign({}, cliente, { autorizaDatos: !esSoloVenta && (!!cliente.autorizaDatos || !!cliente.id) });
    if (esSoloVenta) { delete v.cliente.id; delete v.cliente.clave; delete v.cliente.soloVenta; delete v.cliente.ultimaCompra; }
    v.form = { tipoDoc: cliente.tipoDoc, documento: cliente.documento, nombre: cliente.nombre, telefono: cliente.telefono || '', correo: cliente.correo || '', direccion: cliente.direccion || '', ciudad: cliente.ciudad || '', autorizaDatos: v.cliente.autorizaDatos };
    v.clienteModo = 'listo';
    guardarBorrador();
    irAVender();
    pintarTodo(); enfocar('venBuscaProd');
  }
  function desdeCotizacion() {
    irAVender();
    A.listo.then(function () {
      setTimeout(function () {
        if (v.clienteModo === 'listo') { traerCotizacion(); return; }
        // Primero el cliente; la cotización se trae sola cuando esté completo.
        var q = document.getElementById('cliente');
        if (v.clienteModo === 'buscar' && q && q.value.trim()) {
          var b = document.getElementById('venBuscaCli'); if (b) { b.value = q.value.trim(); pintarResultadosCliente(b.value); }
        }
        pendienteTraer = true;
        toast('Completa el cliente: la cotización se pasa sola a la venta', 'info');
      }, 60);
    });
  }
  var pendienteTraer = false;
  var confirmarOriginal = confirmarCliente, elegirOriginal = elegirCliente;
  confirmarCliente = function () { confirmarOriginal(); if (pendienteTraer && v.clienteModo === 'listo') { pendienteTraer = false; traerCotizacion(); } };
  elegirCliente = function (id) { elegirOriginal(id); if (pendienteTraer && v.clienteModo === 'listo') { pendienteTraer = false; traerCotizacion(); } };

  // Abre el recibo de una venta (buscador Ctrl K)
  function verVenta(venta) {
    irAVender();
    A.listo.then(function (base) {
      db = db || base;
      if (!montado) { leerBorrador(); montar(); }
      var listo = function () { if (!document.getElementById('venModal')) { setTimeout(listo, 60); return; } mostrarDocumento(venta, false); };
      setTimeout(listo, 80);
    });
  }

  window.TiendaVender = { montar: montar, verNueva: verNueva, verHistorial: verHistorial, verClientes: verClientes, desdeCotizacion: desdeCotizacion, venderA: venderA, prellenar: prellenar, verVenta: verVenta, apartarActual: apartarActual, ventaDelChat: ventaDelChat, ir: irAVender };
})();
