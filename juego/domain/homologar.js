// ============================================================
// HOMOLOGACIÓN DE COTIZACIONES DE COMPETENCIA — domain/homologar.js
// ============================================================
// Recibe una lista de productos pedidos por el cliente (texto o foto de otra
// tienda) y la compara contra el catálogo real de ProjectCode:
//   - 'exacto'      : el producto existe igual (o referencia directa) en catálogo
//   - 'equivalente' : no existe exacto, pero hay un equivalente compatible en la
//                     misma categoría (respetando socket/DDR/watts si es PC)
//   - 'faltante'    : no hay nada equivalente en el catálogo (nunca se inventa)
//
// Lógica pura (navegador + Node/Vercel). Cero red, cero DOM.
// ============================================================
(function (root) {
  'use strict';

  var C = (typeof require === 'function' && typeof module !== 'undefined')
    ? require('./compatibilidad.js')
    : (root.Compatibilidad || null);

  var STOP = {
    de: 1, la: 1, el: 1, los: 1, las: 1, con: 1, sin: 1, para: 1, por: 1, una: 1, uno: 1,
    un: 1, y: 1, o: 1, en: 1, del: 1, al: 1, pc: 1, unidad: 1, und: 1, pcs: 1
  };

  function norm(s) {
    return String(s || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function tokens(s) {
    return norm(s).split(' ').filter(function (t) { return t.length >= 2 && !STOP[t]; });
  }

  function puntajeNombre(pedido, candidato) {
    var a = tokens(pedido);
    var b = tokens(candidato);
    if (!a.length || !b.length) return 0;
    var setB = {};
    b.forEach(function (t) { setB[t] = 1; });
    var hits = 0, hitsNum = 0, totalNum = 0;
    a.forEach(function (t) {
      var esNum = /\d/.test(t);
      if (esNum) totalNum++;
      if (setB[t]) {
        hits++;
        if (esNum) hitsNum++;
      }
    });
    var base = hits / a.length;
    var bonusNum = totalNum ? (hitsNum / totalNum) * 0.35 : 0;
    var sc = Math.min(1, base * 0.75 + bonusNum);
    // "rtx 4060" no es la "RTX 4060 Ti": una variante que el pedido no nombra
    // baja el puntaje por debajo de exacto (sigue sirviendo como equivalente).
    var setA = {};
    a.forEach(function (t) { setA[t] = 1; });
    if (b.some(function (t) { return VARIANTES[t] && !setA[t]; })) sc *= 0.8;
    return sc;
  }
  var VARIANTES = { ti: 1, super: 1, xt: 1, xtx: 1, gre: 1 };

  function inferirCategoria(nombre, catExplicita) {
    if (catExplicita) return String(catExplicita).toUpperCase();
    if (C && typeof C.pieza === 'function') {
      var cp = C.pieza(nombre);
      if (cp && cp.cat) return cp.cat;
    }
    var t = norm(nombre);
    if (/\b(ryzen|core i\d|intel core|procesador|cpu)\b/.test(t)) return 'PROCESADOR';
    if (/\b(board|motherboard|(?:b550|b650|b760|a520|h610|x670|z790)[a-z]*)\b/.test(t)) return 'BOARD';
    if (/\b(ram|ddr4|ddr5|memoria)\b/.test(t)) return 'MEMORIA';
    if (/\b(ssd|nvme|m2|disco|hdd|almacenamiento)\b/.test(t)) return 'ALMACENAMIENTO';
    if (/\b(rtx|gtx|radeon|rx\s*\d|grafica|gpu|video)\b/.test(t)) return 'GRÁFICA';
    if (/\b(fuente|psu|power supply|80 plus|bronze|gold|\d{3,4}w)\b/.test(t)) return 'FUENTE';
    if (/\b(caja|chasis|gabinete|case|torre)\b/.test(t)) return 'CAJA';
    if (/\b(disipador|cooler|liquida|refrigeracion)\b/.test(t)) return 'DISIPADOR';
    if (/\b(monitor|pantalla|hz|ips|oled)\b/.test(t)) return 'MONITOR';
    if (/\b(portatil|laptop|notebook|macbook)\b/.test(t)) return 'PORTÁTIL';
    if (/\b(ps5|playstation|xbox|nintendo|switch|consola)\b/.test(t)) return 'CONSOLAS';
    return '';
  }

  function precioDe(p) {
    if (Number(p.precio) > 0) return Math.round(Number(p.precio));
    if (Number(p.price) > 0) return p.price < 100000 ? Math.round(p.price * 1000) : Math.round(p.price);
    return 0;
  }

  function compatibleConAnclas(cand, anclas) {
    if (!C || typeof C.pieza !== 'function') return true;
    var p = C.pieza(cand.name || cand.nombre || '');
    if (!p) return true;
    if (anclas.socket && p.socket && p.socket !== anclas.socket) return false;
    if (anclas.ddr && p.ddr && p.ddr !== anclas.ddr) return false;
    return true;
  }

  /**
   * Homologa una lista de productos pedidos contra el catálogo real.
   * @param {object} o { pedidos: [{ nombre, cantidad, categoria? }], catalogo: [...], ofertas?: Map/fn }
   */
  function homologarLista(o) {
    o = o || {};
    var pedidos = Array.isArray(o.pedidos) ? o.pedidos : [];
    var catalogo = Array.isArray(o.catalogo) ? o.catalogo : [];
    var ofertaDe = typeof o.ofertaDe === 'function' ? o.ofertaDe : null;

    var anclas = { socket: '', ddr: '' };
    var exactos = [];
    var equivalentes = [];
    var faltantes = [];
    var piezas = [];
    var niveles = [];

    pedidos.forEach(function (ped) {
      var nombrePed = String((ped && (ped.nombre || ped.name)) || '').trim();
      if (!nombrePed) return;
      var qty = Math.max(1, Math.round(Number(ped.cantidad || ped.qty) || 1));
      var catPed = inferirCategoria(nombrePed, ped.categoria);
      var cpPed = C && typeof C.pieza === 'function' ? C.pieza(nombrePed) : null;

      // 1. Buscar mejor coincidencia global (exacta, respetando categoría si se conoce)
      var mejorExacto = null, mejorScore = 0;
      for (var i = 0; i < catalogo.length; i++) {
        var c = catalogo[i];
        var precio = precioDe(c);
        if (!(precio > 0)) continue;
        if (catPed && c._cat && c._cat !== catPed) continue;
        var of = ofertaDe ? ofertaDe(c) : null;
        if (of && of.puedeDarPrecio === false) continue;
        var sc = puntajeNombre(nombrePed, (c.sku || '') + ' ' + (c.name || c.nombre || ''));
        if (sc > mejorScore) { mejorScore = sc; mejorExacto = { prod: c, of: of, precio: of && of.precio ? of.precio : precio }; }
      }

      if (mejorExacto && mejorScore >= 0.90) {
        var pEx = mejorExacto.prod;
        var cpEx = C && typeof C.pieza === 'function' ? C.pieza(pEx.name || pEx.nombre || '') : null;
        if (cpEx && cpEx.socket && !anclas.socket) anclas.socket = cpEx.socket;
        if (cpEx && cpEx.ddr && !anclas.ddr) anclas.ddr = cpEx.ddr;
        var nivEx = mejorExacto.of ? mejorExacto.of.nivel : 'C';
        niveles.push(nivEx);
        exactos.push({ pedido: nombrePed, sku: pEx.sku, nombre: pEx.name || pEx.nombre, precio: mejorExacto.precio, qty: qty, nivel: nivEx });
        piezas.push({ sku: pEx.sku, nombre: pEx.name || pEx.nombre, cat: pEx._cat || catPed || 'EQUIPO', precio: mejorExacto.precio, qty: qty, nivel: nivEx, tipo: 'exacto' });
        return;
      }

      // 2. Si no está exacto, buscar equivalente compatible en la misma categoría
      var mejorEq = null, mejorEqScore = -1;
      if (catPed) {
        for (var j = 0; j < catalogo.length; j++) {
          var cand = catalogo[j];
          var pr = precioDe(cand);
          if (!(pr > 0)) continue;
          if (cand._cat !== catPed) continue;
          var ofC = ofertaDe ? ofertaDe(cand) : null;
          if (ofC && ofC.puedeDarPrecio === false) continue;
          if (!compatibleConAnclas(cand, anclas)) continue;
          var cpC = C && typeof C.pieza === 'function' ? C.pieza(cand.name || cand.nombre || '') : null;
          var scEq = puntajeNombre(nombrePed, cand.name || cand.nombre || '');
          if (cpPed && cpC) {
            if (cpPed.socket && cpC.socket && cpPed.socket === cpC.socket) scEq += 0.3;
            if (cpPed.ddr && cpC.ddr && cpPed.ddr === cpC.ddr) scEq += 0.25;
            if (cpPed.watts && cpC.watts && cpC.watts >= cpPed.watts) scEq += 0.2;
          }
          // Sin nada en común (ni nombre ni socket/DDR/vatios) no es equivalente
          if (!(scEq > 0)) continue;
          if (scEq > mejorEqScore) { mejorEqScore = scEq; mejorEq = { prod: cand, of: ofC, precio: ofC && ofC.precio ? ofC.precio : pr }; }
        }
      }

      if (mejorEq) {
        var pEq = mejorEq.prod;
        var cpEq = C && typeof C.pieza === 'function' ? C.pieza(pEq.name || pEq.nombre || '') : null;
        if (cpEq && cpEq.socket && !anclas.socket) anclas.socket = cpEq.socket;
        if (cpEq && cpEq.ddr && !anclas.ddr) anclas.ddr = cpEq.ddr;
        var nivEq = mejorEq.of ? mejorEq.of.nivel : 'C';
        niveles.push(nivEq);
        equivalentes.push({ pedido: nombrePed, sku: pEq.sku, nombre: pEq.name || pEq.nombre, precio: mejorEq.precio, qty: qty, nivel: nivEq });
        piezas.push({ sku: pEq.sku, nombre: pEq.name || pEq.nombre, cat: pEq._cat || catPed || 'EQUIPO', precio: mejorEq.precio, qty: qty, nivel: nivEq, tipo: 'equivalente', pedidoOriginal: nombrePed });
      } else {
        faltantes.push({ pedido: nombrePed, qty: qty, categoria: catPed });
      }
    });

    var total = piezas.reduce(function (s, p) { return s + (Number(p.precio) || 0) * (Number(p.qty) || 1); }, 0);
    var compat = { ok: true, problemas: [] };
    if (C && typeof C.verificar === 'function' && piezas.length >= 2) {
      var pcCats = { PROCESADOR: 1, BOARD: 1, MEMORIA: 1, ALMACENAMIENTO: 1, 'GRÁFICA': 1, FUENTE: 1, CAJA: 1, DISIPADOR: 1 };
      var soloPc = piezas.filter(function (p) { return pcCats[p.cat]; });
      if (soloPc.length >= 2) {
        var v = C.verificar(soloPc.map(function (p) { return { nombre: p.nombre }; }), Array.isArray(o.yaTiene) && o.yaTiene.length ? { yaTiene: o.yaTiene } : undefined);
        var probs = soloPc.length >= 5
          ? (v.problemas || [])
          : (v.problemas || []).filter(function (msg) { return !/^Falta\b/i.test(String(msg || '')); });
        compat = { ok: probs.length === 0, problemas: probs };
      }
    }

    var titulo = equivalentes.length ? 'Cotización con equivalentes' : 'Tu cotización';
    var partesResumen = [];
    if (exactos.length) partesResumen.push(exactos.length + ' referencia(s) exactas');
    if (equivalentes.length) partesResumen.push(equivalentes.length + ' ajustada(s) a equivalente compatible de nuestro catálogo');
    if (faltantes.length) partesResumen.push(faltantes.length + ' sin equivalente en lista (' + faltantes.map(function (f) { return f.pedido; }).join(', ') + ')');

    return {
      exactos: exactos,
      equivalentes: equivalentes,
      faltantes: faltantes,
      piezas: piezas,
      total: total,
      niveles: niveles,
      compatible: compat.ok,
      problemas: compat.problemas || [],
      resumenCambios: partesResumen.join('; '),
      opcion: piezas.length ? { nombre: titulo, total: total, piezas: piezas } : null
    };
  }

  /**
   * Recalcula una cotización propia vieja (de user_quotes) con el catálogo de hoy:
   * primero busca cada ítem por SKU exacto; si un SKU ya no existe, homologa al
   * equivalente compatible más cercano sin inventar faltantes.
   */
  function actualizarCotizacionPropia(o) {
    o = o || {};
    var cot = o.cotVieja || {};
    var catalogo = Array.isArray(o.catalogo) ? o.catalogo : [];
    var itemsViejos = Array.isArray(cot.items) ? cot.items : [];
    var porSku = {};
    catalogo.forEach(function (c) {
      if (c && c.sku) porSku[String(c.sku).trim().toUpperCase()] = c;
    });

    var exactos = [];
    var sinSku = [];
    var piezas = [];

    itemsViejos.forEach(function (it) {
      var skuKey = String((it && it.sku) || '').trim().toUpperCase();
      var qty = Math.max(1, Math.round(Number(it && (it.qty || it.cantidad)) || 1));
      var found = skuKey ? porSku[skuKey] : null;
      var pr = found ? precioDe(found) : 0;
      if (found && pr > 0) {
        exactos.push({ pedido: it.name || it.nombre || found.name, sku: found.sku, nombre: found.name || found.nombre, precio: pr, qty: qty, nivel: 'C' });
        piezas.push({ sku: found.sku, nombre: found.name || found.nombre, cat: found._cat || it._cat || 'EQUIPO', precio: pr, qty: qty, nivel: 'C', tipo: 'exacto' });
      } else {
        sinSku.push({ nombre: (it && (it.name || it.nombre)) || skuKey, cantidad: qty, categoria: (it && it._cat) || '' });
      }
    });

    var equivalentes = [];
    var faltantes = [];
    if (sinSku.length) {
      var h = homologarLista({ pedidos: sinSku, catalogo: catalogo });
      h.exactos.concat(h.equivalentes).forEach(function (x) { equivalentes.push(x); });
      h.faltantes.forEach(function (x) { faltantes.push(x); });
      h.piezas.forEach(function (x) {
        piezas.push(Object.assign({}, x, { tipo: 'equivalente' }));
      });
    }

    var totalHoy = piezas.reduce(function (s, p) { return s + (Number(p.precio) || 0) * (Number(p.qty) || 1); }, 0);
    var totalAnterior = Math.round(Number(cot.total) || 0);
    var diferencia = totalAnterior > 0 ? (totalHoy - totalAnterior) : 0;

    var compat = { ok: true, problemas: [] };
    if (C && typeof C.verificar === 'function' && piezas.length >= 2) {
      var pcCats = { PROCESADOR: 1, BOARD: 1, MEMORIA: 1, ALMACENAMIENTO: 1, 'GRÁFICA': 1, FUENTE: 1, CAJA: 1, DISIPADOR: 1 };
      var soloPc = piezas.filter(function (p) { return pcCats[p.cat]; });
      if (soloPc.length >= 2) {
        var v = C.verificar(soloPc.map(function (p) { return { nombre: p.nombre }; }), Array.isArray(o.yaTiene) && o.yaTiene.length ? { yaTiene: o.yaTiene } : undefined);
        var probs = soloPc.length >= 5
          ? (v.problemas || [])
          : (v.problemas || []).filter(function (msg) { return !/^Falta\b/i.test(String(msg || '')); });
        compat = { ok: probs.length === 0, problemas: probs };
      }
    }

    var num = String(cot.num || cot.id || '').trim();
    var partes = [];
    if (totalAnterior > 0 && diferencia > 0) partes.push('subió $' + Math.abs(diferencia).toLocaleString('es-CO') + ' frente a la anterior');
    else if (totalAnterior > 0 && diferencia < 0) partes.push('bajó $' + Math.abs(diferencia).toLocaleString('es-CO') + ' frente a la anterior');
    else if (totalAnterior > 0) partes.push('mantiene el mismo precio');
    if (equivalentes.length) partes.push(equivalentes.length + ' producto(s) agotado(s) se reemplazaron por equivalente compatible');
    if (faltantes.length) partes.push(faltantes.length + ' producto(s) ya no están disponibles (' + faltantes.map(function (f) { return f.pedido; }).join(', ') + ')');

    return {
      numAnterior: num,
      fechaAnterior: String(cot.date || ''),
      totalAnterior: totalAnterior,
      total: totalHoy,
      diferencia: diferencia,
      exactos: exactos,
      equivalentes: equivalentes,
      faltantes: faltantes,
      piezas: piezas,
      compatible: compat.ok,
      problemas: compat.problemas || [],
      resumenCambios: partes.join('; '),
      opcion: piezas.length ? { nombre: num ? ('Actualización ' + num) : 'Cotización actualizada', total: totalHoy, piezas: piezas } : null
    };
  }

  // Piezas que pide el cliente en un mensaje de texto (copiloto de Chats,
  // api/_lib/asesor.js). Sin IA: parte el mensaje por renglones, comas, "y",
  // "+"; quita el relleno ("hola, necesito una..."); y se queda con lo que
  // nombra una pieza reconocible con un dato concreto (un número: "rtx 4060",
  // "ryzen 5 5600", "fuente 650w"). "Necesito una fuente" no cuenta: no dice
  // cuál. Cantidad solo si viene explícita ("2x", "2 und").
  //   "hola, necesito una rtx 4060 y 2x ram ddr4 8gb" →
  //   [{ nombre: 'rtx 4060', cantidad: 1 }, { nombre: 'ram ddr4 8gb', cantidad: 2 }]
  var RELLENO_PEDIDO = /^(?:(?:hola|buenas|buenos|buen|dias|días|tardes|noches|necesito|necesitaba|quiero|queria|quería|quisiera|busco|tienen|tiene|tienes|hay|me|cotiza|cotizas|cotizan|cotizame|cotízame|cotizar|precio|precios|de|del|el|la|los|las|un|una|unos|unas|por|favor|porfa|tambien|también|ademas|además|y|con|para|que|q|cuanto|cuánto|vale|cuesta|sale)\b[\s,.:;!?¿¡]*)+/i;
  function pedidosDeTexto(texto) {
    var out = [];
    if (!root.DetectarProductos && typeof require === 'function' && typeof module !== 'undefined') require('./detectar-productos.js');
    var DPx = root.DetectarProductos;
    if (DPx && DPx.quitarLoQueTiene) texto = DPx.quitarLoQueTiene(texto);
    String(texto || '').slice(0, 800)
      .split(/\n|,|;|\+|\s+y\s+|\s+tambi[eé]n\s+|\s+adem[aá]s\s+/i)
      .forEach(function (seg) {
        var s = String(seg || '').replace(/^[\s\-*•·]+/, '').replace(/[?¿!¡.]+$/g, '').trim();
        // "tengo una rtx 3060" dentro de un mensaje que pide otra cosa tampoco va
        if (DPx && DPx.quitarLoQueTiene && !DPx.quitarLoQueTiene(s)) return;
        var cant = 1;
        for (var i = 0; i < 3; i++) s = s.replace(RELLENO_PEDIDO, '');
        var mc = /^(\d{1,2})\s*(?:x|und\.?|unds?|unidades?)\s+/i.exec(s) || /^x\s*(\d{1,2})\s+/i.exec(s);
        if (mc) { cant = Math.max(1, Math.min(20, Number(mc[1]) || 1)); s = s.slice(mc[0].length); }
        for (var j = 0; j < 2; j++) s = s.replace(RELLENO_PEDIDO, '');
        s = s.replace(/\s+/g, ' ').trim().slice(0, 80);
        if (s.length < 4 || !/\d/.test(s) || !inferirCategoria(s)) return;
        if (out.length < 12) out.push({ nombre: s, cantidad: cant });
      });
    return out;
  }

  var api = { pedidosDeTexto: pedidosDeTexto, homologarLista: homologarLista, actualizarCotizacionPropia: actualizarCotizacionPropia, inferirCategoria: inferirCategoria, _puntajeNombre: puntajeNombre };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Homologar = api;
})(typeof window !== 'undefined' ? window : globalThis);
