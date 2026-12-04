// ============================================================
// CIERRE DE CAJA CALCULADO — domain/cierre-caja.js
// ============================================================
// Lógica pura (sin DOM ni almacenamiento) que calcula el cierre de caja de un
// día a partir de las ventas reales registradas en Vender (TiendaDB /
// tienda_ventas), los movimientos de caja del día (base, ingresos, egresos) y
// los comprobantes de pago.
//
// Todo dinero va en PESOS COP ENTEROS.
//
// Globales que expone: CierreCaja (también module.exports)
//   CierreCaja.diaBogota(ms)             -> 'AAAA-MM-DD'
//   CierreCaja.esEfectivo(medio)         -> boolean
//   CierreCaja.normalizarMovimiento(m)   -> { tipo, medio, valor, nota } | null
//   CierreCaja.calcular(o)               -> resumen completo + avisos
//   CierreCaja.validarCierre(cierre)     -> { ok, errores, doc, id }
//   CierreCaja.resumenTexto(cierre)      -> texto listo para WhatsApp
//
// Depende de: nada (se prueba en tests/cierre-caja.test.js)
// ============================================================
(function (root) {
  'use strict';

  var UTC_BOGOTA_MS = -5 * 3600 * 1000;
  var RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;
  var RE_CAJA = /^(TODAS|[A-Z0-9]{1,4})$/;
  var MAX_COP = 10000000000;
  var MAX_MOVS = 100;

  function diaBogota(f) {
    if (f == null || f === '') return null;
    if (typeof f === 'string' && RE_FECHA.test(f.trim())) return f.trim();
    var ms = f instanceof Date ? f.getTime() : (typeof f === 'number' ? f : Date.parse(f));
    if (!isFinite(ms)) return null;
    return new Date(ms + UTC_BOGOTA_MS).toISOString().slice(0, 10);
  }

  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  }

  function txt(s, max) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max || 120);
  }

  function entero(v, permitirCero) {
    if (v == null || v === '') return null;
    var n = Number(v);
    if (!isFinite(n)) return null;
    n = Math.round(n);
    if (permitirCero ? n < 0 : n <= 0) return null;
    if (n > MAX_COP) return null;
    return n;
  }

  function esEfectivo(medio) {
    var m = norm(medio);
    return !m || m === 'efectivo' || m.indexOf('efectivo') >= 0 || m === 'cash';
  }

  function nombreMedio(medio) {
    var m = txt(medio, 40);
    if (!m) return 'Efectivo';
    return esEfectivo(m) ? 'Efectivo' : m;
  }

  function normalizarCaja(caja) {
    var c = String(caja || 'TODAS').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    return RE_CAJA.test(c) ? c : 'TODAS';
  }

  function normalizarMovimiento(m) {
    if (!m || typeof m !== 'object') return null;
    var tipo = m.tipo === 'ingreso' ? 'ingreso' : (m.tipo === 'egreso' ? 'egreso' : null);
    var valor = entero(m.valor, false);
    if (!tipo || !valor) return null;
    return {
      tipo: tipo,
      medio: nombreMedio(m.medio),
      valor: valor,
      nota: txt(m.nota, 160)
    };
  }

  // o: { fecha, caja?, ventas[], movimientos[], comprobantes[], baseInicial?, contadoEfectivo?, nota? }
  function calcular(o) {
    o = o || {};
    var fecha = diaBogota(o.fecha || Date.now());
    var caja = normalizarCaja(o.caja);
    var baseInicial = entero(o.baseInicial, true);
    if (baseInicial == null) baseInicial = 0;
    var contadoEfectivo = o.contadoEfectivo == null || o.contadoEfectivo === '' ? null : entero(o.contadoEfectivo, true);

    var ventasDia = (Array.isArray(o.ventas) ? o.ventas : []).filter(function (v) {
      if (!v) return false;
      if (diaBogota(v.fecha) !== fecha) return false;
      if (caja !== 'TODAS' && normalizarCaja(v.caja || 'C1') !== caja) return false;
      return true;
    });

    var confirmadas = [];
    var anuladas = [];
    var totalVendido = 0;
    var totalRecaudado = 0;
    var saldoPendiente = 0;
    var efectivoVentas = 0;
    var comprasVecinos = 0;
    var porMedio = {};
    var numerosVentas = {};

    ventasDia.forEach(function (v) {
      if (v.estado === 'anulada') {
        anuladas.push(v);
        return;
      }
      confirmadas.push(v);
      if (v.numero) numerosVentas[String(v.numero)] = true;
      var tot = entero(v.total, true) || 0;
      var pag = entero(v.pagado, true);
      var pagos = Array.isArray(v.pagos) ? v.pagos : [];
      var sumaPagos = 0;
      pagos.forEach(function (p) {
        var val = entero(p && p.valor, false);
        if (!val) return;
        sumaPagos += val;
        var med = nombreMedio(p.medio);
        porMedio[med] = (porMedio[med] || 0) + val;
        if (esEfectivo(med)) efectivoVentas += val;
      });
      if (pag == null) pag = sumaPagos;
      var sal = entero(v.saldo, true);
      if (sal == null) sal = Math.max(0, tot - pag);

      totalVendido += tot;
      totalRecaudado += pag;
      saldoPendiente += sal;

      (Array.isArray(v.items) ? v.items : []).forEach(function (it) {
        if (it && it.compra && it.compra.costo != null) {
          var costo = entero(it.compra.costo, true) || 0;
          var cant = Math.max(1, Math.round(Number(it.cantidad) || 1));
          comprasVecinos += costo * cant;
        }
      });
    });

    var movs = [];
    var ingresosEfectivo = 0;
    var egresosEfectivo = 0;
    var ingresosOtros = 0;
    var egresosOtros = 0;
    (Array.isArray(o.movimientos) ? o.movimientos : []).slice(0, MAX_MOVS).forEach(function (m) {
      var nm = normalizarMovimiento(m);
      if (!nm) return;
      movs.push(nm);
      var ef = esEfectivo(nm.medio);
      if (nm.tipo === 'ingreso') {
        if (ef) ingresosEfectivo += nm.valor;
        else ingresosOtros += nm.valor;
      } else {
        if (ef) egresosEfectivo += nm.valor;
        else egresosOtros += nm.valor;
      }
    });

    var efectivoEsperado = baseInicial + efectivoVentas + ingresosEfectivo - egresosEfectivo;
    var diferencia = contadoEfectivo == null ? null : (contadoEfectivo - efectivoEsperado);
    var estadoCuadre = diferencia == null ? 'sin_contar'
      : (diferencia === 0 ? 'cuadra' : (diferencia > 0 ? 'sobrante' : 'faltante'));

    // Cruce con comprobantes de pago del día o ligados a las ventas del día
    var compPendientes = [];
    var compRechazados = [];
    (Array.isArray(o.comprobantes) ? o.comprobantes : []).forEach(function (c) {
      if (!c) return;
      var delDia = (c.ventaNumero && numerosVentas[String(c.ventaNumero)]) || (diaBogota(c.creadoMs || c.creadoAt) === fecha);
      if (!delDia) return;
      if (c.estado === 'pendiente') compPendientes.push(c);
      else if (c.estado === 'rechazado') compRechazados.push(c);
    });

    var avisos = [];
    if (compPendientes.length) {
      avisos.push({ tipo: 'aviso', texto: 'Hay ' + compPendientes.length + (compPendientes.length === 1 ? ' comprobante de pago por revisar.' : ' comprobantes de pago por revisar.') });
    }
    if (compRechazados.length) {
      avisos.push({ tipo: 'alerta', texto: 'Hay ' + compRechazados.length + (compRechazados.length === 1 ? ' comprobante rechazado.' : ' comprobantes rechazados.') });
    }
    if (saldoPendiente > 0) {
      avisos.push({ tipo: 'info', texto: 'Queda un saldo por cobrar de ' + pesos(saldoPendiente) + ' en remisiones.' });
    }
    if (anuladas.length) {
      avisos.push({ tipo: 'info', texto: anuladas.length + (anuladas.length === 1 ? ' venta anulada' : ' ventas anuladas') + ' en este día (no suma al total).' });
    }
    if (diferencia != null && diferencia < 0) {
      avisos.push({ tipo: 'alerta', texto: 'Faltan ' + pesos(Math.abs(diferencia)) + ' en efectivo. Escribe una nota explicando la diferencia.' });
    } else if (diferencia != null && diferencia > 0) {
      avisos.push({ tipo: 'aviso', texto: 'Sobran ' + pesos(diferencia) + ' en efectivo. Escribe una nota explicando la diferencia.' });
    }

    return {
      fecha: fecha,
      caja: caja,
      baseInicial: baseInicial,
      totalVendido: totalVendido,
      totalRecaudado: totalRecaudado,
      saldoPendiente: saldoPendiente,
      efectivoVentas: efectivoVentas,
      ingresosEfectivo: ingresosEfectivo,
      egresosEfectivo: egresosEfectivo,
      ingresosOtros: ingresosOtros,
      egresosOtros: egresosOtros,
      efectivoEsperado: efectivoEsperado,
      contadoEfectivo: contadoEfectivo,
      diferencia: diferencia,
      estadoCuadre: estadoCuadre,
      comprasVecinos: comprasVecinos,
      nVentas: confirmadas.length,
      nAnuladas: anuladas.length,
      porMedio: porMedio,
      movimientos: movs,
      comprobantesPendientes: compPendientes.length,
      comprobantesRechazados: compRechazados.length,
      avisos: avisos,
      nota: txt(o.nota, 500)
    };
  }

  // Valida el cierre antes de guardarlo en Firestore (cierres_caja/{fecha}__{caja})
  function validarCierre(c) {
    var errores = [];
    if (!c || typeof c !== 'object') return { ok: false, errores: ['Cierre vacío'], doc: null, id: '' };
    if (!RE_FECHA.test(String(c.fecha || ''))) errores.push('Fecha inválida (usa AAAA-MM-DD).');
    if (!RE_CAJA.test(String(c.caja || ''))) errores.push('Código de caja inválido.');
    if (c.contadoEfectivo == null || entero(c.contadoEfectivo, true) == null) {
      errores.push('Escribe cuánto efectivo contaste en caja antes de cerrar.');
    }
    var base = entero(c.baseInicial, true);
    var efV = entero(c.efectivoVentas, true);
    var ingE = entero(c.ingresosEfectivo, true);
    var egrE = entero(c.egresosEfectivo, true);
    var contado = entero(c.contadoEfectivo, true);
    var esperado = (base || 0) + (efV || 0) + (ingE || 0) - (egrE || 0);
    var dif = contado == null ? 0 : contado - esperado;
    var nota = txt(c.nota, 500);
    if (contado != null && dif !== 0 && nota.length < 3) {
      errores.push('Como hay una diferencia en efectivo, escribe una nota breve explicando el motivo.');
    }
    if (errores.length) return { ok: false, errores: errores, doc: null, id: '' };

    var porMedio = {};
    Object.keys(c.porMedio || {}).slice(0, 20).forEach(function (k) {
      var v = entero(c.porMedio[k], true);
      if (k && v != null) porMedio[txt(k, 40)] = v;
    });
    var movs = (Array.isArray(c.movimientos) ? c.movimientos : []).map(normalizarMovimiento).filter(Boolean).slice(0, MAX_MOVS);

    var doc = {
      fecha: String(c.fecha),
      caja: String(c.caja),
      baseInicial: base || 0,
      totalVendido: entero(c.totalVendido, true) || 0,
      totalRecaudado: entero(c.totalRecaudado, true) || 0,
      saldoPendiente: entero(c.saldoPendiente, true) || 0,
      efectivoVentas: efV || 0,
      ingresosEfectivo: ingE || 0,
      egresosEfectivo: egrE || 0,
      efectivoEsperado: esperado,
      contadoEfectivo: contado,
      diferencia: dif,
      comprasVecinos: entero(c.comprasVecinos, true) || 0,
      nVentas: Math.max(0, Math.min(10000, Math.round(Number(c.nVentas) || 0))),
      nAnuladas: Math.max(0, Math.min(10000, Math.round(Number(c.nAnuladas) || 0))),
      porMedio: porMedio,
      movimientos: movs,
      nota: nota,
      estado: 'cerrado'
    };
    return { ok: true, errores: [], doc: doc, id: doc.fecha + '__' + doc.caja };
  }

  function pesos(n) {
    return '$' + Math.round(Number(n) || 0).toLocaleString('es-CO');
  }

  function resumenTexto(c, tienda) {
    if (!c) return '';
    var lineas = [
      '*Cierre de caja · ' + (c.fecha || '') + (c.caja && c.caja !== 'TODAS' ? ' · Caja ' + c.caja : ' · Todas las cajas') + '*' + (tienda ? ' (' + tienda + ')' : ''),
      'Ventas: ' + (c.nVentas || 0) + (c.nAnuladas ? ' (' + c.nAnuladas + ' anuladas)' : ''),
      'Total vendido: ' + pesos(c.totalVendido),
      'Total recaudado: ' + pesos(c.totalRecaudado)
    ];
    if (c.saldoPendiente > 0) lineas.push('Saldo pendiente: ' + pesos(c.saldoPendiente));
    var medios = Object.keys(c.porMedio || {});
    if (medios.length) {
      lineas.push('', '*Por medio de pago:*');
      medios.forEach(function (m) { lineas.push('- ' + m + ': ' + pesos(c.porMedio[m])); });
    }
    lineas.push('', '*Efectivo en caja:*');
    lineas.push('- Base inicial: ' + pesos(c.baseInicial));
    lineas.push('- Ventas efectivo: ' + pesos(c.efectivoVentas));
    if (c.ingresosEfectivo) lineas.push('- Ingresos efectivo: +' + pesos(c.ingresosEfectivo));
    if (c.egresosEfectivo) lineas.push('- Egresos efectivo: -' + pesos(c.egresosEfectivo));
    lineas.push('- Esperado: ' + pesos(c.efectivoEsperado));
    if (c.contadoEfectivo != null) {
      lineas.push('- Contado: ' + pesos(c.contadoEfectivo));
      var est = c.diferencia === 0 ? 'Cuadra exacto' : (c.diferencia > 0 ? 'Sobrante +' + pesos(c.diferencia) : 'Faltante -' + pesos(Math.abs(c.diferencia)));
      lineas.push('- Diferencia: ' + est);
    }
    if (c.comprasVecinos > 0) lineas.push('', 'Compras a vecinos del día: ' + pesos(c.comprasVecinos));
    if (c.nota) lineas.push('', 'Nota: ' + c.nota);
    return lineas.join('\n');
  }

  var api = {
    diaBogota: diaBogota,
    esEfectivo: esEfectivo,
    normalizarMovimiento: normalizarMovimiento,
    calcular: calcular,
    validarCierre: validarCierre,
    resumenTexto: resumenTexto
  };
  root.CierreCaja = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
