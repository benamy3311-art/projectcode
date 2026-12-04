// ============================================================
// OFERTA — nivel, precio y frase de cada línea cotizada
// ============================================================
// Cada línea cotizada es una "oferta". El código (no el modelo) decide si se
// puede dar precio y qué se puede prometer sobre la disponibilidad:
//
//   A en bodega   el SKU está contado y alcanza la cantidad. Precio firme.
//   B confirmado  el vendedor confirmó HOY (vence al cierre del día en Bogotá).
//   C en lista    lista propia de 7 días o menos, sin anomalía.
//   D sin dato    lista vieja, sin fecha, sin precio o con caída anómala.
//                 No se da precio.
//
// Orden: A, luego B, luego "agotado" (contado en 0 sin confirmación de hoy),
// luego C, y si nada aplica, D. Unidades negativas cuentan como 0.
//
// Globales que expone: Oferta (también module.exports)
//   Oferta.calcular({ sku, nombre, precioLista, fechaLista, estadoStock,
//     unidades, confirmacion, ahora, modo, cantidad, listaAnomala })
//     -> { precio, nivel, frase, puedeDarPrecio, puedeAfirmarDisponible, motivo }
//   precioLista y precio van en COP completo (enteros).
//   estadoStock: 'contado' | 'sin_registro' | 'inactivo' (Existencias.estado).
//   confirmacion: { fecha, estado?, plazo?, precio?, costo?, proveedorId? } (fecha: ms, Date o ISO).
//   Fuentes externas (entrega 2): fuentes [{ proveedorId, fecha, costo }] (lista de un
//     vecino), margenPct (def. 10), margenMinimoPct (def. 5).
//     Lista de 48 h o menos = C (vecino), precio = Oferta.precioVenta(costo, margen).
//     Dos fuentes vigentes que difieren mas de 5 %: D en 'auto' (motivo
//     'precios_distintos'); C con aviso "precios distintos" en 'sugerencia' (con el costo
//     mas alto). Costo + margen minimo sobre el precio de la lista propia: D 'bajo_costo'.
//     En 'auto' el C de vecino NO da precio: D con motivo 'vecino' para que el servidor
//     escale. Con lista propia, B conserva el precio de la lista; solo si costo confirmado + margen
//     minimo lo supera, B reprecia con Oferta.precioVenta y motivo 'sube_costo'.
//     confirmacion.estado 'no_hay' de hoy: no se ofrece esa fuente (o, sin
//     proveedorId, la linea queda D 'no_hay' salvo que haya en bodega); 'cambio' exige
//     precio y ese precio manda.
//   PRIVACIDAD: la salida enumerable nunca lleva costo ni proveedor. El costo va en
//     oferta._interno (propiedad NO enumerable: JSON.stringify no la serializa) solo
//     para la UI del vendedor. Nunca pasarla al modelo.
//   Oferta.precioVenta(costo, margenPct) -> COP redondeado hacia arriba a 1.000.
//   Oferta.margenPara(categoria, { porDefecto, minimo, categorias }) -> % (nunca bajo el minimo).
//   Oferta.avisoPrecio(fechaCotizacion, ahora) -> "Precio válido hoy · …" o "Precio válido el DD/MM/AAAA · …"
//   modo 'sugerencia': en D devuelve precio de referencia SOLO para el
//     vendedor (puedeDarPrecio=false; nunca pasarlo al modelo).
//   modo 'auto': en D el precio es null.
//
// Depende de: nada (se prueba en tests/oferta.test.js)
// ============================================================
(function (root) {
  'use strict';

  var NIVELES = { A: 'A', B: 'B', C: 'C', D: 'D' };
  var DIAS_LISTA = 7;
  var UTC_BOGOTA_MS = -5 * 3600 * 1000; // Bogotá no usa horario de verano

  var FRASES = {
    A: 'lo tengo, entrega hoy',
    B: 'disponible, entrega {plazo}',
    B_SIN_PLAZO: 'disponible, te confirmo la hora de entrega',
    C: 'precio de hoy, te confirmo disponibilidad',
    C_VECINO: 'te lo consigo, te confirmo disponibilidad y plazo',
    D: 'déjame confirmarte precio y disponibilidad'
  };

  // Día calendario en Bogotá (AAAA-MM-DD) de un ms, Date o ISO. null si no sirve.
  function diaBogota(f) {
    if (f == null || f === '') return null;
    if (typeof f === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f)) return f;
    var ms = f instanceof Date ? f.getTime() : (typeof f === 'number' ? f : Date.parse(f));
    if (!isFinite(ms)) return null;
    return new Date(ms + UTC_BOGOTA_MS).toISOString().slice(0, 10);
  }
  function diasEntre(a, b) { // días calendario de a a b
    return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  }
  function entero(p) {
    var n = Number(p);
    return isFinite(n) && n > 0 ? Math.round(n) : null;
  }

  var HORAS_VECINO = 48;
  var DIF_FUENTES = 0.05;
  var MARGEN_DEFECTO = 10, MARGEN_MINIMO = 5;

  // Costo + margen %, redondeado hacia arriba a 1.000 COP. null si el costo no sirve.
  function precioVenta(costo, margenPct) {
    var c = entero(costo);
    if (!c) return null;
    var m = Number(margenPct);
    if (!isFinite(m) || m < 0) m = MARGEN_DEFECTO;
    var bruto = Math.round(c * (100 + m) * 1000) / 1000; // 100 * precio, sin ruido de coma flotante
    return Math.ceil(bruto / 100000 - 1e-9) * 1000;
  }
  // Margen de una categoria: el propio si existe, si no el por defecto; nunca bajo el minimo.
  function margenPara(categoria, mg) {
    mg = mg || {};
    var def = isFinite(Number(mg.porDefecto)) && mg.porDefecto !== null && mg.porDefecto !== '' ? Number(mg.porDefecto) : MARGEN_DEFECTO;
    var min = isFinite(Number(mg.minimo)) && mg.minimo !== null && mg.minimo !== '' ? Number(mg.minimo) : MARGEN_MINIMO;
    var c = mg.categorias && categoria != null ? mg.categorias[categoria] : undefined;
    var m = c != null && c !== '' && isFinite(Number(c)) ? Number(c) : def;
    return Math.max(m, min);
  }
  // Una lista de vecino vale 48 h. Fecha 'AAAA-MM-DD' (solo dia): hasta 2 dias calendario.
  function fuenteVigente(f, ahora, hoy) {
    if (!f || !entero(f.costo)) return false;
    if (typeof f.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.fecha)) {
      var e = diasEntre(f.fecha, hoy);
      return e >= 0 && e <= 2;
    }
    var ms = f.fecha instanceof Date ? f.fecha.getTime() : (typeof f.fecha === 'number' ? f.fecha : Date.parse(f.fecha));
    if (!isFinite(ms)) return false;
    var ahoraMs = ahora instanceof Date ? ahora.getTime() : (typeof ahora === 'number' ? ahora : Date.parse(ahora));
    var dh = (ahoraMs - ms) / 3600000;
    return dh >= 0 && dh <= HORAS_VECINO;
  }
  // ¿costo + margen % supera el precio? (en enteros: sin ruido de coma flotante)
  function superaPrecio(costo, margenPct, precio) { return Math.round(costo * (100 + margenPct) * 1000) > Math.round(precio * 100 * 1000); }
  function conInterno(r, interno) {
    Object.defineProperty(r, '_interno', { value: interno, enumerable: false });
    return r;
  }

  function calcular(o) {
    o = o || {};
    var modo = o.modo === 'auto' ? 'auto' : 'sugerencia';
    var cant = Math.max(1, Math.floor(Number(o.cantidad)) || 1);
    var uni = Math.max(0, Number(o.unidades) || 0); // negativas = 0
    var hoy = diaBogota(o.ahora != null ? o.ahora : Date.now());
    var precioLista = entero(o.precioLista);
    var conf = o.confirmacion || null;
    var confDeHoy = !!(conf && hoy && diaBogota(conf.fecha) === hoy);
    var estadoConf = conf && conf.estado ? String(conf.estado) : 'confirmado';
    var noHay = confDeHoy && estadoConf === 'no_hay';
    var confValida = confDeHoy && (estadoConf === 'confirmado' || (estadoConf === 'cambio' && !!entero(conf.precio)));
    var confHoy = confValida;
    var precioConf = confHoy ? entero(conf.precio) : null;
    var margen = isFinite(Number(o.margenPct)) && o.margenPct != null ? Number(o.margenPct) : MARGEN_DEFECTO;
    var margenMin = isFinite(Number(o.margenMinimoPct)) && o.margenMinimoPct != null ? Number(o.margenMinimoPct) : MARGEN_MINIMO;
    var ahoraV = o.ahora != null ? o.ahora : Date.now();
    var fuentes = [];
    (Array.isArray(o.fuentes) ? o.fuentes : []).forEach(function (f) {
      if (!fuenteVigente(f, ahoraV, hoy)) return;
      // 'no_hay' de hoy saca esa fuente (sin proveedorId en la confirmacion, saca todas)
      if (noHay && (!conf.proveedorId || conf.proveedorId === f.proveedorId)) return;
      fuentes.push(f);
    });
    var contado = o.estadoStock === 'contado';

    function res(nivel, precio, frase, motivo) {
      var firme = nivel !== 'D';
      return {
        precio: firme ? precio : (modo === 'sugerencia' ? precioLista : null),
        nivel: nivel,
        frase: frase,
        puedeDarPrecio: firme,
        puedeAfirmarDisponible: nivel === 'A' || nivel === 'B',
        motivo: motivo
      };
    }
    function d(motivo) { return res('D', null, FRASES.D, motivo); }

    // Con la lista anómala solo vale un precio dado por el vendedor al confirmar.
    var precioBase = o.listaAnomala ? null : precioLista;

    if (contado && uni >= cant) {
      var pa = precioConf || precioBase;
      if (pa) return res('A', pa, FRASES.A, 'en_bodega');
      return d(o.listaAnomala ? 'lista_anomala' : 'sin_precio');
    }
    if (confHoy) {
      // Con la lista propia (sin anomalia) el precio es el de la lista, aunque el vendedor confirme
      // o dé un 'cambio': solo si el costo confirmado + margen minimo lo supera, se reprecia.
      // Sin precio en lista (producto solo del vecino) manda el precio de la confirmacion.
      var pb = precioBase || precioConf, fuB = null, motivoB = 'confirmado_hoy';
      var costoC = entero(conf.costo);
      if (precioBase && costoC && superaPrecio(costoC, margenMin, precioBase)) { pb = precioVenta(costoC, margen); motivoB = 'sube_costo'; }
      // Producto solo del vecino: confirmado el vendedor, vale costo + margen de esa fuente
      // (la de la confirmacion, o la mas barata). Sigue sin salir costo en la salida.
      if (conf.proveedorId) fuB = fuentes.filter(function (f) { return f.proveedorId === conf.proveedorId; })[0] || null;
      if (!pb && fuentes.length) {
        fuB = fuB || fuentes.slice().sort(function (a, b) { return entero(a.costo) - entero(b.costo); })[0];
        pb = precioVenta(fuB.costo, margen);
      }
      if (!pb) return d(o.listaAnomala ? 'lista_anomala' : 'sin_precio');
      var plazo = conf.plazo ? String(conf.plazo).trim() : '';
      var rb = res('B', pb, plazo ? FRASES.B.replace('{plazo}', plazo) : FRASES.B_SIN_PLAZO, motivoB);
      // Confirmación con cantidad (domain/propuesta.js): si confirmaron menos de las que
      // se piden, el precio vale pero no se afirma que haya todas.
      if (Number.isInteger(conf.unidades) && conf.unidades < cant) {
        rb.puedeAfirmarDisponible = false;
        rb.frase = FRASES.C; // la frase tampoco afirma "disponible, entrega …"
        rb.unidadesConfirmadas = Math.max(0, conf.unidades);
        rb.aviso = 'confirmadas ' + rb.unidadesConfirmadas + ' de ' + cant;
      }
      // 'cambio' con costo: el costo que dio el proveedor hoy manda sobre el de la lista
      var costoConf = estadoConf === 'cambio' ? costoC : null;
      if (costoConf) return conInterno(rb, { costo: costoConf, proveedorId: conf.proveedorId || (fuB && fuB.proveedorId) || '', fecha: conf.fecha, margenPct: margen, deConfirmacion: true });
      return fuB ? conInterno(rb, { costo: entero(fuB.costo), proveedorId: fuB.proveedorId, fecha: fuB.fecha, margenPct: margen }) : rb;
    }
    // Lista propia (C) o la razon por la que no sirve.
    var propia = null, motivoPropio = null;
    if (noHay && !conf.proveedorId) motivoPropio = 'no_hay';
    else if (contado && uni === 0) motivoPropio = 'agotado';
    else if (o.listaAnomala) motivoPropio = 'lista_anomala';
    else if (!precioLista) motivoPropio = 'sin_precio';
    else {
      var fl = diaBogota(o.fechaLista);
      if (!fl || !hoy) motivoPropio = 'sin_fecha';
      else {
        var edad = diasEntre(fl, hoy);
        if (edad < 0) motivoPropio = 'fecha_futura';
        else if (edad > DIAS_LISTA) motivoPropio = 'lista_vieja';
        else propia = true;
      }
    }
    var costos = fuentes.map(function (f) { return entero(f.costo); });
    var cMin = costos.length ? Math.min.apply(null, costos) : null;
    var cMax = costos.length ? Math.max.apply(null, costos) : null;

    if (propia) {
      // Comprar al vecino costaria mas que lo que dice la lista propia: no se ofrece.
      if (cMin && superaPrecio(cMin, margenMin, precioLista)) {
        return conInterno(d('bajo_costo'), { costo: cMin, proveedorId: fuentes[costos.indexOf(cMin)].proveedorId });
      }
      return res('C', precioLista, FRASES.C, contado ? 'stock_insuficiente' : 'lista_vigente');
    }
    if (fuentes.length) {
      var dif = cMin && (cMax - cMin) / cMin > DIF_FUENTES;
      // En 'auto' el vecino no da precio: el servidor escala ("te lo consigo").
      if (modo === 'auto') return d(dif ? 'precios_distintos' : 'vecino');
      var costo = dif ? cMax : cMin;
      var fu = fuentes[costos.indexOf(costo)];
      var rv = res('C', precioVenta(costo, margen), FRASES.C_VECINO, 'lista_vecino');
      if (dif) rv.aviso = 'precios distintos';
      return conInterno(rv, { costo: costo, proveedorId: fu.proveedorId, fecha: fu.fecha, margenPct: margen, costos: costos.slice() });
    }
    return d(motivoPropio);
  }

  // Dia (AAAA-MM-DD) de la fecha de una cotizacion: 'DD/MM/AAAA' (como la guarda
  // el historial), 'AAAA-MM-DD', ms, Date o ISO. null si no sirve.
  function diaDeCotizacion(f) {
    var m = typeof f === 'string' && /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(f.trim());
    if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    return diaBogota(f);
  }
  // Linea de la cotizacion cuando hay lineas en nivel C: el precio vale el dia de la
  // cotizacion, no el dia en que se mira. Otro dia: "Precio valido el DD/MM/AAAA".
  function avisoPrecio(fechaCotizacion, ahora) {
    var dia = diaDeCotizacion(fechaCotizacion), hoy = diaBogota(ahora != null ? ahora : Date.now());
    var cola = ' \u00b7 Confirmamos disponibilidad antes de tu pago';
    if (!dia || dia === hoy) return 'Precio v\u00e1lido hoy' + cola;
    return 'Precio v\u00e1lido el ' + dia.slice(8) + '/' + dia.slice(5, 7) + '/' + dia.slice(0, 4) + cola;
  }

  var api = { precioVenta: precioVenta, margenPara: margenPara, avisoPrecio: avisoPrecio, diaDeCotizacion: diaDeCotizacion, calcular: calcular, NIVELES: NIVELES, FRASES: FRASES, DIAS_LISTA: DIAS_LISTA, diaBogota: diaBogota };
  root.Oferta = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
