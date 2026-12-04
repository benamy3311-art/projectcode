// ============================================================
// PILOTO AUTOMÁTICO Y REGLAS DE VENTA — domain/piloto.js
// ============================================================
// Define cuánta autonomía tiene el asistente de WhatsApp y bajo qué reglas
// actúa sin molestar al vendedor — o cuándo frena y pide aprobación.
//
// Modos:
//   'apagado'     no interviene (solo el equipo responde)
//   'supervisado' prepara respuesta y cotización con fuentes, pero NO envía:
//                 guarda un borrador para que el vendedor revise y apruebe
//   'parcial'     envía solo en las tareas activas dentro de las reglas;
//                 todo lo demás queda como borrador o pasa a un vendedor
//   'auto'        responde y envía dentro de las reglas; escala excepciones
//
// Lógica pura, sin DOM ni red. Lo usa tanto el navegador (ui/mi-empresa.js)
// como el servidor (api/_lib/asesor.js).
//
// Globales que expone: Piloto (también module.exports)
//   Piloto.POR_DEFECTO
//   Piloto.normalizar(raw)              -> config limpia
//   Piloto.paraGuardar(raw)             -> campos exactos para config/piloto
//   Piloto.usar(raw) / Piloto.actual()  -> copia en memoria en la app
//   Piloto.evaluarEntrada({ piloto, texto }) -> { accion: 'seguir'|'escalar', motivo }
//   Piloto.evaluarSalida({ piloto, tarea, totalCop, niveles, ambiguo })
//       -> { accion: 'enviar'|'borrador'|'escalar', motivo }
//   Piloto.instrucciones(piloto)        -> bloque de reglas para el prompt del asesor
//
// Depende de: nada (se prueba en tests/piloto.test.js)
// ============================================================
(function (root) {
  'use strict';

  var MODOS = ['apagado', 'supervisado', 'parcial', 'auto'];
  var TAREAS_DEF = { precios: true, bodega: true, armarPc: false, envios: true };
  var PALABRAS_DEF = ['garantia', 'reclamo', 'devolucion', 'credito', 'mayorista'];
  var MAX_COP = 100000000;
  var MAX_PALABRAS = 20;

  var POR_DEFECTO = {
    modo: 'apagado',
    tareas: { precios: true, bodega: true, armarPc: false, envios: true },
    maxCotizacionAuto: 5000000,
    descuentoMaxPct: 0,
    soloEnBodega: false,
    pedirAclaracion: true,
    escalarPalabras: PALABRAS_DEF.slice()
  };

  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  }

  function limpiarPalabras(lista) {
    var arr = Array.isArray(lista) ? lista : (typeof lista === 'string' ? lista.split(/[\n,;]/) : []);
    var vistos = {}, out = [];
    arr.forEach(function (w) {
      var s = norm(w).slice(0, 40);
      if (!s || s.length < 2 || vistos[s] || out.length >= MAX_PALABRAS) return;
      vistos[s] = true;
      out.push(s);
    });
    return out;
  }

  function normalizar(raw) {
    var r = raw && typeof raw === 'object' ? raw : {};
    var modo = MODOS.indexOf(r.modo) >= 0 ? r.modo : POR_DEFECTO.modo;
    var tRaw = r.tareas && typeof r.tareas === 'object' ? r.tareas : {};
    var tareas = {
      precios: tRaw.precios !== undefined ? tRaw.precios === true : TAREAS_DEF.precios,
      bodega: tRaw.bodega !== undefined ? tRaw.bodega === true : TAREAS_DEF.bodega,
      armarPc: tRaw.armarPc !== undefined ? tRaw.armarPc === true : TAREAS_DEF.armarPc,
      envios: tRaw.envios !== undefined ? tRaw.envios === true : TAREAS_DEF.envios
    };
    var maxCot = r.maxCotizacionAuto != null && isFinite(Number(r.maxCotizacionAuto))
      ? Math.max(0, Math.min(MAX_COP, Math.round(Number(r.maxCotizacionAuto))))
      : POR_DEFECTO.maxCotizacionAuto;
    var desc = r.descuentoMaxPct != null && isFinite(Number(r.descuentoMaxPct))
      ? Math.max(0, Math.min(30, Math.round(Number(r.descuentoMaxPct) * 10) / 10))
      : POR_DEFECTO.descuentoMaxPct;
    var palabras = r.escalarPalabras !== undefined ? limpiarPalabras(r.escalarPalabras) : PALABRAS_DEF.slice();

    return {
      modo: modo,
      tareas: tareas,
      maxCotizacionAuto: maxCot,
      descuentoMaxPct: desc,
      soloEnBodega: r.soloEnBodega === true,
      pedirAclaracion: r.pedirAclaracion !== false,
      escalarPalabras: palabras
    };
  }

  function paraGuardar(raw) { return normalizar(raw); }

  var _actual = normalizar(null);
  function usar(raw) { _actual = normalizar(raw); return normalizar(_actual); }
  function actual() { return normalizar(_actual); }

  // Compatibilidad: si no existe config/piloto aún, deriva el modo desde config/asesor.activo
  function modoEfectivo(pilotoRaw, asesorCfg) {
    if (pilotoRaw && typeof pilotoRaw === 'object' && MODOS.indexOf(pilotoRaw.modo) >= 0) {
      return pilotoRaw.modo;
    }
    return asesorCfg && asesorCfg.activo === true ? 'auto' : 'apagado';
  }

  // Evalúa el mensaje entrante ANTES de llamar al modelo: palabras que siempre
  // escalan a un vendedor humano (garantía, reclamo, crédito, etc.).
  function evaluarEntrada(o) {
    o = o || {};
    var p = normalizar(o.piloto);
    var t = norm(o.texto);
    if (!t) return { accion: 'seguir', motivo: '' };
    for (var i = 0; i < p.escalarPalabras.length; i++) {
      var w = p.escalarPalabras[i];
      if (!w) continue;
      var escRe = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!new RegExp('(?:^|[^a-z0-9])' + escRe + '(?:$|[^a-z0-9])').test(t)) continue;
      // "tarjeta de crédito" es un medio de pago normal, no solicitud de crédito/fiado
      if (w === 'credito' && /\btarjetas?\s+de\s+credito\b/.test(t) && !/\b(a\s+credito|fiado|sistecredito|addi|financiar|financiacion)\b/.test(t)) continue;
      // Pregunta informativa de garantía antes de comprar ("¿tiene garantía?", "¿cuánto dan de garantía?")
      // NO es reclamo post-venta: la responde el asesor con las notas de la tienda.
      if (w === 'garantia'
        && /\b(cuant[oa]|que|tienen?|traen?|dan|incluye|como\s+funciona|tiempo\s+de|meses\s+de|ano\s+de)\b/.test(t)
        && !/\b(hacer\s+valida|aplicar|tramitar|reclam|fall[ao]|dano|danad[oa]|no\s+prende|no\s+enciende|no\s+funciona|compre|compré|devolv|cambio\s+por)\b/.test(t)) {
        continue;
      }
      return { accion: 'escalar', motivo: 'Regla de escalamiento: el cliente mencionó "' + w + '"' };
    }
    // Si pide descuento y no hay descuento autorizado (evitar falsos positivos como "menos de 2 millones")
    if (p.descuentoMaxPct === 0 && /\b(descuento|rebaja|baratico|regalame|dejamel[oa]\s+en|me\s+lo\s+dejas\s+en|en\s+cuanto\s+me\s+lo\s+dejas|no\s+me\s+bajas|alguna\s+rebaja|precio\s+minimo)\b/.test(t)) {
      return { accion: 'borrador', motivo: 'El cliente pidió descuento y no hay descuento automático autorizado' };
    }
    return { accion: 'seguir', motivo: '' };
  }

  // Evalúa la respuesta preparada ANTES de enviarla a Meta:
  // o: { piloto, tarea ('precios'|'bodega'|'armarPc'|'envios'|'general'), totalCop, niveles: ['A','C'], ambiguo }
  function evaluarSalida(o) {
    o = o || {};
    var p = normalizar(o.piloto);
    if (p.modo === 'apagado') return { accion: 'detener', motivo: 'piloto apagado' };
    if (p.modo === 'supervisado') return { accion: 'borrador', motivo: 'Modo supervisado: esperando aprobación del vendedor' };

    if (p.pedirAclaracion && o.ambiguo) {
      return { accion: 'borrador', motivo: 'Referencia ambigua: revisar antes de cotizar' };
    }

    var niveles = Array.isArray(o.niveles) ? o.niveles : [];
    if (p.soloEnBodega && niveles.some(function (n) { return n === 'C' || n === 'D'; })) {
      return { accion: 'borrador', motivo: 'Regla «solo bodega»: hay productos por confirmar disponibilidad' };
    }

    var total = Number(o.totalCop) || 0;
    if (p.maxCotizacionAuto > 0 && total > p.maxCotizacionAuto) {
      return {
        accion: 'borrador',
        motivo: 'Supera el tope automático ($' + Math.round(p.maxCotizacionAuto).toLocaleString('es-CO') + ')'
      };
    }

    if (p.modo === 'parcial') {
      var tarea = o.tarea || 'general';
      if (tarea !== 'general' && p.tareas[tarea] === false) {
        return { accion: 'borrador', motivo: 'Autonomía parcial: la tarea "' + tarea + '" requiere aprobación' };
      }
    }

    return { accion: 'enviar', motivo: '' };
  }

  // Bloque de instrucciones que se agrega al prompt del asesor para que respete las reglas
  function instrucciones(pilotoRaw) {
    var p = normalizar(pilotoRaw);
    var lineas = ['REGLAS DE VENTA DE LA TIENDA'];
    if (p.descuentoMaxPct > 0) {
      lineas.push('- Descuento autorizado: puedes ofrecer hasta ' + p.descuentoMaxPct + '% de descuento solo si el cliente lo pide o negocia; nunca más de eso.');
    } else {
      lineas.push('- Descuentos: NO estás autorizado a dar descuentos. Si el cliente pide rebaja, indícale que lo consultas con un asesor.');
    }
    if (p.maxCotizacionAuto > 0) {
      lineas.push('- Cotizaciones por encima de $' + p.maxCotizacionAuto.toLocaleString('es-CO') + ' requieren revisión de un asesor.');
    }
    if (p.soloEnBodega) {
      lineas.push('- Disponibilidad estricta: prioriza productos en bodega (nivel A) o confirmados hoy (nivel B). Si solo está en lista, aclara que requiere confirmación.');
    }
    if (p.pedirAclaracion) {
      lineas.push('- Si el cliente nombra un producto con varias variantes posibles (por ejemplo con disco o digital, capacidad o modelo incompleto) y no dijo cuál, haz UNA pregunta corta para aclarar antes de cotizar. Si ya lo dijo, no preguntes.');
    }
    if (p.escalarPalabras.length) {
      lineas.push('- Pasa de inmediato a un asesor si hablan de: ' + p.escalarPalabras.join(', ') + '.');
    }
    return lineas.join('\n');
  }

  var api = {
    MODOS: MODOS,
    POR_DEFECTO: POR_DEFECTO,
    normalizar: normalizar,
    paraGuardar: paraGuardar,
    usar: usar,
    actual: actual,
    modoEfectivo: modoEfectivo,
    limpiarPalabras: limpiarPalabras,
    evaluarEntrada: evaluarEntrada,
    evaluarSalida: evaluarSalida,
    instrucciones: instrucciones
  };
  root.Piloto = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
