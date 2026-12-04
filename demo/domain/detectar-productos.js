// ============================================================
// QUÉ PRODUCTOS PIDE EL CLIENTE EN EL CHAT
// ============================================================
// "Buenas, ¿tienen el portátil Lenovo IdeaPad 5 con 16 GB? Lo necesito para
// mañana" → los productos del catálogo que más se parecen, para que la ficha
// del cliente ofrezca "Cotizar y enviar la imagen" sin buscarlos a mano.
//
// Cómo decide (sin IA, instantáneo y sin costo):
//   - Quita palabras de relleno (saludos, "tienen", "para", "mañana"...).
//   - Junta "16 GB" en "16gb" en el mensaje y en el catálogo.
//   - Cada palabra pesa según qué tan rara es en el catálogo: "4060" o
//     "ideapad" dicen mucho; "portátil" dice poco.
//   - Exige al menos una palabra distintiva (con números o poco común) para
//     no sugerir cualquier portátil cuando solo dicen "portátil".
// Devuelve pocos candidatos (los que están cerca del mejor) y nunca inventa.
//
// Globales que expone (window.*):
//   DetectarProductos.indice(catalogo)        — índice reutilizable (pesado una vez)
//   DetectarProductos.en(texto, indice, max?) — [{ sku, nombre, precio, categoria, puntaje, palabras }]
//
// catalogo: [{ sku, name, price, _cat }] como el de la app (precio en miles)
// o [{ sku, nombre, precio_cop, categoria }].
//
// Depende de: nada (se prueba en tests/detectar-productos.test.js)
// ============================================================
(function (root) {
  'use strict';

  var RELLENO = ('hola buenas buenos buen dia dias tardes noches gracias por favor porfa quiero queria quisiera necesito '
    + 'necesitaba tienen tiene tienes tendran hay habra disponible disponibles el la los las un una unos unas de del al a en '
    + 'con sin para por que q cual cuales cuanto cuanta cuesta cuestan vale valen precio precios valor me te se le lo mi '
    + 'su y o e es son esta estan este esto ese esa eso como cuando donde si no ya mas muy tambien pero porque pues '
    + 'manana hoy ayer pronto urgente favor info informacion cotizar cotizacion cotizame mandame envia enviame pasame '
    + 'saber preguntar pregunta ver mirar comprar compro llevo llevar algo alguno alguna otro otra referencia ref modelo '
    + 'producto productos equipo equipos busco buscando interesa interesado interesada dame hacer hacen hace va van vez '
    // Charla que no nombra productos: "un link de youtube", "comparación del X vs Y", "cualquiera"
    + 'link links url youtube comparacion comparar compara comparativa vs versus cualquiera cualquier ok okay listo bueno '
    + 'dale vale entonces igual mismo misma puedes puede podria podrias').split(' ');
  var VACIAS = {};
  RELLENO.forEach(function (w) { VACIAS[w] = true; });

  var GENERICAS = {};
  ('portatil portatiles laptop notebook gamer gaming pc computador torre caja chasis gabinete fuente board placa '
    + 'memoria memorias ram disco solido ssd nvme hdd monitor pantalla teclado mouse raton diadema audifonos '
    + 'microfono camara webcam silla mesa sofa disipador refrigeracion ventilador ups regulador cable adaptador '
    + 'soporte base funda morral combo tarjeta video grafica procesador').split(' ').forEach(function (w) { GENERICAS[w] = true; });

  // Tipos de producto: si el cliente nombra uno ("mouse logitech", "monitor
  // samsung"), no se le sugiere otro tipo (un micrófono, una memoria RAM).
  var TIPOS = {
    mouse: 'mouse', raton: 'mouse',
    teclado: 'teclado',
    audifonos: 'audio', audifono: 'audio', diadema: 'audio', auriculares: 'audio', headset: 'audio',
    microfono: 'microfono',
    monitor: 'monitor', pantalla: 'monitor',
    portatil: 'portatil', portatiles: 'portatil', laptop: 'portatil', notebook: 'portatil',
    silla: 'silla',
    camara: 'camara', webcam: 'camara',
    impresora: 'impresora',
    parlante: 'parlante', parlantes: 'parlante', bocina: 'parlante',
    disco: 'almacenamiento', ssd: 'almacenamiento', nvme: 'almacenamiento', hdd: 'almacenamiento',
    memoria: 'memoria', ram: 'memoria', ddr4: 'memoria', ddr5: 'memoria',
    fuente: 'fuente',
    board: 'board', placa: 'board', motherboard: 'board',
    procesador: 'procesador',
    grafica: 'grafica', rtx: 'grafica', gtx: 'grafica', video: 'grafica',
    pad: 'pad', mousepad: 'pad',
    caja: 'caja', cajas: 'caja', chasis: 'caja', gabinete: 'caja',
    consola: 'consola', consolas: 'consola', ps5: 'consola', ps4: 'consola', playstation: 'consola', xbox: 'consola', nintendo: 'consola', switch: 'consola',
    // plurales de las categorías de las listas
    teclados: 'teclado', diademas: 'audio', microfonos: 'microfono', monitores: 'monitor',
    sillas: 'silla', camaras: 'camara', boards: 'board', fuentes: 'fuente',
    procesadores: 'procesador', memorias: 'memoria', tarjetas: 'grafica'
  };
  function tiposDe(ws) {
    var t = {};
    (ws || []).forEach(function (w) { if (TIPOS[w]) t[TIPOS[w]] = true; });
    if (t.pad) delete t.mouse;           // "PAD MOUSE" no es un mouse
    if (t.consola) delete t.almacenamiento; // "PS5 Slim con disco" es consola, no disco duro
    return t;
  }

  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/(\d+)[.,](\d+)/g, '$1$2')            // 15,6 → 156 (pulgadas) y 2.349 → 2349
      .replace(/(\d+)\s*(?:pulgadas|pulg|")/g, '$1')          // 27" y 27 pulgadas → 27
      .replace(/(\d+)\s*(?:gigas?|gb)\b/g, '$1gb')            // "8500G" es un modelo, no 8500 GB
      .replace(/(\d+)\s*(tb|mb|hz|w|mah)\b/g, '$1$2')
      .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function palabras(s) {
    return norm(s).split(' ').filter(function (w) { return w && (w.length >= 2 || /\d/.test(w)) && !VACIAS[w]; });
  }

  function esCapacidad(w) {
    return /^\d+(gb|tb|mb|hz|w|mah)$/.test(w);
  }

  function indice(catalogo) {
    var prods = [], df = {};
    (catalogo || []).forEach(function (p) {
      if (!p) return;
      var nombre = String(p.name || p.nombre || '').trim();
      if (!nombre) return;
      var precio = p.precio_cop != null ? Number(p.precio_cop) : Math.round(Number(p.price) * 1000);
      var ws = palabras(nombre);
      var set = {};
      ws.forEach(function (w) { set[w] = true; });
      Object.keys(set).forEach(function (w) { df[w] = (df[w] || 0) + 1; });
      prods.push({ sku: String(p.sku == null ? '' : p.sku), nombre: nombre, precio: precio, categoria: String(p._cat || p.categoria || p.category || ''), set: set, n: Object.keys(set).length, tipos: tiposDe(Object.keys(set).concat(palabras(p._cat || p.categoria || p.category || ''))) });
    });
    var N = prods.length || 1;
    var idf = {};
    Object.keys(df).forEach(function (w) { idf[w] = Math.log(1 + N / df[w]); });
    return { prods: prods, idf: idf, N: N };
  }

  function distintiva(w, ix) {
    if (GENERICAS[w]) return false;
    // Con números (4060, 16gb, b650m) o rara en el catálogo
    // Un número suelto de uno o dos dígitos ("IdeaPad 5", "27") no basta solo.
    if (/\d/.test(w)) return w.length >= 3 && (ix.idf[w] || 0) > 0;
    return (ix.idf[w] || 0) >= Math.log(1 + ix.N / Math.max(2, ix.N * 0.12));
  }

  // Sin una palabra distintiva sola, también vale el tipo que pidió + una
  // marca ("mouse logitech", "diadema redragon"): la marca no puede estar en
  // la mitad o más del catálogo (idf > ln 3), o no dice nada.
  var IDF_MARCA = Math.log(3);

  function variantes(ix, w) {
    if (!ix._voc) ix._voc = Object.keys(ix.idf).filter(function (v) { return /\d/.test(v) && /[a-z]/.test(v); });
    return ix._voc.filter(function (v) { return v.length > w.length && v.length <= w.length + 2 && v.indexOf(w) === 0; }).slice(0, 4);
  }

  // pideTipos: tipos que nombra el mensaje completo (aunque la palabra no
  // esté en el catálogo: "audífonos" sin audífonos en la lista).
  function mejor(ix, palabrasMsg, excluir, pideTipos) {
    var top = null;
    var pidePortatil = palabrasMsg.indexOf('portatil') >= 0 || palabrasMsg.indexOf('laptop') >= 0;
    pideTipos = pideTipos || tiposDe(palabrasMsg);
    var hayTipo = Object.keys(pideTipos).length > 0;
    ix.prods.forEach(function (p) {
      if (excluir[p.sku]) return;
      var s = 0, hits = [], dist = 0, noCap = 0, noGen = 0, marcaFloja = false;
      palabrasMsg.forEach(function (w) {
        if (p.set[w]) {
          s += ix.idf[w];
          hits.push(w);
          if (distintiva(w, ix)) dist++;
          if (!esCapacidad(w)) noCap++;
          if (!GENERICAS[w] && !TIPOS[w] && !/\d/.test(w)) { noGen++; if (ix.idf[w] <= IDF_MARCA) marcaFloja = true; }
        }
      });
      if (!noCap) return;
      // ¿Es del tipo que pidió? Un producto de otro tipo no se sugiere.
      var tipoOk = false, otroTipo = false;
      if (hayTipo) {
        Object.keys(p.tipos).forEach(function (t) { if (pideTipos[t]) tipoOk = true; else otroTipo = true; });
        // Pidió un tipo: solo productos de ese tipo (por nombre o por categoría)
        if (!tipoOk) return;
      }
      if (!dist && !(tipoOk && noGen && !marcaFloja)) return;
      // Poco a favor de nombres cortos: "RTX 4060 8GB" le gana a un PC armado
      // que trae una RTX 4060 entre veinte piezas.
      var puntaje = s / Math.sqrt(Math.max(4, p.n));
      if (!pidePortatil && p.set.portatil && (p.set.ddr4 || p.set.ddr5)) puntaje *= 0.85;
      // Un combo (teclado + mouse) cuando solo pidió mouse: va después del mouse solo
      if (tipoOk && otroTipo) puntaje *= 0.8;
      if (!top || puntaje > top.s || (puntaje === top.s && p.precio < top.p.precio)) top = { p: p, s: puntaje, hits: hits };
    });
    return top;
  }

  // Un mensaje puede nombrar varias cosas ("la RTX 4060 con una fuente de
  // 550 W"): se toma la mejor coincidencia, se quitan las palabras que ya
  // explicó y se busca otra con lo que queda.
  // Lo que el cliente dice que YA TIENE no es lo que pide: "Tengo una
  // refrigeración líquida 360 y un chasis 4000D" no busca esa caja. Se quitan
  // las frases con "tengo / me queda / conservo..." que no piden nada
  // ("tengo una rtx 3060, ¿cuánto vale la 5060?" sí pide: se deja).
  var TIENE = /\b(ya tengo|tengo|me queda|me quedan|me quedo|conservo|reutilizo|cuento con|ya compre)\b/;
  var PIDE = /\b(necesito|quiero|queria|busco|cotiza\w*|cuanto|precio|vale|valen|tienen|tienes|hay|manda\w*|recomienda\w*)\b/;
  function quitarLoQueTiene(texto) {
    return String(texto || '').split(/(?<=[.;!?\n])|,\s*(?=pero\b)/i).filter(function (frase) {
      var t = norm(frase);
      return !(TIENE.test(t) && !/\bno (ya )?tengo\b/.test(t) && !PIDE.test(t));
    }).join(' ').trim();
  }

  function en(texto, ix, max) {
    if (!ix || !ix.prods.length) return [];
    texto = quitarLoQueTiene(texto);
    if (!texto) return [];
    max = max || 3;
    var restantes = [], todas = palabras(texto);
    todas.forEach(function (w) {
      if (ix.idf[w]) { if (restantes.indexOf(w) < 0) restantes.push(w); return; }
      // Un modelo escrito a medias ("b650", "a520") vale por sus variantes
      // del catálogo ("b650m", "b650e"): solo códigos con letras y números.
      if (w.length >= 4 && /\d/.test(w) && /[a-z]/.test(w)) {
        variantes(ix, w).forEach(function (v) { if (restantes.indexOf(v) < 0) restantes.push(v); });
      }
    });
    var pideTipos = tiposDe(todas);
    var out = [], excluir = {};
    var tipoPedido = Object.keys(pideTipos).length > 0;
    while (out.length < max && restantes.length) {
      var m = mejor(ix, restantes, excluir, pideTipos);
      if (!m) break;
      excluir[m.p.sku] = true;
      out.push({ sku: m.p.sku, nombre: m.p.nombre, precio: m.p.precio, categoria: m.p.categoria, puntaje: Math.round(m.s * 100) / 100, palabras: m.hits });
      // "3 mouse logitech": si el mensaje es un tipo + marca sin modelo, se
      // ofrecen varias opciones del mismo tipo con las mismas palabras.
      var soloTipoYMarca = tipoPedido && !m.hits.some(function (w) { return distintiva(w, ix) && /\d/.test(w); });
      if (!soloTipoYMarca) restantes = restantes.filter(function (w) { return m.hits.indexOf(w) < 0; });
    }
    return out;
  }

  // ¿La consulta es ambigua frente a los productos encontrados?
  // Ej.: "PS5 Slim" cuando existen "PS5 Slim con disco" y "PS5 Slim Digital",
  // y el cliente no aclaró cuál variante quiere.
  var PARES_VARIANTE = [
    [/\b(disco|lector|estandar|standard|blu ?ray)\b/, /\b(digital|sin disco|sin lector)\b/],
    [/\b(ti|super|xt)\b/, null],
    [/\b(pro|ultra|max|plus)\b/, null]
  ];
  function esAmbiguo(candidatos, texto) {
    var lista = Array.isArray(candidatos) ? candidatos : [];
    if (lista.length < 2) return { ambiguo: false, variantes: [] };
    var q = norm(texto);
    var nombres = lista.slice(0, 4).map(function (x) { return norm(x.nombre || x.name || ''); });
    // 1. Pares excluyentes clásicos (ej. disco vs digital) cuando la consulta no nombra ninguno
    for (var i = 0; i < PARES_VARIANTE.length; i++) {
      var reA = PARES_VARIANTE[i][0], reB = PARES_VARIANTE[i][1];
      if (!reB) continue;
      if (reA.test(q) || reB.test(q)) continue;
      var hayA = nombres.some(function (n) { return reA.test(n); });
      var hayB = nombres.some(function (n) { return reB.test(n); });
      if (hayA && hayB) {
        return { ambiguo: true, variantes: lista.slice(0, 4).map(function (x) { return x.nombre || x.name || ''; }) };
      }
    }
    // 2. Misma base de producto con distinta capacidad (ej. 512gb vs 1tb) sin especificarla en la consulta
    var qCap = q.match(/\b\d+(?:gb|tb)\b/g);
    if (!qCap) {
      var caps = {};
      nombres.forEach(function (n) {
        var m = n.match(/\b\d+(?:gb|tb)\b/);
        if (m) caps[m[0]] = true;
      });
      var base0 = nombres[0].replace(/\b\d+(?:gb|tb)\b/g, '').replace(/\s+/g, ' ').trim();
      var base1 = nombres[1].replace(/\b\d+(?:gb|tb)\b/g, '').replace(/\s+/g, ' ').trim();
      if (Object.keys(caps).length >= 2 && base0 && base0 === base1) {
        return { ambiguo: true, variantes: lista.slice(0, 4).map(function (x) { return x.nombre || x.name || ''; }) };
      }
    }
    return { ambiguo: false, variantes: [] };
  }

  root.DetectarProductos = { indice: indice, en: en, esAmbiguo: esAmbiguo, quitarLoQueTiene: quitarLoQueTiene, _norm: norm };
})(typeof window !== 'undefined' ? window : globalThis);
