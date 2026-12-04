// ============================================================
// SEMILLA DE LA DEMO — datos ficticios para que todo el recorrido se vea vivo
// ============================================================
// Lo carga SOLO la copia de demostración (tools/exportar-demo.mjs), justo
// después de demo-sesion.js. Nunca se publica con la app. Todo es inventado:
// Cliente Demo, 300 000 0000, productos del catálogo de ejemplo.
//
// Qué siembra:
//   - IndexedDB de la tienda (por la API de infrastructure/tienda-db.js, que
//     es por donde pasa todo cambio): existencias con unos pocos agotados,
//     ventas de las últimas dos semanas (con anuladas), clientes, equipos con un
//     mantenimiento vencido y otro próximo, y una venta vieja con su remisión.
//     Se hace UNA vez por día y navegador: antes de que la app abra su base
//     (envuelve TiendaDB.abrir), así que arranca con todo ya cargado.
//   - Firestore en memoria (el de demo-sesion.js): cotizaciones del equipo,
//     chats de WhatsApp con mensajes, notas y respuestas rápidas, métricas de
//     atención, comprobantes por revisar, búsquedas sin resultado y el equipo.
//   - catalog_diff.json (lo que publica el proveedor): sale de comparar el
//     catálogo con tools/demo/lista-proveedor-ejemplo.tsv, la misma lista que se
//     sube en "Subir lista": Nuevo, Subió, Bajó y Agotados.
//
// Apagado: ?vacio en la URL (la demo arranca sin datos) y el modo juego.
// Todo se pierde al recargar (Firestore) o al cambiar de día (tienda).
//
// Globales que expone (window.*): ninguno (usa window.PC_DEMO.espera)
// Depende de: demo-sesion.js (PC_DEMO), domain/tienda.js, domain/equipos.js,
//   infrastructure/tienda-db.js (se envuelve TiendaDB.abrir al definirse)
// ============================================================
(function () {
  'use strict';
  if (window.PC_JUEGO || !window.PC_DEMO || /[?&]vacio\b/.test(location.search)) return;

  var D = window.PC_DEMO, TS = D.TS, mem = D.mem;
  var VERSION = 'semilla-2';
  var MIN = 60000, H = 3600000, DIA = 86400000;
  var AHORA = Date.now();
  var YO = D.usuario.email;
  var ASESORA = 'asesor@tutienda.co', BETO = 'beto@tienda.co', CAMILA = 'camila@tienda.co';

  // ── Tiempo: n días atrás a las hh:mm (hoy nunca en el futuro) ──
  function cuando(n, hh, mm) {
    var d = new Date(AHORA); d.setHours(hh, mm, 0, 0);
    var t = d.getTime() - n * DIA;
    return n === 0 ? Math.min(t, AHORA - 2 * MIN) : t;
  }
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function claveDia(t) { var d = new Date(t); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  function claveDiaCO(t) { return new Date(t - 5 * H).toISOString().slice(0, 10); }

  // ── Catálogo de la demo (para nombres y precios) ───────────
  var CATS = { 'PORTÁTILES': 'PORTÁTIL', 'PROCESADORES': 'PROCESADOR', 'BOARDS': 'BOARD', 'MEMORIA': 'MEMORIA', 'ALMACENAMIENTO': 'ALMACENAMIENTO', 'VIDEO': 'GRÁFICA', 'MONITORES': 'MONITOR' };
  var P = {};
  function categoria(nombre, cat) {
    if (CATS[cat]) return CATS[cat];
    if (/FUENTE/.test(nombre)) return 'FUENTE';
    if (/CAJA/.test(nombre)) return 'CAJA';
    if (/DISIPADOR|REFRIGERACI/.test(nombre)) return 'DISIPADOR';
    if (/TECLADO/.test(nombre)) return 'TECLADO';
    if (/MOUSE/.test(nombre)) return 'MOUSE';
    if (/DIADEMA/.test(nombre)) return 'AUDÍFONOS';
    return 'PERIFÉRICOS';
  }
  var catalogoP = fetch('data/store/catalog_store.json').then(function (r) { return r.json(); }).then(function (c) {
    c.categories.forEach(function (k) {
      k.products.forEach(function (p) { P[p.sku] = { sku: p.sku, nombre: p.name, cat: categoria(p.name, k.name), precio: p.price }; });
    });
    return P;
  });
  function conIva(sku) { return P[sku].cat !== 'PORTÁTIL'; }
  function garantia(sku) { return P[sku].cat === 'MONITOR' ? '36 meses' : '12 meses'; }

  // Specs de los portátiles (para el desglose de la remisión y la ficha del equipo)
  var DESGLOSE = {
    '7801': [['Procesador', 'Core i3'], ['Memoria RAM', '8 GB'], ['Almacenamiento', '256 GB SSD']],
    '7804': [['Procesador', 'Ryzen 5'], ['Memoria RAM', '16 GB'], ['Almacenamiento', '512 GB SSD']],
    '7810': [['Procesador', 'Core i5'], ['Memoria RAM', '16 GB'], ['Almacenamiento', '512 GB SSD']],
    '7822': [['Procesador', 'Core i7'], ['Memoria RAM', '16 GB'], ['Almacenamiento', '1 TB SSD'], ['Gráfica', 'RTX 4050']]
  };

  // ── Clientes ficticios ─────────────────────────────────────
  var CLI = {
    demo: { tipoDoc: 'CC', documento: '1234567890', nombre: 'Cliente Demo', telefono: '300 000 0000', ciudad: 'Ciudad Demo', autorizaDatos: true },
    b: { tipoDoc: 'CC', documento: '1234567891', nombre: 'Cliente Demo B', telefono: '300 000 0001', ciudad: 'Ciudad Demo', autorizaDatos: true },
    c: { tipoDoc: 'CC', documento: '1234567892', nombre: 'Cliente Demo C', telefono: '300 000 0002', ciudad: 'Ciudad Demo', autorizaDatos: true },
    d: { tipoDoc: 'CC', documento: '1234567893', nombre: 'Cliente Demo D', telefono: '300 000 0003', ciudad: 'Ciudad Demo', autorizaDatos: false },
    e: { tipoDoc: 'CC', documento: '1234567894', nombre: 'Cliente Demo E', telefono: '300 000 0004', ciudad: 'Ciudad Demo', autorizaDatos: true },
    f: { tipoDoc: 'CC', documento: '1234567895', nombre: 'Cliente Demo F', telefono: '300 000 0005', ciudad: 'Ciudad Demo', autorizaDatos: false },
    g: { tipoDoc: 'CC', documento: '1234567896', nombre: 'Cliente Demo G', telefono: '300 000 0006', ciudad: 'Ciudad Demo', autorizaDatos: true },
    emp: { tipoDoc: 'NIT', documento: '900000001', nombre: 'Empresa Demo SAS', telefono: '300 000 0007', ciudad: 'Ciudad Demo', autorizaDatos: true }
  };

  // ── Ventas de la tienda: [días atrás, 'hh:mm', quién, cliente, [[sku, cant]], medio(s), extras] ──
  // medio: 'Efectivo' o ['Transferencia', 0.5, 'Efectivo'] (parte y resto)
  var VENTAS = [
    // Venta vieja (la remisión con garantía y el equipo con el mantenimiento vencido)
    [412, '10:20', 'ANA', 'demo', [['7801', 1], ['6640', 1]], 'Efectivo', { equipo: true, mejora: { dias: 200, ram: '16 GB', nota: 'Se amplió la memoria de 8 a 16 GB' } }],
    // Otra, de hace casi un año: su mantenimiento cae en unas semanas
    [345, '15:05', 'ANA', 'b', [['7804', 1]], 'Transferencia', { equipo: true }],
    [13, '09:40', 'ANA', 'c', [['6640', 1]], 'Efectivo', {}],
    [13, '16:10', 'BETO', 'e', [['5110', 1], ['4421', 1]], 'Transferencia', {}],
    [12, '11:25', 'ANA', 'g', [['7810', 1]], 'Tarjeta débito', {}],
    [11, '14:50', 'BETO', 'c', [['6645', 1], ['6655', 1]], 'Nequi', {}],
    [10, '10:05', 'ANA', 'e', [['6160', 1], ['7075', 1]], 'Transferencia', {}],
    [9, '12:30', 'ANA', 'emp', [['5501', 2]], 'Efectivo', {}],
    [8, '17:15', 'BETO', 'd', [['2105', 1], ['3302', 1], ['4410', 1]], 'Transferencia', { anula: { dias: 7, hora: '09:10', motivo: 'El cliente cambió de producto' } }],
    [7, '11:45', 'ANA', 'f', [['6630', 1]], 'Efectivo', {}],
    [6, '15:30', 'ANA', 'g', [['7804', 1]], ['Tarjeta crédito', 1], {}],
    [5, '10:40', 'BETO', 'c', [['6681', 1], ['6902', 1]], 'Efectivo', {}],
    [4, '16:20', 'ANA', 'emp', [['5527', 1]], 'Transferencia', {}],
    [3, '11:10', 'ANA', 'b', [['7822', 1]], 'Transferencia', { equipo: true, cot: 'A-1104' }],
    [3, '14:35', 'BETO', 'e', [['6670', 1]], 'Nequi', {}],
    [2, '10:25', 'ANA', 'g', [['3318', 1], ['2116', 1], ['4421', 2]], ['Transferencia', 0.6, 'Efectivo'], {}],
    [2, '15:55', 'BETO', 'd', [['6640', 2]], 'Efectivo', {}],
    [1, '10:50', 'ANA', 'emp', [['7804', 1], ['6910', 1]], 'Transferencia', {}],
    [1, '13:15', 'BETO', 'e', [['6160', 1]], 'Transferencia', {}],
    [1, '16:40', 'ANA', 'f', [['5110', 2]], 'Efectivo', { anula: { dias: 0, hora: '08:55', motivo: 'Se digitó mal la cantidad' } }],
    [0, '08:50', 'ANA', 'c', [['6640', 1], ['6902', 1]], 'Efectivo', {}],
    [0, '09:35', 'BETO', 'g', [['5512', 1]], 'Transferencia', {}],
    [0, '10:30', 'ANA', 'emp', [['7822', 1]], ['Transferencia', 0.5, 'Efectivo'], {}],
    [0, '11:15', 'ANA', 'e', [['7075', 1], ['7310', 1]], 'Efectivo', {}]
  ];

  // Existencias: [sku, cantidad que entró hace 14 días]; los AGOTADOS se cuentan en 0 después
  var ENTRADAS = [
    ['7801', 6], ['7804', 4], ['7810', 5], ['7822', 3], ['7830', 2], ['2105', 6], ['2116', 4], ['2140', 5], ['2121', 2], ['3302', 6],
    ['3318', 4], ['4410', 8], ['4421', 10], ['4432', 5], ['5105', 10], ['5110', 12], ['6150', 3], ['6160', 4], ['6166', 2], ['6630', 6],
    ['6640', 15], ['6645', 5], ['6655', 4], ['6670', 3], ['6681', 5], ['6902', 6], ['6910', 6], ['5501', 6], ['5512', 5], ['5527', 3],
    ['7055', 5], ['7075', 4], ['7310', 6], ['6170', 2], ['6180', 1], ['7340', 2], ['2124', 1]
  ];
  var AGOTADOS = ['6170', '6180', '7340', '2124'];

  // ── Armado de una venta para tienda-db ─────────────────────
  function lineas(v) {
    return v[4].map(function (x) {
      var p = P[x[0]], l = { sku: p.sku, nombre: p.nombre, categoria: p.cat, cantidad: x[1], precioUnit: p.precio, iva: conIva(p.sku), garantia: garantia(p.sku) };
      if (DESGLOSE[p.sku]) l.desglose = DESGLOSE[p.sku].map(function (c) { return { chip: c[0], value: c[1] }; });
      return l;
    });
  }
  function pagosDe(v, total) {
    var m = v[5];
    if (typeof m === 'string') return [{ medio: m, valor: total }];
    if (m[1] === 1) return [{ medio: m[0], valor: total }];
    var a = Math.round(total * m[1] / 1000) * 1000;
    return [{ medio: m[0], valor: a }, { medio: m[2], valor: total - a }];
  }
  function ordenar() {
    return VENTAS.map(function (v, i) { return { v: v, i: i, t: cuando(v[0], +v[1].slice(0, 2), +v[1].slice(3)) }; })
      .sort(function (a, b) { return a.t - b.t; })
      .map(function (x, k) { x.n = k + 1; x.id = 'demo-v' + p2(x.i + 1); return x; });
  }
  function numeroDe(n) { return 'RM-C1-' + String(n).padStart(6, '0'); }

  // ── IndexedDB: la tienda ───────────────────────────────────
  function sembrarTienda(abrirOrig) {
    var T = window.Tienda, E = window.Equipos;
    var hoy = claveDia(AHORA);
    try { if (localStorage.getItem('pc_demo_semilla') === VERSION + ':' + hoy) return Promise.resolve(); } catch (e) {}
    return catalogoP.then(function () {
      // Otro día o primera vez: parte de una base limpia (es la demo, no hay datos reales)
      return new Promise(function (ok) {
        var r = indexedDB.deleteDatabase('projectcode-tienda'), listo = false;
        function fin(v) { if (!listo) { listo = true; ok(v); } }
        r.onsuccess = function () { fin(true); }; r.onerror = function () { fin(false); };
        r.onblocked = function () { setTimeout(function () { fin(false); }, 1500); };
      });
    }).then(function (limpia) {
      if (!limpia) return;
      var reloj = 0;
      return abrirOrig({ ahora: function () { return reloj; } }).then(function (base) {
        var ev = [];
        // Existencias: la mercancía llegó hace dos semanas (y la de las dos ventas viejas, hace más de un año)
        ev.push({ t: cuando(420, 9, 0), f: function () { return base.registrarMovimientos([{ sku: '7801', delta: 2, motivo: 'entrada', nota: 'Proveedor Demo' }, { sku: '6910', delta: 2, motivo: 'entrada', nota: 'Proveedor Demo' }, { sku: '7804', delta: 2, motivo: 'entrada', nota: 'Proveedor Demo' }, { sku: '6640', delta: 2, motivo: 'entrada', nota: 'Proveedor Demo' }], { usuario: 'ANA' }); } });
        ev.push({ t: cuando(14, 8, 30), f: function () {
          return base.registrarMovimientos(ENTRADAS.map(function (e) { return { sku: e[0], delta: e[1], motivo: 'entrada', nota: 'Proveedor Demo' }; }), { usuario: 'ANA' });
        } });
        AGOTADOS.forEach(function (sku, i) { ev.push({ t: cuando(13, 8, 40 + i), f: function () { return base.ajustarConteo(sku, 0, 'Conteo de bodega: ya no hay', { usuario: 'ANA' }); } }); });
        ordenar().forEach(function (x) {
          var v = x.v, c = CLI[v[3]], ex = v[6] || {}, venta = null;
          ev.push({ t: x.t, f: function () {
            var ls = lineas(v);
            var total = T.calcularVenta(ls, {}).total;
            return base.registrarVenta({
              id: x.id, tipo: 'recibo', cliente: Object.assign({}, c), items: ls, pagos: pagosDe(v, total), descuentoPct: 0,
              orden: { numero: ex.cot ? 'Cot. ' + ex.cot : '', entrega: '' }, notas: '', mostrarIva: true, guardarCliente: true
            }, { usuario: v[2] }).then(function (r) {
              venta = r.venta;
              if (!ex.equipo) return;
              // (la app propone también "morral para portátil" como si fuera un equipo: aquí solo los computadores)
              var props = E.propuestasDeVenta(venta, base.equipos()).filter(function (p) { return !/MORRAL|BASE REFRIGERANTE/i.test(p.modelo); });
              return props.reduce(function (cadena, p) {
                return cadena.then(function () {
                  var r2 = E.validarEquipo(Object.assign({}, p, { marca: 'Marca Demo', creado: venta.fecha, usuario: v[2] }));
                  return r2.ok ? base.guardarEquipo(r2.equipo) : null;
                });
              }, Promise.resolve());
            });
          } });
          if (ex.anula) ev.push({ t: cuando(ex.anula.dias, +ex.anula.hora.slice(0, 2), +ex.anula.hora.slice(3)), f: function () { return base.anularVenta(x.id, ex.anula.motivo, { usuario: 'ANA' }); } });
          if (ex.mejora) ev.push({ t: cuando(ex.mejora.dias, 11, 0), f: function () {
            var eq = base.equipos().filter(function (q) { return q.ventaId === x.id; })[0];
            if (!eq) return;
            var res = E.aplicarCambios(eq, { specs: { ram: ex.mejora.ram } }, { tipo: 'mejora', ahora: reloj, usuario: 'ANA', nota: ex.mejora.nota });
            return base.guardarEquipo(res.equipo, res.evento);
          } });
        });
        // En orden de reloj, una por una
        ev.sort(function (a, b) { return a.t - b.t; });
        var ultimo = 0;
        return ev.reduce(function (cadena, e) {
          return cadena.then(function () { reloj = Math.max(e.t, ultimo + 1000); ultimo = reloj; return e.f(); });
        }, Promise.resolve()).then(function () {
          reloj = AHORA;
          return base.guardarConfig({ sede: 'Sede Norte', tienda: { nombre: 'Tienda Demo', nit: '900.000.000-1', telefono: '300 000 0000', direccion: 'Calle Demo 123', correo: '' } }).catch(function () {});
        }).then(function () {
          // Lo sembrado no es "pendiente de enviar": la demo no tiene servidor
          return base.pendientes(20000).then(function (l) { return base.marcarEnviados(l.map(function (x) { return x.id; })); });
        }).then(function () {
          try { localStorage.setItem('pc_demo_semilla', VERSION + ':' + hoy); } catch (e) {}
          base.cerrar();
        });
      });
    }).catch(function (e) { console.warn('[semilla] tienda:', e && e.message); });
  }

  // La app abre su base DESPUÉS de sembrarla (TiendaApp.listo → TiendaDB.abrir)
  var _tdb;
  Object.defineProperty(window, 'TiendaDB', {
    configurable: true,
    get: function () { return _tdb; },
    set: function (v) {
      if (!v || typeof v.abrir !== 'function') { _tdb = v; return; }
      var orig = v.abrir.bind(v), listo = null;
      v.abrir = function (op) {
        if (op && (op.nombre || op.indexedDB || op.ahora)) return orig(op);
        if (!listo) listo = sembrarTienda(orig);
        return listo.then(function () { return orig(op); });
      };
      _tdb = v;
    }
  });

  // ── Firestore en memoria ───────────────────────────────────
  function poner(ruta, datos) { mem[ruta] = D.aplicar({}, datos); }
  function fecha(t) { return new Date(t).toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' }); }
  function horaTxt(t) { return new Date(t).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }); }

  function itemsCot(spec) {
    return spec.map(function (x) { var p = P[x[0]]; return { sku: p.sku, name: p.nombre, price: p.precio / 1000, qty: x[1], _cat: p.cat, note: '', iva: conIva(p.sku), source: 'store' }; });
  }
  function totalCot(spec) { return Math.round(spec.reduce(function (s, x) { return s + P[x[0]].precio * x[1] * (conIva(x[0]) ? 1.19 : 1); }, 0)); }

  // Cotizaciones del equipo (user_quotes): alimentan Historial, Seguimiento y el panel del dueño.
  // [id, correo, asesor, letra, número, cliente, tel, días, hh:mm, [[sku, cant]], estado, días del cambio de estado]
  var COTS = [
    ['c01', YO, 'ANA', 'A', 1101, 'Cliente Demo', '300 000 0000', 9, '10:20', [['6160', 1], ['7075', 1], ['7310', 1]], 'negociando', 6],
    ['c02', YO, 'ANA', 'A', 1102, 'Cliente Demo C', '300 000 0002', 7, '15:05', [['5527', 1]], 'perdida', 4],
    ['c03', YO, 'ANA', 'A', 1103, 'Cliente Demo D', '300 000 0003', 5, '11:40', [['7804', 1], ['6910', 1]], 'enviada', 5],
    ['c04', YO, 'ANA', 'A', 1104, 'Cliente Demo B', '300 000 0001', 3, '10:15', [['7822', 1]], 'vendida', 3],
    ['c05', YO, 'ANA', 'A', 1105, 'Empresa Demo SAS', '300 000 0007', 2, '16:30', [['5501', 3], ['6630', 3]], 'enviada', 2],
    ['c06', YO, 'ANA', 'A', 1106, 'Cliente Demo', '300 000 0000', 1, '09:50', [['6640', 1], ['6630', 1]], 'enviada', 1],
    ['c07', YO, 'ANA', 'A', 1107, 'Cliente Demo H', '300 000 0008', 0, '09:05', [['2105', 1], ['3302', 1], ['4410', 1]], 'enviada', 0],
    ['c15', YO, 'ANA', 'A', 1108, 'Cliente Demo U', '300 000 0016', 0, '09:20', [['6160', 1]], 'enviada', 0],
    ['c16', YO, 'ANA', 'A', 1109, 'Cliente Demo V', '300 000 0017', 0, '10:05', [['5512', 1], ['6630', 1]], 'negociando', 0],
    ['c17', YO, 'ANA', 'A', 1110, 'Cliente Demo W', '300 000 0018', 0, '10:50', [['7810', 1]], 'enviada', 0],
    ['c08', BETO, 'BETO', 'B', 2201, 'Cliente Demo I', '300 000 0009', 6, '14:10', [['7810', 1], ['6910', 1]], 'vendida', 6],
    ['c09', BETO, 'BETO', 'B', 2202, 'Cliente Demo J', '300 000 0010', 4, '12:00', [['6166', 1], ['7085', 1]], 'enviada', 4],
    ['c10', BETO, 'BETO', 'B', 2203, 'Cliente Demo K', '300 000 0011', 1, '15:20', [['6166', 1]], 'vendida', 1],
    ['c11', BETO, 'BETO', 'B', 2204, 'Cliente Demo L', '300 000 0012', 0, '10:10', [['6670', 1], ['6645', 1]], 'negociando', 0],
    ['c12', CAMILA, 'CAMILA', 'C', 3301, 'Cliente Demo M', '300 000 0013', 8, '09:30', [['7804', 1]], 'vendida', 8],
    ['c13', CAMILA, 'CAMILA', 'C', 3302, 'Cliente Demo N', '300 000 0014', 3, '17:00', [['5110', 2], ['4432', 1]], 'enviada', 3],
    ['c14', CAMILA, 'CAMILA', 'C', 3303, 'Cliente Demo O', '300 000 0015', 0, '09:45', [['5512', 2]], 'vendida', 0]
  ];

  // Generador repetible (sin azar de verdad: la demo se ve igual cada vez)
  var _s = 7;
  function azar(n) { _s = (_s * 1103515245 + 12345) % 2147483648; return _s % n; }

  function sembrarFirestore() {
    // Equipo
    var EQ = [[ASESORA, 'Ana', 'asesor', 'A'], [BETO, 'Beto', 'asesor', 'B'], [CAMILA, 'Camila', 'asesor', 'C']];
    EQ.forEach(function (e) {
      poner('approved_users/' + e[0], { premium: true, ia: true, letra: e[3], sede: 'Sede Norte', nombre: e[1], rol: e[2] });
    });
    if (!mem['approved_users/' + YO]) poner('approved_users/' + YO, { premium: true, ia: true, letra: 'A', sede: 'Sede Norte', nombre: 'Ana', rol: 'jefe' });

    // La tienda ya está configurada (si no, a la dueña le sale el asistente de arranque)
    poner('config/empresa', { iva: { responsable: true, tarifa: 19 }, mediosPago: ['Efectivo', 'Tarjeta débito', 'Tarjeta crédito', 'Transferencia', 'Nequi', 'Daviplata'], mensajes: { datosPago: 'Nequi 300 000 0000 a nombre de Tienda Demo' } });

    // Cotizaciones del equipo
    COTS.forEach(function (c) {
      var t = cuando(c[7], +c[8].slice(0, 2), +c[8].slice(3)), tEst = cuando(c[11], +c[8].slice(0, 2) + 1, +c[8].slice(3));
      var doc = {
        email: c[1], asesor: c[2], letra: c[3], num: String(c[4]), cliente: c[5], clienteTel: c[6], total: totalCot(c[9]),
        date: fecha(t), time: horaTxt(t), dateKey: claveDia(t), items: itemsCot(c[9]), priceList: 'store', wa: '300 000 0000',
        validez: '3 días', garantia: '12 meses', notas: '', reteOn: false, discountOn: false, discountPct: 2, showIva: true,
        estado: c[10], crmNotas: '', followUpSnoozed: false, createdAt: TS(t), updatedAt: TS(Math.max(t, Math.min(tEst, AHORA - MIN)))
      };
      if (c[10] !== 'enviada') doc.estadoUpdatedAt = TS(Math.max(t, Math.min(tEst, AHORA - MIN)));
      poner('user_quotes/' + c[0], doc);
    });

    // Más cotizaciones del equipo en las dos últimas semanas (casi todas sin cerrar), para que
    // "cierre" y el rendimiento por asesor se vean como en una tienda con movimiento
    var equipo = [[YO, 'ANA', 'A', 1110], [BETO, 'BETO', 'B', 2204], [CAMILA, 'CAMILA', 'C', 3303]];
    var estados = ['enviada', 'enviada', 'perdida', 'negociando', 'enviada', 'perdida'];
    var clientesGen = ['Cliente Demo P', 'Cliente Demo Q', 'Cliente Demo R', 'Cliente Demo S', 'Cliente Demo T'];
    var favs = ['6640', '6630', '5110', '4421', '7804', '6160', '5512', '6910', '2105', '3302'];
    var g = 0;
    for (var dg = 13; dg >= 0; dg--) {
      var ng = dg === 0 ? 5 : 2 + azar(2);
      for (var kg = 0; kg < ng; kg++) {
        var m = equipo[g % 3], t0 = cuando(dg, 9 + azar(8), azar(60)), sp = [[favs[azar(favs.length)], 1]];
        if (azar(2)) sp.push([favs[azar(favs.length)], 1]);
        var est = dg < 2 && g % 4 === 0 ? 'enviada' : estados[azar(estados.length)];
        var docg = { email: m[0], asesor: m[1], letra: m[2], num: String(m[3] + (++g)), cliente: clientesGen[azar(5)], clienteTel: '300 000 02' + p2(g), total: totalCot(sp),
          date: fecha(t0), time: horaTxt(t0), dateKey: claveDia(t0), items: itemsCot(sp), priceList: 'store', wa: '300 000 0000', validez: '3 días', garantia: '12 meses', notas: '', reteOn: false,
          discountOn: false, discountPct: 2, showIva: true, estado: est, crmNotas: '', followUpSnoozed: false, createdAt: TS(t0), updatedAt: TS(t0) };
        if (est !== 'enviada') docg.estadoUpdatedAt = TS(Math.min(t0 + 3 * H, AHORA - MIN));
        poner('user_quotes/cg' + g, docg);
      }
    }

    // Métricas del admin: una cotización por registro, 30 días, tres asesores
    var correos = [ASESORA, BETO, CAMILA], nombres = ['ANA', 'BETO', 'CAMILA'], skus = Object.keys(P);
    var favoritos = ['6640', '6630', '5110', '4421', '7804', '6160', '5512', '6910', '2105', '3302'];
    var q = 0;
    for (var d = 29; d >= 0; d--) {
      var n = d === 0 ? 4 : 2 + azar(3);
      for (var k = 0; k < n; k++) {
        var who = azar(3), t = cuando(d, 9 + azar(8), azar(60));
        var spec = [], m = 1 + azar(3);
        for (var j = 0; j < m; j++) spec.push([azar(10) < 7 ? favoritos[azar(favoritos.length)] : skus[azar(skus.length)], 1 + (azar(5) === 0 ? 1 : 0)]);
        poner('quotes/demo-q' + (++q), { email: correos[who], asesor: nombres[who], num: 1000 + q, total: totalCot(spec), itemCount: spec.length,
          items: spec.map(function (x) { return { sku: x[0], name: P[x[0]].nombre, qty: x[1], price: P[x[0]].precio / 1000 }; }), priceList: 'store', dateKey: claveDia(t), createdAt: TS(t) });
      }
    }
    var buscados = [['rtx 5090', 4], ['silla gamer', 3], ['monitor curvo 34', 3], ['cable hdmi 2.1', 2], ['impresora', 2], ['ssd 4 tb', 1]];
    var f = 0;
    buscados.forEach(function (b) { for (var i = 0; i < b[1]; i++) { var t = cuando(i % 6, 10 + i, 10 * i); poner('failed_searches/demo-f' + (++f), { query: b[0], email: correos[i % 3], dateKey: claveDia(t), createdAt: TS(t) }); } });
    poner('metrics_agg/' + claveDia(AHORA).slice(0, 7), { counts: (function () { var o = {}; o[ASESORA] = 41; o[BETO] = 33; o[CAMILA] = 27; return o; })() });

    // Comprobantes de pago: dos por revisar y tres aprobados (ventas de hoy y de ayer)
    var cv = document.createElement('canvas'); cv.width = 240; cv.height = 360;
    var g = cv.getContext('2d'); g.fillStyle = '#F4F4F7'; g.fillRect(0, 0, 240, 360); g.fillStyle = '#5B2A86'; g.fillRect(0, 0, 240, 110);
    g.fillStyle = '#fff'; g.font = '700 18px sans-serif'; g.fillText('Transferencia exitosa', 14, 70); g.fillStyle = '#141519'; g.font = '700 22px sans-serif'; g.fillText('$ Demo', 14, 160);
    var imagen = cv.toDataURL('image/jpeg', 0.7);
    var ventas = {}; ordenar().forEach(function (x) { ventas[x.id] = x; });
    [['demo-v24', 'pendiente', 'Transferencia', 0.5, 'Cliente Demo C', 0], ['demo-v22', 'pendiente', 'Transferencia', 1, 'Cliente Demo G', 0],
      ['demo-v21', 'aprobado', 'Transferencia', 1, 'Empresa Demo SAS', 1], ['demo-v19', 'aprobado', 'Transferencia', 1, 'Cliente Demo E', 1], ['demo-v15', 'aprobado', 'Nequi', 1, 'Cliente Demo E', 3]].forEach(function (c, i) {
      var x = ventas[c[0]]; if (!x) return;
      var ls = lineas(x.v), total = window.Tienda ? window.Tienda.calcularVenta(ls, {}).total : totalCot(x.v[4]);
      var valor = Math.round(total * c[3] / 1000) * 1000, t = x.t + 10 * MIN;
      var d = { email: ASESORA, creadoAt: TS(t), estado: c[1], ventaId: x.id, ventaNumero: numeroDe(x.n), cliente: c[4], medio: c[2], valor: valor, nota: '', miniatura: imagen, referencia: 'M55' + (120983 + i), montoLeido: valor, bancoLeido: 'Banco Demo' };
      if (c[1] === 'aprobado') { d.revisadoPor = YO; d.revisadoAt = TS(t + 30 * MIN); }
      poner('comprobantes/demo-p' + (i + 1), d);
      poner('comprobantes/demo-p' + (i + 1) + '/imagen/0', { email: ASESORA, imagen: imagen });
    });

    sembrarChats();
  }

  // ── Chats de WhatsApp ──────────────────────────────────────
  function sembrarChats() {
    var min = MIN, h = H, ahora = AHORA;
    function W(c, i) { return 'wamid.DEMO' + c + 'X' + i; }
    var CH = {
      '573000000101': { nombre: 'Cliente Demo', noLeidos: 2, ultimoAt: TS(ahora - 2 * min), ultimoTexto: 'Ya pagué', ventanaHasta: TS(ahora + 22 * h), etiquetas: ['Gamer'], esperaDesde: ahora - 2 * min, ia: { dia: '', usos: 2, ultimaAt: TS(ahora - 13 * min) } },
      '573000000106': { nombre: 'Empresa Demo SAS', noLeidos: 1, ultimoAt: TS(ahora - 26 * min), ultimoTexto: '¿Me pueden dar precio por 5 equipos?', ventanaHasta: TS(ahora + 23 * h), etiquetas: ['Empresa'], esperaDesde: ahora - 26 * min },
      '573000000102': { nombre: 'Cliente Demo B', noLeidos: 0, ultimoAt: TS(ahora - 70 * min), respondidoAt: TS(ahora - 60 * min), ultimoTexto: 'Gracias, lo pienso', ventanaHasta: TS(ahora + 20 * h) },
      '573000000103': { nombre: 'Cliente Demo C', noLeidos: 0, ultimoAt: TS(ahora - 3 * h), ultimoTexto: 'Te confirmo el lunes', pospuestoHasta: TS(ahora + 18 * h), ventanaHasta: TS(ahora + 21 * h), etiquetas: ['Mayorista'] },
      '573000000104': { nombre: 'Cliente Demo D', noLeidos: 0, ultimoAt: TS(ahora - 15 * h), ultimoTexto: 'Listo, recibido', estado: 'cerrado', ventanaHasta: TS(ahora + 9 * h) },
      '573000000105': { nombre: 'Cliente Demo E', noLeidos: 1, ultimoAt: TS(ahora - 30 * h), ultimoTexto: '¿Sigue el precio?', ventanaHasta: TS(ahora - 6 * h), humano: true, humanoMotivo: 'Pidió hablar con una persona' }
    };
    var MS = {
      '573000000101': [
        ['in', 'text', 'Hola, ¿tienes la tarjeta de video RTX 4060 8 GB?', 14],
        ['out', 'text', 'Listo, tengo la *RTX 4060 8 GB* a $1.490.000. ¿La recoges en la tienda o te la envío?', 13, { estado: 'read', enviadoPor: 'Asesor IA' }],
        ['in', 'text', 'Envío a Ciudad Demo porfa', 11, { respondeA: 1 }],
        ['in', 'reaction', '👍', 10, { reaccionA: 1 }],
        ['in', 'text', 'Cliente Demo Prueba\n1234567890\nCiudad Demo, Calle Demo 123', 6],
        ['in', 'image', 'Ya pagué', 2, { mediaId: '1000000001' }]
      ],
      '573000000106': [
        ['in', 'text', 'Buenas, somos una oficina pequeña', 40],
        ['out', 'text', 'Hola, claro. ¿Qué equipos necesitan?', 38, { estado: 'read', enviadoPor: 'Asesor IA' }],
        ['in', 'text', '¿Me pueden dar precio por 5 equipos?', 26]
      ],
      '573000000102': [
        ['in', 'text', '¿Cuánto vale el portátil Ryzen 5?', 90],
        ['out', 'text', 'El *portátil 15,6" Ryzen 5 16 GB 512 GB SSD* queda en $2.349.000, con garantía.', 85, { estado: 'read', enviadoPor: 'ana@tienda.co' }],
        ['in', 'text', 'Gracias, lo pienso', 70]
      ],
      '573000000105': [
        ['in', 'text', '¿Sigue el precio del monitor 27"?', 1800],
        ['out', 'text', 'Hola, ¿seguimos con el monitor 27" QHD 165 Hz?', 2, { estado: 'failed', errorCodigo: 131047, enviadoPor: 'Asesor IA' }]
      ]
    };
    Object.keys(CH).forEach(function (id) { poner('wa_conversations/' + id, CH[id]); });
    Object.keys(MS).forEach(function (id) {
      MS[id].forEach(function (m, i) {
        var o = m[5] || {}, d = { dir: m[0], tipo: m[1], texto: m[2], at: TS(ahora - m[3] * min) };
        Object.keys(o).forEach(function (k) { d[k] = k === 'respondeA' || k === 'reaccionA' ? W(id.slice(-3), o[k]) : o[k]; });
        poner('wa_conversations/' + id + '/mensajes/' + W(id.slice(-3), i), d);
      });
    });
    poner('wa_conversations/573000000101/notas/n1', { texto: 'Ya le pregunté a bodega por la RTX 4060: hay 4.', por: ASESORA, porNombre: 'Ana', at: TS(ahora - 9 * min) });
    poner('config/whatsapp', { activo: true });
    // Respuestas rápidas del equipo
    [['Saludo', 'hola', 'Hola {nombre}, soy {asesor} de {tienda}. ¿Qué estás buscando?'],
      ['Datos para pagar', 'pago', 'Para pagar:\n{cuenta}\n\nCuando pagues, mándame el pantallazo del comprobante por aquí.'],
      ['Total de la cotización', 'total', 'Tu cotización #{cotizacion} queda en {total}. ¿Lo recoges en la tienda o te lo envío?'],
      ['Garantía', 'garantia', 'Todos los productos tienen garantía directa con nosotros. Si algo falla, nos escribes por aquí con la factura y lo revisamos.'],
      ['Seguimiento', 'seguimiento', 'Hola {nombre}, ¿pudiste revisar la cotización #{cotizacion}? Si quieres le ajustamos algo.']].forEach(function (r, i) {
      poner('respuestas_rapidas/demo-r' + (i + 1), { titulo: r[0], atajo: r[1], texto: r[2], orden: i, actualizadoPor: YO, actualizadoAt: TS(ahora - 5 * DIA) });
    });
    // Atención medida (hora de Colombia): hoy y los seis días anteriores
    var dias = []; for (var i = 0; i < 7; i++) dias.push(claveDiaCO(ahora - i * DIA));
    poner('wa_metricas/' + dias[0], { dia: dias[0], asesores: {
      ana_tienda_co: { nombre: 'Ana', respuestas: 9, sumaMs: 9 * 4 * min, mas10: 2, primeras: 5, sumaPrimeraMs: 5 * 6 * min, chats: { 1: true, 2: true, 3: true, 4: true } },
      asesor_ia: { nombre: 'Asesor IA', respuestas: 14, sumaMs: 14 * 25000, mas10: 0, primeras: 8, sumaPrimeraMs: 8 * 20000, chats: { 5: true, 6: true, 7: true } },
      beto_tienda_co: { nombre: 'Beto', respuestas: 3, sumaMs: 3 * 16 * min, mas10: 2, primeras: 1, sumaPrimeraMs: 22 * min, chats: { 8: true } } } });
    poner('wa_metricas/' + dias[2], { dia: dias[2], asesores: { ana_tienda_co: { nombre: 'Ana', respuestas: 20, sumaMs: 20 * 3 * min, mas10: 1, primeras: 10, sumaPrimeraMs: 10 * 5 * min, chats: { 9: true } } } });
    poner('wa_metricas/' + dias[4], { dia: dias[4], asesores: { asesor_ia: { nombre: 'Asesor IA', respuestas: 22, sumaMs: 22 * 30000, mas10: 0, primeras: 12, sumaPrimeraMs: 12 * 25000, chats: { 10: true, 11: true } } } });
  }

  // ── Lo que publica el proveedor: catalog_diff.json desde la lista de ejemplo ──
  // Misma lista que se sube en "Subir lista" (tools/demo/lista-proveedor-ejemplo.tsv).
  function diffDeLista() {
    return fetch('lista-proveedor-ejemplo.tsv').then(function (r) { return r.text(); }).then(function (txt) {
      var nuevos = {};
      txt.split(/\r?\n/).forEach(function (l, i) {
        var c = l.split('\t'); if (i === 0 || c.length < 3) return;
        nuevos[c[0].trim()] = { sku: c[0].trim(), name: c[1].trim(), price: parseInt(c[2].replace(/\D/g, ''), 10) || 0 };
      });
      var d = { list: 'store', publishedAt: new Date(AHORA - 3 * H).toISOString(), firstPublish: false, prevCount: Object.keys(P).length, newCount: Object.keys(nuevos).length, up: [], down: [], added: [], removed: [] };
      Object.keys(P).forEach(function (sku) {
        var o = P[sku], n = nuevos[sku];
        if (!n) { d.removed.push({ sku: sku, name: o.nombre, price: o.precio }); return; }
        if (n.price !== o.precio) {
          var r = { sku: sku, name: n.name, old: o.precio, new: n.price, pct: Math.round((n.price - o.precio) / o.precio * 100) };
          (n.price > o.precio ? d.up : d.down).push(r);
        }
      });
      Object.keys(nuevos).forEach(function (sku) { if (!P[sku]) d.added.push({ sku: sku, name: nuevos[sku].name, price: nuevos[sku].price }); });
      d.up.sort(function (a, b) { return Math.abs(b.pct) - Math.abs(a.pct); });
      d.down.sort(function (a, b) { return Math.abs(b.pct) - Math.abs(a.pct); });
      return d;
    });
  }
  var fetchPrevio = window.fetch;
  window.fetch = function (url) {
    if (typeof url === 'string' && /data\/store\/catalog_diff\.json/.test(url)) {
      return catalogoP.then(diffDeLista).then(function (d) { return new Response(JSON.stringify(d), { status: 200, headers: { 'Content-Type': 'application/json' } }); });
    }
    if (typeof url === 'string' && /data\/lago\/catalog_diff\.json/.test(url)) return Promise.resolve(new Response('', { status: 404 }));
    return fetchPrevio.apply(this, arguments);
  };
  // Datos de "Mi empresa" que salen en cotizaciones y remisiones (si la persona no los cambió)
  try {
    var cfg = JSON.parse(localStorage.getItem('sl_cfg') || '{}');
    if (!cfg.empresa) {
      cfg._version = cfg._version || 1;
      cfg.empresa = 'Tienda Demo'; cfg.nit = '900.000.000-1'; cfg.tel = '300 000 0000'; cfg.email = ''; cfg.dir = 'Calle Demo 123';
      localStorage.setItem('sl_cfg', JSON.stringify(cfg));
    }
  } catch (e) {}
  // La numeración de cotizaciones sigue la del historial sembrado (la siguiente es la 1171)
  try { if (!localStorage.getItem('lastQuoteNum')) localStorage.setItem('lastQuoteNum', '1170'); } catch (e) {}
  // Sin banner de "lista nueva" al abrir (queda el punto en la pestaña Cambios)
  try { localStorage.setItem('sl_diff_bannered_store', new Date(AHORA - 3 * H).toISOString()); } catch (e) {}

  // La sesión espera a que la semilla esté en la memoria antes de "iniciar sesión"
  D.espera = catalogoP.then(sembrarFirestore).catch(function (e) { console.warn('[semilla] firestore:', e && e.message); });
})();
