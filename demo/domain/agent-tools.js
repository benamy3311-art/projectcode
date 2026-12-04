// ============================================================
// HERRAMIENTAS DEL ASESOR IA
// ============================================================
// Lo que el modelo puede HACER con la app, escrito como funciones puras: sin
// DOM, sin Firebase y sin fetch. Es la diferencia entre meterle el catálogo
// entero dentro del prompt (lo que hacen hoy "Cotizar competencia" y "Armar
// PC", y por eso hubo que recortarlo) y darle herramientas que consulta cuando
// las necesita: el modelo pide "boards AM5 hasta 600 mil" y acá se le responde
// con el catálogo real.
//
// Puro a propósito: este mismo archivo lo carga el navegador con un <script> y
// —cuando llegue el asesor para clientes— lo cargará la función de servidor.
// Una sola implementación, un solo lugar donde se arreglan los errores.
//
// Globales que expone (window.*):
//   AgentTools.registrar(def)              — agrega una herramienta al registro
//   AgentTools.definiciones()              — el esquema que se le manda al modelo
//   AgentTools.ejecutar(nombre, args, ctx) — corre una herramienta (Promise)
//   AgentTools.normalizarCatalogo(src, o)  — catálogo de la app -> forma interna
//   AgentTools.promptSistema(opts)         — las reglas del asistente
//   AgentTools._buscar(...)                — expuesto para los tests
//
// UNIDADES: el catálogo en memoria de la app va en MILES de COP y el JSON
// publicado va en COP completo. Todo lo que sale de acá va en COP completo y
// en un campo que lo dice (precio_cop), porque el modelo no puede adivinar la
// unidad y un cero de más es una cotización perdida.
//
// Depende de: nada.
// ============================================================
(function (root) {
  'use strict';

  var HERRAMIENTAS = {};

  // ── Texto ───────────────────────────────────────────────────

  // Minúsculas, sin tildes y sin puntuación: "Board ASUS PRIME B650M-A" y
  // "board asus prime b650m a" tienen que ser lo mismo al comparar.
  function norm(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/(\d)[,.](\d)/g, '$1$2')
      .replace(/\bryz\b/g, 'ryzen')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  var VACIAS = { de: 1, del: 1, la: 1, el: 1, los: 1, las: 1, un: 1, una: 1, para: 1, con: 1, sin: 1, por: 1, que: 1, y: 1, o: 1, en: 1, mas: 1, muy: 1, algo: 1, tenga: 1, quiero: 1, busco: 1, necesito: 1 };

  function tokens(s) {
    // "tarjeta madre" / "placa madre" es la board, no una tarjeta de video
    var out = [], parts = norm(s).replace(/\b(tarjeta|placa) madre\b/g, 'board').split(' ');
    for (var i = 0; i < parts.length; i++) {
      var t = parts[i];
      if (!t || VACIAS[t]) continue;
      if (t.length < 2 && !/\d/.test(t)) continue;
      out.push(singular(t));
    }
    return out;
  }

  // "gamers" -> "gamer", "teclados" -> "teclado", "monitores" -> "monitor".
  // Como la búsqueda acepta prefijos, la forma corta sigue encontrando la
  // larga. No toca modelos con números ni palabras que ya nombran categoría.
  function singular(t) {
    if (t.length < 5 || /\d/.test(t) || /(ss|us|is)$/.test(t)) return t;
    if (CAT_DE_PALABRA && CAT_DE_PALABRA[t]) return t;
    if (/[rlnd]es$/.test(t) && t.length >= 6) return t.slice(0, -2);
    if (/s$/.test(t)) return t.slice(0, -1);
    return t;
  }

  // Palabras con las que un cliente (o el modelo) nombra una categoría.
  // `g` son nombres genéricos de la categoría (suman puntos aunque no estén
  // escritos en el nombre del producto); `p` incluye además marcas o tecnologías
  // que permiten deducir la categoría pero sí deben aparecer en el producto.
  var SINONIMOS = [
    { cat: 'GRÁFICA',        g: ['grafica', 'gpu', 'video', 'tarjeta'], p: ['grafica', 'gpu', 'video', 'tarjeta', 'rtx', 'gtx', 'radeon', 'geforce'] },
    { cat: 'PROCESADOR',     g: ['procesador', 'cpu'], p: ['procesador', 'cpu', 'ryzen', 'core', 'intel', 'amd'] },
    { cat: 'BOARD',          g: ['board', 'motherboard', 'placa', 'madre', 'tarjeta madre', 'mainboard'], p: ['board', 'motherboard', 'placa', 'madre', 'tarjeta madre', 'mainboard'] },
    { cat: 'MEMORIA',        g: ['memoria', 'ram'], p: ['memoria', 'ram', 'ddr4', 'ddr5'] },
    { cat: 'ALMACENAMIENTO', g: ['disco', 'almacenamiento'], p: ['disco', 'ssd', 'nvme', 'hdd', 'almacenamiento', 'm2'] },
    { cat: 'FUENTE',         g: ['fuente', 'psu', 'poder', 'vatios'], p: ['fuente', 'psu', 'poder', 'vatios'] },
    { cat: 'CAJA',           g: ['caja', 'chasis', 'gabinete', 'torre', 'case'], p: ['caja', 'chasis', 'gabinete', 'torre', 'case'] },
    { cat: 'DISIPADOR',      g: ['disipador', 'cooler'], p: ['disipador', 'cooler', 'refrigeracion', 'ventilador', 'aio'] },
    { cat: 'MONITOR',        g: ['monitor', 'pantalla'], p: ['monitor', 'pantalla'] },
    { cat: 'PORTÁTIL',       g: ['portatil', 'laptop', 'notebook'], p: ['portatil', 'laptop', 'notebook'] },
    { cat: 'TECLADO',        g: ['teclado'], p: ['teclado'] },
    { cat: 'MOUSE',          g: ['mouse', 'raton'], p: ['mouse', 'raton'] },
    { cat: 'AUDÍFONOS',      g: ['audifonos', 'diadema', 'headset', 'auriculares'], p: ['audifonos', 'diadema', 'headset', 'auriculares'] },
    { cat: 'ENSAMBLADO',     g: ['equipo', 'computador', 'pc', 'torre armada', 'ensamblado', 'armado', 'armada', 'escritorio'], p: ['equipo', 'computador', 'pc', 'torre armada', 'ensamblado', 'armado', 'armada', 'escritorio'] }
  ];

  var CAT_DE_PALABRA = (function () {
    var m = {};
    for (var i = 0; i < SINONIMOS.length; i++) {
      for (var j = 0; j < SINONIMOS[i].p.length; j++) m[norm(SINONIMOS[i].p[j])] = SINONIMOS[i].cat;
    }
    return m;
  })();

  var GENERICO_DE_PALABRA = (function () {
    var m = {};
    for (var i = 0; i < SINONIMOS.length; i++) {
      var gs = SINONIMOS[i].g || [];
      for (var j = 0; j < gs.length; j++) m[norm(gs[j])] = SINONIMOS[i].cat;
    }
    return m;
  })();

  /** Categoría que sugiere un texto libre, o '' si no sugiere ninguna. */
  function categoriaDeTexto(txt) {
    var ts = tokens(txt);
    for (var i = 0; i < ts.length; i++) if (CAT_DE_PALABRA[ts[i]]) return CAT_DE_PALABRA[ts[i]];
    return '';
  }

  // ── Catálogo ────────────────────────────────────────────────

  function enriquecerTexto(nombre, categoria, extra) {
    var base = norm(nombre) + (extra ? ' ' + norm(extra) : '');
    var tags = [];
    if (/\b(a620|b650|b840|b850|x670|x870)[a-z0-9]*\b/.test(base) || (/\b[24]?ddr5\b/.test(base) && /\bryzen\b/.test(base))) tags.push('am5');
    if (/\b(a320|a520|b450|b550|x570)[a-z0-9]*\b/.test(base) || (/\b[24]?ddr4\b/.test(base) && /\bryzen\b/.test(base))) tags.push('am4');
    if (/\b(h610|b660|b760|z690|z790)[a-z0-9]*\b/.test(base) || /\b(xii|xiii|xiv)\b/.test(base)) tags.push('lga1700');
    if (/\b(b860|z890)[a-z0-9]*\b/.test(base)) tags.push('lga1851');
    if (/\b([24]ddr5|d5)\b/.test(base)) tags.push('ddr5');
    if (/\b([24]ddr4|d4)\b/.test(base)) tags.push('ddr4');
    var mGb = base.match(/\b(\d{1,3})g\b/g);
    if (mGb) {
      for (var k = 0; k < mGb.length; k++) tags.push(mGb[k] + 'b');
    }
    var mTb = base.match(/\b(\d{1,2})\s*teras?\b/);
    if (mTb) {
      tags.push(mTb[1] + 'tb');
      if (/\bsata\b/.test(base) && !/\b(ssd|solido)\b/.test(base)) tags.push('hdd disco duro');
    }
    if (/\bgaming\b/.test(base) || (categoria === 'PORTÁTIL' && /\b(rtx|gtx|tuf|rog|legion|loq|katana|cyborg|nitro|omen|victus)\b/.test(base))) tags.push('gamer gaming');
    if (/\bgamer\b/.test(base)) tags.push('gaming');
    // Periféricos de marca o serie gamer que no dicen "gamer" en el nombre
    // (G203, G305, G PRO, Legion M220, T-Dagger...).
    if (tags.indexOf('gamer gaming') === -1 && !/\bgamer\b/.test(base) && /mouse|teclado|audifono|diadema|perifer|combo|headset/.test(norm(categoria) + ' ' + base)
      && (/\b(redragon|t ?dagger|cougar|razer|hyperx|corsair|steelseries|glorious|xpg|aorus|rog|legion|predator|fantech|marvo|havit|motospeed|vsg|nitro|tuf)\b/.test(base)
        || (/\blogitech\b/.test(base) && /\bg ?(\d{3}[a-z]?|pro)\b/.test(base)))) tags.push('gamer gaming');
    if (categoria === 'MONITOR') {
      if (/\b4k\b/.test(base) && !/\buhd\b/.test(base)) tags.push('uhd');
      if (/\buhd\b/.test(base) && !/\b4k\b/.test(base)) tags.push('4k');
      if (/\b2k\b/.test(base) && !/\bqhd\b/.test(base)) tags.push('qhd');
      if (/\bqhd\b/.test(base) && !/\b2k\b/.test(base)) tags.push('2k');
      if (/\b(proart|ultrafine|dci ?p3|profesional|creator|srgb|adobe)\b/.test(base)) {
        tags.push('profesional diseno color colores fotografia edicion creadores srgb gama alta premium');
      } else if (/\b(4k|5k|uhd|oled|qd ?oled|woled|rog)\b/.test(base)) {
        tags.push('gama alta premium');
      }
    }
    if (categoria === 'PORTÁTIL' && /\b(rtx ?(40[6789]0|50[6789]0)|oled|macbook|proart|legion|rog|zenbook|omen)\b/.test(base)) {
      tags.push('gama alta premium profesional diseno');
    }
    if (/\b(ergo|ergonomic|ergonomico|ergonomica|vertical|wave keys)\b/.test(base)) {
      tags.push('ergonomico ergonomica ergo postura tendinitis');
    }
    if (/\b(silent|pebble|wave keys|mk295|mk470|mk540|mk880|pop icon)\b/.test(base)) {
      tags.push('silencioso silenciosa oficina inalambrico');
    }
    if (categoria === 'MOUSE' && /\bleft\b/.test(base)) {
      tags.push('zurdo zurdos izquierdo izquierda');
    }
    if (/^silla\b/.test(base)) {
      if (/\b(speeder|stryder|terminator|t3 rush|tc100|ergo|malla|mesh)\b/.test(base)) {
        tags.push('ergonomica ergonomico postura lumbar oficina');
      } else {
        tags.push('oficina postura');
      }
    }
    if (/\bsoporte\s+monitor\b/.test(base)) {
      tags.push('brazo ergonomico postura');
    }
    if (categoria === 'ENSAMBLADO') tags.push('torre');
    if (categoria === 'DISIPADOR' && /\b(refrigeracion|coreliquid|poseidon|nautilus|vortex|symphony|skeleton)\b/.test(base)) tags.push('liquida aio');
    if (/\b(camara|webcam)\b/.test(base)) tags.push('camara web webcam');
    if (/\b(game\s*pad|joystick)\b/.test(base)) tags.push('gamepad control mando');
    if (/\bpasta\s+refrigerante\b/.test(base)) tags.push('termica pasta termica');
    return base + (tags.length ? ' ' + tags.join(' ') : '');
  }

  /**
   * Pasa el catálogo de la app a la forma que consumen las herramientas.
   * opts.unidad: 'miles' (catálogo en memoria) | 'cop' (JSON publicado).
   */
  function normalizarCatalogo(src, opts) {
    opts = opts || {};
    var factor = opts.unidad === 'cop' ? 1 : 1000;
    var out = [];
    for (var i = 0; i < (src || []).length; i++) {
      var p = src[i];
      if (!p) continue;
      var nombre = String(p.name || p.nombre || '').trim();
      if (!nombre) continue;
      var precio = Math.round(Number(p.price != null ? p.price : p.precio) * factor);
      if (!isFinite(precio) || precio <= 0) continue;
      var categoria = String(p._cat || p.cat || p.category || 'ADICIONAL');
      var n = enriquecerTexto(nombre, categoria, p._extra || p.cat || p.category || '');
      out.push({
        sku: String(p.sku == null ? '' : p.sku),
        nombre: nombre,
        categoria: categoria,
        precio_cop: precio,
        _n: n,
        _w: n.split(' ')
      });
    }
    return out;
  }

  // ── Búsqueda ────────────────────────────────────────────────

  var LIMITE_DEF = 8, LIMITE_MAX = 25;
  var BLANDAS = {
    gamer: 1, gaming: 1, rgb: 1, inalambrico: 1, bluetooth: 1, economico: 1, barato: 1, bueno: 1, mejor: 1, profesional: 1,
    gama: 1, alta: 1, media: 1, baja: 1, premium: 1, tope: 1, diseno: 1, color: 1, colores: 1, edicion: 1, fotografia: 1, creadores: 1, srgb: 1, oficina: 1, estudio: 1,
    ergonomico: 1, ergonomica: 1, postura: 1, lumbar: 1, tendinitis: 1, silencioso: 1, silenciosa: 1, espanol: 1
  };
  var INTENCION_ALTA = { alta: 1, premium: 1, tope: 1, profesional: 1, diseno: 1, color: 1, colores: 1, edicion: 1, fotografia: 1, creadores: 1, srgb: 1, '4k': 1, '5k': 1, oled: 1, proart: 1 };
  var INTENCION_BAJA = { economico: 1, barato: 1, baja: 1 };

  function coincideToken(prod, t) {
    var ws = prod._w || (prod._n ? prod._n.split(' ') : []);
    for (var i = 0; i < ws.length; i++) {
      if (ws[i] === t) return 3;
    }
    if (t.length < 2) return 0;
    var tieneDigito = /\d/.test(t);
    for (var j = 0; j < ws.length; j++) {
      var w = ws[j];
      if (!tieneDigito) {
        if (t.length >= 3 && w.indexOf(t) === 0) return 2;
      } else {
        if (w.indexOf(t) === 0 || (t.length >= 3 && w.indexOf(t) !== -1)) return 2;
      }
    }
    return 0;
  }

  function puntaje(prod, ts) {
    if (!ts.length) return 1;
    var hits = 0, score = 0;
    for (var i = 0; i < ts.length; i++) {
      var t = ts[i];
      var catGen = GENERICO_DE_PALABRA[t];
      var catToken = CAT_DE_PALABRA[t];
      var m = coincideToken(prod, t);
      if (catGen && catGen === prod.categoria) {
        hits++;
        score += 4;
      } else if (m) {
        var esComboOPc = prod.categoria === 'PERIFÉRICOS' || prod.categoria === 'ENSAMBLADO';
        // "memoria portatil", "disco portatil": piezas PARA portátil, no el portátil
        if (catGen === 'PORTÁTIL' && (prod.categoria === 'MEMORIA' || prod.categoria === 'ALMACENAMIENTO')) esComboOPc = true;
        if (catGen && prod.categoria && prod.categoria !== 'ADICIONAL' && !esComboOPc && catGen !== prod.categoria) return 0;
        if (catToken && prod.categoria && prod.categoria !== 'ADICIONAL' && !esComboOPc && catToken !== prod.categoria && !/\d/.test(t)) continue;
        hits++;
        score += m;
      } else if (/\d/.test(t)) {
        // Si la consulta pide un modelo, capacidad, potencia o generación concreta (ej. "4060", "8500g", "7", "1tb", "am5") y no está, descartar.
        return 0;
      }
    }
    var minHits = ts.length <= 2 ? ts.length : ts.length - 1;
    if (hits < minHits) return 0;
    if (prod.categoria === 'MEMORIA' && /^portatil\b/.test(prod._n) && ts.indexOf('portatil') === -1 && ts.indexOf('laptop') === -1) {
      score = Math.max(1, score - 1);
    }
    return score;
  }

  function buscar(catalogo, args) {
    args = args || {};
    var ts = tokens(args.consulta || '');
    var cat = norm(args.categoria || '');
    var min = Number(args.precio_min) > 0 ? Number(args.precio_min) : 0;
    var max = Number(args.precio_max) > 0 ? Number(args.precio_max) : Infinity;
    var limite = Math.min(Math.max(parseInt(args.limite, 10) || LIMITE_DEF, 1), LIMITE_MAX);

    var hallados = [];
    for (var i = 0; i < catalogo.length; i++) {
      var p = catalogo[i];
      if (p.precio_cop < min || p.precio_cop > max) continue;
      if (cat && norm(p.categoria) !== cat) continue;
      var s = puntaje(p, ts);
      if (!s) continue;
      hallados.push({ p: p, s: s });
    }
    // "mouse gamer" sin ningún resultado: el modificador (gamer, rgb,
    // inalámbrico...) deja de ser obligatorio y solo ordena.
    if (!hallados.length && ts.length >= 2) {
      var duros = ts.filter(function (t) { return !BLANDAS[t]; });
      if (duros.length && duros.length < ts.length) {
        var vistos = {};
        for (var h = 0; h < hallados.length; h++) vistos[hallados[h].p.sku + '|' + hallados[h].p.nombre] = 1;
        for (var i2 = 0; i2 < catalogo.length; i2++) {
          var p2 = catalogo[i2];
          if (vistos[p2.sku + '|' + p2.nombre]) continue;
          if (p2.precio_cop < min || p2.precio_cop > max) continue;
          if (cat && norm(p2.categoria) !== cat) continue;
          var s2 = puntaje(p2, duros);
          if (s2) hallados.push({ p: p2, s: s2 - 1 });
        }
      }
    }
    var orden = String(args.orden || '').toLowerCase().trim();
    var pideBaja = ts.some(function (t) { return !!INTENCION_BAJA[t]; });
    var pideAlta = !pideBaja && ts.some(function (t) { return !!INTENCION_ALTA[t]; });
    if (!orden) orden = pideAlta ? 'precio_desc' : 'precio_asc';

    // Rango real de precios de TODAS las coincidencias (no solo las devueltas)
    var precioMinHallado = 0, precioMaxHallado = 0;
    for (var m = 0; m < hallados.length; m++) {
      var pr = hallados[m].p.precio_cop;
      if (!precioMinHallado || pr < precioMinHallado) precioMinHallado = pr;
      if (pr > precioMaxHallado) precioMaxHallado = pr;
    }

    if (orden === 'precio_desc') {
      hallados.sort(function (a, b) { return b.s - a.s || b.p.precio_cop - a.p.precio_cop; });
    } else {
      // Mejor coincidencia primero y, a igual coincidencia, lo más barato
      hallados.sort(function (a, b) { return b.s - a.s || a.p.precio_cop - b.p.precio_cop; });
    }

    var elegidos = hallados;
    // Modo 'variado': cuando hay muchas referencias con precios muy distintos
    // (ej. 30 monitores de $289k a $3,8M) y el cliente no pidió económico ni gama alta,
    // reparte la muestra desde entrada hasta gama alta en vez de mostrar solo lo más barato.
    if (orden === 'variado' && hallados.length > limite && precioMinHallado > 0 && precioMaxHallado / precioMinHallado >= 2.2) {
      var topS = hallados[0].s;
      var pool = hallados.filter(function (x) { return x.s >= topS - 1; });
      if (pool.length > limite) {
        pool.sort(function (a, b) { return a.p.precio_cop - b.p.precio_cop; });
        var muestra = [];
        var usados = {};
        for (var idx = 0; idx < limite; idx++) {
          var pos = limite === 1 ? 0 : Math.round(idx * (pool.length - 1) / (limite - 1));
          while (pos < pool.length && usados[pos]) pos++;
          if (pos < pool.length) {
            usados[pos] = 1;
            muestra.push(pool[pos]);
          }
        }
        elegidos = muestra;
      }
    }

    var productos = [];
    for (var k = 0; k < elegidos.length && k < limite; k++) {
      var q = elegidos[k].p;
      productos.push({ sku: q.sku, nombre: q.nombre, categoria: q.categoria, precio_cop: q.precio_cop });
    }
    return {
      total_encontrados: hallados.length,
      mostrando: productos.length,
      precio_min_encontrado: precioMinHallado,
      precio_max_encontrado: precioMaxHallado,
      orden_usado: orden,
      productos: productos,
      moneda: 'COP',
      nota: 'precio_cop está en pesos colombianos e incluye IVA. No sumes IVA ni conviertas.',
      sin_resultados: hallados.length === 0,
      pista: hallados.length === 0
        ? 'No hay nada así en el catálogo de esta tienda. Prueba con menos palabras o con otra categoría; si de verdad no existe, dilo y usa registrar_faltante.'
        : undefined
    };
  }

  // ── Registro de herramientas ────────────────────────────────

  /**
   * def = { nombre, descripcion, parametros, requeridos, ejecutar(args, ctx) }
   * `parametros` es un JSON Schema de propiedades; el proxy lo traduce al
   * formato de cada proveedor.
   */
  function registrar(def) {
    if (!def || !def.nombre || typeof def.ejecutar !== 'function') {
      throw new Error('AgentTools.registrar: falta nombre o ejecutar');
    }
    HERRAMIENTAS[def.nombre] = def;
    return def.nombre;
  }

  function definiciones(filtro) {
    var out = [];
    for (var k in HERRAMIENTAS) {
      if (!HERRAMIENTAS.hasOwnProperty(k)) continue;
      var d = HERRAMIENTAS[k];
      if (filtro && filtro.indexOf(k) === -1) continue;
      out.push({
        nombre: d.nombre,
        descripcion: d.descripcion || '',
        parametros: {
          type: 'object',
          properties: d.parametros || {},
          required: d.requeridos || []
        }
      });
    }
    return out;
  }

  function ejecutar(nombre, args, ctx) {
    var d = HERRAMIENTAS[nombre];
    if (!d) return Promise.resolve({ error: 'No existe la herramienta "' + nombre + '".' });
    return Promise.resolve()
      .then(function () { return d.ejecutar(args || {}, ctx || {}); })
      .catch(function (e) {
        // El error vuelve como resultado, no como excepción: el modelo tiene
        // que poder decirle a la persona que eso falló y seguir la conversación.
        return { error: (e && e.message) ? e.message : 'Falló la herramienta ' + nombre };
      });
  }

  // ── Las tres herramientas puras ─────────────────────────────

  registrar({
    nombre: 'buscar_productos',
    descripcion: 'Busca en el catálogo de precios de la tienda. Es la ÚNICA fuente de precios y de qué productos existen. Úsala antes de recomendar cualquier cosa.',
    parametros: {
      consulta: { type: 'string', description: 'Palabras clave: modelo, marca, capacidad. Ej: "board am5 ddr5", "rtx 5070", "ssd 1tb nvme".' },
      categoria: { type: 'string', description: 'Filtro exacto de categoría. Ej: BOARD, PROCESADOR, MEMORIA, ALMACENAMIENTO, GRÁFICA, FUENTE, CAJA, DISIPADOR, MONITOR, PORTÁTIL.' },
      precio_min: { type: 'number', description: 'Precio mínimo en pesos colombianos.' },
      precio_max: { type: 'number', description: 'Precio máximo en pesos colombianos.' },
      orden: { type: 'string', description: 'Cómo ordenar: variado (mezcla gamas), precio_desc (gama alta primero), precio_asc (más económico primero).' },
      limite: { type: 'number', description: 'Cuántos productos devolver (1 a 25, por defecto 8).' }
    },
    requeridos: [],
    ejecutar: function (args, ctx) {
      var catalogo = ctx.catalogo || [];
      // Si no mandó categoría pero la consulta la nombra, se usa igual: filtra
      // el ruido sin que el modelo tenga que conocer los nombres internos.
      if (!args.categoria && args.consulta) {
        var sugerida = categoriaDeTexto(args.consulta);
        if (sugerida) {
          var conCat = buscar(catalogo, { consulta: args.consulta, categoria: sugerida, precio_min: args.precio_min, precio_max: args.precio_max, orden: args.orden, limite: args.limite });
          if (!conCat.sin_resultados) return conCat;
        }
      }
      return buscar(catalogo, args);
    }
  });

  registrar({
    nombre: 'detalle_producto',
    descripcion: 'Trae el detalle de un producto por SKU, incluidos los componentes cuando es un equipo ensamblado. Úsala cuando el cliente pregunte por características.',
    parametros: {
      sku: { type: 'string', description: 'El SKU tal como lo devolvió buscar_productos.' }
    },
    requeridos: ['sku'],
    ejecutar: function (args, ctx) {
      var catalogo = ctx.catalogo || [];
      var sku = String(args.sku == null ? '' : args.sku).trim();
      var p = null;
      for (var i = 0; i < catalogo.length; i++) {
        if (catalogo[i].sku === sku) { p = catalogo[i]; break; }
      }
      if (!p) return { encontrado: false, pista: 'Ese SKU no está en el catálogo activo. Busca de nuevo con buscar_productos.' };
      var out = {
        encontrado: true,
        sku: p.sku, nombre: p.nombre, categoria: p.categoria, precio_cop: p.precio_cop,
        moneda: 'COP',
        nota: 'El nombre es la única ficha técnica confiable. No agregues especificaciones que no estén ahí.'
      };
      // La app sabe desarmar el nombre de un ensamblado en sus piezas; si quien
      // llama pasó ese ayudante, se aprovecha.
      if (typeof ctx.componentes === 'function') {
        try {
          var comps = ctx.componentes(p.nombre, p.categoria);
          if (comps && comps.length) out.componentes = comps;
        } catch (e) { /* un nombre raro no puede tumbar la respuesta */ }
      }
      return out;
    }
  });

  var TEMAS = {
    garantia: 'garantia', garantias: 'garantia',
    horarios: 'horarios', horario: 'horarios',
    ubicacion: 'ubicacion', direccion: 'ubicacion',
    pagos: 'pagos', pago: 'pagos',
    envios: 'envios', envio: 'envios'
  };

  registrar({
    nombre: 'info_tienda',
    descripcion: 'Datos de la tienda que configuró el administrador: garantía, horarios, ubicación, formas de pago y envíos. Úsala en vez de suponer.',
    parametros: {
      tema: { type: 'string', description: 'garantía, horarios, ubicación, pagos, envíos o "todo".' }
    },
    requeridos: [],
    ejecutar: function (args, ctx) {
      var cfg = ctx.cfg || {};
      var datos = {
        empresa: cfg.empresa || '',
        garantia: cfg.garantia || '',
        horarios: cfg.horarios || '',
        ubicacion: cfg.ubicacion || '',
        pagos: cfg.pagos || '',
        envios: cfg.envios || '',
        glosario: cfg.glosario || '',
        extra: cfg.iaExtra || ''
      };
      var tema = TEMAS[norm(args.tema || '')];
      if (tema) {
        var r = { tema: tema, valor: datos[tema] };
        if (!r.valor) r.pista = 'La tienda no configuró ese dato. Dile al cliente que lo confirma un asesor; no lo inventes.';
        return r;
      }
      return datos;
    }
  });

  // ── El libreto del asistente ────────────────────────────────

  function fechaLarga(d) {
    var meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    return d.getDate() + ' de ' + meses[d.getMonth()] + ' de ' + d.getFullYear();
  }

  /**
   * opts = { modo: 'asesor' | 'cliente', cfg, hoy: Date, lista: 'Lista 1', asesor: 'Nombre' }
   * El modo cliente es más estricto: no negocia, no promete y escala.
   */
  function promptSistema(opts) {
    opts = opts || {};
    var cfg = opts.cfg || {};
    var modoCliente = opts.modo === 'cliente';
    var tienda = cfg.empresa || 'la tienda';
    var L = [];

    L.push(modoCliente
      ? 'Eres el asistente virtual de ' + tienda + ', una tienda de tecnología en Colombia. Atiendes a un cliente.'
      : 'Eres el copiloto de ventas de ' + tienda + ', una tienda de tecnología en Colombia. Le hablas al asesor que está atendiendo, no al cliente.');
    L.push('Hoy es ' + fechaLarga(opts.hoy || new Date()) + '.');
    L.push('');
    L.push('REGLAS QUE NO SE ROMPEN:');
    L.push('- Los precios y la existencia de un producto salen SOLO de las herramientas. Nunca de tu memoria.');
    L.push('- Antes de recomendar o de dar un precio, busca. Si la búsqueda no devuelve nada, dilo con todas las letras: "eso no lo tenemos en la lista".');
    L.push('- precio_cop está en pesos colombianos e incluye IVA. No sumes IVA, no conviertas a dólares, no redondees hacia arriba.');
    L.push('- No inventes especificaciones. Lo único confiable es el nombre del producto.');
    L.push('- Disponibilidad: si el producto trae nivel y frase, usa esa frase tal cual (A en bodega, B confirmado hoy, C solo precio de lista: no afirmes que hay unidades, D sin precio: no des precio). Sin nivel, no prometas tiempos de entrega ni afirmes que hay unidades: el catálogo es de precios, no de inventario.');
    if (modoCliente) {
      L.push('- Preséntate como asistente automático la primera vez que escribas. No te hagas pasar por una persona.');
      L.push('- No negocies descuentos ni precios especiales. Si insisten, pasa la conversación a un asesor.');
      L.push('- Garantías, reclamos, facturas y devoluciones son SIEMPRE de un asesor humano: escala.');
    } else {
      L.push('- El asesor decide qué se envía. Tú armas y propones; no hables como si le escribieras al cliente salvo que te lo pidan.');
    }
    L.push('');
    L.push('CÓMO ARMAR UN EQUIPO:');
    L.push('- Busca pieza por pieza, por categoría, en vez de pedir todo de una.');
    L.push('- Revisa compatibilidad: el socket de la board tiene que ser el mismo del procesador, la RAM tiene que ser de la generación de la board (DDR4 con DDR4, DDR5 con DDR5) y la fuente tiene que alcanzar para la gráfica.');
    L.push('- Un equipo completo lleva procesador, board, memoria, almacenamiento, fuente y chasis. La gráfica dedicada va si el uso lo pide.');
    L.push('- Suma los precios y dilo. Si te dieron presupuesto, no lo pases.');
    L.push('');
    L.push(modoCliente
      ? 'TONO: como un vendedor colombiano por WhatsApp, cercano y natural, en español neutro: no fuerces modismos ni jerga. Dos o tres frases por respuesta. Sin emojis.'
      : 'TONO: directo y corto, de compañero de trabajo, en español neutro. Sin rodeos ni emojis.');

    var negocio = [];
    if (cfg.garantia) negocio.push('Garantía: ' + cfg.garantia);
    if (cfg.horarios) negocio.push('Horarios: ' + cfg.horarios);
    if (cfg.ubicacion) negocio.push('Ubicación: ' + cfg.ubicacion);
    if (cfg.pagos) negocio.push('Formas de pago: ' + cfg.pagos);
    if (cfg.envios) negocio.push('Envíos: ' + cfg.envios);
    if (cfg.glosario) negocio.push('Glosario de abreviaturas del catálogo: ' + cfg.glosario);
    if (cfg.iaExtra) negocio.push(cfg.iaExtra);
    if (negocio.length) {
      L.push('');
      L.push('DATOS DE LA TIENDA:');
      L.push(negocio.join('\n'));
    }
    if (opts.lista) {
      L.push('');
      L.push('Lista de precios activa: ' + opts.lista + '.');
    }
    return L.join('\n');
  }

  // ¿De cuáles productos habla un texto? Un producto cuenta si el texto trae
  // alguna palabra de su nombre que ningún otro de la lista tiene ("azul",
  // "m908", "g502"). Sirve para no mandar la comparativa de 5 colores cuando
  // la respuesta es sobre uno solo.
  function productosMencionados(texto, productos) {
    var lista = Array.isArray(productos) ? productos : [];
    var enTexto = {};
    norm(texto).split(' ').forEach(function (w) { if (w) enTexto[w] = 1; });
    var cuenta = {};
    var palabras = lista.map(function (p) {
      var ws = {};
      norm(p && (p.nombre || p.name)).split(' ').forEach(function (w) { if (w.length >= 3 || /\d/.test(w)) ws[w] = 1; });
      Object.keys(ws).forEach(function (w) { cuenta[w] = (cuenta[w] || 0) + 1; });
      return ws;
    });
    return lista.filter(function (p, i) {
      return Object.keys(palabras[i]).some(function (w) {
        if (cuenta[w] !== 1 || !enTexto[w]) return false;
        return !VACIAS[w];
      });
    });
  }

  root.AgentTools = {
    productosMencionados: productosMencionados,
    registrar: registrar,
    definiciones: definiciones,
    ejecutar: ejecutar,
    normalizarCatalogo: normalizarCatalogo,
    promptSistema: promptSistema,
    categoriaDeTexto: categoriaDeTexto,
    // Para los tests y para quien quiera buscar sin pasar por el registro.
    _buscar: buscar,
    _norm: norm,
    _tokens: tokens
  };
})(typeof window !== 'undefined' ? window : globalThis);
