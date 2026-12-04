// ============================================================
// TIENDA — base de datos local (IndexedDB)
// ============================================================
// Guarda clientes, inventario, ventas y la cola de envío al servidor en el
// navegador de la tienda. Mientras no exista el servidor, ESTA es la fuente
// de verdad; cuando exista, sigue siendo la copia local que permite vender
// sin conexión y sin esperas (ver TIENDA_DATOS.md).
//
// Garantías que da este archivo:
//   1. Atómico. Una venta, sus movimientos de inventario, su consecutivo y
//      sus registros para el servidor se escriben en UNA transacción: o
//      queda todo, o no queda nada. Nunca una venta sin descontar
//      inventario ni un número consumido sin venta.
//   2. Idempotente. Cada venta trae su id (uuid) desde la pantalla; si se
//      guarda dos veces (doble clic, reintento), la segunda devuelve la
//      primera sin duplicar.
//   3. Sin borrados. Inventario = suma de un libro de movimientos que solo
//      crece; una venta se anula con movimientos inversos, no se elimina.
//   4. Validado adentro. Las existencias se verifican DENTRO de la
//      transacción, contra el libro, no contra una copia en memoria.
//   5. Recuperable. exportar()/importar() producen y leen una copia
//      completa en JSON; importar solo agrega o actualiza, nunca borra.
//   6. Varias pestañas. Un BroadcastChannel avisa a las demás pestañas de
//      la misma tienda para que refresquen sus datos en memoria.
//
// Globales que expone (window.*):
//   TiendaDB.abrir(opciones) → Promise<Tienda abierta> (ver API al final)
// Depende de: domain/tienda.js (window.Tienda)
// ============================================================
(function (root) {
  'use strict';

  var NOMBRE_DB = 'projectcode-tienda';
  var VERSION_DB = 3;
  var ALMACENES = ['clientes', 'productos', 'movimientos', 'ventas', 'contadores', 'outbox', 'config', 'historial', 'equipos', 'equipos_eventos'];

  function T() {
    var t = root.Tienda || (typeof Tienda !== 'undefined' ? Tienda : null);
    if (!t) throw new Error('Falta domain/tienda.js');
    return t;
  }

  // ── Utilidades de IndexedDB con promesas ───────────
  function req(r) {
    return new Promise(function (res, rej) {
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function finTx(tx) {
    return new Promise(function (res, rej) {
      tx.oncomplete = function () { res(); };
      tx.onabort = function () { rej(tx.error || new Error('Transacción cancelada')); };
      tx.onerror = function () { /* lo reporta onabort */ };
    });
  }
  // Corre fn(tx) dentro de una transacción y espera a que se confirme en
  // disco. Si fn lanza, la transacción se aborta y no queda nada escrito.
  function enTransaccion(db, almacenes, modo, fn) {
    var tx = db.transaction(almacenes, modo);
    var fin = finTx(tx);
    var resultado;
    var trabajo = Promise.resolve().then(function () { return fn(tx); }).then(function (r) { resultado = r; }, function (e) {
      try { tx.abort(); } catch (_) {}
      throw e;
    });
    return Promise.all([trabajo, fin]).then(function () { return resultado; });
  }

  function migrar(db, viejaVersion) {
    if (viejaVersion < 1) {
      var cli = db.createObjectStore('clientes', { keyPath: 'id' });
      cli.createIndex('clave', 'clave', { unique: true });
      cli.createIndex('actualizado', 'actualizado');
      db.createObjectStore('productos', { keyPath: 'sku' });
      var mov = db.createObjectStore('movimientos', { keyPath: 'id' });
      mov.createIndex('sku', 'sku');
      mov.createIndex('ref', 'ref');
      mov.createIndex('fecha', 'fecha');
      var ven = db.createObjectStore('ventas', { keyPath: 'id' });
      ven.createIndex('numero', 'numero', { unique: true });
      ven.createIndex('fecha', 'fecha');
      ven.createIndex('clienteClave', 'clienteClave');
      db.createObjectStore('contadores', { keyPath: 'clave' });
      var out = db.createObjectStore('outbox', { keyPath: 'id' });
      out.createIndex('estado', 'estado');
      db.createObjectStore('config', { keyPath: 'clave' });
    }
    // v2: historial de cambios de cada venta. Solo se agrega: no hay ninguna
    // función en la API que lo edite o lo borre.
    if (viejaVersion < 2) {
      var his = db.createObjectStore('historial', { keyPath: 'id' });
      his.createIndex('ventaId', 'ventaId');
      his.createIndex('fecha', 'fecha');
    }
    // v3: equipos de los clientes (domain/equipos.js) y su historial de eventos.
    // Se usan salvo en las instancias con equiposCliente: false, pero los almacenes
    // existen en todas. Los eventos solo se agregan.
    if (viejaVersion < 3) {
      var eqs = db.createObjectStore('equipos', { keyPath: 'id' });
      eqs.createIndex('clienteClave', 'clienteClave');
      eqs.createIndex('proximoMant', 'proximoMant');
      var evs = db.createObjectStore('equipos_eventos', { keyPath: 'id' });
      evs.createIndex('equipoId', 'equipoId');
    }
    // Versiones futuras: agregar bloques `if (viejaVersion < 4) {...}` sin
    // tocar los anteriores. Nunca borrar almacenes con datos.
  }

  function abrirDB(idb, nombre) {
    return new Promise(function (res, rej) {
      var r = idb.open(nombre, VERSION_DB);
      r.onupgradeneeded = function (e) { migrar(r.result, e.oldVersion); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
      r.onblocked = function () { rej(new Error('La base de datos está abierta en otra pestaña con una versión anterior. Ciérrala y recarga.')); };
    });
  }

  var CONFIG_POR_DEFECTO = {
    caja: 'C1',               // código de esta caja/computador en los consecutivos
    sede: '',
    permitirSinExistencias: true,
    tienda: { nombre: '', nit: '', telefono: '', direccion: '', correo: '' }
  };

  function abrir(opciones) {
    opciones = opciones || {};
    var idb = opciones.indexedDB || root.indexedDB || (typeof indexedDB !== 'undefined' ? indexedDB : null);
    if (!idb) return Promise.reject(new Error('Este navegador no permite guardar datos locales (IndexedDB).'));
    var nombre = opciones.nombre || NOMBRE_DB;
    var ahora = opciones.ahora || function () { return Date.now(); };

    return abrirDB(idb, nombre).then(function (db) {
      // Copias en memoria para buscar sin esperas. Se rehacen desde el disco
      // al abrir y se actualizan solo DESPUÉS de que una transacción confirma.
      var cache = { clientes: [], equipos: [], clientesVenta: {}, stock: {}, contados: {}, productos: {}, config: Object.assign({}, CONFIG_POR_DEFECTO) };
      var oyentes = [];
      var canal = null;
      try { if (typeof BroadcastChannel !== 'undefined') canal = new BroadcastChannel('tienda:' + nombre); } catch (_) {}

      function avisar(tipo, local) {
        oyentes.forEach(function (fn) { try { fn(tipo); } catch (_) {} });
        if (local && canal) { try { canal.postMessage({ tipo: tipo }); } catch (_) {} }
      }
      if (canal) canal.onmessage = function (e) { recargar().then(function () { avisar(e.data && e.data.tipo, false); }); };

      db.onversionchange = function () { db.close(); avisar('cerrada', false); };

      // Clientes que solo están en el documento de una venta (no autorizaron el
      // directorio). Se buscan para no escribirlos de nuevo en cada venta, pero
      // no entran al directorio ni se guardan aparte: salen de las ventas.
      function anotarClientesVenta(lista, forzar) {
        (lista || []).forEach(function (v) {
          var c = v && v.cliente;
          if (!c || !c.documento) return;
          var clave = v.clienteClave || T().claveCliente(c.tipoDoc, c.documento);
          var prev = cache.clientesVenta[clave];
          var fecha = v.fecha || 0;
          var ed = Number(v.nEdiciones) || 0;
          if (prev) {
            if ((prev.ultimaCompra || 0) > fecha) return;
            if ((prev.ultimaCompra || 0) === fecha && !forzar && ed < (prev._nEdiciones || 0)) return;
          }
          cache.clientesVenta[clave] = Object.assign({}, c, { id: 'venta:' + clave, clave: clave, ultimaCompra: fecha, _nEdiciones: ed, soloVenta: true });
        });
      }

      function recargar() {
        return enTransaccion(db, ['clientes', 'movimientos', 'productos', 'config', 'equipos'], 'readonly', function (tx) {
          return Promise.all([
            req(tx.objectStore('clientes').getAll()),
            req(tx.objectStore('movimientos').getAll()),
            req(tx.objectStore('productos').getAll()),
            req(tx.objectStore('config').getAll()),
            req(tx.objectStore('equipos').getAll())
          ]);
        }).then(function (r) {
          cache.clientes = r[0].sort(function (a, b) { return (b.actualizado || 0) - (a.actualizado || 0); });
          cache.stock = T().stockDesde(r[1]);
          cache.contados = T().skusContados(r[1]);
          cache.productos = {};
          r[2].forEach(function (p) { cache.productos[p.sku] = p; });
          var cfg = Object.assign({}, CONFIG_POR_DEFECTO);
          r[3].forEach(function (c) { cfg[c.clave] = c.valor; });
          cache.config = cfg;
          cache.equipos = r[4].sort(function (a, b) { return (b.actualizado || 0) - (a.actualizado || 0); });
        });
      }

      function registroOutbox(tipo, entidadId, payload) {
        return { id: T().nuevoId(), tipo: tipo, entidadId: entidadId, payload: payload, estado: 'pendiente', creado: ahora(), intentos: 0, ultimoError: '' };
      }

      function stockEnTx(tx, skus) {
        var idx = tx.objectStore('movimientos').index('sku');
        return Promise.all(skus.map(function (sku) {
          return req(idx.getAll(sku)).then(function (movs) { return [sku, movs.reduce(function (s, m) { return s + m.delta; }, 0)]; });
        })).then(function (pares) { var o = {}; pares.forEach(function (p) { o[p[0]] = p[1]; }); return o; });
      }

      function siguienteNumero(tx, tipo, caja) {
        // Recibo y remisión comparten el prefijo RM: un solo consecutivo por caja (el
        // mayor de los dos contadores), para que RM-C1-000001 nunca se repita.
        var st = tx.objectStore('contadores');
        var tipos = Object.keys(T().TIPOS_VENTA).filter(function (k) { return T().TIPOS_VENTA[k].prefijo === T().TIPOS_VENTA[tipo].prefijo; });
        return Promise.all(tipos.map(function (k) { return req(st.get(k + ':' + caja)); })).then(function (cs) {
          var n = cs.reduce(function (m, c) { return Math.max(m, c && c.valor ? c.valor : 0); }, 0) + 1;
          return Promise.all(tipos.map(function (k) { return req(st.put({ clave: k + ':' + caja, valor: n })); })).then(function () { return T().formatearNumero(tipo, caja, n); });
        });
      }

      function upsertCliente(tx, datos, usuario) {
        var st = tx.objectStore('clientes');
        var clave = T().claveCliente(datos.tipoDoc, datos.documento);
        return req(st.index('clave').get(clave)).then(function (prev) {
          var t = ahora();
          var c = Object.assign({}, prev || {}, datos, {
            id: prev ? prev.id : (datos.id || T().nuevoId()),
            clave: clave,
            creado: prev ? prev.creado : t,
            actualizado: t,
            actualizadoPor: usuario || '',
            esquema: T().VERSION_ESQUEMA
          });
          // Un dato opcional vacío no borra el que ya estaba guardado.
          ['correo', 'telefono', 'direccion', 'ciudad'].forEach(function (k) { if (!datos[k] && prev && prev[k]) c[k] = prev[k]; });
          return req(st.put(c)).then(function () { return c; });
        });
      }

      // ── API ──────────────────────────────────────────
      var api = {
        nombre: nombre,
        config: function () { return Object.assign({}, cache.config); },
        guardarConfig: function (cambios) {
          if (cambios.caja !== undefined && !T().codigoCajaValido(cambios.caja)) return Promise.reject(new Error('El código de caja debe tener de 1 a 4 letras o números, en mayúscula.'));
          return enTransaccion(db, ['config'], 'readwrite', function (tx) {
            var st = tx.objectStore('config');
            return Promise.all(Object.keys(cambios).map(function (k) { return req(st.put({ clave: k, valor: cambios[k] })); }));
          }).then(recargar).then(function () { avisar('config', true); return api.config(); });
        },

        // Clientes
        clientes: function () { return cache.clientes.slice(); },
        // Clientes que solo aparecen en ventas y no están guardados en el directorio
        clientesSoloVenta: function () {
          var claves = {};
          cache.clientes.forEach(function (c) { claves[c.clave] = true; });
          return Object.keys(cache.clientesVenta)
            .filter(function (k) { return !claves[k]; })
            .map(function (k) { return Object.assign({}, cache.clientesVenta[k]); })
            .sort(function (a, b) { return (b.ultimaCompra || 0) - (a.ultimaCompra || 0); });
        },
        // Estado en la cola outbox de clientes pendientes de sincronizar: { [clienteId]: { id, entidadId, intentos, ultimoError, creado } }
        estadoClientesCola: function () {
          return enTransaccion(db, ['outbox'], 'readonly', function (tx) {
            return req(tx.objectStore('outbox').index('estado').getAll('pendiente'));
          }).then(function (lista) {
            var mapa = {};
            (lista || []).forEach(function (r) {
              if (r.tipo !== 'cliente.guardar' || !r.entidadId) return;
              var prev = mapa[r.entidadId];
              if (!prev || (r.creado || 0) >= (prev.creado || 0)) {
                mapa[r.entidadId] = { id: r.id, entidadId: r.entidadId, intentos: r.intentos || 0, ultimoError: r.ultimoError || '', creado: r.creado || 0 };
              }
            });
            return mapa;
          });
        },
        // opciones.incluirVentas: suma los clientes que solo aparecen en ventas
        // anteriores (sin autorización para el directorio), marcados soloVenta.
        buscarClientes: function (texto, limite, opciones) {
          var q = T().textoBusqueda(texto);
          var lista = cache.clientes;
          if (opciones && opciones.incluirVentas) {
            var claves = {};
            lista.forEach(function (c) { claves[c.clave] = true; });
            var extra = Object.keys(cache.clientesVenta).filter(function (k) { return !claves[k]; }).map(function (k) { return cache.clientesVenta[k]; })
              .sort(function (a, b) { return (b.ultimaCompra || 0) - (a.ultimaCompra || 0); });
            lista = lista.concat(extra);
          }
          if (!q) return lista.slice(0, limite || 8);
          return lista.filter(function (c) { return T().coincideCliente(c, texto); }).slice(0, limite || 8);
        },
        // Un cliente del directorio o, por id 'venta:...', uno que solo está en ventas.
        clientePorId: function (id) {
          for (var i = 0; i < cache.clientes.length; i++) if (cache.clientes[i].id === id) return cache.clientes[i];
          var k = String(id || '').indexOf('venta:') === 0 ? String(id).slice(6) : '';
          return (k && cache.clientesVenta[k]) || null;
        },
        clientePorDocumento: function (tipo, doc) {
          var clave = T().claveCliente(tipo, doc);
          for (var i = 0; i < cache.clientes.length; i++) if (cache.clientes[i].clave === clave) return cache.clientes[i];
          return null;
        },
        guardarCliente: function (datos, meta) {
          var r = T().validarCliente(datos);
          if (!r.ok) return Promise.reject(Object.assign(new Error('Datos del cliente incompletos'), { errores: r.errores }));
          if (!r.cliente.autorizaDatos) return Promise.reject(new Error('Sin autorización de tratamiento de datos el cliente no se guarda en el directorio.'));
          var guardado;
          return enTransaccion(db, ['clientes', 'outbox'], 'readwrite', function (tx) {
            return upsertCliente(tx, r.cliente, meta && meta.usuario).then(function (c) {
              guardado = c;
              return req(tx.objectStore('outbox').put(registroOutbox('cliente.guardar', c.id, c)));
            });
          }).then(recargar).then(function () { avisar('clientes', true); return guardado; });
        },

        // Productos que no están en el catálogo del proveedor (servicios, usados…)
        productos: function () { return Object.assign({}, cache.productos); },
        guardarProducto: function (p) {
          var sku = T().limpiarEspacios(p.sku).toUpperCase(), nombreP = T().limpiarEspacios(p.nombre), precio = Math.round(Number(p.precio));
          if (!sku || !nombreP || !(precio >= 0)) return Promise.reject(new Error('Código, nombre y precio son obligatorios.'));
          var prod = { sku: sku, nombre: nombreP, precio: precio, iva: p.iva !== false, categoria: T().limpiarEspacios(p.categoria) || 'ADICIONAL', noInventariable: !!p.noInventariable, actualizado: ahora() };
          // Un producto de la lista del proveedor con el precio ajustado a mano: guarda de dónde
          // viene y el precio que traía la lista, para avisar si la lista cambia después.
          // Descripción libre (alcance del servicio). Sin ella el registro queda como antes.
          var desc = T().limpiarDescripcion(p.descripcion);
          if (desc) prod.descripcion = desc;
          if (p.origen === 'lista') { prod.origen = 'lista'; if (Number(p.precioLista) >= 0) prod.precioLista = Math.round(Number(p.precioLista)); }
          return enTransaccion(db, ['productos', 'outbox'], 'readwrite', function (tx) {
            return Promise.all([req(tx.objectStore('productos').put(prod)), req(tx.objectStore('outbox').put(registroOutbox('producto.guardar', sku, prod)))]);
          }).then(recargar).then(function () { avisar('productos', true); return prod; });
        },

        // Inventario
        stock: function () { return Object.assign({}, cache.stock); },
        existencias: function (sku) { return cache.stock[sku] || 0; },
        // { estado: 'contado'|'sin_registro'|'inactivo', n } (domain/tienda.js)
        estadoStock: function (sku) { return T().estadoStock(String(sku), cache.contados, cache.stock); },
        registrarMovimientos: function (lista, meta) {
          var t = ahora();
          var movs = (lista || []).map(function (m) {
            return { id: m.id || T().nuevoId(), sku: String(m.sku), delta: Number(m.delta), motivo: m.motivo, ref: m.ref || '', nota: T().limpiarEspacios(m.nota), fecha: t, usuario: (meta && meta.usuario) || '', caja: cache.config.caja };
          });
          for (var i = 0; i < movs.length; i++) { var e = T().validarMovimiento(movs[i]); if (e) return Promise.reject(new Error(e)); }
          if (!movs.length) return Promise.resolve([]);
          return enTransaccion(db, ['movimientos', 'outbox'], 'readwrite', function (tx) {
            return Promise.all(movs.map(function (m) {
              return Promise.all([req(tx.objectStore('movimientos').put(m)), req(tx.objectStore('outbox').put(registroOutbox('inventario.movimiento', m.id, m)))]);
            }));
          }).then(recargar).then(function () { avisar('inventario', true); return movs; });
        },
        // Ajuste por conteo físico: la diferencia se calcula dentro de la
        // transacción contra el libro, no contra lo que muestra la pantalla.
        ajustarConteo: function (sku, contado, nota, meta) {
          var mov = null, t = ahora();
          return enTransaccion(db, ['movimientos', 'outbox'], 'readwrite', function (tx) {
            return stockEnTx(tx, [sku]).then(function (s) {
              var m = T().movimientoDeAjuste(sku, contado, s[sku], nota);
              if (!m) return null;
              mov = Object.assign(m, { id: T().nuevoId(), fecha: t, usuario: (meta && meta.usuario) || '', caja: cache.config.caja });
              return Promise.all([req(tx.objectStore('movimientos').put(mov)), req(tx.objectStore('outbox').put(registroOutbox('inventario.movimiento', mov.id, mov)))]);
            });
          }).then(recargar).then(function () { if (mov) avisar('inventario', true); return mov; });
        },
        // Los últimos movimientos de todo el inventario (ui/bodega.js: ingresos)
        movimientosRecientes: function (limite) {
          limite = limite || 100;
          return enTransaccion(db, ['movimientos'], 'readonly', function (tx) {
            return new Promise(function (res, rej) {
              var out = [];
              var cur = tx.objectStore('movimientos').index('fecha').openCursor(null, 'prev');
              cur.onsuccess = function () { var c = cur.result; if (!c || out.length >= limite) return res(out); out.push(c.value); c.continue(); };
              cur.onerror = function () { rej(cur.error); };
            });
          });
        },
        kardex: function (sku) {
          return enTransaccion(db, ['movimientos'], 'readonly', function (tx) {
            return req(tx.objectStore('movimientos').index('sku').getAll(sku));
          }).then(function (l) { return l.sort(function (a, b) { return b.fecha - a.fecha; }); });
        },

        // Ventas
        // borrador: { id, tipo, cliente, items, pagos, descuentoPct, orden, notas, mostrarIva, guardarCliente }
        registrarVenta: function (borrador, meta) {
          meta = meta || {};
          if (!borrador || !borrador.id) return Promise.reject(new Error('La venta necesita un id.'));
          var resultado = null, duplicada = false, avisos = [];
          var almacenes = ['ventas', 'movimientos', 'contadores', 'outbox', 'clientes'];
          return enTransaccion(db, almacenes, 'readwrite', function (tx) {
            var stV = tx.objectStore('ventas');
            return req(stV.get(borrador.id)).then(function (existe) {
              if (existe) { duplicada = true; resultado = existe; return; }
              var noInv = {};
              (borrador.items || []).forEach(function (it) { if (it.noInventariable) noInv[it.sku] = true; });
              var skus = (borrador.items || []).map(function (i) { return i.sku; }).filter(function (s, i, a) { return a.indexOf(s) === i; });
              return stockEnTx(tx, skus).then(function (stock) {
                var v = T().validarVenta(borrador, { stock: stock, permitirSinExistencias: !!cache.config.permitirSinExistencias, noInventariables: noInv });
                if (!v.ok) throw Object.assign(new Error(v.errores[0]), { errores: v.errores });
                avisos = v.avisos;
                return siguienteNumero(tx, borrador.tipo, cache.config.caja).then(function (numero) {
                  var t = ahora();
                  var c = v.cliente;
                  var venta = {
                    id: borrador.id,
                    numero: numero,
                    tipo: borrador.tipo,
                    estado: 'confirmada',
                    fecha: t,
                    cliente: { tipoDoc: c.tipoDoc, documento: c.documento, nombre: c.nombre, correo: c.correo, telefono: c.telefono, direccion: c.direccion, ciudad: c.ciudad || '' },
                    clienteClave: T().claveCliente(c.tipoDoc, c.documento),
                    items: v.calculo.lineas.map(function (l) {
                      var linea = { sku: l.sku, nombre: l.nombre, categoria: l.categoria || '', cantidad: l.cantidad, precioLista: l.precioLista, precioUnit: l.precioUnit, ivaPct: l.ivaPct, base: l.base, iva: l.iva, total: l.total, garantia: l.garantia || '', noInventariable: !!l.noInventariable, compra: l.compra && T().compraValida(l.compra) ? { proveedorId: l.compra.proveedorId, costo: l.compra.costo } : undefined };
                      var serial = T().limpiarSerial(l.serial);
                      if (serial) linea.serial = serial;
                      // Specs tomadas de la lista de precios al vender (ui/vender.js): la
                      // remisión ya no depende de que el SKU siga en la lista.
                      var desglose = T().limpiarDesglose(l.desglose);
                      if (desglose && desglose.length) linea.desglose = desglose;
                      var descripcion = T().limpiarDescripcion(l.descripcion);
                      if (descripcion) linea.descripcion = descripcion;
                      return linea;
                    }),
                    descuentoPct: v.calculo.descuentoPct,
                    descuento: v.calculo.descuento,
                    base: v.calculo.base, iva: v.calculo.iva, total: v.calculo.total,
                    pagos: v.pagos.pagos, pagado: v.pagos.pagado, saldo: v.pagos.saldo,
                    orden: borrador.orden || {},
                    notas: T().limpiarEspacios(borrador.notas),
                    mostrarIva: !!borrador.mostrarIva,
                    caja: cache.config.caja, sede: cache.config.sede || '',
                    usuario: meta.usuario || '',
                    avisos: avisos,
                    // El servidor apartó las unidades (api/existencias.js): al subir, el
                    // apartado pasa a vendido (infrastructure/tienda-nube.js)
                    apartado: !!borrador.apartado,
                    esquema: T().VERSION_ESQUEMA
                  };
                  // Id estable (venta + línea): al bajar de la nube el mismo movimiento
                  // no se cuenta dos veces (infrastructure/tienda-nube.js)
                  // Las compras (producto conseguido con un vecino) entran ANTES que la venta, en la
                  // misma transacción: la existencia queda en 0, nunca negativa (domain/tienda.js).
                  var compras = T().movimientosDeCompra(venta).map(function (m, i) {
                    return Object.assign(m, { id: venta.id + '-c' + i, fecha: t, usuario: venta.usuario, caja: venta.caja });
                  });
                  var movs = compras.concat(T().movimientosDeVenta(venta).map(function (m, i) {
                    return Object.assign(m, { id: venta.id + '-v' + i, fecha: t, usuario: venta.usuario, caja: venta.caja });
                  }));
                  var out = tx.objectStore('outbox');
                  var pasos = [req(stV.put(venta)), req(out.put(registroOutbox('venta.crear', venta.id, venta)))];
                  movs.forEach(function (m) { pasos.push(req(tx.objectStore('movimientos').put(m))); });
                  resultado = venta;
                  return Promise.all(pasos).then(function () {
                    if (!borrador.guardarCliente || !c.autorizaDatos) return;
                    return upsertCliente(tx, Object.assign({}, c, { ultimaCompra: t }), venta.usuario).then(function (cli) {
                      return req(out.put(registroOutbox('cliente.guardar', cli.id, cli)));
                    });
                  });
                });
              });
            });
          }).then(function () {
            if (duplicada) return { venta: resultado, duplicada: true, avisos: [] };
            return recargar().then(function () { anotarClientesVenta([resultado]); avisar('ventas', true); return { venta: resultado, duplicada: false, avisos: avisos }; });
          });
        },
        anularVenta: function (id, motivo, meta) {
          var venta = null;
          var m = T().limpiarEspacios(motivo);
          if (m.length < 4) return Promise.reject(new Error('Escribe el motivo de la anulación.'));
          return enTransaccion(db, ['ventas', 'movimientos', 'outbox', 'historial'], 'readwrite', function (tx) {
            var st = tx.objectStore('ventas');
            return req(st.get(id)).then(function (v) {
              if (!v) throw new Error('No existe esa venta.');
              if (v.estado === 'anulada') { venta = v; return; }
              var t = ahora();
              v.estado = 'anulada';
              v.anulacion = { fecha: t, motivo: m, usuario: (meta && meta.usuario) || '' };
              venta = v;
              var movs = T().movimientosDeAnulacion(v).map(function (x, i) { return Object.assign(x, { id: v.id + '-a' + i, fecha: t, usuario: v.anulacion.usuario, caja: cache.config.caja }); });
              var entrada = T().entradaAnulacion(v, v.anulacion, meta);
              entrada.id = T().nuevoId();
              var pasos = [req(st.put(v)), req(tx.objectStore('historial').add(entrada)), req(tx.objectStore('outbox').put(registroOutbox('venta.anular', v.id, { id: v.id, anulacion: v.anulacion }))), req(tx.objectStore('outbox').put(registroOutbox('historial.crear', entrada.id, entrada)))];
              movs.forEach(function (x) { pasos.push(req(tx.objectStore('movimientos').put(x))); });
              return Promise.all(pasos);
            });
          }).then(recargar).then(function () { avisar('ventas', true); return venta; });
        },
        // Corrección de una venta vigente (solo admin; el control real es la regla de
        // Firestore). Ver T.editarVenta: queda el rastro en el historial (almacén historial) y el
        // inventario se ajusta con movimientos nuevos.
        editarVenta: function (id, cambios, meta) {
          meta = meta || {};
          var resultado = null;
          return enTransaccion(db, ['ventas', 'movimientos', 'outbox', 'historial'], 'readwrite', function (tx) {
            var st = tx.objectStore('ventas');
            return req(st.get(id)).then(function (v) {
              if (!v) throw new Error('No existe esa venta.');
              var r = T().editarVenta(v, cambios, { usuario: meta.usuario || '', correo: meta.correo || '', fecha: ahora() });
              if (!r.ok) throw Object.assign(new Error(r.errores[0]), { errores: r.errores });
              resultado = r;
              var out = tx.objectStore('outbox');
              var soloCliente = !!(cambios && cambios.cliente && cambios.items === undefined && cambios.pagos === undefined && cambios.notas === undefined && cambios.descuento === undefined && cambios.descuentoPct === undefined);
              var soloPagos = !!(cambios && cambios.pagos && cambios.cliente === undefined && cambios.items === undefined && cambios.notas === undefined && cambios.descuento === undefined && cambios.descuentoPct === undefined);
              var camposCamb = soloCliente
                ? ['cliente', 'clienteClave', 'nEdiciones']
                : soloPagos
                ? ['pagos', 'pagado', 'saldo', 'nEdiciones']
                : ['cliente', 'clienteClave', 'items', 'base', 'iva', 'total', 'descuento', 'descuentoPct', 'pagos', 'pagado', 'saldo', 'notas', 'nEdiciones'];
              var cambiado = {};
              camposCamb.forEach(function (k) { if (r.venta[k] !== undefined) cambiado[k] = r.venta[k]; });
              // El cambio y su registro en el historial van en la MISMA transacción: si el
              // registro no se puede escribir, la venta no se toca.
              r.entrada.id = T().nuevoId();
              var pasos = [req(st.put(r.venta)), req(tx.objectStore('historial').add(r.entrada)), req(out.put(registroOutbox('venta.editar', id, { id: id, cambios: cambiado, movimientos: r.movimientos, historial: r.entrada })))];
              r.movimientos.forEach(function (m) { pasos.push(req(tx.objectStore('movimientos').put(m))); });
              return Promise.all(pasos);
            });
          }).then(recargar).then(function () { anotarClientesVenta([resultado.venta], true); avisar('ventas', true); if (resultado.movimientos.length) avisar('inventario', true); return resultado; });
        },
        // Cuando se corrigen los datos de un cliente (Clientes → Editar, o una venta
        // nueva con sus datos al día), sus remisiones vigentes se corrigen igual: cada
        // una con su registro en el historial («Corrigió el nombre del cliente…»).
        // Un dato vacío no borra el que ya tenía la remisión.
        actualizarClienteEnVentasDetallado: function (datos, meta) {
          var r = T().validarCliente(Object.assign({}, datos, { autorizaDatos: true }));
          if (!r.ok) return Promise.resolve({ actualizadas: 0, fallidas: 0, errores: [] });
          var nuevo = r.cliente;
          var CAMPOS = ['nombre', 'telefono', 'correo', 'direccion', 'ciudad'];
          return api.ventasDeCliente(nuevo.tipoDoc, nuevo.documento).then(function (lista) {
            var pend = (lista || []).filter(function (v) { return v.estado === 'confirmada'; }).map(function (v) {
              var viejo = v.cliente || {};
              var fusion = Object.assign({}, viejo);
              CAMPOS.forEach(function (k) { if (nuevo[k]) fusion[k] = nuevo[k]; });
              var cambia = CAMPOS.some(function (k) { return String(fusion[k] || '') !== String(viejo[k] || ''); });
              return cambia ? { id: v.id, numero: v.numero || '', cliente: fusion } : null;
            }).filter(Boolean);
            // Una por una: cada corrección es su propia transacción con su historial
            return pend.reduce(function (p, x) {
              return p.then(function (acc) {
                return api.editarVenta(x.id, { cliente: x.cliente, motivo: 'Se actualizaron los datos del cliente' }, meta || {})
                  .then(function () { acc.actualizadas++; return acc; }, function (err) {
                    acc.fallidas++;
                    acc.errores.push((x.numero ? x.numero + ': ' : '') + ((err && err.message) || 'No se pudo corregir la remisión'));
                    return acc;
                  });
              });
            }, Promise.resolve({ actualizadas: 0, fallidas: 0, errores: [] }));
          });
        },
        actualizarClienteEnVentas: function (datos, meta) {
          return api.actualizarClienteEnVentasDetallado(datos, meta).then(function (res) { return res.actualizadas; });
        },
        // Historial de cambios de una venta, del más antiguo al más reciente.
        historialDe: function (ventaId) {
          return enTransaccion(db, ['historial'], 'readonly', function (tx) { return req(tx.objectStore('historial').index('ventaId').getAll(ventaId)); })
            .then(function (l) { return l.sort(function (a, b) { return a.fecha - b.fecha; }); });
        },
        venta: function (id) {
          return enTransaccion(db, ['ventas'], 'readonly', function (tx) { return req(tx.objectStore('ventas').get(id)); });
        },
        ventas: function (opciones) {
          opciones = opciones || {};
          var limite = opciones.limite || 200;
          return enTransaccion(db, ['ventas'], 'readonly', function (tx) {
            return new Promise(function (res, rej) {
              var out = [];
              var KR = root.IDBKeyRange || (typeof IDBKeyRange !== 'undefined' ? IDBKeyRange : null);
              var rango = (opciones.desde || opciones.hasta) && KR ? KR.bound(opciones.desde || 0, opciones.hasta || 8.64e15) : null;
              var cur = tx.objectStore('ventas').index('fecha').openCursor(rango, 'prev');
              cur.onsuccess = function () {
                var c = cur.result;
                if (!c || out.length >= limite) return res(out);
                out.push(c.value); c.continue();
              };
              cur.onerror = function () { rej(cur.error); };
            });
          });
        },
        ventasDeCliente: function (tipo, doc) {
          var clave = T().claveCliente(tipo, doc);
          return enTransaccion(db, ['ventas'], 'readonly', function (tx) { return req(tx.objectStore('ventas').index('clienteClave').getAll(clave)); })
            .then(function (l) { return l.sort(function (a, b) { return b.fecha - a.fecha; }); });
        },

        // ── Equipos de los clientes (domain/equipos.js) ──────────
        // El equipo guarda el estado actual (gana la última escritura); cada
        // cambio deja un evento que solo se agrega. Nada se borra.
        equipos: function () { return cache.equipos.slice(); },
        equiposDeCliente: function (clave) { return cache.equipos.filter(function (e) { return e.clienteClave === clave; }); },
        eventosDeEquipo: function (equipoId) {
          return enTransaccion(db, ['equipos_eventos'], 'readonly', function (tx) {
            return req(tx.objectStore('equipos_eventos').index('equipoId').getAll(equipoId));
          }).then(function (l) { return l.sort(function (a, b) { return a.fecha - b.fecha; }); });
        },
        // Guarda un equipo (nuevo o editado) y, si viene, su evento, en una sola transacción.
        guardarEquipo: function (equipo, evento) {
          if (!equipo || !equipo.id || !equipo.clienteClave) return Promise.reject(new Error('Falta el equipo o su cliente.'));
          var eq = JSON.parse(JSON.stringify(equipo));
          var ev = evento ? JSON.parse(JSON.stringify(evento)) : null;
          return enTransaccion(db, ['equipos', 'equipos_eventos', 'outbox'], 'readwrite', function (tx) {
            var pasos = [req(tx.objectStore('equipos').put(eq)), req(tx.objectStore('outbox').put(registroOutbox('equipo.guardar', eq.id, eq)))];
            if (ev) {
              pasos.push(req(tx.objectStore('equipos_eventos').add(ev)));
              pasos.push(req(tx.objectStore('outbox').put(registroOutbox('equipo.evento', ev.id, ev))));
            }
            return Promise.all(pasos);
          }).then(recargar).then(function () { avisar('equipos', true); return eq; });
        },

        // Cola para el servidor (la usa infrastructure/tienda-sync.js)
        pendientes: function (limite) {
          return enTransaccion(db, ['outbox'], 'readonly', function (tx) {
            return req(tx.objectStore('outbox').index('estado').getAll('pendiente'));
          }).then(function (l) { return l.sort(function (a, b) { return a.creado - b.creado; }).slice(0, limite || 1000); });
        },
        contarPendientes: function () {
          return enTransaccion(db, ['outbox'], 'readonly', function (tx) { return req(tx.objectStore('outbox').index('estado').count('pendiente')); });
        },
        marcarEnviados: function (ids) {
          var t = ahora();
          return enTransaccion(db, ['outbox'], 'readwrite', function (tx) {
            var st = tx.objectStore('outbox');
            return Promise.all((ids || []).map(function (id) {
              return req(st.get(id)).then(function (r) { if (r) { r.estado = 'enviado'; r.enviado = t; return req(st.put(r)); } });
            }));
          }).then(function () { avisar('sync', true); });
        },
        marcarError: function (id, error) {
          return enTransaccion(db, ['outbox'], 'readwrite', function (tx) {
            var st = tx.objectStore('outbox');
            return req(st.get(id)).then(function (r) { if (r) { r.intentos = (r.intentos || 0) + 1; r.ultimoError = String(error && error.message || error || '').slice(0, 300); return req(st.put(r)); } });
          });
        },

        // Copia de seguridad
        exportar: function () {
          return enTransaccion(db, ALMACENES, 'readonly', function (tx) {
            return Promise.all(ALMACENES.map(function (a) { return req(tx.objectStore(a).getAll()); }));
          }).then(function (r) {
            var datos = {};
            ALMACENES.forEach(function (a, i) { datos[a] = r[i]; });
            return { formato: 'projectcode-tienda', esquema: T().VERSION_ESQUEMA, versionDB: VERSION_DB, exportado: new Date(ahora()).toISOString(), datos: datos };
          });
        },
        // Fusiona: agrega lo que falta y actualiza por id; los contadores
        // quedan en el mayor valor para no repetir números. Nunca borra.
        importar: function (copia) {
          if (!copia || copia.formato !== 'projectcode-tienda' || !copia.datos) return Promise.reject(new Error('El archivo no es una copia de seguridad de la tienda.'));
          if (copia.esquema > T().VERSION_ESQUEMA) return Promise.reject(new Error('La copia es de una versión más nueva de la app. Actualiza antes de importar.'));
          var cuenta = {};
          return enTransaccion(db, ALMACENES, 'readwrite', function (tx) {
            var pasos = [];
            ALMACENES.forEach(function (a) {
              var lista = Array.isArray(copia.datos[a]) ? copia.datos[a] : [];
              cuenta[a] = lista.length;
              var st = tx.objectStore(a);
              lista.forEach(function (reg) {
                if (a === 'contadores') {
                  pasos.push(req(st.get(reg.clave)).then(function (p) { if (!p || p.valor < reg.valor) return req(st.put(reg)); }));
                } else if (a === 'clientes') {
                  var claveCli = reg.clave || (reg.tipoDoc && reg.documento ? T().claveCliente(reg.tipoDoc, reg.documento) : '');
                  if (!claveCli) return;
                  var cliNorm = Object.assign({}, reg, { clave: claveCli, autorizaDatos: reg.autorizaDatos !== false });
                  pasos.push(req(st.index('clave').get(claveCli)).then(function (p) {
                    if (p && p.id !== cliNorm.id) {
                      if ((cliNorm.actualizado || 0) > (p.actualizado || 0)) {
                        var fusion = Object.assign({}, p, cliNorm, { id: p.id, clave: claveCli });
                        ['correo', 'telefono', 'direccion', 'ciudad'].forEach(function (k) { if (!cliNorm[k] && p[k]) fusion[k] = p[k]; });
                        return req(st.put(fusion));
                      }
                      return;
                    }
                    if (!p || (cliNorm.actualizado || 0) >= (p.actualizado || 0)) return req(st.put(cliNorm));
                  }));
                } else if (a === 'historial' || a === 'equipos_eventos') {
                  // Solo se agrega: lo que ya existe con ese id no se toca nunca
                  pasos.push(req(st.get(reg.id)).then(function (p) { if (!p) return req(st.add(reg)); }));
                } else if (a === 'equipos') {
                  // Gana la última escritura (por actualizado)
                  pasos.push(req(st.get(reg.id)).then(function (p) { if (!p || (reg.actualizado || 0) >= (p.actualizado || 0)) return req(st.put(reg)); }));
                } else if (a === 'ventas') {
                  // Lo local más nuevo gana: más correcciones, o ya anulada aquí
                  pasos.push(req(st.get(reg.id)).then(function (p) {
                    if (p && ((p.nEdiciones || 0) > (reg.nEdiciones || 0) || (p.estado === 'anulada' && reg.estado !== 'anulada'))) return;
                    return req(st.put(reg));
                  }));
                } else {
                  pasos.push(req(st.put(reg)));
                }
              });
            });
            return Promise.all(pasos);
          }).then(recargar).then(function () { anotarClientesVenta(copia.datos.ventas); avisar('importacion', true); return cuenta; });
        },

        // Almacenamiento del navegador
        estadoAlmacenamiento: function () {
          var nav = root.navigator;
          if (!nav || !nav.storage || !nav.storage.estimate) return Promise.resolve({ persistente: null, usado: null, cuota: null });
          return Promise.all([nav.storage.persisted ? nav.storage.persisted() : Promise.resolve(null), nav.storage.estimate()])
            .then(function (r) { return { persistente: r[0], usado: r[1].usage, cuota: r[1].quota }; });
        },
        // Pide al navegador que no borre estos datos para liberar espacio.
        pedirPersistencia: function () {
          var nav = root.navigator;
          if (!nav || !nav.storage || !nav.storage.persist) return Promise.resolve(false);
          return nav.storage.persist();
        },

        alCambiar: function (fn) { oyentes.push(fn); return function () { oyentes = oyentes.filter(function (f) { return f !== fn; }); }; },
        recargar: recargar,
        cerrar: function () { try { canal && canal.close(); } catch (_) {} db.close(); }
      };

      return recargar().then(function () {
        return enTransaccion(db, ['ventas'], 'readonly', function (tx) { return req(tx.objectStore('ventas').getAll()); });
      }).then(function (vs) { anotarClientesVenta(vs); return api; });
    });
  }

  root.TiendaDB = { abrir: abrir, NOMBRE_DB: NOMBRE_DB, VERSION_DB: VERSION_DB, ALMACENES: ALMACENES };
})(typeof window !== 'undefined' ? window : globalThis);
