// ============================================================
// EXPORTAR LA TIENDA A HOJAS LEGIBLES (lógica pura)
// ============================================================
// Convierte la copia completa de la base local (tienda-db.js → exportar())
// en hojas pensadas para una persona, no para restaurar: una hoja por tema,
// títulos de columna en español, fechas y horas en hora de Colombia, dinero
// en pesos enteros y todo ordenado por fecha (lo más nuevo primero).
//
// No dibuja ni descarga nada: devuelve { nombre, columnas, filas, anchos }
// por hoja. ui/inventario.js las pasa a SheetJS para armar el .xlsx.
//
// Globales que expone (window.*):
//   ExportarTienda.hojas(copia) — [{ nombre, columnas[], filas[][], anchos[] }]
//   ExportarTienda.resumen(copia) — { clientes, ventas, ... } para el aviso
//
// Depende de: nada (se prueba en tests/exportar-tienda.test.js)
// ============================================================
(function (root) {
  'use strict';

  var TIPOS = { recibo: 'Recibo de compra', remision: 'Remisión' };
  var MOTIVOS = { entrada: 'Entrada', venta: 'Venta', ajuste: 'Ajuste por conteo', anulacion: 'Anulación', devolucion: 'Devolución', inicial: 'Inventario inicial' };

  function pesos(n) { var v = Math.round(Number(n)); return isFinite(v) ? v : 0; }
  function texto(s) { return s == null ? '' : String(s).replace(/\s+/g, ' ').trim(); }
  // Hora de Colombia (UTC-5, sin horario de verano)
  function fecha(ms) { var t = Number(ms); return isFinite(t) && t > 0 ? new Date(t - 5 * 3600000).toISOString().slice(0, 10) : ''; }
  function hora(ms) { var t = Number(ms); return isFinite(t) && t > 0 ? new Date(t - 5 * 3600000).toISOString().slice(11, 16) : ''; }
  function lista(x) { return Array.isArray(x) ? x.filter(function (e) { return e && typeof e === 'object'; }) : []; }
  function masNuevoPrimero(a, b) { return (Number(b.fecha) || 0) - (Number(a.fecha) || 0); }

  function hojaClientes(d) {
    var ventasPor = {};
    lista(d.ventas).forEach(function (v) {
      if (!v || v.estado === 'anulada') return;
      var k = v.clienteClave || '';
      var r = ventasPor[k] || (ventasPor[k] = { n: 0, total: 0, ultima: 0 });
      r.n += 1; r.total += pesos(v.total); r.ultima = Math.max(r.ultima, Number(v.fecha) || 0);
    });
    var filas = lista(d.clientes).slice().sort(function (a, b) { return texto(a.nombre).localeCompare(texto(b.nombre), 'es'); }).map(function (c) {
      var r = ventasPor[c.clave] || { n: 0, total: 0, ultima: 0 };
      return [texto(c.tipoDoc), texto(c.documento), texto(c.nombre), texto(c.telefono), texto(c.correo), texto(c.direccion), texto(c.ciudad),
        c.autorizaDatos ? 'Sí' : 'No', fecha(c.creado), fecha(r.ultima), r.n, r.total];
    });
    return {
      nombre: 'Clientes',
      columnas: ['Tipo de documento', 'Documento', 'Nombre', 'Teléfono', 'Correo', 'Dirección', 'Ciudad', 'Autorizó el tratamiento de datos', 'Cliente desde', 'Última compra', 'Compras', 'Total comprado'],
      filas: filas, anchos: [10, 16, 30, 14, 28, 32, 16, 16, 13, 13, 9, 16]
    };
  }

  function mediosDe(v) {
    return lista(v.pagos).filter(function (p) { return Number(p.valor) > 0; }).map(function (p) { return texto(p.medio) + ' ' + pesos(p.valor).toLocaleString('es-CO'); }).join(' + ');
  }

  function hojaVentas(d) {
    var filas = lista(d.ventas).slice().sort(masNuevoPrimero).map(function (v) {
      var c = v.cliente || {};
      return [texto(v.numero), TIPOS[v.tipo] || texto(v.tipo), fecha(v.fecha), hora(v.fecha), v.estado === 'anulada' ? 'Anulada' : 'Confirmada',
        texto(v.caja), texto(v.usuario), texto(c.documento), texto(c.nombre),
        pesos(v.base), pesos(v.iva), pesos(v.descuento), pesos(v.total), pesos(v.pagado), pesos(v.saldo),
        mediosDe(v), texto(v.notas), v.anulacion ? texto(v.anulacion.motivo) : ''];
    });
    return {
      nombre: 'Ventas',
      columnas: ['Número', 'Tipo', 'Fecha', 'Hora', 'Estado', 'Caja', 'Vendedor', 'Documento del cliente', 'Cliente', 'Base', 'IVA', 'Descuento', 'Total', 'Pagado', 'Saldo', 'Medios de pago', 'Notas', 'Motivo de anulación'],
      filas: filas, anchos: [16, 16, 12, 7, 11, 7, 28, 16, 28, 13, 12, 12, 14, 14, 12, 34, 30, 28]
    };
  }

  function hojaDetalle(d) {
    var filas = [];
    lista(d.ventas).slice().sort(masNuevoPrimero).forEach(function (v) {
      lista(v.items).forEach(function (it) {
        filas.push([texto(v.numero), fecha(v.fecha), v.estado === 'anulada' ? 'Anulada' : 'Confirmada', texto(it.sku), texto(it.nombre), texto(it.categoria),
          Number(it.cantidad) || 0, pesos(it.precioUnit), Number(it.ivaPct) || 0, pesos(it.total), texto(it.garantia)]);
      });
    });
    return {
      nombre: 'Detalle de ventas',
      columnas: ['Venta', 'Fecha', 'Estado', 'Referencia', 'Producto', 'Categoría', 'Cantidad', 'Precio unitario', 'IVA %', 'Total de la línea', 'Garantía'],
      filas: filas, anchos: [16, 12, 11, 14, 54, 16, 9, 15, 7, 16, 14]
    };
  }

  function hojaPagos(d) {
    var filas = [];
    lista(d.ventas).slice().sort(masNuevoPrimero).forEach(function (v) {
      lista(v.pagos).forEach(function (p) {
        if (!(Number(p.valor) > 0)) return;
        filas.push([texto(v.numero), fecha(v.fecha), hora(v.fecha), v.estado === 'anulada' ? 'Anulada' : 'Confirmada', texto(p.medio), pesos(p.valor), texto(p.referencia)]);
      });
    });
    return {
      nombre: 'Pagos',
      columnas: ['Venta', 'Fecha', 'Hora', 'Estado de la venta', 'Medio de pago', 'Valor', 'Referencia'],
      filas: filas, anchos: [16, 12, 7, 16, 20, 15, 20]
    };
  }

  // Existencias: suma del libro de movimientos por referencia
  function hojaInventario(d) {
    var saldo = {}, nombres = {};
    lista(d.productos).forEach(function (p) { if (p && p.sku) nombres[p.sku] = p.nombre; });
    lista(d.movimientos).forEach(function (m) {
      if (!m || !m.sku) return;
      saldo[m.sku] = (saldo[m.sku] || 0) + (Number(m.delta) || 0);
    });
    lista(d.ventas).forEach(function (v) { lista(v.items).forEach(function (it) { if (it.sku && !nombres[it.sku]) nombres[it.sku] = it.nombre; }); });
    var filas = Object.keys(saldo).sort().map(function (sku) { return [sku, texto(nombres[sku]), saldo[sku]]; });
    return { nombre: 'Inventario', columnas: ['Referencia', 'Producto', 'Existencias'], filas: filas, anchos: [16, 60, 12] };
  }

  function hojaMovimientos(d) {
    var filas = lista(d.movimientos).slice().sort(masNuevoPrimero).map(function (m) {
      return [fecha(m.fecha), hora(m.fecha), texto(m.sku), MOTIVOS[m.motivo] || texto(m.motivo), Number(m.delta) || 0, texto(m.ref), texto(m.nota), texto(m.usuario), texto(m.caja)];
    });
    return {
      nombre: 'Movimientos de inventario',
      columnas: ['Fecha', 'Hora', 'Referencia', 'Motivo', 'Cantidad', 'Venta o documento', 'Nota', 'Usuario', 'Caja'],
      filas: filas, anchos: [12, 7, 14, 20, 10, 18, 30, 28, 7]
    };
  }

  function hojas(copia) {
    var d = (copia && copia.datos) || {};
    return [hojaClientes(d), hojaVentas(d), hojaDetalle(d), hojaPagos(d), hojaInventario(d), hojaMovimientos(d)];
  }

  function resumen(copia) {
    var d = (copia && copia.datos) || {};
    return { clientes: lista(d.clientes).length, ventas: lista(d.ventas).length, movimientos: lista(d.movimientos).length };
  }

  root.ExportarTienda = { hojas: hojas, resumen: resumen };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ExportarTienda;
})(typeof window !== 'undefined' ? window : globalThis);
