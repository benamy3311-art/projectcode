// ============================================================
// VERIFICAR QUE EL TEXTO DIGA LO QUE LA COTIZACIÓN TRAE
// ============================================================
// El modelo escribe el mensaje que acompaña una cotización y las respuestas
// sobre ella. Puede decir "con gráfica dedicada" de una torre sin tarjeta.
// Este revisor lo comprueba en código, antes de enviar: extrae lo que el
// texto afirma de las piezas (tarjeta de video, modelos de tarjeta y de
// procesador, capacidades de memoria y almacenamiento) y lo compara con las
// piezas reales. Lo que no esté respaldado se marca.
//
//   revisar(texto, piezas)  → { ok, problemas: [{ frase, motivo }], limpio }
//        piezas: lista de textos "CATEGORÍA: nombre" (o una lista de listas,
//        una por opción: basta con que UNA opción respalde la afirmación).
//        limpio: el texto sin las frases con problemas.
//   mensajeCorreccion(problemas, piezas) → instrucción para que el modelo
//        reescriba usando solo las piezas reales.
//
// No juzga ofertas ni negaciones: "sin tarjeta dedicada" o "si quieres te
// sumo una RTX 5060" no son afirmaciones de lo que la cotización trae.
//
// Globales que expone: VerificarTexto (también module.exports)
// Depende de: nada (se prueba en tests/verificar-texto.test.js)
// ============================================================
(function (root) {
  'use strict';

  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }
  function compacto(s) { return norm(s).replace(/[^a-z0-9]+/g, ''); }

  // Lo que la frase NO afirma sobre la cotización: negaciones, ofertas y condicionales
  var NO_AFIRMA_RE = /\b(sin\s+(tarjeta|grafica|video|gpu|rtx|gtx|dedicad)|no\s+(trae|incluye|lleva|tiene|viene|cuenta|es\s+necesari)|si\s+(quieres|prefieres|deseas|necesitas|buscas|vas|te\s+interesa)|te\s+(sumo|agrego|anado|cambio|ofrezco|puedo)|puedo\s+(sumar|agregar|anadir|cambiar|ofrecer)|podrias|podria|conviene|convendria|recomiendo\s+(subir|sumar|agregar)|opcional|en\s+caso\s+de|cuando\s+quieras|mas\s+adelante|despues)\b/;

  // Tarjeta de video: genérica ("gráfica dedicada", "la gráfica") o por modelo
  var GRAFICA_RE = /(\bgrafica\s+(dedicada|independiente|discreta)|\btarjeta\s+(de\s+video|grafica|dedicada)|\bla\s+grafica\b|\bgraficos?\s+dedicados?|\b(rtx|gtx|geforce)\b|\bradeon\s+rx\b|\brx\s?\d{3,4}\b)/;
  var MODELO_GPU_RE = /\b(rtx|gtx|rx)\s?(\d{3,4})(\s?(ti|super|xt|xtx))?\b/g;
  // Procesador: solo con número de modelo (decir "Ryzen 5" a secas no afirma nada)
  var MODELO_CPU_RE = /\b(ryzen\s?\d\s?\d{4}[a-z0-9]{0,3}|i[3579][ -]\d{4,5}[a-z]{0,2}|core\s?ultra\s?\d\s?\d{3}[a-z]{0,2})\b/g;
  // Capacidad ligada a memoria o almacenamiento en la misma frase
  var CONTEXTO_CAP_RE = /\b(ram|memoria|ddr\d?|ssd|nvme|disco|almacenamiento|solido)\b/;
  var CAPACIDAD_RE = /\b(\d{1,4})\s?(gb|giga|gigas|tb|tera)\b/g;

  function aListaPlana(piezas) {
    var grupos = [];
    if (!Array.isArray(piezas)) return grupos;
    if (piezas.length && Array.isArray(piezas[0])) grupos = piezas.map(function (g) { return g.map(String); });
    else grupos = [piezas.map(String)];
    return grupos;
  }

  function capacidades(texto) {
    var out = {}, m, t = norm(texto);
    CAPACIDAD_RE.lastIndex = 0;
    while ((m = CAPACIDAD_RE.exec(t))) {
      var unidad = /^t/.test(m[2]) ? 'tb' : 'gb';
      out[m[1] + unidad] = true;
      // 1 TB también se escribe 1000 GB; 2 TB, 2000 GB
      if (unidad === 'tb') out[(Number(m[1]) * 1000) + 'gb'] = true;
    }
    return out;
  }

  // Revisa el texto contra UNA lista de piezas. Devuelve los motivos de cada frase.
  function problemasContra(frase, piezas) {
    var f = norm(frase), prob = [];
    var todo = compacto(piezas.join(' '));
    var tieneTarjeta = piezas.some(function (p) { return /^(grafica|tarjeta)\b/.test(norm(p)); });
    if (GRAFICA_RE.test(f) && !tieneTarjeta) prob.push('menciona tarjeta de video y la cotización no trae ninguna');
    var m;
    MODELO_GPU_RE.lastIndex = 0;
    while ((m = MODELO_GPU_RE.exec(f))) {
      var tok = compacto(m[0]);
      if (todo.indexOf(tok) < 0 && tieneTarjeta) prob.push('dice ' + m[0].toUpperCase() + ' y no es la tarjeta de la cotización');
    }
    MODELO_CPU_RE.lastIndex = 0;
    while ((m = MODELO_CPU_RE.exec(f))) {
      if (todo.indexOf(compacto(m[0])) < 0) prob.push('dice procesador ' + m[0].toUpperCase() + ' y la cotización no lo trae');
    }
    if (CONTEXTO_CAP_RE.test(f)) {
      var reales = capacidades(piezas.join(' '));
      CAPACIDAD_RE.lastIndex = 0;
      while ((m = CAPACIDAD_RE.exec(f))) {
        var unidad = /^t/.test(m[2]) ? 'tb' : 'gb';
        if (!reales[m[1] + unidad]) prob.push('dice ' + m[1] + ' ' + unidad.toUpperCase() + ' y la cotización no trae esa capacidad');
      }
    }
    return prob;
  }

  function revisar(texto, piezas) {
    var grupos = aListaPlana(piezas).filter(function (g) { return g.length; });
    var t = String(texto == null ? '' : texto);
    if (!grupos.length || !t.trim()) return { ok: true, problemas: [], limpio: t };
    var frases = t.match(/[^.!?\n]+[.!?]*\s*/g) || [t];
    var problemas = [], buenas = [];
    frases.forEach(function (fr) {
      // Una afirmación está respaldada si ALGUNA opción enviada la cumple
      var motivos = null;
      // La negación o el condicional exime desde donde aparece: "Trae un
      // Ryzen 7 7800X3D, no incluye monitor" sí afirma el procesador.
      var partes = fr.split(/[,;]|\bpero\b/), afirma = [];
      for (var k = 0; k < partes.length && !NO_AFIRMA_RE.test(norm(partes[k])); k++) afirma.push(partes[k]);
      var dicho = afirma.join(', ');
      if (dicho.trim()) {
        for (var i = 0; i < grupos.length; i++) {
          var p = problemasContra(dicho, grupos[i]);
          if (!p.length) { motivos = null; break; }
          motivos = p;
        }
      }
      if (motivos && motivos.length) problemas.push({ frase: fr.trim(), motivo: motivos[0] });
      else buenas.push(fr);
    });
    return { ok: !problemas.length, problemas: problemas, limpio: buenas.join('').replace(/\s+/g, ' ').trim() };
  }

  function mensajeCorreccion(problemas, piezas) {
    var grupos = aListaPlana(piezas);
    return 'REVISIÓN DEL SISTEMA: tu respuesta afirma cosas que la cotización enviada NO trae: '
      + (problemas || []).map(function (p) { return '"' + p.frase + '" (' + p.motivo + ')'; }).join('; ')
      + '. Piezas reales: ' + grupos.map(function (g) { return g.join('; '); }).join(' | ')
      + '. Reescribe la respuesta usando SOLO esas piezas. Si el cliente pidió algo que no trae (por ejemplo una tarjeta para jugar), dilo con honestidad y ofrece sumarlo.';
  }

  var api = { revisar: revisar, mensajeCorreccion: mensajeCorreccion };
  root.VerificarTexto = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
