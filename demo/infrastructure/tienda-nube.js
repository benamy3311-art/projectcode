// ============================================================
// TIENDA EN LA NUBE — ventas e inventario compartidos entre cajas
// ============================================================
// Cada computador vende sin internet sobre su base local (tienda-db.js) y
// deja cada cambio en la cola «outbox». Este archivo conecta esa cola con
// Firestore, que hace de servidor:
//
//   SUBIR  (adaptador de TiendaSync): venta.crear, venta.anular, venta.editar, historial.crear,
//          inventario.movimiento, cliente.guardar, producto.guardar, equipo.guardar, equipo.evento →
//          tienda_ventas, tienda_movimientos, tienda_clientes, tienda_productos,
//          tienda_equipos, tienda_equipos_eventos (estas dos, salvo INSTANCIA.equiposCliente === false).
//          Idempotente: si el documento ya existe, se da por aceptado (la cola
//          puede reenviar sin duplicar). Una venta sube con sus movimientos en
//          un solo lote.
//   BAJAR  oye las ventas y los movimientos de las demás cajas y los fusiona
//          en la base local con importar(): existencias, Vender, paneles y
//          bodega ven toda la tienda. Los movimientos de una venta tienen id
//          estable (venta + línea), así que lo propio nunca se cuenta dos veces.
//   CAJAS  cada computador reclama su código (C1, C2…) en cajas/{código}: dos
//          computadores no pueden emitir el mismo número de venta.
//
// Datos de clientes (nombre, documento, correo, teléfono, dirección) se
// cifran con PiiCrypto antes de salir si la empresa activó el cifrado; sin
// la llave en este equipo, lo cifrado no se baja (las cifras sí).
//
//   APARTAR antes de guardar una venta con internet, el servidor aparta las
//          unidades en una transacción (api/existencias.js): si otra caja
//          vendió la última, la venta no se guarda y se dice qué falta.
//          Al subir la venta, su apartado pasa a "vendido" en el mismo lote.
//
// Límite que se dice claro: dos cajas SIN internet pueden vender la última
// unidad al mismo tiempo; al sincronizar, el inventario queda en negativo y
// Bodega lo muestra como agotado. La venta no se pierde.
//
// Globales que expone (window.*):
//   TiendaNube.iniciar()   — tras el login (evento sl:rol); idempotente
//   TiendaNube.necesitar() — abre las escuchas de BAJAR (lo llaman Vender,
//                            Inventario, Bodega, Cierre y el panel al abrirse)
//   TiendaNube.estado()    — { caja, subiendo, bajados, ultimoError }
//   TiendaNube.apartar(borrador) → { ok, apartado?, faltan?, sinNube? }
//   TiendaNube.liberar(borrador) — la venta apartada no se pudo guardar
//   TiendaNube._adaptador  — para pruebas
//
// Depende de: tienda-db.js (TiendaDB), tienda-sync.js (TiendaSync),
//             ui/tienda-app.js (TiendaApp.listo), domain/tienda.js (Tienda),
//             firebase-auth.js (_slDb, _slAuth), pii-crypto.js (opcional)
// ============================================================
(function (root) {
  'use strict';

  var LS_DISPOSITIVO = 'pc_dispositivo';
  var LS_CURSOR = 'pc_nube_cursor';
  var SOLAPE = 86400000; // se vuelve a mirar un día hacia atrás: lo repetido se ignora
  var PII_VENTA = ['cliente.nombre', 'cliente.documento', 'cliente.correo', 'cliente.telefono', 'cliente.direccion', 'clienteClave'].map(function (p) { return { path: p }; });
  // Las frases del historial nombran al cliente y las notas: van cifradas igual que la venta
  var PII_HISTORIAL = ['cambios', 'motivo'].map(function (p) { return { path: p }; });
  var PII_CLIENTE = ['nombre', 'documento', 'correo', 'telefono', 'direccion', 'clave'].map(function (p) { return { path: p }; });
  // Equipos del cliente (salvo instancias con equiposCliente: false): identifican al cliente o son texto libre.
  // Tipo, marca, modelo, specs y fechas van en claro: hacen falta para armar los pendientes.
  var PII_EQUIPO = ['clienteClave', 'serial', 'notas'].map(function (p) { return { path: p }; });
  var PII_EQUIPO_EVENTO = ['cambios', 'nota'].map(function (p) { return { path: p }; });
  function conEquipos() { return !!(root.INSTANCIA && root.INSTANCIA.equiposCliente); }

  var _iniciado = false, _db = null;
  var _estado = { caja: '', subiendo: false, bajados: 0, ultimoError: '', clientesEstado: 'inactivo', clientesError: '', clientesBloqueados: 0 };
  var _oyentes = [];
  function avisarEstado() { var snap = Object.assign({}, _estado); _oyentes.forEach(function (fn) { try { fn(snap); } catch (_) {} }); }

  function fs() { return root._slDb; }
  function correo() { var u = root._slAuth && root._slAuth.currentUser; return u ? String(u.email || '').toLowerCase() : ''; }
  function ahoraServidor() { return root.firebase.firestore.FieldValue.serverTimestamp(); }
  function T() { return root.Tienda; }
  function P() { return root.PiiCrypto; }
  function limpio(o) { return JSON.parse(JSON.stringify(o)); } // sin undefined (Firestore no los acepta)
  function meta(o) { o.subidoPor = correo(); o.subidoAt = ahoraServidor(); return o; }
  function sinMeta(o) { var x = Object.assign({}, o); delete x.subidoPor; delete x.subidoAt; delete x.anuladoPor; delete x.anuladoAt; delete x.editadoPor; delete x.editadoAt; delete x.historialId; return x; }
  function proteger(col, id, obj, spec) { return P() ? P().protect(col, id, obj, spec) : Promise.resolve(obj); }
  function revelar(col, id, obj, spec) { return P() ? P().reveal(col, id, obj, spec).catch(function () { return Object.assign({}, obj, { _piiLocked: true }); }) : Promise.resolve(obj); }

  function dispositivo() {
    try {
      var d = localStorage.getItem(LS_DISPOSITIVO);
      if (!d) { d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); localStorage.setItem(LS_DISPOSITIVO, d); }
      return d;
    } catch (e) { return 'sin-almacenamiento'; }
  }

  // Movimientos de una venta o de su anulación, con los mismos ids que la base local
  function movsVenta(v) {
    return T().movimientosDeVenta(v).map(function (m, i) { return Object.assign(m, { id: v.id + '-v' + i, fecha: v.fecha, usuario: v.usuario || '', caja: v.caja || '' }); });
  }
  // Compras de la venta (entradas con costo y proveedor): suben en el mismo lote que la venta
  function movsCompra(v) {
    return T().movimientosDeCompra(v).map(function (m, i) { return Object.assign(m, { id: v.id + '-c' + i, fecha: v.fecha, usuario: v.usuario || '', caja: v.caja || '' }); });
  }
  function movsAnulacion(v, anulacion) {
    return T().movimientosDeAnulacion(v).map(function (m, i) { return Object.assign(m, { id: v.id + '-a' + i, fecha: anulacion.fecha, usuario: anulacion.usuario || '', caja: v.caja || '' }); });
  }

  // ── Subir: adaptador de TiendaSync ───────────────────────
  function subirUno(r) {
    var db = fs();
    var p = r.payload || {};
    if (r.tipo === 'venta.crear') {
      var ref = db.collection('tienda_ventas').doc(String(p.id));
      return ref.get().then(function (s) {
        if (s.exists) return;
        return Promise.all([proteger('tienda_ventas', p.id, limpio(p), PII_VENTA), apartadosDe(p)]).then(function (r2) {
          function subir(conApartados) {
            var lote = db.batch();
            lote.set(ref, meta(Object.assign({}, r2[0])));
            movsCompra(p).concat(movsVenta(p)).forEach(function (m) { lote.set(db.collection('tienda_movimientos').doc(m.id), meta(limpio(m))); });
            // Los movimientos entran y el apartado deja de restar en el mismo lote
            if (conApartados) r2[1].forEach(function (aRef) { lote.update(aRef, { estado: 'vendido', vendidoPor: correo(), vendidoAt: ahoraServidor() }); });
            return lote.commit();
          }
          // Si las reglas nuevas aún no están publicadas, la venta sube igual:
          // el apartado caduca solo a los 30 minutos.
          return subir(true).catch(function (e) {
            if (r2[1].length && e && e.code === 'permission-denied') return subir(false);
            throw e;
          });
        });
      });
    }
    if (r.tipo === 'venta.anular') {
      var refA = db.collection('tienda_ventas').doc(String(p.id));
      return refA.get().then(function (s) {
        if (!s.exists) throw new Error('La venta todavía no está en la nube');
        var v = s.data();
        if (v.estado === 'anulada') return;
        var lote = db.batch();
        lote.update(refA, { estado: 'anulada', anulacion: limpio(p.anulacion), anuladoPor: correo(), anuladoAt: ahoraServidor() });
        movsAnulacion(v, p.anulacion).forEach(function (m) { lote.set(db.collection('tienda_movimientos').doc(m.id), meta(limpio(m))); });
        return lote.commit();
      });
    }
    if (r.tipo === 'venta.editar') {
      // Corrección del admin: el cliente se cifra igual que al crear; los
      // movimientos de inventario suben en el mismo lote. Idempotente: si la
      // nube ya tiene esa corrección (o una posterior), no se repite.
      var refE = db.collection('tienda_ventas').doc(String(p.id));
      return refE.get().then(function (s) {
        if (!s.exists) throw new Error('La venta todavía no está en la nube');
        var v = s.data();
        if (v.estado !== 'confirmada') return;
        if ((Number(v.nEdiciones) || 0) >= Number((p.cambios || {}).nEdiciones || 0)) return;
        return Promise.all([proteger('tienda_ventas', p.id, limpio(p.cambios), PII_VENTA), proteger('tienda_historial', p.historial.id, limpio(p.historial), PII_HISTORIAL)]).then(function (cc) {
          var c = cc[0], h = cc[1];
          var lote = db.batch();
          // La corrección y su registro en el historial suben juntos: la regla de
          // Firestore no deja corregir la venta sin ese registro (historialId).
          lote.set(db.collection('tienda_historial').doc(String(p.historial.id)), meta(h));
          lote.update(refE, Object.assign({}, c, { historialId: p.historial.id, editadoPor: correo(), editadoAt: ahoraServidor() }));
          (p.movimientos || []).forEach(function (m) { lote.set(db.collection('tienda_movimientos').doc(m.id), meta(limpio(m))); });
          return lote.commit();
        });
      });
    }
    if (r.tipo === 'historial.crear') {
      // Solo se crea: si ya está en la nube, se da por subido (nunca se reescribe)
      var refH = db.collection('tienda_historial').doc(String(p.id));
      return refH.get().then(function (s) { if (!s.exists) return proteger('tienda_historial', p.id, limpio(p), PII_HISTORIAL).then(function (h) { return refH.set(meta(h)); }); });
    }
    if (r.tipo === 'inventario.movimiento') {
      var refM = db.collection('tienda_movimientos').doc(String(p.id));
      return refM.get().then(function (s) { if (!s.exists) return refM.set(meta(limpio(p))); });
    }
    if (r.tipo === 'cliente.guardar') {
      return proteger('tienda_clientes', p.id, limpio(p), PII_CLIENTE).then(function (c) { return db.collection('tienda_clientes').doc(String(p.id)).set(meta(c)); });
    }
    if (r.tipo === 'equipo.guardar') {
      if (!conEquipos()) return Promise.resolve(); // instancia sin la función: se da por subido
      return proteger('tienda_equipos', p.id, limpio(p), PII_EQUIPO).then(function (q) { return db.collection('tienda_equipos').doc(String(p.id)).set(meta(q)); });
    }
    if (r.tipo === 'equipo.evento') {
      if (!conEquipos()) return Promise.resolve();
      // Solo se crea: si ya está en la nube, se da por subido (nunca se reescribe)
      var refQ = db.collection('tienda_equipos_eventos').doc(String(p.id));
      return refQ.get().then(function (s) { if (!s.exists) return proteger('tienda_equipos_eventos', p.id, limpio(p), PII_EQUIPO_EVENTO).then(function (q) { return refQ.set(meta(q)); }); });
    }
    if (r.tipo === 'producto.guardar') {
      return db.collection('tienda_productos').doc(String(r.entidadId || p.sku)).set(meta(limpio(p)));
    }
    return Promise.resolve(); // tipo desconocido: se acepta para no trancar la cola
  }

  // Apartados pendientes de una venta (los que el servidor dejó al venderla)
  function apartadosDe(v) {
    var E = root.ExistenciasNube;
    if (!v.apartado || !E) return Promise.resolve([]);
    var refs = E.lineas(v.items).map(function (l, i) { return fs().collection('tienda_apartados').doc(E.idApartado(v.id, i)); });
    return Promise.all(refs.map(function (r) { return r.get().then(function (s) { return s.exists && s.data().estado === 'pendiente' ? r : null; }, function () { return null; }); }))
      .then(function (l) { return l.filter(Boolean); });
  }

  // ── Apartar: la última unidad entre cajas (api/existencias.js) ──
  var ESPERA_APARTAR = 7000;
  function llamar(cuerpo) {
    var u = root._slAuth && root._slAuth.currentUser;
    if (!u) return Promise.reject(new Error('sin sesión'));
    return u.getIdToken().then(function (tk) {
      var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var t = ctl ? setTimeout(function () { ctl.abort(); }, ESPERA_APARTAR) : null;
      return fetch('/api/existencias', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk }, body: JSON.stringify(cuerpo), signal: ctl ? ctl.signal : undefined })
        .then(function (r) { clearTimeout(t); return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, j: j }; }); }, function (e) { clearTimeout(t); throw e; });
    });
  }
  // Nunca bloquea la venta por un problema de red o del servidor: en ese
  // caso responde { ok: true, sinNube: true } y la caja vende como sin internet.
  function apartar(borrador) {
    var E = root.ExistenciasNube;
    var sinNube = function (motivo) { return { ok: true, sinNube: true, motivo: motivo }; };
    if (!_iniciado || !_db || !E || !fs()) return Promise.resolve(sinNube('nube apagada'));
    if (root.navigator && root.navigator.onLine === false) return Promise.resolve(sinNube('sin internet'));
    var items = E.lineas(borrador.items);
    if (!items.length) return Promise.resolve({ ok: true });
    // Lo que esta caja tiene en cola (una entrada recién hecha) también cuenta
    var cola = _db.pendientes ? _db.pendientes(500).catch(function () { return []; }) : Promise.resolve([]);
    return cola.then(function (regs) {
      return llamar({ accion: 'apartar', ventaId: borrador.id, items: items, permitir: !!_db.config().permitirSinExistencias, ajusteLocal: E.ajusteDeCola(regs, function (p) { return T().movimientosDeCompra(p).concat(T().movimientosDeVenta(p)); }) });
    }).then(function (r) {
      if (r.status === 200 && r.j && r.j.ok) return { ok: true, apartado: true, avisos: r.j.avisos || [] };
      if (r.status === 409 && r.j && r.j.faltan) return { ok: false, faltan: r.j.faltan, mensaje: E.mensajeFaltan(r.j.faltan) };
      return sinNube('servidor ' + r.status);
    }, function (e) { return sinNube(e && (e.name === 'AbortError' ? 'tardó demasiado' : e.message)); });
  }
  function liberar(borrador) {
    var E = root.ExistenciasNube;
    if (!E || !borrador) return Promise.resolve();
    return llamar({ accion: 'liberar', ventaId: borrador.id, items: E.lineas(borrador.items) }).catch(function () {});
  }

  var adaptador = {
    enviar: function (lote) {
      var aceptados = [], rechazados = [];
      _estado.subiendo = true;
      // En orden: una anulación nunca sube antes que su venta
      return lote.reduce(function (cadena, r) {
        return cadena.then(function () {
          return subirUno(r).then(function () { aceptados.push(r.id); }, function (e) { rechazados.push({ id: r.id, error: String((e && (e.code || e.message)) || e) }); });
        });
      }, Promise.resolve()).then(function () {
        _estado.subiendo = false;
        _estado.ultimoError = rechazados.length ? rechazados[0].error : '';
        return { aceptados: aceptados, rechazados: rechazados };
      });
    }
  };

  // ── Cajas: cada computador con su código ─────────────────
  function asegurarCaja() {
    var db = fs(), yo = dispositivo();
    var actual = _db.config().caja || 'C1';
    function reclamar(codigo, intento) {
      if (intento > 40) return Promise.resolve(actual);
      var ref = db.collection('cajas').doc(codigo);
      return ref.get().then(function (s) {
        if (s.exists && s.data().dispositivo !== yo) {
          var m = /^([A-Z]*)(\d+)$/.exec(codigo);
          var siguiente = m ? m[1] + (Number(m[2]) + 1) : 'C' + (intento + 2);
          return reclamar(siguiente, intento + 1);
        }
        return ref.set({ dispositivo: yo, usuario: correo(), at: ahoraServidor() }).then(function () { return codigo; });
      });
    }
    return reclamar(actual, 0).then(function (codigo) {
      _estado.caja = codigo;
      if (codigo !== actual) {
        if (root.showToast) root.showToast('Este computador vende como caja ' + codigo + ' (la ' + actual + ' es de otro equipo)', 'info', null, 5000);
        return _db.guardarConfig({ caja: codigo });
      }
    });
  }

  // ── Bajar: lo de las otras cajas ─────────────────────────
  var _pendiente = { ventas: [], movimientos: [], historial: [], clientes: [], equipos: [], equipos_eventos: [] }, _importarT = null, _cursor = 0;
  var _unsubClientes = null, _clientesSnapRecibido = false, _clientesBloqueadosIds = {};
  // Un lote que no se pudo guardar vuelve a la cola y se reintenta (hasta
  // REINTENTOS_LOTE veces): el cursor en memoria ya avanzó y, si se descarta,
  // el próximo lote que sí entre guarda un cursor que lo deja atrás.
  var REINTENTOS_LOTE = 3, _fallosLote = 0;
  function importarLuego(espera) {
    clearTimeout(_importarT);
    _importarT = setTimeout(function () {
      var datos = { ventas: _pendiente.ventas, movimientos: _pendiente.movimientos, historial: _pendiente.historial, clientes: _pendiente.clientes, equipos: _pendiente.equipos, equipos_eventos: _pendiente.equipos_eventos };
      var habiaClientes = datos.clientes.length > 0;
      _pendiente = { ventas: [], movimientos: [], historial: [], clientes: [], equipos: [], equipos_eventos: [] };
      if (!datos.ventas.length && !datos.movimientos.length && !datos.historial.length && !datos.clientes.length && !datos.equipos.length && !datos.equipos_eventos.length) return;
      _db.importar({ formato: 'projectcode-tienda', esquema: T().VERSION_ESQUEMA, datos: datos }).then(function () {
        _fallosLote = 0;
        _estado.bajados += datos.ventas.length + datos.movimientos.length + datos.historial.length + datos.clientes.length + datos.equipos.length + datos.equipos_eventos.length;
        try { localStorage.setItem(LS_CURSOR, String(_cursor)); } catch (e) {}
        if (habiaClientes && _clientesSnapRecibido && _estado.clientesEstado !== 'error') {
          _estado.clientesEstado = 'listo';
          _estado.clientesError = '';
        }
        avisarEstado();
      }, function (e) {
        _estado.ultimoError = e.message;
        if (++_fallosLote <= REINTENTOS_LOTE) {
          Object.keys(datos).forEach(function (k) { _pendiente[k] = datos[k].concat(_pendiente[k]); });
          console.warn('[nube] importar (se reintenta)', e);
          importarLuego(1000 * _fallosLote);
          return;
        }
        _fallosLote = 0;
        if (habiaClientes) {
          _estado.clientesEstado = 'error';
          _estado.clientesError = e.message || 'No se pudieron guardar los clientes descargados';
        }
        avisarEstado();
        console.warn('[nube] importar', e);
      });
    }, espera || 400);
  }
  function verCursor(f) { if (f > _cursor) _cursor = f; }

  function escucharClientes() {
    var db = fs();
    if (!db || !_db) return;
    if (_unsubClientes) { try { _unsubClientes(); } catch (_) {} _unsubClientes = null; }
    _clientesSnapRecibido = false;
    _clientesBloqueadosIds = {};
    _estado.clientesBloqueados = 0;
    _estado.clientesEstado = 'cargando';
    _estado.clientesError = '';
    avisarEstado();
    _unsubClientes = db.collection('tienda_clientes').onSnapshot(function (snap) {
      var pasosC = [];
      snap.docChanges().forEach(function (c) {
        if (c.type === 'removed') { delete _clientesBloqueadosIds[c.doc.id]; return; }
        var cli = sinMeta(c.doc.data());
        if (!cli.id) cli.id = c.doc.id;
        pasosC.push(revelar('tienda_clientes', cli.id, cli, PII_CLIENTE).then(function (r) {
          if (r._piiLocked) { _clientesBloqueadosIds[cli.id] = true; return; }
          delete _clientesBloqueadosIds[cli.id];
          var clave = r.clave || (r.tipoDoc && r.documento ? T().claveCliente(r.tipoDoc, r.documento) : '');
          if (!clave || !r.nombre || !r.documento) return;
          r.clave = clave;
          r.autorizaDatos = r.autorizaDatos !== false;
          _pendiente.clientes.push(r);
        }));
      });
      Promise.all(pasosC).then(function () {
        _clientesSnapRecibido = true;
        _estado.clientesBloqueados = Object.keys(_clientesBloqueadosIds).length;
        _estado.clientesError = '';
        if (_pendiente.clientes.length) {
          importarLuego();
        } else {
          _estado.clientesEstado = 'listo';
          avisarEstado();
        }
      });
    }, function (e) {
      _estado.clientesEstado = 'error';
      _estado.clientesError = (e && (e.code || e.message)) || 'No se pudo cargar el directorio de clientes';
      _estado.ultimoError = _estado.clientesError;
      avisarEstado();
      console.warn('[nube] clientes', _estado.clientesError);
    });
  }

  // Equipos de los clientes y sus eventos: salvo INSTANCIA.equiposCliente === false. Sin la
  // regla publicada, la lectura falla y solo faltan los equipos de otras cajas.
  var _unsubEquipos = null, _unsubEventosEq = null;
  function escucharEquipos() {
    var db = fs();
    if (!db || !_db || !conEquipos()) return;
    if (_unsubEquipos) { try { _unsubEquipos(); } catch (_) {} _unsubEquipos = null; }
    if (_unsubEventosEq) { try { _unsubEventosEq(); } catch (_) {} _unsubEventosEq = null; }
    _unsubEquipos = db.collection('tienda_equipos').onSnapshot(function (snap) {
      var pasos = [];
      snap.docChanges().forEach(function (c) {
        if (c.type === 'removed') return;
        var q = sinMeta(c.doc.data());
        if (!q.id) q.id = c.doc.id;
        pasos.push(revelar('tienda_equipos', q.id, q, PII_EQUIPO).then(function (r) {
          if (r._piiLocked || !r.clienteClave) return; // sin llave: no se re-guarda (pisaría el dato real)
          _pendiente.equipos.push(r);
        }));
      });
      Promise.all(pasos).then(function () { if (_pendiente.equipos.length) importarLuego(); });
    }, function (e) { console.warn('[nube] equipos', e && (e.code || e.message)); });
    _unsubEventosEq = db.collection('tienda_equipos_eventos').onSnapshot(function (snap) {
      var pasos = [];
      snap.docChanges().forEach(function (c) {
        if (c.type === 'removed') return;
        var q = sinMeta(c.doc.data());
        if (!q.id) q.id = c.doc.id;
        pasos.push(revelar('tienda_equipos_eventos', q.id, q, PII_EQUIPO_EVENTO).then(function (r) { if (!r._piiLocked) _pendiente.equipos_eventos.push(r); }));
      });
      Promise.all(pasos).then(function () { if (_pendiente.equipos_eventos.length) importarLuego(); });
    }, function (e) { console.warn('[nube] equipos_eventos', e && (e.code || e.message)); });
  }

  // Las escuchas no se abren al entrar:
  // solo cuando se abre una pantalla que muestra ventas, clientes o existencias
  // de toda la tienda. Subir lo propio y reclamar la caja siguen siendo inmediatos.
  var VISTAS_TIENDA = ['ven', 'inv', 'bodega', 'cierre', 'jefe'];
  var ESPERA_BAJAR = 45000;
  var _quiereBajar = false, _listoBajar = false, _bajando = false;
  function necesitar() {
    _quiereBajar = true;
    if (fs() && _estado.clientesEstado === 'inactivo') {
      _estado.clientesEstado = 'cargando';
      _estado.clientesError = '';
      avisarEstado();
    }
    if (_listoBajar && !_bajando) { _bajando = true; bajar(); }
  }
  function reintentarClientes() {
    _quiereBajar = true;
    if (!_listoBajar) return;
    if (!_bajando) { _bajando = true; bajar(); }
    else escucharClientes();
  }

  function bajar() {
    var db = fs();
    var guardado = 0;
    try { guardado = Number(localStorage.getItem(LS_CURSOR)) || 0; } catch (e) {}
    var desde = guardado ? guardado - SOLAPE : 0;
    _cursor = guardado;
    escucharClientes();
    escucharEquipos();
    db.collection('tienda_movimientos').where('fecha', '>=', desde).orderBy('fecha').limit(5000).onSnapshot(function (snap) {
      snap.docChanges().forEach(function (c) {
        if (c.type === 'removed') return;
        var m = sinMeta(c.doc.data());
        if (!m.id || !m.sku) return;
        verCursor(Number(m.fecha) || 0);
        _pendiente.movimientos.push(m);
      });
      importarLuego();
    }, function (e) { _estado.ultimoError = e.code || e.message; });
    // Historial de cambios de las ventas: solo se baja, nunca se reescribe
    db.collection('tienda_historial').where('fecha', '>=', desde).orderBy('fecha').limit(5000).onSnapshot(function (snap) {
      var pasosH = [];
      snap.docChanges().forEach(function (c) {
        if (c.type === 'removed') return;
        var h = sinMeta(c.doc.data());
        if (!h.id || !h.ventaId) return;
        // Sin la llave de cifrado en este equipo no se puede leer el detalle: no se baja
        // (así, al tener la llave, se baja completo; lo guardado nunca se reescribe)
        pasosH.push(revelar('tienda_historial', h.id, h, PII_HISTORIAL).then(function (r) { if (!r._piiLocked) _pendiente.historial.push(r); }));
      });
      Promise.all(pasosH).then(importarLuego);
    }, function (e) { console.warn('[nube] historial', e && (e.code || e.message)); }); // no es un fallo de la venta: sin las reglas nuevas solo falta el historial de otras cajas
    db.collection('tienda_ventas').where('fecha', '>=', desde).orderBy('fecha').limit(5000).onSnapshot(function (snap) {
      var caja = _db.config().caja;
      var pasos = [];
      snap.docChanges().forEach(function (c) {
        if (c.type === 'removed') return;
        var v = sinMeta(c.doc.data());
        // lo de esta caja ya está y completo, salvo que otra caja la haya corregido
        if (!v.id || (v.caja === caja && !v.nEdiciones)) return;
        verCursor(Number(v.fecha) || 0);
        pasos.push(revelar('tienda_ventas', v.id, v, PII_VENTA).then(function (r) {
          if (r._piiLocked) { r.cliente = { tipoDoc: (r.cliente || {}).tipoDoc || '', documento: '', nombre: 'Cliente (datos cifrados)', correo: '', telefono: '', direccion: '' }; r.clienteClave = ''; delete r._piiLocked; }
          _pendiente.ventas.push(r);
        }));
      });
      Promise.all(pasos).then(importarLuego);
    }, function (e) { _estado.ultimoError = e.code || e.message; });
  }

  function iniciar() {
    if (_iniciado || !fs() || !correo() || !root.TiendaApp || !root.TiendaSync) return;
    _iniciado = true;
    root.TiendaApp.listo.then(function (db) {
      _db = db;
      return asegurarCaja().catch(function (e) { console.warn('[nube] caja', e && (e.code || e.message)); });
    }).then(function () {
      root.TiendaSync.configurarAdaptador(adaptador);
      _listoBajar = true;
      if (_quiereBajar) necesitar();
      // Las existencias que se ven al cotizar también dependen de lo que
      // vendieron las otras cajas: si nadie abrió una vista de la tienda, se
      // baja igual cuando el navegador quede libre, lejos del arranque.
      else setTimeout(function () {
        if (root.requestIdleCallback) root.requestIdleCallback(necesitar, { timeout: 10000 }); else necesitar();
      }, ESPERA_BAJAR);
    }).catch(function (e) {
      _iniciado = false;
      _estado.ultimoError = (e && e.message) || 'No se pudo conectar con la nube';
      if (_estado.clientesEstado === 'cargando') {
        _estado.clientesEstado = 'error';
        _estado.clientesError = _estado.ultimoError;
        avisarEstado();
      }
      console.warn('[nube]', e);
    });
  }

  if (root.document) root.document.addEventListener('sl:rol', iniciar);
  if (typeof root.switchTab === 'function') {
    var original = root.switchTab;
    var envuelta = function (t) {
      if (VISTAS_TIENDA.indexOf(t) >= 0) necesitar();
      return original.apply(this, arguments);
    };
    envuelta._riel = original._riel;
    envuelta._cotCat = original._cotCat;
    root.switchTab = envuelta;
  }

  root.TiendaNube = {
    iniciar: iniciar,
    necesitar: necesitar,
    reintentarClientes: reintentarClientes,
    alCambiar: function (fn) { _oyentes.push(fn); return function () { _oyentes = _oyentes.filter(function (f) { return f !== fn; }); }; },
    estado: function () { return Object.assign({}, _estado); },
    apartar: apartar,
    liberar: liberar,
    _adaptador: adaptador,
    _movsVenta: movsVenta
  };
})(typeof window !== 'undefined' ? window : globalThis);
