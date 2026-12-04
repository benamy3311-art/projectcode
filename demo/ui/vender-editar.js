// ============================================================
// VENDER — CORREGIR UNA VENTA (solo administrador)
// ============================================================
// Desde Ventas, el administrador puede corregir una venta ya guardada:
// cambiar el cliente (la persona dueña de la remisión), quitar o agregar un
// producto, cambiar cantidades y poner notas. No se borra nada: la venta
// conserva su número, cada corrección queda anotada en el historial
// de la venta (tienda_historial: quién, cuándo, por qué y qué cambió; solo se agrega) y el inventario se ajusta con
// movimientos nuevos (devolución de lo que se quita, venta de lo que se
// agrega). La lógica está en domain/tienda.js (editarVenta) y en
// infrastructure/tienda-db.js; este archivo solo dibuja el formulario.
// El control real de quién puede es la regla de Firestore (isAdmin()): esta
// pantalla solo evita mostrar el botón a quien no puede.
//
// Globales que expone (window.*):
//   VenderEditar.puede()                 — ¿esta sesión es administradora?
//   VenderEditar.abrir(venta, alCerrar)  — abre el formulario en #venModal;
//                                          alCerrar(ventaActualizada|null)
//
// Depende de: domain/tienda.js (Tienda), ui/tienda-app.js (TiendaApp),
//             ui/ui.js (showToast), domain.js (esc)
// Requiere DOM: #venModal (ui/vender.js)
// ============================================================
(function () {
  var T = window.Tienda, A = window.TiendaApp;
  var e = function (s) { return A.esc(s); };
  var fmt = function (n) { return A.fmt(n); };

  // Estado del formulario abierto
  var ed = null;
  var _compPi = -1;

  function puede() { return window._slUserRol === 'admin'; }
  function toast(m, t) { if (typeof showToast === 'function') showToast(m, t || 'success'); }
  function modal() { return document.getElementById('venModal'); }
  function $(sel) { return modal().querySelector(sel); }
  function pideComp(p) { return !!p && !/^efectivo$/i.test(String(p.medio || '').trim()); }

  function totalActual() {
    var lineas = ed.items.map(function (it) {
      return {
        cantidad: it.cantidad,
        precioUnit: it.precioLista != null ? it.precioLista : it.precioUnit,
        iva: it.ivaPct != null ? it.ivaPct > 0 : it.iva !== false,
        ivaPct: it.ivaPct
      };
    });
    return T.calcularVenta(lineas, { descuentoPct: ed.venta.descuentoPct }).total;
  }

  function ajustarPagosATotal() {
    if (!ed || ed.venta.tipo !== 'recibo' || !ed.pagos.length) return;
    var tot = totalActual();
    if (ed.pagos.length === 1) { ed.pagos[0].valor = tot; return; }
    var rep = T.repartirPagos(ed.pagos.map(function (p) { return p.valor; }), tot, -1);
    ed.pagos.forEach(function (p, k) { p.valor = rep[k]; });
  }

  function cambios() {
    var c = { items: ed.items, pagos: ed.pagos.map(function (p) { return { medio: p.medio, valor: p.valor }; }), notas: ed.notas, cliente: ed.cliente };
    return c;
  }
  // Total con lo que hay en el formulario (sin guardar nada)
  function vista() {
    var r = T.editarVenta(ed.venta, Object.assign(cambios(), { motivo: 'vista previa' }), { fecha: 0 });
    return r.ok ? r : null;
  }

  function opcionesMedios(sel) {
    var ms = T.mediosPago();
    if (sel && ms.indexOf(sel) < 0) ms = [sel].concat(ms);
    return ms.map(function (m) { return '<option' + (m === sel ? ' selected' : '') + '>' + e(m) + '</option>'; }).join('');
  }

  function pagoHtml(p, pi) {
    var puedeQuitar = ed.pagos.length > 1 || ed.venta.tipo === 'remision';
    var comp = '';
    if (window.Comprobantes && pideComp(p)) {
      var mini = p._comp && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p._comp.miniatura) ? p._comp.miniatura : '';
      comp = mini
        ? '<div class="tve-pago-comp"><img src="' + mini + '" alt=""><span>Comprobante listo para guardar</span><button type="button" class="tv-link" data-ed="quitar-comp">Quitar</button></div>'
        : '<div class="tve-pago-comp"><button type="button" class="tv-link" data-ed="adjuntar-comp">+ Adjuntar recibo / comprobante</button></div>';
    }
    return '<div class="tve-pago" data-pi="' + pi + '">' +
      '<select data-ed-medio aria-label="Medio de pago ' + (pi + 1) + '">' + opcionesMedios(p.medio) + '</select>' +
      '<input data-ed-valor inputmode="numeric" value="' + (p.valor ? Math.round(p.valor).toLocaleString('es-CO') : '') + '" placeholder="$ 0" aria-label="Valor del pago ' + (pi + 1) + '">' +
      (puedeQuitar ? '<button type="button" class="tv-quitar" data-ed="quitar-pago" aria-label="Quitar este pago">×</button>' : '') +
      comp + '</div>';
  }

  function estadoPagosTexto() {
    var tot = totalActual();
    var pagado = ed.pagos.reduce(function (a, p) { return a + (Math.round(Number(p.valor)) || 0); }, 0);
    var dif = tot - pagado;
    if (ed.venta.tipo === 'recibo') {
      if (dif === 0) return '';
      return dif > 0 ? 'Falta registrar ' + fmt(dif) + ' para completar el total.' : 'Sobran ' + fmt(-dif) + ' sobre el total.';
    }
    return 'Saldo pendiente: ' + fmt(Math.max(0, dif));
  }

  // Edición integrada de una línea: descripción, garantía y componentes. Se abre con
  // "Editar" dentro de la línea; los cambios quedan en un borrador hasta "Listo", y
  // se aplican a la venta solo al guardar la corrección.
  function borradorDe(it) {
    if (Array.isArray(it.desglose)) return { nombre: it.nombre, garantia: it.garantia || '', detalle: it.descripcion || '', desglose: it.desglose.map(function (x) { return { chip: x.chip || '', value: x.value || '' }; }) };
    var sp = window.especificacionesDeLinea ? especificacionesDeLinea(it.nombre, it.categoria) : null;
    return {
      nombre: sp ? sp.titulo : it.nombre,
      garantia: it.garantia || '',
      detalle: it.descripcion || '',
      desglose: sp ? sp.specs.map(function (x) { return { chip: x.chip || '', value: x.value || '' }; }) : []
    };
  }
  function lineaBorradorHtml(it, i) {
    var d = it._draft;
    return '<div class="tve-edit" data-ed-panel>' +
      '<div class="tve-edit-campos">' +
        '<label class="tve-edit-f"><span>Descripción</span><input data-ed-nombre value="' + e(d.nombre) + '" maxlength="200" autocomplete="off"></label>' +
        '<label class="tve-edit-f"><span>Garantía</span><input data-ed-garantia value="' + e(d.garantia) + '" maxlength="60" placeholder="Ej: 12 meses" autocomplete="off"></label>' +
      '</div>' +
      '<label class="tve-edit-f"><span>Detalle (alcance)</span><textarea data-ed-detalle rows="4" maxlength="2000">' + e(d.detalle || '') + '</textarea></label>' +
      '<span class="tve-edit-titulo">Componentes</span>' +
      '<div class="tve-comps">' + d.desglose.map(function (c, ci) {
        return '<div class="tve-comp" data-ci="' + ci + '">' +
          '<input data-ed-clabel value="' + e(c.chip) + '" maxlength="40" placeholder="Ej: Memoria" aria-label="Nombre del componente" autocomplete="off">' +
          '<input data-ed-cvalor value="' + e(c.value) + '" maxlength="120" placeholder="Ej: 32GB D5" aria-label="Valor del componente" autocomplete="off">' +
          '<button type="button" data-ed="quitar-comp" aria-label="Quitar componente">×</button></div>';
      }).join('') + '</div>' +
      '<button type="button" class="tv-link" data-ed="agregar-comp">+ Agregar componente</button>' +
      '<div class="tve-edit-pie"><button type="button" class="tv-btn tv-btn-suave" data-ed="cancelar-linea">Cancelar</button>' +
      '<button type="button" class="tv-btn tv-btn-tinta" data-ed="listo-linea">Listo</button></div>' +
    '</div>';
  }
  function lineaHtml(it, i) {
    var calc = T.calcularLinea({ cantidad: it.cantidad, precioUnit: it.precioLista != null ? it.precioLista : it.precioUnit, iva: it.ivaPct != null ? it.ivaPct > 0 : it.iva !== false, ivaPct: it.ivaPct });
    var abierta = !!it._draft;
    return '<li class="tve-linea" data-i="' + i + '"><span class="tve-nom"><b>' + e(it.nombre) + '</b><small>' + e(it.sku) + (it.base === undefined ? ' · nuevo' : '') + (it.garantia ? ' · Garantía ' + e(it.garantia) : '') + '</small>' +
      (abierta ? '' : '<button type="button" class="tv-link tve-edit-btn" data-ed="editar-linea" aria-label="Editar descripción, garantía y componentes de ' + e(it.nombre) + '">Editar</button>') + '</span>' +
      '<span class="tve-cant" role="group" aria-label="Cantidad"><button type="button" data-ed="menos" aria-label="Quitar una unidad">−</button><input data-ed-cant inputmode="numeric" value="' + it.cantidad + '" aria-label="Cantidad de ' + e(it.nombre) + '"><button type="button" data-ed="mas" aria-label="Agregar una unidad">+</button></span>' +
      '<b class="tve-total">' + fmt(calc.total) + '</b>' +
      '<button type="button" class="tv-quitar" data-ed="quitar" aria-label="Quitar ' + e(it.nombre) + ' de la venta">×</button>' +
      (it.noInventariable ? '' : '<label class="tv-serial tve-serial"><span>Serial</span><input data-ed-serial maxlength="200" autocomplete="off" spellcheck="false" value="' + e(it.serial || '') + '" placeholder="Opcional" aria-label="Serial de ' + e(it.nombre) + '"></label>') +
      (abierta ? lineaBorradorHtml(it, i) : '') +
      '</li>';
  }

  function pintar() {
    var v = ed.venta;
    var r = vista();
    var cli = ed.cliente ? ed.cliente : v.cliente;
    var docCli = (cli.tipoDoc || 'CC') + ' ' + T.formatearDocumento(cli.tipoDoc, cli.documento);
    modal().innerHTML = '<div class="tv-modal-caja tve" role="dialog" aria-modal="true" aria-label="Corregir ' + e(v.numero) + '">' +
      '<header class="tv-modal-cab"><b>Corregir ' + e(v.numero) + '</b><button type="button" class="tv-x" data-ed="cerrar" aria-label="Cerrar">×</button></header>' +
      '<div class="tve-cuerpo">' +
        '<section class="tve-sec"><h4>Cliente</h4>' +
          '<div class="tve-cli"><b>' + e(cli.nombre) + '</b><span>' + e(docCli) + (cli.telefono ? ' · ' + e(cli.telefono) : '') + '</span>' + (ed.cliente ? '<em>Cambiará al guardar</em>' : '') + '</div>' +
          '<label class="tv-buscar"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><input id="venEdCli" placeholder="Cambiar por otro cliente: cédula o nombre" autocomplete="off" aria-label="Buscar otro cliente"></label>' +
          '<ul class="tv-lista-cli" id="venEdCliRes"></ul>' +
          '<button type="button" class="tv-link" data-ed="cliente-nuevo">' + (ed.formCliente ? 'Ocultar datos nuevos' : 'Escribir los datos de otro cliente') + '</button>' +
          (ed.formCliente ? '<div class="tve-form">' +
            '<div class="tv-f"><label for="venEdDoc">Documento</label><input id="venEdDoc" inputmode="numeric" autocomplete="off"></div>' +
            '<div class="tv-f"><label for="venEdNom">Nombre</label><input id="venEdNom" autocomplete="off"></div>' +
            '<div class="tv-f"><label for="venEdTel">Teléfono</label><input id="venEdTel" inputmode="tel" autocomplete="off"></div>' +
            '<button type="button" class="tv-btn tv-btn-suave" data-ed="usar-datos">Usar este cliente</button></div>' : '') +
        '</section>' +
        '<section class="tve-sec"><h4>Productos</h4>' +
          '<ul class="tve-lineas">' + ed.items.map(lineaHtml).join('') + '</ul>' +
          '<label class="tv-buscar"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><input id="venEdProd" placeholder="Agregar un producto: nombre o código" autocomplete="off" aria-label="Agregar un producto"></label>' +
          '<ul class="tv-lista-cli" id="venEdProdRes"></ul>' +
        '</section>' +
        '<section class="tve-sec"><h4>Forma de pago</h4>' +
          '<div class="tve-pagos">' + ed.pagos.map(pagoHtml).join('') + '</div>' +
          '<button type="button" class="tv-link" data-ed="otro-pago">' + (ed.pagos.length <= 1 ? '+ Dividir en varios pagos / agregar otro recibo' : '+ Agregar otro medio de pago') + '</button>' +
          '<small class="tv-ayuda" id="venEdPagosDif">' + e(estadoPagosTexto()) + '</small>' +
        '</section>' +
        '<section class="tve-sec"><h4>Notas de la venta</h4><textarea id="venEdNotas" rows="2" placeholder="Opcional: aparece en la remisión">' + e(ed.notas) + '</textarea></section>' +
        '<section class="tve-sec"><h4>Motivo (opcional)</h4><input id="venEdMotivo" autocomplete="off" value="' + e(ed.motivo) + '" placeholder="Si quieres, anota por qué"><small class="tv-ayuda">No hace falta: el sistema anota solo cada cambio con la fecha, la hora y quién lo hizo.</small></section>' +
      '</div>' +
      '<footer class="tve-pie"><span class="tve-suma" id="venEdSuma">' + (function () { var tc = totalActual(); return 'Total ' + fmt(v.total) + (tc !== v.total ? ' → <b>' + fmt(tc) + '</b>' : ''); })() + '</span>' +
        '<p class="tv-error" id="venEdError" role="alert"></p>' +
        '<button type="button" class="tv-btn tv-btn-suave" data-ed="cerrar">Cancelar</button>' +
        '<button type="button" class="tv-btn tv-btn-tinta" data-ed="guardar"' + (ed.guardando ? ' disabled' : '') + '>' + (ed.guardando ? 'Guardando…' : 'Guardar corrección') + '</button></footer>' +
    '</div>';
  }

  // Los resultados se repintan sin tocar el resto (no se pierde el foco al escribir)
  function resultadosCliente(txt) {
    var ul = document.getElementById('venEdCliRes');
    if (!ul) return;
    var db = A.db();
    var lista = T.limpiarEspacios(txt) ? db.buscarClientes(txt, 5, { incluirVentas: true }) : [];
    ul.innerHTML = lista.length ? lista.map(function (c) {
      return '<li><button type="button" class="tv-cli" data-ed="elegir-cliente" data-id="' + e(c.id) + '"><span><b>' + e(c.nombre) + '</b><small>' + e(c.tipoDoc) + ' ' + e(T.formatearDocumento(c.tipoDoc, c.documento)) + (c.telefono ? ' · ' + e(c.telefono) : '') + (c.soloVenta ? ' · de una venta anterior' : '') + '</small></span></button></li>';
    }).join('') : (T.limpiarEspacios(txt) ? '<li class="tv-vacio">No hay clientes con «' + e(txt) + '». Escribe sus datos abajo.</li>' : '');
  }
  function resultadosProducto(txt) {
    var ul = document.getElementById('venEdProdRes');
    if (!ul) return;
    var q = T.textoBusqueda(txt);
    var lista = q ? A.productos().filter(function (p) { return q.split(' ').every(function (w) { return p._busq.indexOf(w) >= 0; }); }).slice(0, 6) : [];
    ul.innerHTML = lista.length ? lista.map(function (p) {
      return '<li><button type="button" class="tv-cli" data-ed="agregar" data-sku="' + e(p.sku) + '"><span><b>' + e(p.nombre) + '</b><small>' + e(p.sku) + ' · ' + e(p.categoria) + ' · ' + fmt(p.precio) + '</small></span></button></li>';
    }).join('') : (q ? '<li class="tv-vacio">No encuentro «' + e(txt) + '».</li>' : '');
  }

  // Lee lo escrito en los paneles abiertos de línea (para no perderlo al repintar).
  function leerBorradores() {
    if (!ed) return;
    modal().querySelectorAll('.tve-linea[data-i]').forEach(function (li) {
      var it = ed.items[Number(li.dataset.i)], p = li.querySelector('[data-ed-panel]');
      if (!it || !it._draft || !p) return;
      var d = it._draft, g = function (sel) { var el = p.querySelector(sel); return el ? el.value : ''; };
      d.nombre = g('[data-ed-nombre]'); d.garantia = g('[data-ed-garantia]'); d.detalle = g('[data-ed-detalle]');
      d.desglose = Array.prototype.map.call(p.querySelectorAll('.tve-comp'), function (row) {
        return { chip: row.querySelector('[data-ed-clabel]').value, value: row.querySelector('[data-ed-cvalor]').value };
      });
    });
  }
  // Pasa el borrador de una línea a la venta (vacío en la descripción = conserva la anterior).
  function aplicarBorrador(it) {
    var d = it._draft;
    if (!d) return;
    var nombre = String(d.nombre || '').trim();
    if (nombre) it.nombre = nombre;
    it.garantia = String(d.garantia || '').trim();
    var det = T.limpiarDescripcion(d.detalle);
    if (det) it.descripcion = det; else delete it.descripcion;
    it.desglose = d.desglose.filter(function (c) { return String(c.value || '').trim(); });
    delete it._draft;
  }
  function leerCampos() {
    var n = document.getElementById('venEdNotas'), m = document.getElementById('venEdMotivo');
    if (n) ed.notas = n.value;
    if (m) ed.motivo = m.value;
    leerBorradores();
  }
  function repintar() { leerCampos(); pintar(); }
  function error(msg) { var el = document.getElementById('venEdError'); if (el) el.textContent = msg || ''; }

  function elegirCompArchivo(pi) {
    if (!window.Comprobantes) return;
    _compPi = pi;
    var inp = document.getElementById('venEdCompArchivo');
    if (!inp) {
      inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*'; inp.hidden = true; inp.id = 'venEdCompArchivo';
      inp.addEventListener('change', function () {
        var f = inp.files && inp.files[0];
        inp.value = '';
        if (!f || !ed || !ed.pagos[_compPi]) return;
        var idx = _compPi;
        window.Comprobantes.comprimir(f).then(function (r) {
          if (!ed || !ed.pagos[idx]) return;
          ed.pagos[idx]._comp = r;
          repintar();
          return window.Comprobantes.leer ? window.Comprobantes.leer(r.imagen) : null;
        }).then(function (l) {
          if (ed && ed.pagos[idx] && ed.pagos[idx]._comp && l) ed.pagos[idx]._comp.lectura = l;
        }, function (er) { toast((er && er.message) || 'No se pudo leer la imagen', 'warn'); });
      });
      document.body.appendChild(inp);
    }
    inp.click();
  }

  function subirCompsEdicion(venta, pagosConComp) {
    var con = (pagosConComp || []).filter(function (p) { return p && p._comp && Number(p.valor) > 0; });
    if (!con.length || !window.Comprobantes) return null;
    return Promise.all(con.map(function (p) {
      return window.Comprobantes.subir({
        ventaId: venta.id,
        ventaNumero: venta.numero,
        cliente: (venta.cliente || {}).nombre || '',
        medio: p.medio,
        valor: Math.round(Number(p.valor)) || 0,
        imagen: p._comp.imagen,
        miniatura: p._comp.miniatura,
        lectura: p._comp.lectura || null
      });
    }));
  }

  function alClick(ev) {
    var b = ev.target.closest && ev.target.closest('[data-ed]');
    if (!b || !ed || !modal().contains(b)) return;
    var li = b.closest('.tve-linea'), i = li ? Number(li.dataset.i) : -1;
    var piEl = b.closest('.tve-pago'), pi = piEl ? Number(piEl.dataset.pi) : -1;
    switch (b.dataset.ed) {
      case 'cerrar': cerrar(null); break;
      case 'menos': if (ed.items[i] && ed.items[i].cantidad > 1) { ed.items[i].cantidad--; ajustarPagosATotal(); repintar(); } break;
      case 'mas': if (ed.items[i]) { ed.items[i].cantidad++; ajustarPagosATotal(); repintar(); } break;
      case 'quitar':
        if (ed.items.length <= 1) { error('La venta necesita al menos un producto. Para anularla usa Anular.'); break; }
        ed.items.splice(i, 1); ajustarPagosATotal(); repintar(); break;
      case 'agregar': {
        var p = A.productos().filter(function (x) { return x.sku === b.dataset.sku; })[0];
        if (!p) break;
        var ya = ed.items.filter(function (x) { return x.sku === p.sku; })[0];
        if (ya) ya.cantidad++;
        else ed.items.push({ sku: p.sku, nombre: p.nombre, categoria: p.categoria, cantidad: 1, precioUnit: p.precio, iva: p.iva !== false, garantia: p.garantia || '', noInventariable: !!p.noInventariable });
        ajustarPagosATotal(); repintar(); break;
      }
      case 'otro-pago': {
        var tot = totalActual();
        var pagado = ed.pagos.reduce(function (a, x) { return a + (Math.round(Number(x.valor)) || 0); }, 0);
        var libre = T.mediosPago().filter(function (m) { return !ed.pagos.some(function (x) { return x.medio === m; }); })[0] || T.mediosPago()[0] || 'Transferencia';
        ed.pagos.push({ medio: libre, valor: Math.max(0, tot - pagado) });
        repintar();
        var ult = modal().querySelector('.tve-pago[data-pi="' + (ed.pagos.length - 1) + '"] [data-ed-valor]');
        if (ult) { ult.focus(); if (ult.select) ult.select(); }
        break;
      }
      case 'quitar-pago': {
        if (pi < 0 || !ed.pagos[pi]) break;
        ed.pagos.splice(pi, 1);
        if (ed.pagos.length === 1 && ed.venta.tipo === 'recibo') ed.pagos[0].valor = totalActual();
        repintar();
        break;
      }
      case 'adjuntar-comp': if (pi >= 0) elegirCompArchivo(pi); break;
      case 'quitar-comp': if (pi >= 0 && ed.pagos[pi]) { delete ed.pagos[pi]._comp; repintar(); } break;
      case 'elegir-cliente': {
        var c = A.db().clientePorId(b.dataset.id);
        if (c) { ed.cliente = { tipoDoc: c.tipoDoc, documento: c.documento, nombre: c.nombre, telefono: c.telefono || '', correo: c.correo || '', direccion: c.direccion || '', ciudad: c.ciudad || '' }; repintar(); }
        break;
      }
      case 'cliente-nuevo': ed.formCliente = !ed.formCliente; repintar(); break;
      case 'usar-datos': {
        var g = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
        var r = T.validarCliente({ tipoDoc: 'CC', documento: g('venEdDoc'), nombre: g('venEdNom'), telefono: g('venEdTel'), autorizaDatos: false });
        if (!r.ok) { error(r.errores.documento || r.errores.nombre || r.errores.telefono || 'Revisa los datos del cliente.'); break; }
        ed.cliente = { tipoDoc: r.cliente.tipoDoc, documento: r.cliente.documento, nombre: r.cliente.nombre, telefono: r.cliente.telefono, correo: '', direccion: '', ciudad: '' };
        ed.formCliente = false; repintar(); break;
      }
      case 'editar-linea':
        if (ed.items[i]) { ed.items[i]._draft = borradorDe(ed.items[i]); repintar(); }
        break;
      case 'cancelar-linea':
        if (ed.items[i]) { delete ed.items[i]._draft; repintar(); }
        break;
      case 'listo-linea':
        if (ed.items[i] && ed.items[i]._draft) { leerCampos(); aplicarBorrador(ed.items[i]); pintar(); }
        break;
      case 'agregar-comp':
        if (ed.items[i] && ed.items[i]._draft) { leerCampos(); ed.items[i]._draft.desglose.push({ chip: '', value: '' }); pintar(); }
        break;
      case 'quitar-comp': {
        var rowEl = b.closest('.tve-comp'), ci = rowEl ? Number(rowEl.dataset.ci) : -1;
        if (ed.items[i] && ed.items[i]._draft) { leerCampos(); ed.items[i]._draft.desglose.splice(ci, 1); repintar(); }
        break;
      }
      case 'guardar': guardar(); break;
    }
  }

  function alEscribir(ev) {
    var t = ev.target;
    if (!ed) return;
    if (t.id === 'venEdCli') resultadosCliente(t.value);
    else if (t.id === 'venEdProd') resultadosProducto(t.value);
    else if (t.id === 'venEdNotas') ed.notas = t.value;
    else if (t.id === 'venEdMotivo') ed.motivo = t.value;
    else if (t.hasAttribute && t.hasAttribute('data-ed-serial')) {
      // Sin repintar (perdería el foco); el total no cambia con el serial
      var li = t.closest('.tve-linea'), k = li ? Number(li.dataset.i) : -1;
      if (ed.items[k]) ed.items[k].serial = t.value;
    } else if (t.hasAttribute && t.hasAttribute('data-ed-valor')) {
      var pel = t.closest('.tve-pago'), pi = pel ? Number(pel.dataset.pi) : -1;
      if (!ed.pagos[pi]) return;
      var val = Math.round(Number(String(t.value).replace(/\D/g, ''))) || 0;
      var tot = totalActual();
      if (ed.venta.tipo === 'recibo' && ed.pagos.length > 1 && tot > 0) {
        var nv = T.repartirPagos(ed.pagos.map(function (p) { return p.valor; }), tot, pi, val);
        ed.pagos.forEach(function (p, j) {
          p.valor = nv[j];
          if (j !== pi) {
            var otro = modal().querySelector('.tve-pago[data-pi="' + j + '"] [data-ed-valor]');
            if (otro) otro.value = nv[j] ? nv[j].toLocaleString('es-CO') : '';
          }
        });
      } else {
        ed.pagos[pi].valor = val;
      }
      var difEl = document.getElementById('venEdPagosDif');
      if (difEl) difEl.textContent = estadoPagosTexto();
    }
  }
  function alCambiar(ev) {
    var t = ev.target;
    if (!ed || !t.hasAttribute) return;
    if (t.hasAttribute('data-ed-cant')) {
      var i = Number(t.closest('.tve-linea').dataset.i), q = Math.round(Number(String(t.value).replace(/\D/g, ''))) || 0;
      if (ed.items[i] && q > 0) ed.items[i].cantidad = q;
      ajustarPagosATotal();
      repintar();
    } else if (t.hasAttribute('data-ed-medio')) {
      var pel = t.closest('.tve-pago'), pi = pel ? Number(pel.dataset.pi) : -1;
      if (ed.pagos[pi]) { ed.pagos[pi].medio = t.value; if (!pideComp(ed.pagos[pi])) delete ed.pagos[pi]._comp; repintar(); }
    } else if (t.hasAttribute('data-ed-valor')) {
      var pel2 = t.closest('.tve-pago'), pi2 = pel2 ? Number(pel2.dataset.pi) : -1;
      if (ed.pagos[pi2]) t.value = ed.pagos[pi2].valor ? Math.round(ed.pagos[pi2].valor).toLocaleString('es-CO') : '';
    }
  }

  function guardar() {
    if (ed.guardando) return;
    leerCampos();
    ed.items.forEach(aplicarBorrador);
    var c = cambios();
    c.motivo = ed.motivo;
    var pagosConComp = ed.pagos.slice();
    var conComp = pagosConComp.filter(function (p) { return p && p._comp && Number(p.valor) > 0; });
    var prueba = T.editarVenta(ed.venta, c, { fecha: 0 });
    // Si solo adjuntó comprobantes nuevos sin cambiar datos de la remisión, se suben directo
    if (!prueba.ok && conComp.length && /nada que cambiar/i.test((prueba.errores && prueba.errores[0]) || '')) {
      ed.guardando = true; pintar();
      var ventaActual = ed.venta;
      var subidaSolo = subirCompsEdicion(ventaActual, pagosConComp);
      if (subidaSolo && window.PagosVenta) window.PagosVenta.subiendo(ventaActual.id, subidaSolo);
      Promise.resolve(subidaSolo).then(function () {
        var alCerrar0 = ed.alCerrar;
        ed = null;
        toast(conComp.length === 1 ? 'Comprobante guardado en ' + ventaActual.numero : conComp.length + ' comprobantes guardados en ' + ventaActual.numero);
        if (alCerrar0) alCerrar0(ventaActual);
      }, function (er) {
        ed.guardando = false; pintar();
        error((er && er.message) || 'No se pudo guardar el comprobante.');
      });
      return;
    }
    ed.guardando = true; pintar();
    A.db().editarVenta(ed.venta.id, c, { usuario: A.usuario(), correo: A.correo() }).then(function (r) {
      var subida = subirCompsEdicion(r.venta, pagosConComp);
      if (subida && window.PagosVenta) window.PagosVenta.subiendo(r.venta.id, subida);
      if (subida) subida.catch(function (er) { toast((er && er.message) || 'No se pudo guardar el comprobante', 'warn'); });
      var alCerrar = ed.alCerrar;
      ed = null;
      if (window.Registro && window.Registro.anotar) window.Registro.anotar('venta.corregida', (c.motivo + ': ' + r.resumen.join('; ')).slice(0, 290), r.venta.numero);
      toast('Venta corregida: ' + r.venta.numero);
      if (alCerrar) alCerrar(r.venta);
    }, function (er) {
      ed.guardando = false; pintar();
      error((er.errores && er.errores[0]) || er.message || 'No se pudo guardar la corrección.');
    });
  }

  function cerrar(venta) {
    var alCerrar = ed && ed.alCerrar;
    ed = null;
    if (alCerrar) alCerrar(venta);
  }

  var _enlazado = false;
  function abrir(venta, alCerrar) {
    if (!puede()) { toast('Solo el administrador puede corregir ventas.', 'warn'); return; }
    if (!venta || venta.estado !== 'confirmada') { toast('Una venta anulada no se corrige.', 'warn'); return; }
    var m = modal();
    if (!_enlazado) {
      m.addEventListener('click', alClick);
      m.addEventListener('input', alEscribir);
      m.addEventListener('change', alCambiar);
      _enlazado = true;
    }
    var pagosIni = (venta.pagos || []).filter(function (p) { return p && Number(p.valor) > 0; }).map(function (p) {
      return { medio: p.medio, valor: Math.round(Number(p.valor)) || 0 };
    });
    if (!pagosIni.length && venta.tipo === 'recibo') {
      pagosIni = [{ medio: T.mediosPago()[0] || 'Efectivo', valor: Math.round(Number(venta.total)) || 0 }];
    }
    ed = {
      venta: venta,
      items: (venta.items || []).map(function (it) { return Object.assign({}, it); }),
      pagos: pagosIni,
      cliente: null,
      notas: venta.notas || '',
      motivo: '',
      formCliente: false,
      guardando: false,
      alCerrar: alCerrar
    };
    pintar();
    m.hidden = false;
    var f = document.getElementById('venEdCli'); if (f) f.focus();
  }

  window.VenderEditar = { puede: puede, abrir: abrir };
})();
