// ============================================================
// PROPUESTA — la venta en curso de un chat (lógica pura)
// ============================================================
// Una conversación tiene UNA propuesta viva: qué pidió el cliente, qué le
// ofrecemos, qué respalda cada promesa, qué falta y qué recibió ya. La ve
// todo el equipo (propuestas/{waId}): si otro asesor toma el chat, sabe
// qué se ofreció y quién quedó de confirmar qué.
//
// Regla central: el mensaje se arma SOLO con lo respaldado.
//   precio    — sale de la oferta (domain/oferta.js); con un medio de pago
//               sin tarifa (tarjeta) no se da, salvo precio puesto a mano.
//   unidades  — A en bodega o confirmación de hoy con unidades suficientes.
//   recogida  — hora y sede confirmadas por alguien del equipo.
// Lo que no está respaldado se dice como "te confirmo en un rato".
//
// Globales que expone: Propuesta (también module.exports)
//   Propuesta.leerConsulta(texto, ix, DP)   -> { pedido, candidatos, ambiguo }
//   Propuesta.variantes(candidatos, texto)  -> candidatos con etiqueta/coincide/accesorio
//   Propuesta.nueva(pedido)                 -> propuesta vacía
//   Propuesta.respaldo(linea, ctx)          -> { precio, unidades, recogida }
//   Propuesta.evaluar(prop, ctx)            -> { lineas, pendientes, estado, firma, total }
//   Propuesta.mensaje(prop, ev, nombre)     -> texto para WhatsApp
//   Propuesta.avisosTexto(texto, prop, ev)  -> [aviso] si el texto promete de más
//   Propuesta.sugerencias(prop, pedido)     -> cambios que pidió el cliente después
//   Propuesta.cambiarCantidad / cambiarPago / ponerLinea / ponerRecogida / pedirConfirmacion
//   Propuesta.agregarLinea(prop, prod, n)   -> suma un producto (combo: consola + control)
//   Propuesta.quitarLinea(prop, sku)        -> quita una línea y sus pendientes
//   Propuesta.ponerCierre(prop, c)          -> aceptada y apartada/vendida (para no duplicar)
//   Propuesta.marcarEnviada(prop, ev, o)    -> propuesta con la foto de lo enviado
//   Propuesta.paraVender(prop, ev)          -> items para TiendaVender.prellenar
//   Propuesta.entregaTexto(prop)            -> "Recoge hoy 4:00 p. m. · Sede Centro" (orden de Vender)
//   Propuesta.limpiar(raw)                  -> forma exacta que aceptan las reglas
//   Propuesta.pesos(n)                      -> "$2.390.000"
//
// ctx de evaluar/respaldo:
//   oferta(linea)       -> resultado de Oferta.calcular para la cantidad de la línea
//                          (+ unidadesConfirmadas opcional) o null
//   confirmacion(sku)   -> confirmación de hoy { estado, unidades?, por?, proveedorId? } o null
//   fuente(linea, of)   -> texto para el equipo: "Lista de Órbita, hoy 09:10" (opcional)
//   tarifas             -> { tarjeta: 5 } recargo % por medio (opcional; hoy no existe)
//
// Dinero en COP entero. Sin DOM ni red. Tests: tests/propuesta.test.js
// ============================================================
(function (root) {
  'use strict';

  var MAX_LINEAS = 5;
  var MAX_PEND = 10;
  var MEDIOS_SIN_RECARGO = { transferencia: true, efectivo: true, nequi: true, daviplata: true, '': true };
  var NOMBRE_MEDIO = { transferencia: 'transferencia', tarjeta: 'tarjeta', efectivo: 'efectivo', nequi: 'Nequi', daviplata: 'Daviplata' };

  function entero(v) { var n = Math.round(Number(v)); return isFinite(n) && n > 0 ? n : 0; }
  function txt(s, max) { return String(s == null ? '' : s).replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max); }
  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function pesos(n) {
    var v = Math.round(Number(n) || 0), s = String(Math.abs(v)), out = '';
    while (s.length > 3) { out = '.' + s.slice(-3) + out; s = s.slice(0, -3); }
    return (v < 0 ? '-$' : '$') + s + out;
  }

  // ── Leer la consulta ─────────────────────────────────────
  var NUMEROS = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
  var UNIDAD = '(?:unidades?|uds?|und|consolas?|equipos?|piezas?|portatiles?|pcs?|computadores?|controles?|de esas?|de esos?)';
  function leerCantidad(t) {
    var m = new RegExp('\\b(\\d{1,2})\\s*' + UNIDAD + '\\b').exec(t)
      || /\b(?:quiero|necesito|llevo|serian|seria|son|pido|mejor|dame|mandame|separame|aparta|apartame)\s+(?:las?\s+|los?\s+)?(\d{1,2})\b(?!\s*(?:gb|tb|mb|hz|w|pulg))/.exec(t)
      || /\bx\s?(\d{1,2})\b/.exec(t);
    if (m) { var n = Number(m[1]); if (n >= 1 && n <= 99) return n; }
    if (/\bun par\b/.test(t)) return 2;
    var w = new RegExp('\\b(dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\\b').exec(t);
    return w ? NUMEROS[w[1]] : null;
  }
  function leerPago(t) {
    if (/\b(transferencia|transferir|transfiero|consignacion|consigno|pse|bancolombia)\b/.test(t)) return 'transferencia';
    if (/\b(tarjeta|credito|debito|datafono)\b/.test(t)) return 'tarjeta';
    if (/\bnequi\b/.test(t)) return 'nequi';
    if (/\bdaviplata\b/.test(t)) return 'daviplata';
    if (/\b(efectivo|contado|cash)\b/.test(t)) return 'efectivo';
    return '';
  }
  function leerEntrega(t) {
    if (/\b(recoger|recogerla|recogerlo|recogerlas|recogerlos|recojo|recoge|retirar|retirarla|retiro|paso por|pasar por|voy por|ir por)\b/.test(t)) return 'recoger';
    if (/\b(envio|enviar|enviarla|enviarlo|envian|domicilio|mandar|mandarla|despacho)\b/.test(t)) return 'envio';
    return '';
  }
  function leerCuando(t) {
    if (/\b(hoy|ahorita|esta tarde|esta manana|esta noche|ya mismo)\b/.test(t)) return 'hoy';
    if (/\bpasado manana\b/.test(t)) return '';
    if (/\bmanana\b/.test(t)) return 'manana';
    return '';
  }
  // Lo que pidió, sin las palabras de pago/entrega (para buscar el producto)
  function consultaLimpia(texto) {
    return String(texto || '').replace(/[¿?¡!]/g, ' ')
      .replace(/\b(cu[aá]nto|vale|cuesta|precio|por transferencia|en efectivo|con tarjeta|la puedo|lo puedo|puedo|recoger(la|lo)?|hoy|ma[ñn]ana|tienes|tienen|tiene|hay|me|la|el|los|las)\b/gi, ' ')
      .replace(/\s+/g, ' ').trim().slice(0, 120);
  }
  function leerConsulta(texto, ix, DP) {
    var t = norm(texto);
    DP = DP || root.DetectarProductos;
    // Lo que dice que ya tiene no va como consulta ("Tengo un chasis 4000D")
    var pide = DP && DP.quitarLoQueTiene ? DP.quitarLoQueTiene(texto) : texto;
    var pedido = { consulta: consultaLimpia(pide), cantidad: leerCantidad(t), pago: leerPago(t), entrega: leerEntrega(t), cuando: leerCuando(t) };
    var candidatos = [], ambiguo = false;
    DP = DP || root.DetectarProductos;
    if (DP && ix) {
      candidatos = hermanos(DP.en(texto, ix, 6), ix);
      ambiguo = DP.esAmbiguo ? !!DP.esAmbiguo(candidatos, texto).ambiguo : false;
    }
    return { pedido: pedido, candidatos: variantes(candidatos, texto), ambiguo: ambiguo };
  }

  // El detector prefiere nombres cortos: con "PS5 Slim" trae la digital y
  // deja fuera la "con disco". Se suman los productos que tienen TODAS las
  // palabras que coincidieron con el mejor candidato (sus variantes).
  function hermanos(cands, ix) {
    var lista = (cands || []).slice();
    var top = lista[0];
    if (!top || !Array.isArray(top.palabras) || !top.palabras.length || !ix || !Array.isArray(ix.prods)) return lista;
    var ya = {};
    lista.forEach(function (c) { ya[c.sku] = true; });
    // Las palabras de variante (disco, digital, 1tb…) no se exigen: así la
    // digital aparece, marcada, cuando piden la "con disco".
    var base = top.palabras.filter(function (w) { return !/^(con|sin|disco|digital|lector|estandar|standard|bluray|\d+(gb|tb))$/.test(w); });
    if (!base.length) return lista;
    for (var i = 0; i < ix.prods.length && lista.length < 8; i++) {
      var p = ix.prods[i];
      if (ya[p.sku] || !p.set) continue;
      if (base.every(function (w) { return p.set[w]; })) {
        ya[p.sku] = true;
        lista.push({ sku: p.sku, nombre: p.nombre, precio: p.precio, categoria: p.categoria, palabras: top.palabras.slice(), puntaje: 0 });
      }
    }
    return lista;
  }

  // ── Variantes y accesorios ───────────────────────────────
  // "PS5 Slim con disco" frente a "PS5 Slim Digital" y un control DualSense:
  // la variante que coincide primero, las otras marcadas, los accesorios aparte.
  var ACCESORIO = /\b(control|controles|dualsense|joystick|mando|cargador|base|soporte|funda|estuche|protector|cable|audifonos|diadema|juego|skin)\b/;
  var RASGOS = [
    { re: /\b(con disco|disco|lector|estandar|standard|blu ?ray)\b/, eti: 'con disco', grupo: 'formato' },
    { re: /\b(digital|sin disco|sin lector)\b/, eti: 'digital', grupo: 'formato' },
    { re: /\bslim\b/, eti: 'slim', grupo: 'modelo' },
    { re: /\bpro\b/, eti: 'pro', grupo: 'modelo' }
  ];
  function rasgos(n) {
    var out = {};
    RASGOS.forEach(function (r) { if (!out[r.grupo] && r.re.test(n)) out[r.grupo] = r.eti; });
    var cap = /\b(\d+)\s?(gb|tb)\b/.exec(n);
    if (cap) out.capacidad = cap[1] + ' ' + cap[2].toUpperCase();
    return out;
  }
  function variantes(candidatos, texto) {
    var q = norm(texto);
    var qr = rasgos(q);
    var pideAccesorio = ACCESORIO.test(q);
    var lista = (candidatos || []).map(function (c, i) {
      var n = norm(c.nombre || c.name || '');
      var r = rasgos(n);
      var dif = [], eti = [];
      Object.keys(r).forEach(function (g) {
        if (qr[g] && qr[g] !== r[g]) { dif.push(r[g]); eti.push(r[g]); }
        else if (!qr[g] && g !== 'modelo') eti.push(r[g]);
      });
      var acc = !pideAccesorio && ACCESORIO.test(n);
      return Object.assign({}, c, { accesorio: acc, coincide: !acc && !dif.length, diferencia: dif.join(' · '), etiqueta: eti.join(' · '), _i: i });
    });
    lista.sort(function (a, b) {
      var pa = a.accesorio ? 2 : (a.coincide ? 0 : 1), pb = b.accesorio ? 2 : (b.coincide ? 0 : 1);
      return pa - pb || a._i - b._i;
    });
    return lista.map(function (x) { delete x._i; return x; });
  }

  // ── Crear y cambiar ──────────────────────────────────────
  function nueva(pedido) {
    var p = pedido || {};
    return {
      v: 1, estado: 'abierta',
      pedido: { consulta: txt(p.consulta, 120), cantidad: Math.max(1, Math.min(99, Math.floor(Number(p.cantidad)) || 1)), pago: NOMBRE_MEDIO[p.pago] ? p.pago : '', entrega: p.entrega === 'recoger' || p.entrega === 'envio' ? p.entrega : '', cuando: p.cuando === 'hoy' || p.cuando === 'manana' ? p.cuando : '' },
      lineas: [], recogida: null, pendientes: [], enviada: null, textoEditado: '', cierre: null
    };
  }
  function copia(p) { return JSON.parse(JSON.stringify(p || nueva())); }
  function cant99(n) { return Math.max(1, Math.min(99, Math.floor(Number(n)) || 1)); }
  function lineaDe(prod, cant) {
    var l = { sku: txt(prod.sku, 60), nombre: txt(prod.nombre || prod.name, 120), cantidad: cant, precio: entero(prod.precio) };
    if (prod.vecino) l.vecino = true;
    if (prod.proveedorId) l.proveedorId = txt(prod.proveedorId, 64);
    return l;
  }
  // La cantidad del pedido sigue a la primera línea (lo que leyó del chat)
  function alinearPedido(p) { if (p.lineas[0]) p.pedido.cantidad = p.lineas[0].cantidad; }
  // Pendientes de unidades de productos que ya no están en la propuesta
  function podarPendientes(p) {
    var skus = {}; p.lineas.forEach(function (l) { skus[l.sku] = true; });
    p.pendientes = (p.pendientes || []).filter(function (x) { return x.tipo !== 'unidades' || skus[x.sku]; });
  }
  // Sin índice reemplaza todo (una sola referencia); con índice cambia solo esa línea.
  function ponerLinea(prop, prod, cantidad, indice) {
    var p = copia(prop);
    var i = Number.isInteger(indice) && indice >= 0 && indice < p.lineas.length ? indice : -1;
    var cant = cant99(cantidad || (i >= 0 ? p.lineas[i].cantidad : p.pedido && p.pedido.cantidad));
    var l = lineaDe(prod, cant);
    if (i < 0) p.lineas = [l];
    else {
      var otra = p.lineas.map(function (x) { return x.sku; }).indexOf(l.sku);
      if (otra >= 0 && otra !== i) { p.lineas[otra].cantidad = cant99(p.lineas[otra].cantidad + cant); p.lineas.splice(i, 1); }
      else p.lineas[i] = l;
    }
    alinearPedido(p);
    podarPendientes(p);
    p.textoEditado = '';
    return p;
  }
  // Combo: suma otro producto; si ya estaba, suma la cantidad.
  function agregarLinea(prop, prod, cantidad) {
    var p = copia(prop);
    var cant = cant99(cantidad || 1);
    var sku = txt(prod.sku, 60);
    var ya = p.lineas.filter(function (x) { return x.sku === sku; })[0];
    if (ya) ya.cantidad = cant99(ya.cantidad + cant);
    else if (p.lineas.length < MAX_LINEAS) p.lineas.push(lineaDe(prod, cant));
    else return p;
    alinearPedido(p);
    p.textoEditado = '';
    return p;
  }
  function quitarLinea(prop, sku) {
    var p = copia(prop);
    p.lineas = p.lineas.filter(function (l) { return l.sku !== sku; });
    alinearPedido(p);
    podarPendientes(p);
    p.textoEditado = '';
    return p;
  }
  // Con sku cambia esa línea; sin sku, todas (una sola referencia)
  function cambiarCantidad(prop, n, sku) {
    var p = copia(prop);
    var c = cant99(n);
    p.lineas.forEach(function (l) { if (!sku || l.sku === sku) l.cantidad = c; });
    if (!sku || !p.lineas.length) p.pedido.cantidad = c; else alinearPedido(p);
    p.textoEditado = '';
    return p;
  }
  // Cierre: quedó apartada (unidades reservadas en la nube) o vendida en Vender.
  // Otro asesor lo ve en la tarjeta y en la lista, y no la vuelve a vender.
  function ponerCierre(prop, c) {
    var p = copia(prop);
    c = c || {};
    if (c.estado !== 'apartada' && c.estado !== 'vendida') { p.cierre = null; return p; }
    p.estado = 'aceptada';
    p.cierre = { estado: c.estado, ventaId: txt(c.ventaId, 64), numero: txt(c.numero, 40), por: txt(c.por, 120), porNombre: txt(c.porNombre, 60), at: c.at != null ? c.at : null };
    return p;
  }
  function cambiarPago(prop, medio) {
    var p = copia(prop);
    p.pedido.pago = NOMBRE_MEDIO[medio] ? medio : '';
    p.lineas.forEach(function (l) { delete l.precioManual; });
    p.textoEditado = '';
    return p;
  }
  // Precio puesto a mano por el vendedor (p. ej. tarjeta sin tarifa configurada)
  function precioManual(prop, sku, precio) {
    var p = copia(prop);
    p.lineas.forEach(function (l) { if (l.sku === sku) { if (entero(precio)) l.precioManual = entero(precio); else delete l.precioManual; } });
    p.textoEditado = '';
    return p;
  }
  function ponerRecogida(prop, r, por) {
    var p = copia(prop);
    if (!r || !txt(r.hora, 40)) p.recogida = null;
    else p.recogida = { hora: txt(r.hora, 40), sede: txt(r.sede, 60), por: txt(por && por.email, 120), porNombre: txt(por && por.nombre, 60), at: por && por.at != null ? por.at : null };
    p.pendientes = p.pendientes.filter(function (x) { return !(x.tipo === 'recogida' && p.recogida); });
    p.textoEditado = '';
    return p;
  }
  // Pendiente con responsable: "Órbita confirma unidades (pidió Luisa)"
  function pedirConfirmacion(prop, o) {
    var p = copia(prop);
    var tipo = o.tipo === 'recogida' ? 'recogida' : 'unidades';
    p.pendientes = p.pendientes.filter(function (x) { return !(x.tipo === tipo && (tipo === 'recogida' || x.sku === o.sku)); });
    var pe = { tipo: tipo, quien: txt(o.quien, 60), por: txt(o.por, 120), porNombre: txt(o.porNombre, 60), at: o.at != null ? o.at : null };
    if (tipo === 'unidades') { pe.sku = txt(o.sku, 60); if (o.proveedorId) pe.proveedorId = txt(o.proveedorId, 64); }
    p.pendientes.push(pe);
    if (p.pendientes.length > MAX_PEND) p.pendientes = p.pendientes.slice(-MAX_PEND);
    return p;
  }

  // ── Respaldo de cada promesa ─────────────────────────────
  function respaldo(linea, ctx, prop) {
    ctx = ctx || {};
    var of = ctx.oferta ? ctx.oferta(linea) : null;
    var conf = ctx.confirmacion ? ctx.confirmacion(linea.sku) : null;
    var pago = prop && prop.pedido ? prop.pedido.pago || '' : '';
    var cant = Math.max(1, Number(linea.cantidad) || 1);

    // Precio
    var base = of && of.puedeDarPrecio ? entero(of.precio) : 0;
    var precio = { ok: false, valor: 0, fuente: ctx.fuente ? ctx.fuente(linea, of) : '', motivo: '' };
    if (entero(linea.precioManual)) { precio.ok = true; precio.valor = entero(linea.precioManual); precio.manual = true; }
    else if (!base) precio.motivo = of ? 'sin_respaldo' : 'sin_dato';
    else if (MEDIOS_SIN_RECARGO[pago]) { precio.ok = true; precio.valor = base; }
    else {
      var pct = ctx.tarifas && isFinite(Number(ctx.tarifas[pago])) && ctx.tarifas[pago] !== null && ctx.tarifas[pago] !== '' ? Number(ctx.tarifas[pago]) : null;
      if (pct == null) { precio.motivo = 'falta_tarifa'; precio.referencia = base; }
      else { precio.ok = true; precio.valor = Math.round(base * (100 + pct) / 100); precio.recargoPct = pct; }
    }

    // Unidades
    var u = { ok: false, hay: 0, pide: cant, noHay: false, por: '', fuente: '' };
    if (conf && conf.estado === 'no_hay') { u.noHay = true; u.por = conf.por || ''; }
    else if (of && of.nivel === 'A' && of.puedeAfirmarDisponible) { u.ok = true; u.hay = cant; u.fuente = 'bodega'; }
    else if (conf && (conf.estado === 'confirmado' || conf.estado === 'cambio')) {
      var n = Number.isInteger(conf.unidades) ? conf.unidades : cant; // confirmaciones viejas: sin cantidad
      u.hay = Math.min(n, cant); u.ok = n >= cant; u.por = conf.por || ''; u.fuente = 'confirmacion';
      if (conf.proveedorId) u.proveedorId = conf.proveedorId;
    }

    // Recogida
    var r = prop && prop.recogida && prop.recogida.hora ? { ok: true, hora: prop.recogida.hora, sede: prop.recogida.sede || '', porNombre: prop.recogida.porNombre || '' } : { ok: false };
    return { precio: precio, unidades: u, recogida: r, oferta: of || null };
  }

  function firmaDe(lineas, promesas) {
    return JSON.stringify([lineas.map(function (l) { return [l.sku, l.cantidad, l.precio]; }), promesas]);
  }

  function evaluar(prop, ctx) {
    var p = prop || nueva();
    var lineas = (p.lineas || []).map(function (l) {
      var r = respaldo(l, ctx, p);
      return { sku: l.sku, nombre: l.nombre, cantidad: l.cantidad, precio: r.precio.ok ? r.precio.valor : 0, r: r };
    });
    var pideRecogida = p.pedido && p.pedido.entrega === 'recoger';
    var recOk = !!(p.recogida && p.recogida.hora);
    // Pendientes: los pedidos a alguien siguen abiertos mientras falte el respaldo.
    var pend = (p.pendientes || []).map(function (x) {
      var abierto = true, detalle = '';
      if (x.tipo === 'unidades') {
        var l = lineas.filter(function (y) { return y.sku === x.sku; })[0];
        if (!l) abierto = false;
        else if (l.r.unidades.noHay) { abierto = false; detalle = 'no_hay'; }
        else if (l.r.unidades.ok) abierto = false;
        else detalle = l.r.unidades.hay ? l.r.unidades.hay + ' de ' + l.cantidad : String(l.cantidad);
      } else if (x.tipo === 'recogida') abierto = !recOk;
      return Object.assign({}, x, { abierto: abierto, detalle: detalle });
    });
    // Lo que falta aunque nadie lo haya pedido todavía
    var faltan = [];
    lineas.forEach(function (l) {
      if (!l.r.precio.ok) faltan.push({ tipo: l.r.precio.motivo === 'falta_tarifa' ? 'tarifa' : 'precio', sku: l.sku });
      if (!l.r.unidades.ok && !l.r.unidades.noHay) faltan.push({ tipo: 'unidades', sku: l.sku, hay: l.r.unidades.hay, pide: l.cantidad });
    });
    if (pideRecogida && !recOk) faltan.push({ tipo: 'recogida' });

    var promesas = {
      precios: lineas.map(function (l) { return l.r.precio.ok ? l.r.precio.valor : 0; }),
      unidades: lineas.map(function (l) { return l.r.unidades.noHay ? -1 : l.r.unidades.hay; }),
      recogida: pideRecogida && recOk && lineas.every(function (l) { return l.r.unidades.ok; }) ? p.recogida.hora + '|' + (p.recogida.sede || '') : ''
    };
    var firma = firmaDe(lineas, promesas);
    var abiertos = pend.filter(function (x) { return x.abierto; });
    var sinEnviar = !p.enviada || p.enviada.firma !== firma;
    var estado;
    if (p.estado === 'aceptada' && p.cierre && (p.cierre.estado === 'apartada' || p.cierre.estado === 'vendida')) estado = p.cierre.estado;
    else if (p.estado === 'aceptada' || p.estado === 'perdida') estado = p.estado;
    else if (!lineas.length) estado = 'por_cotizar';
    else if (abiertos.length) estado = sinEnviar ? 'borrador' : 'esperando';
    else estado = sinEnviar ? 'listo' : 'enviada';
    // Total de lo que se puede vender: sin las líneas que no hay
    var vendibles = lineas.filter(function (l) { return !l.r.unidades.noHay; });
    var total = vendibles.reduce(function (s, l) { return s + l.precio * l.cantidad; }, 0);
    var totalCompleto = vendibles.length > 0 && vendibles.every(function (l) { return l.r.precio.ok; });
    return { lineas: lineas, pendientes: pend, abiertos: abiertos, faltan: faltan, estado: estado, firma: firma, promesas: promesas, total: total, totalCompleto: totalCompleto, completo: !faltan.length };
  }

  // [texto, tono]: el tono es el de las etiquetas de Chats (.wa-et-*)
  var ESTADOS = {
    por_cotizar: ['Por cotizar', 'cie'],
    borrador: ['Borrador', 'lav'],
    esperando: ['Esperando', 'dur'],
    listo: ['Listo para responder', 'men'],
    enviada: ['Propuesta enviada', 'gris'],
    aceptada: ['Aceptó', 'men'],
    apartada: ['Apartada', 'dur'],
    vendida: ['Vendida', 'gris'],
    perdida: ['No compró', 'gris']
  };

  // ── El mensaje ───────────────────────────────────────────
  // "CONSOLA PS5 SLIM CON DISCO 1TB" -> "consola PS5 Slim con disco 1TB"
  function nombreCliente(nombre) {
    var s = String(nombre || '').trim();
    if (s !== s.toUpperCase()) return s;
    return s.split(/\s+/).map(function (w, i) {
      if (/\d/.test(w) || (w.length <= 3 && /^[A-Z]+$/.test(w) && !/^(CON|SIN|DE|LA|EL|Y|EN|PARA|DEL)$/.test(w))) return w;
      var lw = w.toLowerCase();
      return i > 0 && /^(slim|pro|max|ultra|plus|lite)$/.test(lw) ? lw.charAt(0).toUpperCase() + lw.slice(1) : lw;
    }).join(' ');
  }
  function primerNombre(n) { var s = String(n || '').trim().split(/\s+/)[0] || ''; return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : ''; }
  function articulo(nombre, n) {
    var fem = /^(consola|tarjeta|board|memoria|fuente|caja|silla|camara|cámara|diadema|impresora|tableta|torre|placa|pantalla|unidad)\b/i.test(nombre);
    if (n > 1) return fem ? 'las' : 'los';
    return fem ? 'la' : 'el';
  }
  function cuandoTxt(c) { return c === 'hoy' ? 'hoy' : c === 'manana' ? 'mañana' : ''; }

  function mensaje(prop, ev, nombre) {
    var p = prop || nueva();
    if (p.textoEditado) return p.textoEditado;
    if (ev.lineas.length > 1) return mensajeVarias(p, ev, nombre);
    var partes = [];
    var pn = primerNombre(nombre);
    partes.push(pn ? 'Hola, ' + pn + '.' : 'Hola.');
    var medio = p.pedido ? p.pedido.pago || '' : '';
    var cuando = cuandoTxt(p.pedido && p.pedido.cuando);
    ev.lineas.forEach(function (l) {
      var nom = nombreCliente(l.nombre), n = l.cantidad, art = articulo(nom, n), u = l.r.unidades;
      var quien = n > 1 ? n + ' ' + nom : nom;
      if (u.noHay) { partes.push('En este momento no tenemos ' + (n > 1 ? quien : art + ' ' + nom) + '.'); return; }
      if (u.ok) partes.push('Sí, tenemos ' + (n > 1 ? art + ' ' + quien : art + ' ' + nom) + '.');
      else if (u.hay > 0) {
        var faltan = n - u.hay;
        partes.push('De ' + art + ' ' + quien + ' tengo ' + u.hay + ' confirmada' + (u.hay > 1 ? 's' : '') + '; ' + (faltan > 1 ? 'las otras ' + faltan + ' te las' : 'la otra te la') + ' confirmo en un rato.');
      } else partes.push((n > 1 ? 'Estoy confirmando ' + art + ' ' + quien : 'Estoy confirmando ' + art + ' ' + nom) + ' con bodega y te aviso en un rato.');
      var pr = l.r.precio;
      if (pr.ok) {
        var via = medio ? 'Por ' + NOMBRE_MEDIO[medio] + ' te' : 'Te';
        partes.push(via + ' ' + (n > 1 ? 'quedan en ' + pesos(pr.valor) + ' COP cada ' + (art === 'las' ? 'una' : 'uno') + ', ' + pesos(pr.valor * n) + ' COP en total.' : 'queda en ' + pesos(pr.valor) + ' COP.'));
      } else if (pr.motivo === 'falta_tarifa') partes.push('El valor con ' + NOMBRE_MEDIO[medio] + ' te lo confirmo en un momento.');
      else partes.push('El precio te lo confirmo en un momento.');
    });
    if (p.pedido && p.pedido.entrega === 'recoger' && ev.lineas.length && !ev.lineas.every(function (l) { return l.r.unidades.noHay; })) {
      var todo = ev.lineas.every(function (l) { return l.r.unidades.ok; });
      var una = ev.lineas.length === 1 && ev.lineas[0].cantidad === 1;
      var pron = una ? articulo(nombreCliente(ev.lineas[0].nombre), 1) : articulo(nombreCliente(ev.lineas[0].nombre), 2);
      if (todo && p.recogida && p.recogida.hora) {
        partes.push('Puedes recoger' + pron + (cuando ? ' ' + cuando : '') + ' ' + horaTxt(p.recogida.hora) + (p.recogida.sede ? ' en la sede ' + p.recogida.sede : '') + '.');
      } else partes.push('La recogida' + (cuando ? ' de ' + cuando : '') + ' te la confirmo en un rato.');
    }
    return partes.join(' ').replace(/\s+/g, ' ').trim();
  }
  // Varios productos: una línea por producto y el total, para que se lea claro
  //   Hola, Ana. Te cuento lo que pediste:
  //   - 1 consola PS5 Slim: $2.390.000 COP.
  //   - 2 controles DualSense: $280.000 COP c/u, $560.000 COP en total. Las unidades te las confirmo en un rato.
  //   Total por transferencia: $2.950.000 COP.
  function mensajeVarias(p, ev, nombre) {
    var pn = primerNombre(nombre);
    var medio = p.pedido ? p.pedido.pago || '' : '';
    var cuando = cuandoTxt(p.pedido && p.pedido.cuando);
    var filas = [(pn ? 'Hola, ' + pn + '.' : 'Hola.') + ' Te cuento lo que pediste:'];
    ev.lineas.forEach(function (l) {
      var nom = nombreCliente(l.nombre), n = l.cantidad, u = l.r.unidades, pr = l.r.precio;
      var art = articulo(nom, n);
      var cab = '- ' + n + ' ' + nom + ': ';
      if (u.noHay) { filas.push(cab + 'en este momento no ' + (art === 'la' ? 'la' : art === 'el' ? 'lo' : art) + ' tenemos.'); return; }
      var precio = pr.ok ? (n > 1 ? pesos(pr.valor) + ' COP c/u, ' + pesos(pr.valor * n) + ' COP en total.' : pesos(pr.valor) + ' COP.')
        : (pr.motivo === 'falta_tarifa' ? 'el valor con ' + NOMBRE_MEDIO[medio] + ' te lo confirmo en un momento.' : 'el precio te lo confirmo en un momento.');
      var unid = '';
      if (!u.ok) {
        if (u.hay > 0) { var f = n - u.hay; unid = ' Tengo ' + u.hay + ' confirmada' + (u.hay > 1 ? 's' : '') + '; ' + (f > 1 ? 'las otras ' + f + ' te las' : 'la otra te la') + ' confirmo en un rato.'; }
        else unid = n > 1 ? ' Las unidades te las confirmo en un rato.' : ' Te confirmo si hay en un rato.';
      }
      filas.push(cab + precio + unid);
    });
    var vendibles = ev.lineas.filter(function (l) { return !l.r.unidades.noHay; });
    if (vendibles.length > 1) {
      if (ev.totalCompleto) filas.push('Total' + (medio ? ' por ' + NOMBRE_MEDIO[medio] : '') + ': ' + pesos(ev.total) + ' COP.');
      else filas.push('El total te lo confirmo cuando tenga todos los precios.');
    }
    if (p.pedido && p.pedido.entrega === 'recoger' && vendibles.length) {
      var todo = vendibles.every(function (l) { return l.r.unidades.ok; });
      if (todo && p.recogida && p.recogida.hora) filas.push('Puedes recoger todo' + (cuando ? ' ' + cuando : '') + ' ' + horaTxt(p.recogida.hora) + (p.recogida.sede ? ' en la sede ' + p.recogida.sede : '') + '.');
      else filas.push('La recogida' + (cuando ? ' de ' + cuando : '') + ' te la confirmo en un rato.');
    }
    return filas.join('\n');
  }
  function horaTxt(h) {
    var s = String(h || '').trim();
    return /^(desde|a las|entre|después|despues|antes|de)\b/i.test(s) ? s : 'desde las ' + s;
  }

  // El vendedor editó el texto: ¿promete algo sin respaldo?
  function avisosTexto(texto, prop, ev) {
    var t = String(texto || ''), out = [];
    var precios = {};
    ev.lineas.forEach(function (l) { if (l.r.precio.ok) { precios[l.r.precio.valor] = true; precios[l.r.precio.valor * l.cantidad] = true; } });
    if (ev.total) precios[ev.total] = true;
    var cifras = t.match(/\$\s?\d{1,3}(?:[.,]\d{3})+|\b\d{1,3}(?:\.\d{3}){2,}\b/g) || [];
    cifras.forEach(function (c) {
      var n = Number(c.replace(/[^\d]/g, ''));
      if (n >= 1000 && !precios[n]) out.push('El texto dice ' + pesos(n) + ', que no coincide con el precio respaldado.');
    });
    var nt = norm(t);
    var pideRec = prop && prop.pedido && prop.pedido.entrega === 'recoger';
    var recOk = ev.promesas.recogida;
    if (pideRec && !recOk && /\b(puedes recoger|puedes pasar|te esperamos|recogerla hoy|recogerlo hoy)\b/.test(nt)) out.push('El texto promete la recogida y todavía no está confirmada.');
    var sinUnidades = ev.lineas.some(function (l) { return !l.r.unidades.ok; });
    if (sinUnidades && /\b(si tenemos|si la tenemos|si lo tenemos|tenemos disponible|hay disponible)\b/.test(nt)) out.push('El texto afirma que hay y las unidades no están confirmadas.');
    return out;
  }

  // El cliente escribió de nuevo: ¿cambió cantidad, pago o entrega?
  function sugerencias(prop, pedido) {
    var p = prop || nueva(), out = [];
    if (!pedido || !p.lineas.length) return out;
    // Con varios productos no se sabe a cuál se refiere la cantidad: no se sugiere
    if (pedido.cantidad && p.lineas.length === 1 && pedido.cantidad !== p.pedido.cantidad) out.push({ tipo: 'cantidad', valor: pedido.cantidad });
    if (pedido.pago && pedido.pago !== p.pedido.pago) out.push({ tipo: 'pago', valor: pedido.pago });
    if (pedido.entrega && pedido.entrega !== p.pedido.entrega) out.push({ tipo: 'entrega', valor: pedido.entrega });
    return out;
  }

  // Foto de lo que recibió el cliente
  function marcarEnviada(prop, ev, o) {
    var p = copia(prop);
    o = o || {};
    p.enviada = {
      firma: ev.firma, at: o.at != null ? o.at : null, por: txt(o.por, 120), porNombre: txt(o.porNombre, 60), wamid: txt(o.wamid, 120),
      editado: !!p.textoEditado,
      lineas: ev.lineas.map(function (l) { return { sku: l.sku, nombre: txt(l.nombre, 120), cantidad: l.cantidad, precio: l.precio }; }),
      unidades: ev.promesas.unidades.slice(), recogida: ev.promesas.recogida ? txt(p.recogida.hora + (p.recogida.sede ? ' · ' + p.recogida.sede : ''), 110) : ''
    };
    p.textoEditado = ''; // el texto queda en mensajes/; aquí no se guarda
    return p;
  }

  // Lo acordado, para Vender (sin volver a digitar)
  function paraVender(prop, ev) {
    return ev.lineas.filter(function (l) { return l.precio > 0 && !l.r.unidades.noHay; }).map(function (l) {
      return { sku: l.sku, nombre: l.nombre, cantidad: l.cantidad, precio: l.precio };
    });
  }
  // La entrega acordada, para la orden de Vender
  function entregaTexto(prop) {
    var p = prop || nueva();
    if (!p.pedido || p.pedido.entrega !== 'recoger') return p.pedido && p.pedido.entrega === 'envio' ? 'Envío' : '';
    var dia = p.pedido.cuando === 'hoy' ? 'hoy ' : p.pedido.cuando === 'manana' ? 'mañana ' : '';
    if (!p.recogida || !p.recogida.hora) return 'Recoge en tienda' + (dia ? ' ' + dia.trim() : '');
    return txt('Recoge ' + dia + p.recogida.hora + (p.recogida.sede ? ' · Sede ' + p.recogida.sede : ''), 120);
  }

  // ── Forma exacta para Firestore (firestore.rules: propuestaOk) ──
  function limpiar(raw) {
    var p = raw || {};
    var n = nueva(p.pedido);
    var out = { v: 1, estado: ['abierta', 'aceptada', 'perdida'].indexOf(p.estado) >= 0 ? p.estado : 'abierta', pedido: n.pedido };
    out.lineas = (Array.isArray(p.lineas) ? p.lineas : []).slice(0, MAX_LINEAS).map(function (l) {
      var x = { sku: txt(l.sku, 60), nombre: txt(l.nombre, 120), cantidad: Math.max(1, Math.min(99, Math.floor(Number(l.cantidad)) || 1)), precio: Math.min(1000000000, entero(l.precio)) };
      if (entero(l.precioManual)) x.precioManual = Math.min(1000000000, entero(l.precioManual));
      if (l.vecino) x.vecino = true;
      if (l.proveedorId) x.proveedorId = txt(l.proveedorId, 64);
      return x;
    });
    out.recogida = p.recogida && p.recogida.hora ? { hora: txt(p.recogida.hora, 40), sede: txt(p.recogida.sede, 60), por: txt(p.recogida.por, 120), porNombre: txt(p.recogida.porNombre, 60), at: p.recogida.at != null ? p.recogida.at : null } : null;
    out.pendientes = (Array.isArray(p.pendientes) ? p.pendientes : []).slice(-MAX_PEND).map(function (x) {
      var y = { tipo: x.tipo === 'recogida' ? 'recogida' : 'unidades', quien: txt(x.quien, 60), por: txt(x.por, 120), porNombre: txt(x.porNombre, 60), at: x.at != null ? x.at : null };
      if (y.tipo === 'unidades') { y.sku = txt(x.sku, 60); if (x.proveedorId) y.proveedorId = txt(x.proveedorId, 64); }
      return y;
    });
    out.enviada = p.enviada ? {
      firma: txt(p.enviada.firma, 1500), at: p.enviada.at != null ? p.enviada.at : null, por: txt(p.enviada.por, 120), porNombre: txt(p.enviada.porNombre, 60), wamid: txt(p.enviada.wamid, 120), editado: !!p.enviada.editado,
      lineas: (p.enviada.lineas || []).slice(0, MAX_LINEAS).map(function (l) { return { sku: txt(l.sku, 60), nombre: txt(l.nombre, 120), cantidad: Math.max(1, Math.min(99, Math.floor(Number(l.cantidad)) || 1)), precio: Math.min(1000000000, Math.max(0, Math.round(Number(l.precio)) || 0)) }; }),
      unidades: (p.enviada.unidades || []).slice(0, MAX_LINEAS).map(function (u) { return Math.max(-1, Math.min(99, Math.round(Number(u)) || 0)); }),
      recogida: txt(p.enviada.recogida, 110)
    } : null;
    out.textoEditado = txt(p.textoEditado, 1500);
    // cierre solo cuando existe: así una propuesta sin cierre se sigue
    // guardando aunque las reglas de Firestore aún no conozcan el campo.
    var c = p.cierre;
    if (c && (c.estado === 'apartada' || c.estado === 'vendida')) {
      out.cierre = { estado: c.estado, ventaId: txt(c.ventaId, 64), numero: txt(c.numero, 40), por: txt(c.por, 120), porNombre: txt(c.porNombre, 60), at: c.at != null ? c.at : null };
      out.estado = 'aceptada'; // solo una propuesta aceptada tiene cierre
    }
    return out;
  }

  var api = {
    leerConsulta: leerConsulta, variantes: variantes, nueva: nueva, ponerLinea: ponerLinea, cambiarCantidad: cambiarCantidad,
    agregarLinea: agregarLinea, quitarLinea: quitarLinea, ponerCierre: ponerCierre, entregaTexto: entregaTexto,
    cambiarPago: cambiarPago, precioManual: precioManual, ponerRecogida: ponerRecogida, pedirConfirmacion: pedirConfirmacion,
    respaldo: respaldo, evaluar: evaluar, mensaje: mensaje, avisosTexto: avisosTexto, sugerencias: sugerencias,
    marcarEnviada: marcarEnviada, paraVender: paraVender, limpiar: limpiar, pesos: pesos, nombreCliente: nombreCliente,
    ESTADOS: ESTADOS, NOMBRE_MEDIO: NOMBRE_MEDIO, MAX_LINEAS: MAX_LINEAS, MAX_PEND: MAX_PEND,
    _leerCantidad: function (t) { return leerCantidad(norm(t)); }
  };
  root.Propuesta = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
