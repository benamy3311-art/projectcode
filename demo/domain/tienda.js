// ============================================================
// TIENDA — reglas de ventas, clientes e inventario (lógica pura)
// ============================================================
// Todo lo que decide si una venta es válida y cuánto vale, sin DOM ni
// almacenamiento. Lo usan ui/vender.js, ui/inventario.js y
// infrastructure/tienda-db.js, y lo prueba tests/tienda.test.js cargando
// este mismo archivo. Diseño completo en TIENDA_DATOS.md.
//
// Reglas de oro (para que la información no se pierda ni se contradiga):
//   - Dinero en pesos enteros (COP completo, nunca miles ni decimales).
//   - El inventario NO se guarda como un número que se pisa: es la suma de
//     un libro de movimientos que solo crece (entradas, ventas, ajustes,
//     anulaciones). Así siempre se puede reconstruir y auditar.
//   - Nada se borra: una venta mal hecha se ANULA con movimientos inversos.
//   - Cada registro nace con un id único (uuid) que sirve de llave de
//     idempotencia: si el envío al servidor se repite, no se duplica.
//
// Globales que expone (window.*):
//   Tienda — objeto con las funciones de abajo
// Depende de: nada
// ============================================================
(function (root) {
  'use strict';

  var VERSION_ESQUEMA = 1;
  var IVA_GENERAL = 19;

  var TIPOS_DOC = {
    CC: 'Cédula de ciudadanía',
    NIT: 'NIT',
    CE: 'Cédula de extranjería',
    TI: 'Tarjeta de identidad',
    PPT: 'Permiso por protección temporal',
    PAS: 'Pasaporte'
  };
  var MEDIOS_PAGO = ['Efectivo', 'Tarjeta débito', 'Tarjeta crédito', 'Transferencia', 'Nequi', 'Daviplata'];

  // Lo que cambia por empresa (domain/empresa.js, "Mi empresa"): los medios
  // de pago aceptados y la tarifa de IVA. 0 = no es responsable de IVA: los
  // precios son finales y no se despeja base ni IVA. Lo fija configurar();
  // sin llamarlo, queda como siempre.
  var _medios = MEDIOS_PAGO.slice();
  var _tasa = IVA_GENERAL;
  function configurar(c) {
    c = c || {};
    if (Array.isArray(c.mediosPago) && c.mediosPago.length) _medios = c.mediosPago.slice();
    if (typeof c.tasaIva === 'number' && c.tasaIva >= 0 && c.tasaIva <= 30) _tasa = c.tasaIva;
  }
  var TIPOS_VENTA = {
    // nombre: el tipo de venta (pagó todo / queda debiendo). documento: lo que
    // dice el papel que recibe el cliente: siempre «Remisión».
    recibo: { nombre: 'Recibo de compra', documento: 'Remisión', prefijo: 'RM' },
    remision: { nombre: 'Remisión', documento: 'Remisión', prefijo: 'RM' }
  };
  var MOTIVOS = ['entrada', 'venta', 'ajuste', 'anulacion', 'devolucion', 'inicial'];

  // ── Texto ──────────────────────────────────────────
  function limpiarEspacios(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function textoBusqueda(s) {
    return limpiarEspacios(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  // ── Documentos de identidad ────────────────────────
  // Cédulas, NIT y tarjetas de identidad se guardan solo con dígitos (los
  // puntos y espacios de cómo lo escriba cada asesor no cambian la persona).
  // Pasaporte y PPT pueden llevar letras.
  function normalizarDocumento(tipo, doc) {
    var t = TIPOS_DOC[tipo] ? tipo : 'CC';
    var s = String(doc == null ? '' : doc).toUpperCase();
    if (t === 'PAS' || t === 'PPT') return s.replace(/[^0-9A-Z]/g, '');
    if (t === 'NIT') s = s.split('-')[0]; // el dígito de verificación se calcula, no se guarda
    return s.replace(/\D/g, '');
  }

  // Dígito de verificación del NIT (algoritmo de la DIAN, módulo 11).
  function digitoVerificacionNIT(nit) {
    var n = String(nit || '').replace(/\D/g, '');
    if (!n) return null;
    var pesos = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
    var suma = 0;
    for (var i = 0; i < n.length; i++) {
      var p = pesos[n.length - 1 - i];
      if (p === undefined) return null;
      suma += Number(n.charAt(i)) * p;
    }
    var r = suma % 11;
    return r > 1 ? 11 - r : r;
  }

  function formatearDocumento(tipo, doc) {
    var d = normalizarDocumento(tipo, doc);
    if (!d) return '';
    if (tipo === 'PAS' || tipo === 'PPT') return d;
    var conPuntos = d.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    if (tipo === 'NIT') { var dv = digitoVerificacionNIT(d); return conPuntos + (dv === null ? '' : '-' + dv); }
    return conPuntos;
  }

  // ¿El cliente coincide con lo que se escribió en el buscador? Parcial y sin
  // importar puntos, espacios ni tildes: "1001188", "1.001.188" o "samu sam"
  // encuentran a Samuel Samper, CC 1001188273. Si lo escrito son solo dígitos
  // (3 o más) se busca dentro del documento y del teléfono; si no, cada palabra
  // debe aparecer en el nombre, el documento o el correo.
  function coincideCliente(c, texto) {
    var q = textoBusqueda(texto);
    if (!q) return true;
    var dig = q.replace(/[\s.\-]/g, '');
    if (/^\d+$/.test(dig)) {
      if (dig.length < 3) return false;
      return String(c.documento || '').replace(/\D/g, '').indexOf(dig) >= 0 || String(c.telefono || '').replace(/\D/g, '').indexOf(dig) >= 0;
    }
    var pajar = textoBusqueda((c.nombre || '') + ' ' + (c.documento || '') + ' ' + (c.correo || ''));
    return q.split(' ').every(function (w) { return pajar.indexOf(w) >= 0; });
  }

  // Devuelve el serial (o fragmento separado por coma) que coincide con `texto`,
  // o '' si ninguno coincide. Acepta búsqueda con o sin guiones/espacios.
  function serialCoincidente(venta, texto) {
    var q = textoBusqueda(texto);
    if (!q || !venta || !Array.isArray(venta.items)) return '';
    var qc = q.replace(/[^a-z0-9]/g, '');
    var palabras = q.split(' ');
    for (var i = 0; i < venta.items.length; i++) {
      var sr = limpiarSerial(venta.items[i] && venta.items[i].serial);
      if (!sr) continue;
      var partes = sr.split(',');
      for (var j = 0; j < partes.length; j++) {
        var parte = limpiarEspacios(partes[j]);
        if (!parte) continue;
        var ps = textoBusqueda(parte);
        var pc = ps.replace(/[^a-z0-9]/g, '');
        if (palabras.every(function (w) { return ps.indexOf(w) >= 0; }) || (qc.length >= 3 && pc.indexOf(qc) >= 0)) {
          return parte;
        }
      }
      var todo = textoBusqueda(sr);
      if (palabras.every(function (w) { return todo.indexOf(w) >= 0; })) return sr;
    }
    return '';
  }

  // ¿La venta coincide con el texto buscado (cliente, documento, teléfono,
  // número de remisión o serial de cualquiera de sus productos)?
  function coincideVenta(venta, texto) {
    var q = textoBusqueda(texto);
    if (!q) return true;
    if (!venta) return false;
    if (serialCoincidente(venta, texto)) return true;
    var c = venta.cliente || {};
    var dig = q.replace(/[\s.\-]/g, '');
    if (/^\d+$/.test(dig) && dig.length >= 3) {
      if (String(c.documento || '').replace(/\D/g, '').indexOf(dig) >= 0 || String(c.telefono || '').replace(/\D/g, '').indexOf(dig) >= 0) return true;
    }
    var seriales = (venta.items || []).map(function (it) { return limpiarSerial(it && it.serial); }).filter(Boolean).join(' ');
    var pajar = textoBusqueda((venta.numero || '') + ' ' + (c.nombre || '') + ' ' + (c.documento || '') + ' ' + seriales);
    return q.split(' ').every(function (w) { return pajar.indexOf(w) >= 0; });
  }

  // Pagos repartidos en un recibo (pagó todo): los valores siempre suman el
  // total. Al cambiar el valor de un medio, los demás se ajustan restando (el
  // último absorbe lo que quede). Devuelve los valores nuevos, en el mismo
  // orden; nunca negativos ni por encima del total.
  //   valores: números actuales · total: lo que se debe · editado: índice que
  //   se acaba de cambiar (o -1 para solo cuadrar contra el último) · nuevo: su valor
  function repartirPagos(valores, total, editado, nuevo) {
    var tot = Math.max(0, Math.round(Number(total)) || 0);
    var v = (valores || []).map(function (x) { return Math.max(0, Math.round(Number(x)) || 0); });
    if (v.length < 2) return v.length ? [tot] : [];
    if (editado >= 0 && editado < v.length) v[editado] = Math.min(tot, Math.max(0, Math.round(Number(nuevo)) || 0));
    var otros = [];
    for (var i = 0; i < v.length; i++) if (i !== editado) otros.push(i);
    var resto = tot - (editado >= 0 ? v[editado] : 0);
    otros.forEach(function (idx, k) {
      if (k === otros.length - 1) { v[idx] = Math.max(0, resto); return; }
      var x = Math.min(v[idx], Math.max(0, resto));
      v[idx] = x; resto -= x;
    });
    return v;
  }

  // ── Corregir una venta ya guardada (solo el administrador) ──
  // No se borra nada: la venta conserva su número y se corrige en su sitio,
  // pero cada corrección queda en el historial de la venta (almacén `historial`,
  // colección tienda_historial: quién, cuándo, por qué y qué cambió, antes y
  // después; solo se agrega, nunca se edita ni se borra) y el inventario se ajusta con movimientos nuevos: 'devolucion'
  // para lo que se quita y 'venta' para lo que se agrega.
  //   cambios: { motivo, cliente?, items?, notas? }
  //     items: la lista completa que queda. Una línea ya guardada se manda tal
  //            cual (con su cantidad nueva); una línea nueva trae
  //            { sku, nombre, categoria, cantidad, precioUnit, iva, garantia, noInventariable }.
  //   meta: { usuario, fecha }
  //   meta: { usuario, correo, fecha }
  // Devuelve { ok, errores, venta, movimientos, resumen, entrada } donde `entrada` es
  // el registro del historial (sin id: lo pone quien lo guarda).
  // Serial (o seriales) de una línea: texto libre opcional, para garantías.
  // Varios se separan con coma. Sin saltos de línea y hasta 200 caracteres.
  function limpiarSerial(s) {
    return limpiarEspacios(String(s == null ? '' : s).replace(/[\u0000-\u001f]+/g, ' ')).slice(0, 200);
  }
  // Desglose editado a mano de una línea (componentes que se muestran en la remisión).
  // undefined = la línea no tiene desglose propio (se lee del nombre); [] = sin componentes.
  function limpiarDesglose(lista) {
    if (!Array.isArray(lista)) return undefined;
    return lista.slice(0, 12).map(function (x) {
      return { chip: limpiarEspacios(x && x.chip).slice(0, 40), value: limpiarEspacios(x && x.value).slice(0, 120) };
    }).filter(function (x) { return x.value; });
  }
  // Descripción libre de un producto o línea (alcance de un servicio): conserva los saltos
  // de línea, quita espacios sobrantes por línea y deja a lo más una línea en blanco seguida.
  function limpiarDescripcion(s) {
    return String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ')
      .split('\n').map(function (l) { return l.replace(/[ \t]+/g, ' ').trim(); }).join('\n')
      .replace(/\n{3,}/g, '\n\n').trim().slice(0, 2000);
  }
  function lineaParaCalculo(it) {
    var precio = it.precioLista != null ? it.precioLista : it.precioUnit;
    return Object.assign({}, it, { precioUnit: precio, iva: it.ivaPct != null ? it.ivaPct > 0 : it.iva !== false });
  }
  // Cambios de descripción, garantía o componentes de una línea (cada una se busca
  // por SKU, en el orden en que aparece, para no confundir dos líneas del mismo SKU).
  function resumenDescripcion(antes, despues) {
    var out = [], viejas = {};
    antes.forEach(function (it) { (viejas[it.sku] = viejas[it.sku] || []).push(it); });
    var fmtDesg = function (d) { return (d || []).map(function (x) { return (x.chip ? x.chip + ': ' : '') + x.value; }).join(' · '); };
    despues.forEach(function (it) {
      var cola = viejas[it.sku] || [];
      var previa = cola.shift();
      if (!previa) return;
      var n = it.nombre;
      if (limpiarEspacios(previa.nombre) !== limpiarEspacios(it.nombre)) out.push('Cambió la descripción de «' + previa.nombre + '» a «' + it.nombre + '»');
      if ((previa.garantia || '') !== (it.garantia || '')) out.push('Cambió la garantía de ' + n + ' de «' + (previa.garantia || 'sin garantía') + '» a «' + (it.garantia || 'sin garantía') + '»');
      if (limpiarDescripcion(previa.descripcion) !== limpiarDescripcion(it.descripcion)) out.push('Cambió el detalle de ' + n);
      if (JSON.stringify(previa.desglose || null) !== JSON.stringify(it.desglose || null)) out.push('Cambió los componentes de ' + n + (it.desglose && it.desglose.length ? ': ' + fmtDesg(it.desglose) : ' (quitó el desglose)'));
    });
    return out;
  }
  function resumenCambio(antes, despues) {
    var a = {}, d = {};
    antes.forEach(function (it) { a[it.sku] = { n: it.nombre, q: (a[it.sku] ? a[it.sku].q : 0) + Number(it.cantidad) }; });
    despues.forEach(function (it) { d[it.sku] = { n: it.nombre, q: (d[it.sku] ? d[it.sku].q : 0) + Number(it.cantidad) }; });
    var out = [];
    var seriales = function (lista, k) { return lista.filter(function (it) { return it.sku === k; }).map(function (it) { return limpiarSerial(it.serial); }).filter(Boolean).join(', '); };
    Object.keys(a).forEach(function (k) {
      if (!d[k]) out.push('Quitó ' + a[k].q + ' × ' + a[k].n);
      else if (d[k].q !== a[k].q) out.push('Cambió la cantidad de ' + a[k].n + ' de ' + a[k].q + ' a ' + d[k].q);
      if (!d[k]) return;
      var sa = seriales(antes, k), sd = seriales(despues, k);
      if (sa === sd) return;
      if (!sa) out.push('Anotó el serial de ' + d[k].n + ': ' + sd);
      else if (!sd) out.push('Quitó el serial de ' + d[k].n + ' (era ' + sa + ')');
      else out.push('Cambió el serial de ' + d[k].n + ' de ' + sa + ' a ' + sd);
    });
    Object.keys(d).forEach(function (k) { if (!a[k]) out.push('Agregó ' + d[k].q + ' × ' + d[k].n); });
    return out;
  }
  function miles(n) { return '$ ' + pesos(n).toLocaleString('es-CO'); }
  function editarVenta(venta, cambios, meta) {
    cambios = cambios || {}; meta = meta || {};
    var err = function (m) { return { ok: false, errores: [m] }; };
    if (!venta || venta.estado !== 'confirmada') return err('Solo se corrige una venta vigente: la anulada no se toca.');
    var motivo = limpiarEspacios(cambios.motivo);
    // El motivo es opcional: el historial anota solo, con fecha, hora y usuario, cada cambio.
    var previas = Number(venta.nEdiciones) || 0;
    if (previas >= 400) return err('Esta venta ya tiene demasiadas correcciones.');
    var resumen = [];
    var nueva = Object.assign({}, venta);

    if (cambios.cliente) {
      var rc = validarCliente(cambios.cliente);
      if (!rc.ok) return { ok: false, errores: ['Faltan datos del cliente: ' + Object.keys(rc.errores).join(', ') + '.'] };
      var c = rc.cliente;
      var clave = claveCliente(c.tipoDoc, c.documento);
      if (clave !== venta.clienteClave) resumen.push('Cambió el cliente de «' + ((venta.cliente || {}).nombre || '') + '» a «' + c.nombre + '»');
      else {
        var vc = venta.cliente || {};
        if (limpiarEspacios(vc.nombre) !== c.nombre) resumen.push('Corrigió el nombre del cliente de «' + (vc.nombre || '') + '» a «' + c.nombre + '»');
        [['telefono', 'el teléfono'], ['correo', 'el correo'], ['direccion', 'la dirección'], ['ciudad', 'la ciudad']].forEach(function (k) {
          if (String(c[k[0]] || '') !== String(limpiarEspacios(vc[k[0]]) || '')) resumen.push('Actualizó ' + k[1] + ' del cliente');
        });
      }
      nueva.cliente = { tipoDoc: c.tipoDoc, documento: c.documento, nombre: c.nombre, correo: c.correo, telefono: c.telefono, direccion: c.direccion, ciudad: c.ciudad || '' };
      nueva.clienteClave = clave;
    }

    var movimientos = [];
    if (cambios.items) {
      if (!cambios.items.length) return err('La venta necesita al menos un producto.');
      var mal = null;
      cambios.items.forEach(function (it) {
        if (!it.sku) mal = 'Hay un producto sin código.';
        else if (!cantidadValida(Number(it.cantidad))) mal = 'Cantidad inválida en ' + (it.nombre || it.sku) + '.';
        else if (!(pesos(it.precioLista != null ? it.precioLista : it.precioUnit) >= 0)) mal = 'Precio inválido en ' + (it.nombre || it.sku) + '.';
      });
      if (mal) return err(mal);
      var calc = calcularVenta(cambios.items.map(lineaParaCalculo), { descuentoPct: venta.descuentoPct });
      var lineas = calc.lineas.map(function (l, i) {
        var o = cambios.items[i];
        var linea = { sku: String(l.sku), nombre: l.nombre, categoria: l.categoria || '', cantidad: l.cantidad, precioLista: l.precioLista, precioUnit: l.precioUnit, ivaPct: l.ivaPct, base: l.base, iva: l.iva, total: l.total, garantia: l.garantia || '', noInventariable: !!l.noInventariable };
        linea.nombre = limpiarEspacios(linea.nombre).slice(0, 200) || linea.nombre;
        linea.garantia = limpiarEspacios(linea.garantia).slice(0, 60);
        var serial = limpiarSerial(o.serial);
        if (serial) linea.serial = serial;
        var desglose = limpiarDesglose(o.desglose);
        if (desglose !== undefined) linea.desglose = desglose;
        var descripcion = limpiarDescripcion(o.descripcion);
        if (descripcion) linea.descripcion = descripcion;
        if (o.compra && compraValida(o.compra) && !o.noInventariable) linea.compra = { proveedorId: o.compra.proveedorId, costo: o.compra.costo };
        return linea;
      });
      resumen = resumen.concat(resumenCambio(venta.items || [], lineas));
      resumen = resumen.concat(resumenDescripcion(venta.items || [], lineas));
      var total = calc.total;
      nueva.items = lineas;
      nueva.base = calc.base; nueva.iva = calc.iva; nueva.total = total; nueva.descuento = calc.descuento;
      // Recibo (pagó todo): los pagos siguen sumando el total, el último medio absorbe la diferencia.
      // Remisión: el abono no cambia; el saldo es lo que falte. Si además vienen pagos nuevos,
      // se validan y aplican en el bloque de cambios.pagos más abajo.
      if (cambios.pagos === undefined) {
        var pagos = (venta.pagos || []).map(function (p) { return { medio: p.medio, valor: pesos(p.valor) }; });
        if (venta.tipo === 'recibo' && pagos.length) {
          var rep = repartirPagos(pagos.map(function (p) { return p.valor; }), total, -1);
          if (pagos.length === 1) rep = [total];
          pagos = pagos.map(function (p, i) { return { medio: p.medio, valor: rep[i] }; });
        }
        var pagado = pagos.reduce(function (a, p) { return a + p.valor; }, 0);
        if (pagado > total) return err('Lo abonado supera el nuevo total: la venta quedaría pagada de más.');
        nueva.pagos = pagos; nueva.pagado = pagado; nueva.saldo = Math.max(0, total - pagado);
      }
      if (total !== venta.total) resumen.push('El total pasó de ' + miles(venta.total) + ' a ' + miles(total));

      // Inventario: la diferencia por producto, solo de lo que mueve existencias
      var antes = {}, despues = {};
      (venta.items || []).forEach(function (it) { if (!it.noInventariable) antes[it.sku] = (antes[it.sku] || 0) + Number(it.cantidad); });
      lineas.forEach(function (it) { if (!it.noInventariable) despues[it.sku] = (despues[it.sku] || 0) + Number(it.cantidad); });
      var skus = Object.keys(antes).concat(Object.keys(despues).filter(function (k) { return !(k in antes); }));
      skus.forEach(function (sku) {
        var d = (antes[sku] || 0) - (despues[sku] || 0);
        if (d > 0) movimientos.push({ sku: sku, delta: d, motivo: 'devolucion', ref: venta.id, nota: 'Corrige ' + (venta.numero || '') });
        else if (d < 0) movimientos.push({ sku: sku, delta: d, motivo: 'venta', ref: venta.id, nota: 'Corrige ' + (venta.numero || '') });
      });
      var n = previas;
      movimientos.forEach(function (m, i) { m.id = venta.id + '-e' + n + '-' + i; m.fecha = meta.fecha; m.usuario = meta.usuario || ''; m.caja = venta.caja || ''; });
    }
    if (cambios.pagos !== undefined) {
      if (!Array.isArray(cambios.pagos)) return err('Los pagos deben ser una lista.');
      var mediosPrev = (venta.pagos || []).map(function (p) { return p && p.medio; }).filter(Boolean);
      var rp = validarPagos(cambios.pagos, nueva.total, venta.tipo, mediosPrev);
      if (!rp.ok) return err(rp.errores[0]);
      var pagosAntes = (venta.pagos || []).filter(function (p) { return p && pesos(p.valor) > 0; }).map(function (p) { return { medio: p.medio, valor: pesos(p.valor) }; });
      var textoPagos = function (ps) { return ps.length ? ps.map(function (p) { return p.medio + ' ' + miles(p.valor); }).join(' + ') : 'sin abono'; };
      if (textoPagos(pagosAntes) !== textoPagos(rp.pagos)) {
        resumen.push('Cambió la forma de pago de «' + textoPagos(pagosAntes) + '» a «' + textoPagos(rp.pagos) + '»');
      }
      nueva.pagos = rp.pagos;
      nueva.pagado = rp.pagado;
      nueva.saldo = rp.saldo;
    }
    if (cambios.notas !== undefined && limpiarEspacios(cambios.notas) !== limpiarEspacios(venta.notas)) {
      nueva.notas = limpiarEspacios(cambios.notas);
      var nAnt = limpiarEspacios(venta.notas);
      resumen.push(!nueva.notas ? 'Quitó la nota «' + nAnt + '»' : nAnt ? 'Cambió la nota de «' + nAnt + '» a «' + nueva.notas + '»' : 'Puso la nota «' + nueva.notas + '»');
    }
    if (!resumen.length) return err('No hay nada que cambiar.');
    nueva.nEdiciones = previas + 1;
    var entrada = { ventaId: venta.id, numero: venta.numero || '', tipo: 'correccion', fecha: meta.fecha, usuario: String(meta.usuario || '').slice(0, 80), correo: String(meta.correo || '').slice(0, 120), motivo: motivo.slice(0, 300), cambios: resumen.slice(0, 20).map(function (x) { return String(x).slice(0, 200); }), totalAntes: venta.total, totalDespues: nueva.total, caja: venta.caja || '' };
    return { ok: true, errores: [], venta: nueva, movimientos: movimientos, resumen: resumen, entrada: entrada };
  }

  // ── Historial de una remisión (solo se agrega) ──────
  // Cada cambio de una venta (corrección o anulación) deja una entrada con la
  // fecha, el usuario y lo que cambió. Se guarda en la MISMA transacción que el
  // cambio (tienda-db.js): si la entrada no se puede escribir, el cambio no se
  // aplica. Nunca se edita ni se borra (ni aquí, ni en la base, ni en las reglas).
  function entradaAnulacion(venta, anulacion, meta) {
    meta = meta || {};
    return { ventaId: venta.id, numero: venta.numero || '', tipo: 'anulacion', fecha: anulacion.fecha, usuario: String(anulacion.usuario || meta.usuario || '').slice(0, 80), correo: String(meta.correo || '').slice(0, 120), motivo: limpiarEspacios(anulacion.motivo).slice(0, 300), cambios: ['Anuló la remisión: el inventario se devolvió'], totalAntes: venta.total, totalDespues: venta.total, caja: venta.caja || '' };
  }
  // Lista legible, de la más antigua a la más reciente: primero cuándo y quién la
  // creó (sale de la propia venta), luego cada entrada guardada.
  function historialLegible(venta, entradas) {
    var orden = (entradas || []).slice().sort(function (a, b) { return (a.fecha - b.fecha) || String(a.id).localeCompare(String(b.id)); });
    var totalInicial = orden.length && orden[0].tipo === 'correccion' && orden[0].totalAntes != null ? orden[0].totalAntes : venta.total;
    var frases0 = ['Creó la remisión ' + (venta.numero || '') + ' por ' + miles(totalInicial)];
    // Los seriales con que salió. Si después hubo correcciones, cada cambio de
    // serial queda en su propia entrada (con el valor anterior).
    if (!orden.some(function (e) { return e.tipo === 'correccion'; })) {
      (venta.items || []).forEach(function (it) { var sr = limpiarSerial(it.serial); if (sr) frases0.push('Serial de ' + it.nombre + ': ' + sr); });
    }
    var out = [{ fecha: venta.fecha, usuario: venta.usuario || '', correo: '', tipo: 'creacion', frases: frases0, motivo: '' }];
    orden.forEach(function (e) {
      out.push({ fecha: e.fecha, usuario: e.usuario || '', correo: e.correo || '', tipo: e.tipo, frases: (e.cambios || []).slice(), motivo: e.motivo || '' });
    });
    return out;
  }

  function claveCliente(tipo, doc) {
    var t = TIPOS_DOC[tipo] ? tipo : 'CC';
    return t + ':' + normalizarDocumento(t, doc);
  }

  // ── Cliente ────────────────────────────────────────
  // Obligatorios: nombre y documento. Lo demás es opcional, pero si viene
  // tiene que tener sentido (un correo mal escrito no sirve para nada).
  var RE_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  function validarCliente(c) {
    c = c || {};
    var errores = {};
    var tipo = TIPOS_DOC[c.tipoDoc] ? c.tipoDoc : 'CC';
    // Sin marcas de WhatsApp al borde (*Juan Pérez*): quedaban en el nombre guardado
    var nombre = limpiarEspacios(String(c.nombre == null ? '' : c.nombre).replace(/^[\s*_~]+|[\s*_~]+$/g, ''));
    var documento = normalizarDocumento(tipo, c.documento);
    var correo = limpiarEspacios(c.correo).toLowerCase();
    var telefono = String(c.telefono == null ? '' : c.telefono).replace(/[^\d+]/g, '');
    var direccion = limpiarEspacios(c.direccion);
    var ciudad = limpiarEspacios(c.ciudad);

    if (nombre.length < 3) errores.nombre = 'Escribe el nombre del cliente.';
    else if (nombre.length > 120) errores.nombre = 'El nombre es demasiado largo.';

    if (!documento) errores.documento = 'Escribe el número de documento.';
    else if ((tipo === 'CC' || tipo === 'TI') && (documento.length < 5 || documento.length > 11)) errores.documento = 'La cédula debe tener entre 5 y 11 dígitos.';
    else if (tipo === 'NIT' && (documento.length < 8 || documento.length > 10)) errores.documento = 'El NIT debe tener 9 dígitos (sin el de verificación).';
    else if (documento.length < 3 || documento.length > 20) errores.documento = 'Revisa el número de documento.';

    if (correo && !RE_CORREO.test(correo)) errores.correo = 'Ese correo no parece válido.';
    var digitosTel = telefono.replace(/\D/g, '');
    if (telefono && (digitosTel.length < 7 || digitosTel.length > 15)) errores.telefono = 'Revisa el teléfono (7 a 15 dígitos).';
    if (direccion.length > 160) errores.direccion = 'La dirección es demasiado larga.';
    if (ciudad.length > 60) errores.ciudad = 'La ciudad es demasiado larga.';

    var ok = Object.keys(errores).length === 0;
    return {
      ok: ok,
      errores: errores,
      cliente: {
        tipoDoc: tipo,
        documento: documento,
        nombre: nombre,
        correo: correo,
        telefono: telefono,
        direccion: direccion,
        ciudad: ciudad,
        autorizaDatos: !!c.autorizaDatos
      }
    };
  }

  // ── Dinero ─────────────────────────────────────────
  function pesos(n) { var v = Math.round(Number(n) || 0); return v === 0 ? 0 : v; }
  function cantidadValida(q) { return Number.isInteger(q) && q > 0 && q <= 100000; }

  // Una línea: el precio unitario ya incluye IVA cuando el producto lo lleva
  // (así se cotiza en la tienda). La base se despeja por línea, no por
  // unidad, para que la suma de líneas cuadre con el total impreso.
  function calcularLinea(item) {
    var cant = Number(item.cantidad);
    var precio = pesos(item.precioUnit);
    var tasa = !_tasa || item.iva === false || item.ivaPct === 0 ? 0 : (Number(item.ivaPct) || _tasa);
    var total = pesos(precio * cant);
    var base = tasa ? pesos(total / (1 + tasa / 100)) : total;
    return { cantidad: cant, precioUnit: precio, ivaPct: tasa, base: base, iva: total - base, total: total };
  }

  // Descuento opcional en porcentaje (pago de contado, por ejemplo): se
  // aplica a cada línea antes de despejar el IVA.
  function calcularVenta(items, opciones) {
    var dPct = Math.max(0, Math.min(50, Number(opciones && opciones.descuentoPct) || 0));
    var lineas = [], base = 0, iva = 0, total = 0, unidades = 0, bruto = 0;
    (items || []).forEach(function (it) {
      var precioFinal = dPct ? pesos(it.precioUnit * (1 - dPct / 100)) : pesos(it.precioUnit);
      var l = calcularLinea({ cantidad: it.cantidad, precioUnit: precioFinal, iva: it.iva, ivaPct: it.ivaPct });
      bruto += pesos(it.precioUnit) * (Number(it.cantidad) || 0);
      lineas.push(Object.assign({}, it, l, { precioLista: pesos(it.precioUnit) }));
      base += l.base; iva += l.iva; total += l.total; unidades += l.cantidad;
    });
    return { lineas: lineas, base: base, iva: iva, total: total, unidades: unidades, descuentoPct: dPct, descuento: bruto - total };
  }

  // Pagos: en un recibo lo pagado debe cubrir el total exacto. En una
  // remisión puede quedar saldo (mercancía entregada a crédito o con abono).
  function validarPagos(pagos, total, tipo, mediosExtra) {
    var lista = (pagos || []).filter(function (p) { return p && pesos(p.valor) > 0; });
    var permitidos = Array.isArray(mediosExtra) && mediosExtra.length ? _medios.concat(mediosExtra) : _medios;
    var errores = [];
    var pagado = 0;
    lista.forEach(function (p) {
      if (permitidos.indexOf(p.medio) < 0) errores.push('Medio de pago no reconocido: ' + p.medio);
      pagado += pesos(p.valor);
    });
    if (tipo === 'recibo') {
      if (!lista.length) errores.push('Registra cómo pagó el cliente.');
      else if (pagado !== total) errores.push(pagado < total ? 'Falta registrar ' + (total - pagado) + ' pesos del pago.' : 'Lo registrado supera el total en ' + (pagado - total) + ' pesos.');
    } else if (pagado > total) {
      errores.push('El abono supera el total.');
    }
    return { ok: errores.length === 0, errores: errores, pagado: pagado, saldo: Math.max(0, total - pagado), pagos: lista.map(function (p) { return { medio: p.medio, valor: pesos(p.valor) }; }) };
  }

  // ── Venta completa ─────────────────────────────────
  // stock: mapa sku → existencias. Con permitirSinExistencias en false, no
  // se puede vender más de lo que hay; en true solo se avisa.
  function validarVenta(v, opciones) {
    opciones = opciones || {};
    var errores = [], avisos = [];
    var rc = validarCliente(v.cliente);
    if (!rc.ok) errores.push('Faltan datos del cliente: ' + Object.keys(rc.errores).join(', ') + '.');
    if (!TIPOS_VENTA[v.tipo]) errores.push('Tipo de documento desconocido.');
    if (!v.items || !v.items.length) errores.push('Agrega al menos un producto.');
    var porSku = {};
    (v.items || []).forEach(function (it) {
      if (!it.sku) errores.push('Hay un producto sin código.');
      if (!cantidadValida(Number(it.cantidad))) errores.push('Cantidad inválida en ' + (it.nombre || it.sku) + '.');
      // pesos() vuelve 0 lo que no es número ("1.250.000"): se mira el valor crudo.
      var pu = it.precioUnit == null || it.precioUnit === '' ? 0 : Number(it.precioUnit);
      if (!isFinite(pu) || !(pesos(pu) >= 0)) errores.push('Precio inválido en ' + (it.nombre || it.sku) + '.');
      if (it.compra) {
        if (it.noInventariable) errores.push('Un producto que no mueve inventario no puede llevar compra: ' + (it.nombre || it.sku) + '.');
        else if (!compraValida(it.compra)) errores.push('La compra de ' + (it.nombre || it.sku) + ' necesita proveedor y costo entero en pesos.');
        return; // la compra cubre estas unidades: no se comparan con las existencias
      }
      porSku[it.sku] = (porSku[it.sku] || 0) + (Number(it.cantidad) || 0);
    });
    if (opciones.stock) {
      Object.keys(porSku).forEach(function (sku) {
        if (opciones.noInventariables && opciones.noInventariables[sku]) return;
        var hay = Number(opciones.stock[sku]) || 0;
        if (porSku[sku] > hay) {
          var msg = 'Sin existencias suficientes de ' + sku + ' (hay ' + hay + ', se venden ' + porSku[sku] + ').';
          if (opciones.permitirSinExistencias) avisos.push(msg); else errores.push(msg);
        }
      });
    }
    var calc = calcularVenta(v.items || [], { descuentoPct: v.descuentoPct });
    var rp = validarPagos(v.pagos, calc.total, v.tipo);
    rp.errores.forEach(function (e) { errores.push(e); });
    return { ok: errores.length === 0, errores: errores, avisos: avisos, calculo: calc, pagos: rp, cliente: rc.cliente };
  }

  // ── Numeración ─────────────────────────────────────
  // RC-N1-000123: tipo, código de la caja y consecutivo de esa caja. Con el
  // código de caja, dos computadores que venden sin conexión nunca generan
  // el mismo número.
  function codigoCajaValido(c) { return /^[A-Z0-9]{1,4}$/.test(String(c || '')); }
  function formatearNumero(tipo, caja, n) {
    var t = TIPOS_VENTA[tipo]; if (!t) throw new Error('Tipo de venta desconocido');
    if (!codigoCajaValido(caja)) throw new Error('Código de caja inválido');
    if (!Number.isInteger(n) || n < 1) throw new Error('Consecutivo inválido');
    return t.prefijo + '-' + caja + '-' + String(n).padStart(6, '0');
  }

  // ── Inventario: libro de movimientos ───────────────
  function movimientosDeVenta(venta) {
    return (venta.items || []).filter(function (it) { return !it.noInventariable; }).map(function (it) {
      return { sku: it.sku, delta: -Number(it.cantidad), motivo: 'venta', ref: venta.id, nota: venta.numero || '' };
    });
  }
  // Compra: un producto que se consigue con un proveedor vecino para esta venta. La línea trae
  // compra { proveedorId, costo } (costo en COP completo, entero). Entra al libro como 'entrada'
  // justo antes de la venta, así la existencia queda en 0 y nunca negativa. Anular la venta NO
  // revierte la compra: la unidad ya se compró y queda en bodega. La cantidad sale siempre de
  // la línea, nunca de compra.
  function compraValida(c) {
    return !!(c && typeof c.proveedorId === 'string' && c.proveedorId.length >= 1 && c.proveedorId.length <= 60
      && Number.isInteger(c.costo) && c.costo >= 0 && c.costo <= 10000000000);
  }
  function lineaConCompra(it) { return !!(it && it.compra && !it.noInventariable); }
  function movimientosDeCompra(venta) {
    return (venta.items || []).filter(lineaConCompra).map(function (it) {
      return { sku: it.sku, delta: Number(it.cantidad), motivo: 'entrada', ref: venta.id, costo: it.compra.costo, proveedor: String(it.compra.proveedorId).slice(0, 60), nota: 'Compra para ' + (venta.numero || '') };
    });
  }
  function movimientosDeAnulacion(venta) {
    return movimientosDeVenta(venta).map(function (m) {
      return { sku: m.sku, delta: -m.delta, motivo: 'anulacion', ref: venta.id, nota: 'Anula ' + (venta.numero || '') };
    });
  }
  // Ajuste por conteo físico: el movimiento es la diferencia con lo que el
  // libro dice que hay; si coincide, no hace falta movimiento.
  function movimientoDeAjuste(sku, contado, actual, nota) {
    var c = Number(contado), a = Number(actual) || 0;
    if (!Number.isInteger(c) || c < 0) throw new Error('El conteo debe ser un número entero de 0 en adelante');
    if (c === a) return null;
    return { sku: sku, delta: c - a, motivo: 'ajuste', ref: '', nota: limpiarEspacios(nota) || ('Conteo: ' + c) };
  }
  function validarMovimiento(m) {
    if (!m || !m.sku) return 'Falta el código del producto.';
    if (!Number.isInteger(m.delta) || m.delta === 0) return 'La cantidad debe ser un entero distinto de cero.';
    if (MOTIVOS.indexOf(m.motivo) < 0) return 'Motivo de movimiento desconocido.';
    return '';
  }
  function stockDesde(movimientos) {
    var s = {};
    (movimientos || []).forEach(function (m) { s[m.sku] = (s[m.sku] || 0) + Number(m.delta || 0); });
    return s;
  }

  // Un SKU esta "contado" cuando el libro tiene al menos una entrada, un
  // inicial o un ajuste (conteo). Ventas, anulaciones y devoluciones solas no
  // bastan: vender sin existencias no es haber contado el producto.
  var MOTIVOS_CONTEO = ['entrada', 'inicial', 'ajuste'];
  function skusContados(movimientos) {
    var c = {};
    (movimientos || []).forEach(function (m) { if (m && MOTIVOS_CONTEO.indexOf(m.motivo) >= 0) c[m.sku] = true; });
    return c;
  }
  // { estado: 'contado'|'sin_registro'|'inactivo', n }. contados: skusContados();
  // stock: stockDesde(). inactivo = la tienda no ha contado ningun SKU (no
  // lleva inventario aqui). n nunca es negativo (ventas sin existencias = 0);
  // en sin_registro/inactivo n es null.
  function estadoStock(sku, contados, stock) {
    contados = contados || {};
    var hay = false;
    for (var k in contados) if (Object.prototype.hasOwnProperty.call(contados, k)) { hay = true; break; }
    if (!hay) return { estado: 'inactivo', n: null };
    if (!contados[sku]) return { estado: 'sin_registro', n: null };
    return { estado: 'contado', n: Math.max(0, Number((stock || {})[sku]) || 0) };
  }

  // ── Total en letras (recibo) ───────────────────────
  var U = ['', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'];
  var D = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
  var C = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];
  function menosDeMil(n) {
    if (n === 0) return '';
    if (n === 100) return 'cien';
    var c = Math.floor(n / 100), r = n % 100, out = C[c];
    var dec = r < 30 ? U[r] : D[Math.floor(r / 10)] + (r % 10 ? ' y ' + U[r % 10] : '');
    return limpiarEspacios(out + ' ' + dec);
  }
  // «uno» se acorta delante de un sustantivo: veintiún mil, un millón, treinta y un pesos.
  function apocope(t) { return t.replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'un'); }
  function enLetras(n) {
    n = Math.floor(Math.abs(Number(n) || 0));
    if (n === 0) return 'cero';
    var partes = [];
    var millones = Math.floor(n / 1e6), miles = Math.floor((n % 1e6) / 1000), resto = n % 1000;
    if (millones) {
      if (millones >= 1000) {
        var milMill = Math.floor(millones / 1000), restoMill = millones % 1000;
        partes.push((milMill === 1 ? 'mil' : apocope(menosDeMil(milMill)) + ' mil') + (restoMill ? ' ' + apocope(menosDeMil(restoMill)) : '') + ' millones');
      } else partes.push(millones === 1 ? 'un millón' : apocope(menosDeMil(millones)) + ' millones');
    }
    if (miles) partes.push(miles === 1 ? 'mil' : apocope(menosDeMil(miles)) + ' mil');
    if (resto) partes.push(menosDeMil(resto));
    return partes.join(' ');
  }
  function totalEnLetras(n) {
    var t = apocope(enLetras(n));
    var deFinal = /(millón|millones)$/.test(t) ? ' de' : '';
    return (t.charAt(0).toUpperCase() + t.slice(1)) + deFinal + ' pesos m/cte.';
  }

  // ── Identificadores ────────────────────────────────
  function nuevoId() {
    var c = root.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    var b = new Uint8Array(16);
    if (c && c.getRandomValues) c.getRandomValues(b); else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  root.Tienda = {
    VERSION_ESQUEMA: VERSION_ESQUEMA,
    IVA_GENERAL: IVA_GENERAL,
    TIPOS_DOC: TIPOS_DOC,
    MEDIOS_PAGO: MEDIOS_PAGO,
    configurar: configurar,
    mediosPago: function () { return _medios.slice(); },
    tasaIva: function () { return _tasa; },
    TIPOS_VENTA: TIPOS_VENTA,
    MOTIVOS: MOTIVOS,
    limpiarEspacios: limpiarEspacios,
    limpiarSerial: limpiarSerial,
    limpiarDesglose: limpiarDesglose,
    limpiarDescripcion: limpiarDescripcion,
    textoBusqueda: textoBusqueda,
    normalizarDocumento: normalizarDocumento,
    digitoVerificacionNIT: digitoVerificacionNIT,
    formatearDocumento: formatearDocumento,
    claveCliente: claveCliente,
    repartirPagos: repartirPagos,
    editarVenta: editarVenta,
    entradaAnulacion: entradaAnulacion,
    historialLegible: historialLegible,
    coincideCliente: coincideCliente,
    coincideVenta: coincideVenta,
    serialCoincidente: serialCoincidente,
    validarCliente: validarCliente,
    calcularLinea: calcularLinea,
    calcularVenta: calcularVenta,
    validarPagos: validarPagos,
    validarVenta: validarVenta,
    codigoCajaValido: codigoCajaValido,
    formatearNumero: formatearNumero,
    movimientosDeVenta: movimientosDeVenta,
    movimientosDeAnulacion: movimientosDeAnulacion,
    movimientosDeCompra: movimientosDeCompra,
    compraValida: compraValida,
    movimientoDeAjuste: movimientoDeAjuste,
    validarMovimiento: validarMovimiento,
    stockDesde: stockDesde,
    skusContados: skusContados,
    estadoStock: estadoStock,
    enLetras: enLetras,
    totalEnLetras: totalEnLetras,
    nuevoId: nuevoId
  };
})(typeof window !== 'undefined' ? window : globalThis);
