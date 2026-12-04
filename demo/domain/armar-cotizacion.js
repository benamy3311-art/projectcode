// ============================================================
// ARMAR COTIZACIONES DESDE EL CHAT — presupuesto y 3 opciones
// ============================================================
// "¿Me arman un PC de 5 millones para jugar?" → la IA propone tres opciones
// (Ajustada, Equilibrada, Potente) con piezas REALES del catálogo y un texto
// de venta corto. Este archivo hace la parte que no es IA:
//
//   presupuesto(texto)   lee la plata que nombra el cliente ("5 millones",
//                        "4.5M", "$3.200.000", "5 palos")
//   pedido(mensajes)     ¿pidió un equipo con presupuesto? { monto, tipo, uso }
//   candidatos(o)        piezas del catálogo dentro del presupuesto, pocas por
//                        categoría y repartidas en precios (el modelo no ve
//                        todo el catálogo); primero las que hay en bodega,
//                        las demás marcadas "bajo pedido"
//   instrucciones(o)     el mensaje para la IA (perfil 'armar' de api/ai.js)
//   leer(texto, o)       valida la respuesta: solo ids que existen, totales
//                        calculados aquí con los precios del catálogo (nunca
//                        los que diga el modelo), máximo 3 opciones
//
// Globales que expone: ArmarCotizacion (también module.exports)
// Depende de: nada (se prueba en tests/armar-cotizacion.test.js)
// ============================================================
(function (root) {
  'use strict';

  // Piezas de un PC de escritorio, en el orden en que se cotizan
  var PIEZAS = ['PROCESADOR', 'BOARD', 'MEMORIA', 'ALMACENAMIENTO', 'GRÁFICA', 'FUENTE', 'CAJA', 'DISIPADOR'];
  var POR_CATEGORIA = 10;

  function C() { return root.Compatibilidad || (typeof require === 'function' ? require('./compatibilidad.js') : null); }
  // Qué pieza es, leída del nombre (domain/compatibilidad.js): las categorías
  // de las listas de precios mezclan ventiladores con fuentes, etc.
  function categoriaPieza(nombre) { var c = C(); return c ? c.pieza(nombre).cat : null; }
  function detalle(nombre) {
    var c = C(); if (!c) return '';
    var p = c.pieza(nombre), t = [];
    if (p.socket) t.push(p.socket);
    if (p.ddr) t.push(p.ddr);
    if (p.cat === 'PROCESADOR') t.push(p.video ? 'con video' : 'sin video');
    if (p.watts) t.push(p.watts + ' W');
    if (p.cat === 'GRÁFICA') t.push('consume ' + p.consumo + ' W');
    return t.join(' ');
  }

  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }

  // ── Presupuesto ──────────────────────────────────────────
  var PAL_NUM = { un: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
  var PAL_CIEN = { cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900 };

  function presupuesto(texto) {
    var t = norm(texto).replace(/\s+/g, ' ');
    // "5 millones", "4,5 millones", "un millón 800", "1 millón 800", "dos millones 500", "millón y medio", "5M"
    var m = /(?:^|[\s$])(un|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|\d+(?:[.,]\d+)?)\s*(?:y medio\s*)?(millones|millon|mill|palos|palo|m\b|mm\b)(?:\s+(?:y\s+)?(medio|media|cien|ciento|doscientos|trescientos|cuatrocientos|quinientos|seiscientos|setecientos|ochocientos|novecientos|\d{3})(?:\s*mil\b)?)?/.exec(t);
    if (m) {
      var n = PAL_NUM[m[1]] != null ? PAL_NUM[m[1]] : parseFloat(m[1].replace(',', '.'));
      if (/y medio/.test(m[0]) || m[3] === 'medio' || m[3] === 'media') n += 0.5;
      else if (m[3]) {
        var extra = PAL_CIEN[m[3]] != null ? PAL_CIEN[m[3]] : Number(m[3]);
        if (extra > 0 && extra < 1000) n += extra / 1000;
      }
      if (n > 0 && n < 100) return Math.round(n * 1000000);
    }
    var m1 = /\bmillon(?:\s+(?:y\s+)?(medio|media|cien|ciento|doscientos|trescientos|cuatrocientos|quinientos|seiscientos|setecientos|ochocientos|novecientos|\d{3})(?:\s*mil\b)?)?\b/.exec(t);
    if (m1) {
      var n1 = 1;
      if (m1[1] === 'medio' || m1[1] === 'media') n1 += 0.5;
      else if (m1[1]) {
        var ex1 = PAL_CIEN[m1[1]] != null ? PAL_CIEN[m1[1]] : Number(m1[1]);
        if (ex1 > 0 && ex1 < 1000) n1 += ex1 / 1000;
      }
      return Math.round(n1 * 1000000);
    }
    // "$3.200.000", "3'500.000", "3500000"
    var c = /\$?\s*(\d{1,3}(?:[.,']\d{3}){2,}|\d{7,9})\b/.exec(t);
    if (c) {
      var v = Number(c[1].replace(/[.,']/g, ''));
      if (v >= 500000 && v <= 99000000) return v;
    }
    // "1500 mil", "800 mil", "1.500 mil" (con punto de miles)
    var k = /(\d{1,2}[.,']\d{3}|\d{3,5})\s*mil\b/.exec(t);
    if (k) { var w = Number(k[1].replace(/[.,']/g, '')) * 1000; if (w >= 500000) return w; }
    return null;
  }

  var EQUIPO = /\b(pc|computador|computadora|equipo|torre|maquina|ensamblad[oa]|armad[oa]|armar|arma(?:n|me)?|build)\b/;
  var PORTATIL = /\b(portatil|laptop|notebook)\b/;
  var SIN_GRAFICA_RE = /\b(ya tengo (?:la |una )?(?:grafica|tarjeta de video|tarjeta grafica|gpu|video)|sin (?:tarjeta (?:de )?)?(?:grafica|gpu|video)|tengo (?:una )?(?:rtx|gtx|rx ?\d{3,4}|grafica|gpu))\b/;
  var USOS = [['gamer', /\b(jugar|juegos|gamer|gaming|fortnite|warzone|valorant)\b/], ['diseño', /\b(diseno|edicion|editar|render|autocad|blender|premiere|photoshop|arquitectura)\b/], ['oficina', /\b(oficina|estudio|estudiar|universidad|colegio|excel|word|trabajo)\b/], ['streaming', /\b(stream|streaming|transmitir)\b/]];

  function sinGrafica(texto) { return SIN_GRAFICA_RE.test(norm(texto)); }

  // Piezas que el cliente ya tiene y no hay que cotizar: "me queda la
  // refrigeración líquida y el chasis", "sin caja", "ya tengo fuente y disco".
  // Por frase: si dice que la tiene (y no "no tengo"), cada pieza nombrada en
  // esa frase sale de las opciones. → ['DISIPADOR', 'CAJA', ...]
  var TIENE_RE = /\b(ya tengo|tengo|me queda|me quedan|me quedo|conservo|reutiliz\w*|reciclo|aprovech\w*)\b/;
  var PIEZA_RE = [
    ['GRÁFICA', /\b(grafica|tarjeta de video|tarjeta grafica|gpu|rtx|gtx|rx ?\d{3,4})\b/],
    ['CAJA', /\b(chasis|caja|gabinete|case)\b/],
    ['DISIPADOR', /\b(refrigeracion|disipador|cooler|liquida|aio)\b/],
    ['FUENTE', /\b(fuente|psu)\b/],
    ['ALMACENAMIENTO', /\b(disco|ssd|nvme|m\.?2|almacenamiento)\b/],
    ['MEMORIA', /\b(ram|memoria|memorias)\b/]
  ];
  // Solo cuenta lo que viene DESPUÉS de "tengo" y antes de un "pero" o de un
  // pedido: "quiero mejorar la gráfica pero tengo 3 millones" no tiene gráfica.
  var CORTE_RE = /\b(pero|necesito|quiero|queria|busco|cotiza\w*|y quiero|solo necesito|me falta|falta)\b/;
  function yaTiene(texto) {
    var out = [];
    norm(texto).split(/[.;\n!?]+/).forEach(function (frase) {
      var sin = /\bsin\s+(?:la |el |una |un )?(\w+)/g, m, partes = [];
      while ((m = sin.exec(frase))) partes.push(m[1]);
      var tramos = [];
      var re = new RegExp(TIENE_RE.source, 'g');
      while ((m = re.exec(frase))) {
        if (/\bno (ya )?$/.test(frase.slice(0, m.index))) continue;
        var cola = frase.slice(m.index + m[0].length);
        var corte = CORTE_RE.exec(cola);
        tramos.push(corte ? cola.slice(0, corte.index) : cola);
      }
      PIEZA_RE.forEach(function (pr) {
        if (out.indexOf(pr[0]) >= 0) return;
        if (tramos.some(function (t) { return pr[1].test(t); }) || partes.some(function (w) { return pr[1].test(w); })) out.push(pr[0]);
      });
    });
    return out;
  }
  // Categorías que no van en las opciones (sinGrafica es lo mismo que tener gráfica)
  function excluidas(o) {
    var ya = (Array.isArray(o && o.yaTiene) ? o.yaTiene : []).filter(function (c) { return PIEZAS.indexOf(c) >= 0; });
    if (o && o.sinGrafica && ya.indexOf('GRÁFICA') < 0) ya.push('GRÁFICA');
    return ya;
  }

  // Mensajes del cliente (los más nuevos al final): el último que pide un
  // equipo con presupuesto. { monto, tipo: 'pc'|'portatil', uso, sinGrafica, yaTiene, texto }
  function pedido(mensajes) {
    var ms = (mensajes || []).filter(function (m) { return m && m.texto && !m.saliente && m.dir !== 'out'; });
    for (var i = ms.length - 1, vistos = 0; i >= 0 && vistos < 6; i--, vistos++) {
      var t = norm(ms[i].texto);
      var monto = presupuesto(t);
      var portatil = PORTATIL.test(t);
      var uso = '';
      // El uso puede venir en ese mensaje o en los de antes
      for (var j = i; j >= Math.max(0, i - 3) && !uso; j--) {
        var tj = norm(ms[j].texto);
        for (var u = 0; u < USOS.length; u++) if (USOS[u][1].test(tj)) { uso = USOS[u][0]; break; }
      }
      var sinGpu = false;
      for (var k = i; k >= Math.max(0, i - 3) && !sinGpu; k--) {
        if (SIN_GRAFICA_RE.test(norm(ms[k].texto))) sinGpu = true;
      }
      var esPedidoPc = EQUIPO.test(t) || (!portatil && (sinGpu || (uso && /\b(para jugar|para diseno|para editar|para stream)\b/.test(t))));
      if (!monto || !(esPedidoPc || portatil)) continue;
      var ya = [];
      if (!portatil) for (var q = i; q >= Math.max(0, i - 3); q--) yaTiene(ms[q].texto).forEach(function (c) { if (ya.indexOf(c) < 0) ya.push(c); });
      return { monto: monto, tipo: portatil ? 'portatil' : 'pc', uso: uso, sinGrafica: !portatil && (sinGpu || ya.indexOf('GRÁFICA') >= 0), yaTiene: ya, texto: ms[i].texto };
    }
    return null;
  }

  // ── Candidatos del catálogo ──────────────────────────────
  // catalogo: [{ sku, name, price (miles) }]; categoria(nombre) → categoría;
  // hay(sku) → unidades o null si no se lleva inventario.
  // oferta(p) → resultado de Oferta.calcular (domain/oferta.js): si viene, manda
  // el nivel en vez de hay. Las piezas en nivel D (sin precio confiable) no se
  // ofrecen nunca; el precio sale de la oferta, no del catalogo.
  // Cuánto puede pasarse la opción Potente: una buena opción un poco más cara
  // (3,5 M con 3 M de presupuesto) sí; el doble no.
  var MARGEN_POTENTE = 1.2;
  var ORDEN_NIVEL = { A: 0, B: 1, C: 2 };
  function candidatos(o) {
    var tope = o.monto * MARGEN_POTENTE;
    var fuera = excluidas(o);
    var cats = o.tipo === 'portatil' ? ['PORTÁTIL'] : PIEZAS.filter(function (c) { return fuera.indexOf(c) < 0; });
    var por = {};
    (o.catalogo || []).forEach(function (p) {
      var precio = Math.round(Number(p.price) * 1000);
      if (!p || !p.sku || !(precio > 0) || precio > tope) return;
      // Sin categoria propia, un PC se arma con la pieza leída del nombre
      var cat = o.categoria ? o.categoria(p.name || '') : o.tipo !== 'portatil' && C() ? categoriaPieza(p.name || '') : p._cat;
      if (cats.indexOf(cat) < 0) return;
      var hay = o.hay ? o.hay(p.sku) : null;
      if (hay === undefined) hay = null;
      var pieza = { sku: String(p.sku), nombre: String(p.name || ''), precio: precio, cat: cat, hay: hay };
      if (o.oferta) {
        var of = o.oferta(p);
        if (!of || !of.puedeDarPrecio || !(of.precio > 0) || of.precio > tope) return;
        pieza.precio = of.precio; pieza.nivel = of.nivel; pieza.frase = of.frase;
        pieza.puedeDarPrecio = true; pieza.puedeAfirmarDisponible = !!of.puedeAfirmarDisponible;
      }
      (por[cat] = por[cat] || []).push(pieza);
    });
    var out = [];
    cats.forEach(function (cat) {
      var n = o.tipo === 'portatil' ? 30 : POR_CATEGORIA;
      var todos = (por[cat] || []).sort(function (a, b) { return a.precio - b.precio; });
      // Primero lo que hay en bodega (o sin inventario llevado); si no alcanza
      // para escoger, se completa con lo que se trae bajo pedido.
      // Con niveles: A y B primero (se puede afirmar que hay), luego las de lista (C)
      var conHay = todos.filter(function (x) { return x.nivel ? x.puedeAfirmarDisponible : (x.hay === null || x.hay > 0); });
      var l = conHay.length >= Math.min(n, 4) ? conHay : todos;
      // Repartidos de barato a caro, para que haya con qué armar las tres
      var paso = l.length > n ? l.length / n : 1;
      var elegidos = [];
      for (var i = 0; i < l.length && elegidos.length < n; i += paso) elegidos.push(l[Math.floor(i)]);
      out = out.concat(elegidos);
    });
    out.forEach(function (x, i) { x.id = 'p' + (i + 1); });
    return out;
  }

  function pesos(n) { return '$' + Math.round(n).toLocaleString('es-CO'); }

  function disp(x) {
    if (x.nivel) return ' | ' + (x.nivel === 'A' ? 'en bodega' : x.nivel === 'B' ? 'confirmado hoy' : 'por confirmar');
    return x.hay === null ? '' : x.hay > 0 ? ' | en bodega' : ' | bajo pedido';
  }

  // ── Lo que se le pide a la IA ────────────────────────────
  var NOMBRE_PIEZA = { 'GRÁFICA': 'tarjeta gráfica', CAJA: 'caja', DISIPADOR: 'disipador o refrigeración', FUENTE: 'fuente', ALMACENAMIENTO: 'almacenamiento', MEMORIA: 'memoria RAM' };
  function instruccionesPc(o) {
    var ya = excluidas(o), tiene = function (c) { return ya.indexOf(c) >= 0; };
    if (!ya.length) {
      return 'Cada opción es un PC completo y compatible: un procesador, una board del mismo socket y tipo de memoria, memoria, almacenamiento, fuente suficiente y caja; la tarjeta gráfica es obligatoria si el procesador no trae video integrado (sufijo F en Intel, o Ryzen sin G) o si el uso es para jugar o diseño; incluye un DISIPADOR de la lista siempre que el procesador diga NO FAN o consuma 120 W o más. ';
    }
    var lleva = ['un procesador', 'una board del mismo socket y tipo de memoria'];
    if (!tiene('MEMORIA')) lleva.push('memoria');
    if (!tiene('ALMACENAMIENTO')) lleva.push('almacenamiento');
    if (!tiene('FUENTE')) lleva.push('fuente suficiente' + (tiene('GRÁFICA') ? ' (mínimo 600 W para cubrir la gráfica del cliente)' : ''));
    if (!tiene('CAJA')) lleva.push('caja');
    return 'El cliente YA TIENE ' + ya.map(function (c) { return NOMBRE_PIEZA[c]; }).join(', ') + ': NO incluyas eso en ninguna opción. '
      + 'Cada opción lleva ' + lleva.join(', ') + '. '
      + (tiene('GRÁFICA') ? '' : 'La tarjeta gráfica es obligatoria si el procesador no trae video integrado (sufijo F en Intel, o Ryzen sin G) o si el uso es para jugar o diseño. ')
      + (tiene('DISIPADOR') ? 'El procesador usará la refrigeración del cliente: no agregues disipador. ' : 'Incluye un DISIPADOR de la lista siempre que el procesador diga NO FAN o consuma 120 W o más. ')
      + (tiene('CAJA') ? 'La board tiene que caber en la caja del cliente: si dijo su tamaño (micro-ATX, ATX, mini-ITX), respétalo. ' : '')
      + 'En el texto de cada opción menciona en una frase que usa lo que el cliente ya tiene. ';
  }

  function instrucciones(o) {
    var esPc = o.tipo !== 'portatil';
    var sistema = 'Eres el mejor asesor de ventas de una tienda de computadores en Colombia. '
      + 'Propones exactamente 3 opciones para lo que pide el cliente, usando SOLO piezas de la lista (por su id). '
      + (esPc ? instruccionesPc(o) : 'Cada opción es un portátil de la lista. ')
      + 'Opción 1 "Ajustada": DEBE quedar igual o por debajo del presupuesto (si con gráfica dedicada no alcanza exacto dentro del tope, usa las piezas de entrada más económicas o un procesador Ryzen G con video integrado para que el cliente tenga una opción real dentro de su presupuesto). Opción 2 "Equilibrada": lo más cerca posible del presupuesto (o con la gráfica dedicada pedida si se pasa un poco). Opción 3 "Potente": puede pasarse hasta un 20 % si de verdad vale la pena (ej. 3,5 M con 3 M de presupuesto). '
      + 'Prefiere siempre las piezas "en bodega" o "confirmado hoy"; usa las "bajo pedido" o "por confirmar" solo si no hay otra forma. '
      + 'Escribe para cada opción un párrafo de 2 a 3 frases (hasta 360 caracteres) para acompañar su imagen en WhatsApp. '
      + 'Empieza por lo que el cliente podrá hacer con ese equipo y explica cómo uno o dos de los componentes elegidos le ayudan en ese uso. '
      + 'Si hay varias opciones, cuenta qué distingue a cada una con beneficios concretos. Usa un tono cálido y sobrio, en español de Colombia. '
      + 'Evita los eslóganes, las listas de piezas, las frecuencias, los emojis y las promesas de rendimiento o stock. Omite el precio y el número de cotización, que se añaden al enviar. '
      + 'Sé honesto con el alcance de cada opción: no prometas 4K (para jugar, editar o transmitir) ni calidad alta en una opción con gráfica de entrada o con video integrado. Si el cliente pidió algo que esa opción no cubre bien, dilo en media frase (ej. "sirve para ver contenido en 4K; para transmitir o jugar en 4K se queda corta"). '
      + 'Responde SOLO con JSON válido, sin nada antes ni después: {"opciones":[{"nombre":"Ajustada","ids":["p1","p4"],"texto":"..."},{"nombre":"Equilibrada",...},{"nombre":"Potente",...}]}';
    var lista = o.candidatos.map(function (x) { var d = detalle(x.nombre); return x.id + ' | ' + x.cat + ' | ' + x.nombre + (d ? ' [' + d + ']' : '') + ' | ' + pesos(x.precio) + disp(x); }).join('\n');
    var usuario = (o.deCliente === false ? 'Tope de referencia (el cliente no dio un monto): ' : 'Presupuesto del cliente: ') + pesos(o.monto) + '\n'
      + (o.uso ? 'Uso: ' + o.uso + '\n' : '')
      + 'Lo que escribió: "' + String(o.texto || '').slice(-400) + '"\n'
      + (o.loQueTiene ? 'Lo que ya tiene el cliente: "' + String(o.loQueTiene).slice(0, 200) + '"\n' : '')
      + '\n'
      + 'Piezas (id | categoría | nombre | precio | disponibilidad):\n' + lista;
    return { system: sistema, usuario: usuario };
  }

  // ── Leer y validar la respuesta ──────────────────────────
  function leer(texto, o) {
    var t = String(texto || '');
    var a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('La IA no devolvió las opciones. Intenta de nuevo.');
    var j;
    try { j = JSON.parse(t.slice(a, b + 1)); } catch (e) { throw new Error('La IA devolvió algo que no se pudo leer. Intenta de nuevo.'); }
    var porId = {};
    (o.candidatos || []).forEach(function (x) { porId[x.id] = x; });
    var opciones = (Array.isArray(j.opciones) ? j.opciones : []).slice(0, 3).map(function (op) {
      var vistos = {};
      var piezas = (Array.isArray(op.ids) ? op.ids : []).map(String).filter(function (id) {
        if (!porId[id] || vistos[id]) return false;
        vistos[id] = true;
        return true;
      }).map(function (id) { return porId[id]; });
      if (o.tipo !== 'portatil') piezas.sort(function (x, y) { return PIEZAS.indexOf(x.cat) - PIEZAS.indexOf(y.cat); });
      // La compatibilidad la decide el código, no el modelo
      var fuera = excluidas(o);
      var optsVerif = fuera.length ? { sinGrafica: fuera.indexOf('GRÁFICA') >= 0, yaTiene: fuera } : undefined;
      var verificacion = o.tipo !== 'portatil' && C() ? C().verificar(piezas, optsVerif) : { ok: true, problemas: [], avisos: [] };
      // Si el procesador no trae disipador y hay uno en los candidatos, se agrega automáticamente
      if (o.tipo !== 'portatil' && fuera.indexOf('DISIPADOR') < 0 && verificacion.avisos && verificacion.avisos.some(function (a) { return /no trae disipador/i.test(a); })) {
        var fans = (o.candidatos || []).filter(function (x) { return x.cat === 'DISIPADOR'; }).sort(function (a, b) { return a.precio - b.precio; });
        if (fans.length) {
          piezas.push(fans[0]);
          piezas.sort(function (x, y) { return PIEZAS.indexOf(x.cat) - PIEZAS.indexOf(y.cat); });
          verificacion = C() ? C().verificar(piezas, optsVerif) : verificacion;
        }
      }
      var total = piezas.reduce(function (s, x) { return s + x.precio; }, 0);
      return {
        verificacion: verificacion,
        nombre: String(op.nombre || '').slice(0, 30) || 'Opción',
        piezas: piezas,
        total: total,
        diferencia: total - o.monto,
        texto: String(op.texto || '').replace(/\s+/g, ' ').trim().slice(0, 600)
      };
    }).filter(function (op) { return op.piezas.length; });
    if (!opciones.length) throw new Error('La IA no armó opciones con productos del catálogo. Intenta de nuevo.');
    // El presupuesto manda: solo UNA opción puede pasarse, y hasta un 20 %.
    // Lo que pasa de ahí no se envía (con 3 M, una de 3,5 M sí; una de 6 M no).
    if (o.monto > 0) {
      var dentro = opciones.filter(function (op) { return op.total <= o.monto * MARGEN_POTENTE; });
      var bajo = dentro.filter(function (op) { return op.total <= o.monto; });
      var encima = dentro.filter(function (op) { return op.total > o.monto; }).sort(function (a, b) { return a.total - b.total; });
      if (encima.length > 1) {
        var elegidaEncima = bajo.length ? encima[encima.length - 1] : encima[0];
        dentro = dentro.filter(function (op) { return op.total <= o.monto || op === elegidaEncima; });
      }
      if (!dentro.length) throw new Error('Las opciones se pasaron del presupuesto. Intenta de nuevo.');
      opciones = dentro;
    }
    return opciones;
  }

  var api = { categoriaPieza: categoriaPieza, PIEZAS: PIEZAS, presupuesto: presupuesto, sinGrafica: sinGrafica, yaTiene: yaTiene, pedido: pedido, candidatos: candidatos, instrucciones: instrucciones, leer: leer };
  root.ArmarCotizacion = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
