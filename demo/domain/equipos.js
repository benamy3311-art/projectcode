// ============================================================
// EQUIPOS DEL CLIENTE (lógica pura, sin DOM)
// ============================================================
// Qué equipo tiene cada cliente (escritorio, portátil, todo en uno), con sus
// specs, su historial (venta, servicios, mejoras) y la fecha del próximo
// mantenimiento. Activo en todas las instancias salvo las que pongan equiposCliente: false.
//
// Reglas:
//   - El equipo guarda el estado actual; cada cambio deja un EVENTO que solo
//     se agrega. Nada se borra.
//   - Los ids de equipos vendidos son deterministas (ventaId + línea), así
//     que confirmar dos veces la misma venta no duplica el equipo.
//
// Globales que expone (window.*):
//   Equipos — ver el objeto exportado al final
//
// Depende de: nada (Tienda.nuevoId si existe, para ids de eventos)
// ============================================================
(function (root) {
  'use strict';

  var DIA = 86400000;
  var TIPOS = { escritorio: 'Escritorio', portatil: 'Portátil', 'todo-en-uno': 'Todo en uno' };
  var ORIGENES = ['venta', 'ingreso', 'importado'];
  var TIPOS_EVENTO = ['venta', 'servicio', 'mejora', 'mantenimiento'];
  var CAMPOS_SPEC = ['cpu', 'ram', 'disco', 'gpu'];
  var ETIQUETA_SPEC = { cpu: 'Procesador', ram: 'Memoria', disco: 'Disco', gpu: 'Gráfica' };
  var MESES_MANT = 12; // cada cuánto se sugiere el mantenimiento
  var DIAS_AVISO = 30; // desde cuándo un mantenimiento se considera "cerca"

  function txt(s, max) {
    return String(s == null ? '' : s).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 120);
  }
  function fechaOk(n) { return typeof n === 'number' && isFinite(n) && n > 0 && n < 4102444800000; }
  function nuevoId() {
    if (root.Tienda && root.Tienda.nuevoId) return root.Tienda.nuevoId();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function sinTildes(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }

  function limpiarSpecs(s) {
    var o = {};
    CAMPOS_SPEC.forEach(function (k) { var v = txt(s && s[k], 80); if (v) o[k] = v; });
    return o;
  }

  // Suma meses a una fecha en ms, sin saltarse el fin de mes.
  function sumarMeses(ms, meses) {
    var d = new Date(ms);
    var dia = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + meses);
    var ultimo = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(dia, ultimo));
    return d.getTime();
  }

  // Valida y normaliza un equipo escrito a mano o propuesto. Devuelve
  // { ok, errores, equipo }.
  function validarEquipo(e) {
    e = e || {};
    var errores = {};
    var tipo = TIPOS[e.tipo] ? e.tipo : '';
    var marca = txt(e.marca, 40), modelo = txt(e.modelo, 80);
    if (!tipo) errores.tipo = 'Elige si es escritorio, portátil o todo en uno.';
    if (!marca && !modelo) errores.modelo = 'Escribe la marca o el modelo.';
    var clienteClave = txt(e.clienteClave, 80);
    if (!clienteClave) errores.clienteClave = 'Falta el cliente.';
    var compra = e.fechaCompra == null || e.fechaCompra === '' ? null : Number(e.fechaCompra);
    if (compra != null && !fechaOk(compra)) errores.fechaCompra = 'La fecha de compra no es válida.';
    var prox = e.proximoMant == null || e.proximoMant === '' ? null : Number(e.proximoMant);
    if (prox != null && !fechaOk(prox)) errores.proximoMant = 'La fecha del mantenimiento no es válida.';
    var origen = ORIGENES.indexOf(e.origen) >= 0 ? e.origen : 'ingreso';
    var equipo = {
      id: txt(e.id, 64) || nuevoId(),
      clienteClave: clienteClave,
      tipo: tipo,
      marca: marca,
      modelo: modelo,
      specs: limpiarSpecs(e.specs),
      serial: txt(e.serial, 120),
      fechaCompra: compra,
      origen: origen,
      notas: txt(e.notas, 500),
      proximoMant: prox,
      creado: fechaOk(e.creado) ? e.creado : Date.now(),
      actualizado: Date.now(),
      usuario: txt(e.usuario, 120)
    };
    if (e.ventaId) equipo.ventaId = txt(e.ventaId, 64);
    if (e.ventaNumero) equipo.ventaNumero = txt(e.ventaNumero, 40);
    return { ok: Object.keys(errores).length === 0, errores: errores, equipo: equipo };
  }

  // ── Specs desde una línea de venta ─────────────────
  // El desglose de la línea trae pares { chip, value } como { chip: 'RAM', value: '16 GB' }.
  function campoDeChip(chip) {
    var c = sinTildes(chip);
    if (/procesador|cpu|\bcore\b|ryzen/.test(c)) return 'cpu';
    if (/ram|memoria/.test(c)) return 'ram';
    if (/disco|ssd|nvme|almacen|hdd/.test(c)) return 'disco';
    if (/gpu|grafic|video|tarjeta/.test(c)) return 'gpu';
    return '';
  }
  function specsDeDesglose(desglose) {
    var s = {};
    (desglose || []).forEach(function (x) {
      var k = campoDeChip(x && x.chip);
      if (k && !s[k]) s[k] = txt(x.value, 80);
    });
    return limpiarSpecs(s);
  }

  // ¿Esta línea de venta es un computador? Por categoría o por nombre.
  function tipoDeLinea(linea) {
    if (!linea || linea.noInventariable) return '';
    var t = sinTildes((linea.categoria || '') + ' ' + (linea.nombre || ''));
    if (/todo en uno|all in one|\baio\b/.test(t)) return 'todo-en-uno';
    if (/portatil|laptop|notebook/.test(t)) return 'portatil';
    if (/preensamblad|pc gamer|computador de escritorio|escritorio|torre|\bpc\b/.test(t)) return 'escritorio';
    return '';
  }

  // Propuesta de equipo desde una línea de una venta ya guardada. null si la
  // línea no es un computador. Con cantidad 2 se proponen dos (uno por unidad).
  function desdeLineaVenta(venta, indiceLinea) {
    var linea = venta && venta.items && venta.items[indiceLinea];
    var tipo = tipoDeLinea(linea);
    if (!tipo) return [];
    var specs = specsDeDesglose(linea.desglose);
    var seriales = String(linea.serial || '').split(',').map(function (s) { return txt(s, 120); }).filter(Boolean);
    var n = Math.max(1, Math.min(10, Math.floor(Number(linea.cantidad) || 1)));
    var out = [];
    for (var u = 0; u < n; u++) {
      out.push({
        id: 'eq-' + venta.id + '-' + indiceLinea + (n > 1 ? '-' + u : ''),
        clienteClave: venta.clienteClave || '',
        tipo: tipo,
        marca: '',
        modelo: txt(linea.nombre, 80),
        specs: specs,
        serial: seriales[u] || (n === 1 ? seriales.join(', ') : ''),
        fechaCompra: fechaOk(venta.fecha) ? venta.fecha : null,
        origen: 'venta',
        ventaId: venta.id,
        ventaNumero: venta.numero || '',
        proximoMant: fechaOk(venta.fecha) ? sumarMeses(venta.fecha, MESES_MANT) : null
      });
    }
    return out;
  }

  // Todas las propuestas de una venta, sin las que ya existen.
  function propuestasDeVenta(venta, existentes) {
    if (!venta || venta.estado === 'anulada' || !venta.clienteClave) return [];
    var ya = {};
    (existentes || []).forEach(function (e) { ya[e.id] = true; });
    var out = [];
    (venta.items || []).forEach(function (_, i) {
      desdeLineaVenta(venta, i).forEach(function (p) { if (!ya[p.id]) out.push(p); });
    });
    return out;
  }

  // Para el importador: recorre ventas viejas y agrupa propuestas por cliente.
  function proponerDesdeVentas(ventas, existentes) {
    var porCliente = {};
    var total = 0;
    (ventas || []).forEach(function (v) {
      propuestasDeVenta(v, existentes).forEach(function (p) {
        (porCliente[p.clienteClave] = porCliente[p.clienteClave] || []).push(p);
        total++;
      });
    });
    return { porCliente: porCliente, total: total };
  }

  // ── Servicio técnico ───────────────────────────────
  // Una línea manual (no inventariable) cuyo nombre habla de un trabajo sobre el
  // equipo: mantenimiento, reparación, formateo, limpieza, instalación...
  function esServicio(linea) {
    if (!linea || !linea.noInventariable) return false;
    return /servicio|mantenimiento|reparacion|repar|formate|limpieza|instalacion|diagnostico|revision|cambio de|upgrade|mano de obra/.test(sinTildes((linea.nombre || '') + ' ' + (linea.categoria || '')));
  }
  function lineasServicio(venta) {
    if (!venta || venta.estado === 'anulada') return [];
    return (venta.items || []).filter(esServicio);
  }

  // ── Cambios y eventos ──────────────────────────────
  var CAMPOS_EDITABLES = ['tipo', 'marca', 'modelo', 'serial', 'notas'];
  var NOMBRE_CAMPO = { tipo: 'Tipo', marca: 'Marca', modelo: 'Modelo', serial: 'Serial', notas: 'Notas', cpu: 'Procesador', ram: 'Memoria', disco: 'Disco', gpu: 'Gráfica' };

  // Compara el estado actual con los valores nuevos y devuelve la lista de
  // { campo, antes, despues } (solo lo que cambió).
  function diferencias(equipo, nuevo) {
    var out = [];
    nuevo = nuevo || {};
    CAMPOS_EDITABLES.forEach(function (k) {
      if (nuevo[k] === undefined) return;
      var a = txt(equipo[k], 500), d = txt(nuevo[k], 500);
      if (a !== d) out.push({ campo: k, antes: a, despues: d });
    });
    CAMPOS_SPEC.forEach(function (k) {
      var ns = nuevo.specs && nuevo.specs[k];
      if (ns === undefined) return;
      var a = txt(equipo.specs && equipo.specs[k], 80), d = txt(ns, 80);
      if (a !== d) out.push({ campo: k, antes: a, despues: d });
    });
    return out;
  }

  // Aplica cambios de spec/datos y arma el evento. tipo: 'mejora' | 'servicio'
  // | 'mantenimiento' | 'venta'. Devuelve { equipo, evento } (el equipo sin
  // cambios si no hubo diferencias y el evento no es de mantenimiento).
  function aplicarCambios(equipo, nuevo, ctx) {
    ctx = ctx || {};
    var ahora = fechaOk(ctx.ahora) ? ctx.ahora : Date.now();
    var tipo = TIPOS_EVENTO.indexOf(ctx.tipo) >= 0 ? ctx.tipo : 'mejora';
    var cambios = diferencias(equipo, nuevo);
    var e = Object.assign({}, equipo, { specs: Object.assign({}, equipo.specs) });
    cambios.forEach(function (c) {
      if (CAMPOS_SPEC.indexOf(c.campo) >= 0) { if (c.despues) e.specs[c.campo] = c.despues; else delete e.specs[c.campo]; }
      else e[c.campo] = c.despues;
    });
    if (ctx.proximoMant !== undefined) e.proximoMant = ctx.proximoMant;
    e.actualizado = ahora;
    if (ctx.usuario) e.usuario = txt(ctx.usuario, 120);
    var evento = {
      id: nuevoId(),
      equipoId: equipo.id,
      tipo: tipo,
      fecha: ahora,
      cambios: cambios.map(function (c) { return { campo: c.campo, antes: c.antes, despues: c.despues }; }),
      nota: txt(ctx.nota, 500),
      usuario: txt(ctx.usuario, 120)
    };
    if (ctx.ventaId) evento.ventaId = txt(ctx.ventaId, 64);
    return { equipo: e, evento: evento, huboCambios: cambios.length > 0 };
  }

  // Marca el mantenimiento como hecho y reprograma el siguiente.
  function marcarMantenimiento(equipo, ctx) {
    ctx = ctx || {};
    var ahora = fechaOk(ctx.ahora) ? ctx.ahora : Date.now();
    return aplicarCambios(equipo, {}, {
      tipo: 'mantenimiento', ahora: ahora, usuario: ctx.usuario, nota: ctx.nota, ventaId: ctx.ventaId,
      proximoMant: sumarMeses(ahora, ctx.meses || MESES_MANT)
    });
  }

  // Frase corta de un evento para la línea de vida.
  function fraseEvento(ev) {
    var t = ev && ev.tipo;
    if (t === 'venta') return 'Venta del equipo';
    if (t === 'mantenimiento') return 'Mantenimiento hecho';
    if (t === 'servicio') return 'Servicio técnico';
    return 'Mejora';
  }

  // ── Pendientes de mantenimiento ────────────────────
  // estado: 'vencido' (fecha pasada), 'proximo' (dentro de `dias`), 'ok' o 'sin' (sin fecha).
  function estadoMant(equipo, ahora, dias) {
    var p = equipo && equipo.proximoMant;
    if (!fechaOk(p)) return { estado: 'sin', dias: null };
    var d = Math.ceil((p - ahora) / DIA);
    if (p < ahora) return { estado: 'vencido', dias: d };
    if (d <= (dias == null ? DIAS_AVISO : dias)) return { estado: 'proximo', dias: d };
    return { estado: 'ok', dias: d };
  }
  // Los vencidos primero (el más atrasado arriba), luego los próximos por fecha.
  function pendientes(equipos, ahora, dias) {
    return (equipos || []).map(function (e) {
      var s = estadoMant(e, ahora, dias);
      return { equipo: e, estado: s.estado, dias: s.dias };
    }).filter(function (x) { return x.estado === 'vencido' || x.estado === 'proximo'; })
      .sort(function (a, b) { return a.equipo.proximoMant - b.equipo.proximoMant; });
  }

  root.Equipos = {
    TIPOS: TIPOS, ORIGENES: ORIGENES, TIPOS_EVENTO: TIPOS_EVENTO, CAMPOS_SPEC: CAMPOS_SPEC, ETIQUETA_SPEC: ETIQUETA_SPEC, NOMBRE_CAMPO: NOMBRE_CAMPO,
    MESES_MANT: MESES_MANT, DIAS_AVISO: DIAS_AVISO,
    validarEquipo: validarEquipo, specsDeDesglose: specsDeDesglose, tipoDeLinea: tipoDeLinea,
    desdeLineaVenta: desdeLineaVenta, propuestasDeVenta: propuestasDeVenta, proponerDesdeVentas: proponerDesdeVentas,
    diferencias: diferencias, aplicarCambios: aplicarCambios, marcarMantenimiento: marcarMantenimiento, fraseEvento: fraseEvento,
    esServicio: esServicio, lineasServicio: lineasServicio,
    estadoMant: estadoMant, pendientes: pendientes, sumarMeses: sumarMeses
  };
})(typeof window !== 'undefined' ? window : globalThis);
