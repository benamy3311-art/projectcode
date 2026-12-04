// ============================================================
// BOT DE WHATSAPP — demo de la página
// ============================================================
// La conversación con el asistente de la tienda, con el catálogo de ejemplo
// de la demo. Usa la misma herramienta de búsqueda de la app
// (buscar_productos, demo/domain/agent-tools.js) y arma la cotización con
// reglas fijas sobre ese catálogo: no usa IA ni sale de la página. La
// sección lo dice.
//
// Reglas de armado: solo plataformas con piezas compatibles (AM5 con DDR5,
// AM4 con DDR4). Procesador con disipador de serie: Ryzen 5 7600. Refrigeración
// por aire para Ryzen 7 7700X y líquida para Ryzen 7 7800X3D.
//
// Globales que expone: ninguno (todo queda dentro del closure).
// Depende de: demo/domain/agent-tools.js (AgentTools),
//             demo/data/store/catalog_store.json
// Requiere DOM: #bot-log, #bot-form, #bot-texto, #bot-sugerencias
// ============================================================
(function () {
  'use strict';

  var CATALOGO_URL = 'demo/data/store/catalog_store.json';
  var PASO_PRESUPUESTO = 0.85; // "más barato" baja el presupuesto un 15 %
  var estado = { catalogo: null, ultima: null, espera: null };
  var log = document.getElementById('bot-log');
  var form = document.getElementById('bot-form');
  var entrada = document.getElementById('bot-texto');
  var sugerencias = document.getElementById('bot-sugerencias');
  if (!log || !form || !entrada || !window.AgentTools) return;

  // ── Utilidades ─────────────────────────────────────────
  function pesos(n) { return '$ ' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function hora() { var d = new Date(), h = d.getHours() % 12; if (h === 0) h = 12; return h + ':' + String(d.getMinutes()).padStart(2, '0'); }

  function leerPresupuesto(t) {
    var m = t.match(/(\d+(?:[.,]\d+)?)\s*(millon(?:es)?|mill|m)\b/);
    if (m) return Math.round(parseFloat(m[1].replace(',', '.')) * 1000000);
    m = t.match(/(\d{1,3}(?:\.\d{3})+)(?!\d)/);
    if (m) return parseInt(m[1].replace(/\./g, ''), 10);
    m = t.match(/\b(\d{6,9})\b/);
    return m ? parseInt(m[1], 10) : null;
  }

  function leerUso(t) {
    if (/gamer|juego|juegos|fps|gaming/.test(t)) return 'gamer';
    if (/dise|edici|edit|video|render|3d|autocad|photoshop|premiere/.test(t)) return 'diseno';
    if (/oficina|office|word|excel|estudi|clases|colegio|correo|navegar/.test(t)) return 'oficina';
    return null;
  }

  function vatios(p) { var m = p.nombre.match(/(\d{3})\s*W/i); return m ? parseInt(m[1], 10) : 0; }

  // ── Catálogo ───────────────────────────────────────────
  // La app asigna la categoría canónica al cargar el catálogo (mapExcelCat en
  // domain/domain.js). Aquí la misma equivalencia, para las categorías del
  // catálogo de ejemplo.
  var CATEGORIA_CANONICA = { 'PORTÁTILES': 'PORTÁTIL', 'PROCESADORES': 'PROCESADOR', 'BOARDS': 'BOARD',
    'MEMORIA': 'MEMORIA', 'ALMACENAMIENTO': 'ALMACENAMIENTO', 'VIDEO': 'GRÁFICA', 'MONITORES': 'MONITOR',
    'PERIFÉRICOS': 'PERIFÉRICOS' };
  function categoriaDe(c, nombre) {
    var n = String(nombre || '').toUpperCase();
    if (c.name === 'FUENTES Y CAJAS') {
      if (/CAJA/.test(n)) return 'CAJA';
      if (/DISIPADOR|REFRIGERACI/.test(n)) return 'DISIPADOR';
      return 'FUENTE';
    }
    return CATEGORIA_CANONICA[c.name] || c.name;
  }

  function cargarCatalogo() {
    if (estado.catalogo) return Promise.resolve(estado.catalogo);
    return fetch(CATALOGO_URL).then(function (r) { return r.json(); }).then(function (d) {
      var plano = [];
      (d.categories || []).forEach(function (c) {
        (c.products || []).forEach(function (p) { plano.push({ sku: p.sku, name: p.name, category: categoriaDe(c, p.name), price: p.price }); });
      });
      estado.catalogo = AgentTools.normalizarCatalogo(plano, { unidad: 'cop' });
      return estado.catalogo;
    });
  }

  // Productos de una categoría que cumplen el patrón, del más barato al más caro
  function de(cat, categoria, re) {
    return cat.filter(function (p) { return p.categoria === categoria && re.test(p.nombre.toUpperCase()); })
      .sort(function (a, b) { return a.precio_cop - b.precio_cop; });
  }

  // ── Armado ─────────────────────────────────────────────
  // Devuelve { piezas: [{etiqueta, producto}], total } o null si nada cabe.
  function mejorConfig(cat, uso, presupuesto) {
    if (uso === 'oficina') return armarOficina(cat, presupuesto);
    return armarAM5(cat, uso, presupuesto);
  }

  function armarOficina(cat, presupuesto) {
    var cpu = de(cat, 'PROCESADOR', /RYZEN 5 5600G/)[0];
    var placa = de(cat, 'BOARD', /AM4/)[0];
    var ram = de(cat, 'MEMORIA', /DDR4 16 GB/)[0];
    var ssd = de(cat, 'ALMACENAMIENTO', /500 GB/)[0];
    var fuente = de(cat, 'FUENTE', /FUENTE 550/)[0];
    var caja = de(cat, 'CAJA', /CAJA MICRO ATX/)[0];
    if (!cpu || !placa || !ram || !ssd || !fuente || !caja) return null;
    var piezas = [
      { etiqueta: 'Procesador', producto: cpu }, { etiqueta: 'Placa', producto: placa },
      { etiqueta: 'Memoria', producto: ram }, { etiqueta: 'Almacenamiento', producto: ssd },
      { etiqueta: 'Fuente', producto: fuente }, { etiqueta: 'Caja', producto: caja }
    ];
    var total = piezas.reduce(function (a, x) { return a + x.producto.precio_cop; }, 0);
    return total <= presupuesto ? { piezas: piezas, total: total } : null;
  }

  function armarAM5(cat, uso, presupuesto) {
    var placas = de(cat, 'BOARD', /AM5/);
    var cpus = de(cat, 'PROCESADOR', /RYZEN 5 7600\b|RYZEN 7 7700X\b|RYZEN 7 7800X3D/);
    var rams = de(cat, 'MEMORIA', /DDR5/);
    var ssds = de(cat, 'ALMACENAMIENTO', /1 TB/);
    var gpus = de(cat, 'GRÁFICA', /RTX|RX/);
    var fuentes = de(cat, 'FUENTE', /FUENTE/);
    var cajas = de(cat, 'CAJA', /CAJA ATX/);
    var aire = de(cat, 'DISIPADOR', /DISIPADOR/);
    var liquida = de(cat, 'DISIPADOR', /REFRIGERACI/);
    if (!placas.length || !cpus.length || !rams.length || !ssds.length || !gpus.length || !fuentes.length || !cajas.length) return null;

    function fuentePara(gpu) {
      var req = gpu.precio_cop >= 5390000 ? 850 : gpu.precio_cop >= 3290000 ? 750 : 550;
      return fuentes.filter(function (f) { return vatios(f) >= req; })[0] || null;
    }
    function refriPara(cpu) {
      var n = cpu.nombre.toUpperCase();
      if (/7800X3D/.test(n)) return liquida[0] || null;
      if (/7700X/.test(n)) return aire[0] || null;
      return null; // el Ryzen 5 7600 trae disipador de serie
    }

    var mejor = null;
    placas.forEach(function (placa) {
      cpus.forEach(function (cpu) {
        rams.forEach(function (ram) {
          ssds.forEach(function (ssd) {
            gpus.forEach(function (gpu) {
              if (uso === 'diseno' && (ram.precio_cop < 549000 || gpu.precio_cop < 1490000)) return; // 32 GB y 8 GB de video o más
              if (uso === 'gamer' && gpu.precio_cop < 1490000) return; // 8 GB de video o más
              var fuente = fuentePara(gpu);
              if (!fuente) return;
              var refri = refriPara(cpu);
              var piezas = [
                { etiqueta: 'Procesador', producto: cpu }, { etiqueta: 'Placa', producto: placa },
                { etiqueta: 'Memoria', producto: ram }, { etiqueta: 'Almacenamiento', producto: ssd },
                { etiqueta: 'Tarjeta de video', producto: gpu }, { etiqueta: 'Fuente', producto: fuente },
                { etiqueta: 'Caja', producto: cajas[0] }
              ];
              if (refri) piezas.push({ etiqueta: 'Refrigeración', producto: refri });
              var total = piezas.reduce(function (a, x) { return a + x.producto.precio_cop; }, 0);
              if (total > presupuesto) return;
              var gi = gpus.indexOf(gpu), ci = cpus.indexOf(cpu), ri = rams.indexOf(ram);
              var s = uso === 'gamer' ? gi * 4 + ci * 2 + ri : gi * 3 + ci * 2 + ri * 2;
              if (!mejor || s > mejor.s || (s === mejor.s && total < mejor.total)) mejor = { s: s, piezas: piezas, total: total };
            });
          });
        });
      });
    });
    return mejor ? { piezas: mejor.piezas, total: mejor.total } : null;
  }

  // ── Respuestas ─────────────────────────────────────────
  var NOMBRE_USO = { diseno: 'diseño y edición', gamer: 'juegos', oficina: 'oficina' };

  function respuestaArmado(cat, uso, presupuesto, prefijo) {
    var cfg = mejorConfig(cat, uso, presupuesto);
    if (!cfg) {
      estado.ultima = null;
      return { texto: 'Con ' + pesos(presupuesto) + ' no me alcanza una configuración para ' + NOMBRE_USO[uso] + ' con buen rendimiento. ¿Subimos un poco el presupuesto o lo armamos para oficina?' };
    }
    estado.ultima = { uso: uso, presupuesto: presupuesto, total: cfg.total };
    return {
      texto: prefijo,
      tarjeta: cfg.piezas.map(function (x) { return { etiqueta: x.etiqueta, nombre: x.producto.nombre, precio: x.producto.precio_cop }; }),
      total: cfg.total,
      cierre: 'Total con IVA. ¿Te lo apartamos?'
    };
  }

  // Palabras que no ayudan a buscar. "monitor" sale de aquí porque la búsqueda
  // la toma como categoría y el catálogo de ejemplo la nombra en plural.
  var RUIDO = { un: 1, una: 1, unos: 1, unas: 1, de: 1, del: 1, para: 1, el: 1, la: 1, los: 1, las: 1,
    y: 1, con: 1, quiero: 1, necesito: 1, busco: 1, pulgadas: 1, pulgada: 1, pulg: 1, tiene: 1, me: 1,
    por: 1, favor: 1, cotizame: 1, cuanto: 1, cuesta: 1, vale: 1, hay: 1, tienen: 1, ya: 1, que: 1,
    pc: 1, equipo: 1 };

  function buscarEnCatalogo(cat, consulta) {
    return AgentTools.ejecutar('buscar_productos', { consulta: consulta, limite: 3 }, { catalogo: cat });
  }

  function respuestaBusqueda(cat, texto) {
    var ps = norm(texto).split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 2 && !RUIDO[w]; });
    var intentos = [ps.join(' ')].concat(ps.slice().sort(function (a, b) { return b.length - a.length; }));
    intentos = intentos.filter(function (q, i, arr) { return q && arr.indexOf(q) === i; });
    function probar(i) {
      if (i >= intentos.length) {
        return { texto: 'No encontré nada así en el catálogo. Cuéntame para qué lo necesitas y cuánto quieres invertir, y te armo una cotización.' };
      }
      return buscarEnCatalogo(cat, intentos[i]).then(function (r) {
        if (r && !r.sin_resultados && r.productos && r.productos.length) {
          return { texto: 'Encontré esto:', lista: r.productos.map(function (p) { return { nombre: p.nombre, precio: p.precio_cop }; }) };
        }
        return probar(i + 1);
      });
    }
    return probar(0);
  }

  function responder(texto) {
    var t = norm(texto).trim();
    return cargarCatalogo().then(function (cat) {
      var ult = estado.ultima;
      if (ult && /\b(apart|me lo llevo|lo quiero|dale|de una|confirmo|listo)\b|^si\b/.test(t)) {
        return { texto: 'Perfecto. Te dejo apartada la cotización. Te confirmo la hora de recogida en un rato.' };
      }
      if (ult && /barat|menos|bajar|economic|rebaja/.test(t)) {
        var nuevo = Math.round(ult.presupuesto * PASO_PRESUPUESTO);
        return respuestaArmado(cat, ult.uso, nuevo, 'Bajándolo a ' + pesos(nuevo) + ', te queda así:');
      }
      var presu = leerPresupuesto(t), uso = leerUso(t);
      if (estado.espera) {
        presu = presu || estado.espera.presupuesto;
        uso = uso || estado.espera.uso;
        estado.espera = null;
      }
      if (presu || uso || /\b(pc|computador|equipo|portatil|armar|cotiz)/.test(t)) {
        if (!uso && !presu) {
          estado.espera = {};
          return { texto: 'Claro. ¿Para qué lo vas a usar y cuánto quieres invertir más o menos?' };
        }
        if (!uso) { estado.espera = { presupuesto: presu }; return { texto: 'Perfecto. ¿Para qué lo vas a usar: diseño y edición, juegos u oficina?' }; }
        if (!presu) { estado.espera = { uso: uso }; return { texto: '¿Cuánto quieres invertir más o menos?' }; }
        return respuestaArmado(cat, uso, presu, 'Listo. Para ' + NOMBRE_USO[uso] + ' con ' + pesos(presu) + ' te armo esta configuración, con precio de catálogo:');
      }
      return respuestaBusqueda(cat, texto);
    });
  }

  // ── Dibujo ─────────────────────────────────────────────
  function burbuja(clase, contenido) {
    var b = document.createElement('div');
    b.className = 'bot-msg ' + clase;
    var p = document.createElement('p');
    p.textContent = contenido.texto;
    b.appendChild(p);
    if (contenido.tarjeta) {
      var ul = document.createElement('ul');
      ul.className = 'bot-tarjeta';
      contenido.tarjeta.forEach(function (x) {
        var li = document.createElement('li');
        var e = document.createElement('span'); e.className = 'bot-etq'; e.textContent = x.etiqueta;
        var n = document.createElement('span'); n.className = 'bot-prod'; n.textContent = x.nombre;
        var pr = document.createElement('b'); pr.textContent = pesos(x.precio);
        li.appendChild(e); li.appendChild(n); li.appendChild(pr);
        ul.appendChild(li);
      });
      var tot = document.createElement('li'); tot.className = 'bot-total';
      var tt = document.createElement('span'); tt.textContent = 'Total';
      var tp = document.createElement('b'); tp.textContent = pesos(contenido.total);
      tot.appendChild(tt); tot.appendChild(tp); ul.appendChild(tot);
      b.appendChild(ul);
      var c = document.createElement('p'); c.className = 'bot-cierre'; c.textContent = contenido.cierre;
      b.appendChild(c);
    }
    if (contenido.lista) {
      var ol = document.createElement('ul');
      ol.className = 'bot-tarjeta';
      contenido.lista.forEach(function (x) {
        var li = document.createElement('li');
        var n = document.createElement('span'); n.className = 'bot-prod'; n.textContent = x.nombre;
        var pr = document.createElement('b'); pr.textContent = pesos(x.precio);
        li.appendChild(n); li.appendChild(pr); ol.appendChild(li);
      });
      b.appendChild(ol);
    }
    var t = document.createElement('time'); t.textContent = hora();
    b.appendChild(t);
    log.appendChild(b);
    log.scrollTop = log.scrollHeight;
  }

  var SUGERENCIAS = ['PC para diseño, 5 millones', 'PC para juegos, 7 millones', 'Para oficina, 2 millones', 'Un monitor de 27 pulgadas'];
  function pintarSugerencias(lista) {
    sugerencias.textContent = '';
    lista.forEach(function (s) {
      var bt = document.createElement('button');
      bt.type = 'button'; bt.className = 'bot-chip'; bt.textContent = s;
      bt.addEventListener('click', function () { enviar(s); });
      sugerencias.appendChild(bt);
    });
  }

  var ocupado = false;
  function enviar(texto) {
    texto = String(texto || '').trim();
    if (!texto || ocupado) return;
    ocupado = true;
    burbuja('bot-msg-cliente', { texto: texto });
    entrada.value = '';
    responder(texto).then(function (r) {
      burbuja('bot-msg-bot', r);
      pintarSugerencias(SUGERENCIAS);
    }).catch(function () {
      burbuja('bot-msg-bot', { texto: 'No pude revisar el catálogo ahora. Vuelve a intentar en un momento.' });
    }).then(function () { ocupado = false; });
  }

  form.addEventListener('submit', function (e) { e.preventDefault(); enviar(entrada.value); });

  // Saludo inicial
  burbuja('bot-msg-bot', { texto: 'Hola, soy el asistente de la tienda. Cuéntame para qué necesitas el equipo y cuánto quieres invertir, y te armo la cotización con nuestro catálogo.' });
  pintarSugerencias(SUGERENCIAS);
  // Precarga del catálogo para que la primera respuesta salga al instante
  cargarCatalogo().catch(function () {});
})();
