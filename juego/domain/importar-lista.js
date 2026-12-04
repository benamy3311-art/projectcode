// ============================================================
// IMPORTADOR UNIVERSAL DE LISTAS — domain/importar-lista.js
// ============================================================
// Lógica pura (sin DOM ni red) para leer listas de precios o inventario desde:
//   - texto pegado (Excel, WhatsApp, notas),
//   - CSV / TSV / JSON,
//   - Excel (.xlsx, lector ZIP + XML sin dependencias externas),
//   - líneas extraídas de un PDF (pdf.js),
//   - respuesta de la IA al leer una foto (perfil 'leer' de api/ai.js).
//
// Todos los precios salen en PESOS COP ENTEROS. Si la lista parece venir en
// miles (ej. 1450 en vez de 1.450.000), marca pareceEnMiles=true para que la
// UI pregunte antes de multiplicar (nunca adivina en silencio).
//
// Globales que expone: ImportarLista (también module.exports)
// Depende de: nada (se prueba en tests/importar-lista.test.js)
// ============================================================
(function (root) {
  'use strict';

  var MAX_ITEMS = 3000;
  var MAX_FILAS = 50000;
  var MAX_ZIP_BYTES = 15 * 1024 * 1024;
  var MAX_XML_BYTES = 30 * 1024 * 1024;

  function txt(v, n) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n || 140);
  }

  function norm(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // "$ 2.350.000", "2,350,000", "2350000.00", "2.350.000,00", "1450" -> entero > 0 o null
  function parsePrecio(v) {
    if (typeof v === 'number') {
      return isFinite(v) && v > 0 && v <= 10000000000 ? Math.round(v) : null;
    }
    var s = String(v == null ? '' : v).trim();
    if (!s) return null;
    s = s.replace(/^\s*(?:COP|USD|\$)\s*/i, '').replace(/\s*(?:COP)\s*$/i, '').replace(/\s+/g, '');
    if (!s || /[^\d.,']/.test(s)) return null;
    s = s.replace(/'/g, '');
    // 2.350.000,00 o 2,350,000.00 -> quitar centavos al final
    if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(/,\d{1,2}$/, '');
    else if (/^\d{1,3}(?:,\d{3})+\.\d{1,2}$/.test(s)) s = s.replace(/,/g, '').replace(/\.\d{1,2}$/, '');
    else if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
    else if (/^\d+[.,]\d{1,2}$/.test(s)) s = s.replace(',', '.');
    else if (!/^\d+$/.test(s)) return null;
    var n = Math.round(Number(s));
    return isFinite(n) && n > 0 && n <= 10000000000 ? n : null;
  }

  function parseStock(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) && v >= 0 && v <= 1000000 ? Math.round(v) : null;
    var s = String(v).trim();
    if (!/^\d{1,6}$/.test(s)) return null;
    return parseInt(s, 10);
  }

  // SKU determinista y válido para confirmación/inventario cuando la fila no trae código
  function skuAuto(nombre, idx) {
    var h = 2166136261;
    var s = norm(nombre);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    var hex = (h >>> 0).toString(36).toUpperCase().slice(0, 6);
    return ('IMP-' + hex + (idx != null ? '-' + idx : '')).slice(0, 40);
  }

  function limpiarSku(v) {
    var s = txt(v, 40).replace(/[^A-Za-z0-9._-]/g, '');
    return s.slice(0, 40);
  }

  function mediana(nums) {
    if (!nums.length) return 0;
    var a = nums.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  function detectarEnMiles(items) {
    var precios = (items || []).map(function (it) { return it.precio; }).filter(function (p) { return p > 0; });
    if (precios.length < 2) return false;
    var med = mediana(precios);
    return med >= 10 && med < 10000;
  }

  function normalizar(crudos, opts) {
    opts = opts || {};
    var enMiles = opts.enMiles === true;
    var errores = [];
    var porClave = {};
    var orden = [];
    var vistosAuto = {};

    (crudos || []).forEach(function (it, i) {
      if (!it || typeof it !== 'object') return;
      var nombre = txt(it.nombre || it.name, 320);
      var precioRaw = it.precio != null ? it.precio : (it.price != null ? it.price : it.costo);
      var precio = parsePrecio(precioRaw);
      var sku = limpiarSku(it.sku || it.ref);
      var categoria = txt(it.categoria || it.category || it.cat, 60);
      var stock = parseStock(it.stock != null ? it.stock : it.cantidad);

      if (!nombre) {
        errores.push('Fila ' + (i + 1) + ': sin nombre de producto');
        return;
      }
      if (!precio) {
        errores.push('Fila ' + (i + 1) + ' (' + nombre.slice(0, 32) + '): precio inválido');
        return;
      }
      if (enMiles) precio = precio * 1000;

      if (!sku) {
        var base = skuAuto(nombre);
        sku = vistosAuto[base] ? skuAuto(nombre, ++vistosAuto[base]) : (vistosAuto[base] = 1, base);
      }
      var clave = sku || norm(nombre);
      if (!porClave[clave]) orden.push(clave);
      porClave[clave] = {
        sku: sku,
        nombre: nombre,
        precio: precio,
        categoria: categoria,
        stock: stock
      };
    });

    var items = orden.map(function (k) { return porClave[k]; });
    if (items.length > MAX_ITEMS) {
      errores.push('La lista tiene ' + items.length + ' productos; se tomaron los primeros ' + MAX_ITEMS + '.');
      items = items.slice(0, MAX_ITEMS);
    }
    return {
      items: items,
      errores: errores,
      pareceEnMiles: !enMiles && detectarEnMiles(items)
    };
  }

  // ── Tablas (CSV / TSV / Excel) ───────────────────────────────
  function partirCsv(linea, sep) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < linea.length; i++) {
      var c = linea[i];
      if (q) {
        if (c === '"') {
          if (linea[i + 1] === '"') { cur += '"'; i++; } else q = false;
        } else cur += c;
      } else if (c === '"' && !cur.trim()) {
        cur = '';
        q = true;
      } else if (c === sep) {
        out.push(cur); cur = '';
      } else {
        cur += c;
      }
    }
    out.push(cur);
    return out;
  }

  var RE_COL = {
    sku: /^(sku|cod|cod\.|codigo|ref|ref\.|referencia|id|plu|parte|part|part\s*number|n\.?\s*parte|item\s*#?)$/,
    marca: /^(marca|fabricante|brand)$/,
    nombre: /^(nombre|producto|productos|descripcion|articulo|detalle|referencia\s*\/\s*nombre|item|modelo|equipo|portatil|portatiles|computador)$/,
    precio: /^(precio|precios|valor|costo|pvp|publico|venta|precio\s*(venta|publico|unitario|lista|contado|transferencia|cop|final)|valor\s*unitario|\$)$/,
    categoria: /^(categoria|cat|linea|grupo|familia|seccion|tipo)$/,
    stock: /^(stock|existencia|existencias|cantidad|cant|cant\.|unidades|bodega|disponible|disponibles|inv|inventario)$/
  };

  var RE_SPEC_COL = /^(especificaciones?|specs?|ficha(\s*tecnica)?|caracteristicas|configuracion|componentes|subtitulo|procesador|cpu|chip|generacion|ram|memoria(\s*ram)?|almacenamiento|disco(\s*duro)?|unidad|ssd|nvme|hdd|m\.?2|pantalla|display|pulgadas|resolucion|grafica|graficos|tarjeta\s*(grafica|de\s*video)|video|gpu|vga|sistema(\s*operativo)?|s\.?\s*o\.?|os|windows|color|acabado|accesorios?|incluye|obsequio|garantia|bateria|teclado|observaciones|notas?)$/;

  var RE_ENCABEZADO_SECCION = /^(portatiles|computadores|equipos|tarjetas|procesadores|memorias|monitores|boards|board|unidades|discos|fuentes|reguladores|ups|cajas|chasis|gabinetes|diademas|audifonos|teclados|mouse|perifericos|consolas|accesorios|sillas|muebles|redes|simuladores|timones|parlantes|camaras|microfonos|streaming|limpieza|combos|impresoras|tablets|celulares)\b/i;

  function clasificarColSpec(h) {
    if (/^(ram|memoria(\s*ram)?)$/.test(h)) return 'ram';
    if (/^(ssd|nvme|hdd|m\.?2|disco(\s*duro)?|almacenamiento|unidad)$/.test(h)) return 'ssd';
    if (/^(pantalla|display|pulgadas|resolucion)$/.test(h)) return 'pantalla';
    return 'texto';
  }

  function formatearCeldaSpec(val, tipo) {
    var v = String(val == null ? '' : val).replace(/\s+/g, ' ').trim();
    if (!v || /^(n\/?a|no(\s+aplica)?|ningun[oa]?|sin|null|--?)$/i.test(v)) return '';
    if (tipo === 'libre') {
      if (parsePrecio(v) != null && !/[a-záéíóúñ"″']/i.test(v)) return '';
      return v;
    }
    if (tipo === 'ram') {
      if (/^\d{1,3}$/.test(v)) return v + 'GB RAM';
      if (/^\d{1,3}\s*gb?$/i.test(v)) return v.toUpperCase().replace(/\s+/g, '').replace(/G$/, 'GB') + ' RAM';
      return v;
    }
    if (tipo === 'ssd') {
      if (/^\d{3,4}$/.test(v)) return 'SSD ' + v + 'GB';
      if (/^[1-8]$/.test(v)) return 'SSD ' + v + 'TB';
      if (/^(\d{3,4}\s*gb|\d\s*tb)$/i.test(v)) return 'SSD ' + v.toUpperCase().replace(/\s+/g, '');
      return v;
    }
    if (tipo === 'pantalla') {
      var mp = /^(1[1-8](?:[.,]\d)?)\b(.*)$/.exec(v);
      if (mp && !/["″']|pulg/i.test(v)) return mp[1] + '"' + (mp[2].trim() ? ' ' + mp[2].trim() : '');
      return v;
    }
    return v;
  }

  function unirMarcaYNombre(marca, nombre) {
    var m = String(marca || '').replace(/\s+/g, ' ').trim();
    var n = String(nombre || '').replace(/\s+/g, ' ').trim();
    if (!m) return n;
    if (!n) return m;
    var nm = norm(m), nn = norm(n);
    if (nn === nm || nn.indexOf(nm + ' ') === 0 || nn.indexOf(' ' + nm + ' ') >= 0) return n;
    return m + ' ' + n;
  }

  function unirNombreYSpecs(base, extras) {
    var b = String(base || '').replace(/\s+/g, ' ').trim();
    var lista = Array.isArray(extras) ? extras : [extras];
    var nb = norm(b);
    var limpios = [];
    lista.forEach(function (ex) {
      var s = String(ex == null ? '' : ex).replace(/\s+/g, ' ').replace(/^[\s/+•·–—-]+|(?:\s+[/+]|\/)+$/g, '').trim();
      if (!s) return;
      var ns = norm(s);
      if (!ns || (nb && nb.indexOf(ns) >= 0)) return;
      limpios.push(s);
      nb += ' ' + ns;
    });
    if (!limpios.length) return b;
    if (!b) return limpios.join(' + ');
    if (b.indexOf('/') >= 0) return b.replace(/[\s+]+$/, '') + ' + ' + limpios.join(' + ');
    return b + ' / ' + limpios.join(' + ');
  }

  // ¿El renglón sin precio es claramente una línea de especificaciones técnicas
  // (y no un título de sección como "PORTATILES" o "TARJETAS DE VIDEO")?
  function esLineaSpecs(texto) {
    var s = String(texto || '').replace(/\s+/g, ' ').trim();
    if (!s || s.length < 3) return false;
    if (RE_ENCABEZADO_SECCION.test(s) && !/\b\d{1,4}\s*(?:gb|tb)\b/i.test(s) && !/\b(?:ryz|core|ssd|nvme|ddr|rtx|gtx|fhd|wuxga)\b/i.test(s)) return false;
    if (/[A-Za-z0-9"″)]\s*\+\s*[A-Za-z0-9]/.test(s)) return true;
    if (/^\+\s*[A-Za-z0-9]/.test(s)) return true;
    if (/\b\d{1,4}\s*(?:gb|tb)\b/i.test(s)) return true;
    if (/\b1[1-8](?:[.,]\d)?\s*["″]|\b(?:fhd|wuxga|wqxga|wqhd|waxga|qhd|uhd)\b/i.test(s)) return true;
    if (/\b(?:core\s*(?:ultra\s*)?i?[3579]\b|ultra\s+[3579]\s+\d|ryz(?:en)?\s*(?:ai\s*)?[3579]\b|celeron\s+n?\d|pentium\s+\w+|athlon\s+\w+|snapdragon|apple\s+m[1-5])\b/i.test(s)) return true;
    if (/\b(?:win(?:dows)?\s*1[01]|freedos|ubuntu|intel\s+graphics|amd\s+graphics|radeon\s+graphics|iris\s+xe|(?:rtx|gtx)\s*[-\s]?\d{4})\b/i.test(s)) return true;
    return false;
  }

  function esSoloSku(texto) {
    var s = String(texto || '').trim();
    return /^[A-Za-z0-9._-]{3,16}$/.test(s) && /\d/.test(s);
  }

  function esInicioSpecs(texto) {
    var s = String(texto || '').trim();
    if (!s) return false;
    if (/^[/+]/.test(s)) return true;
    if (/^(portatil|portátil|laptop|notebook|computador|pc\b|consola|monitor|mouse|teclado|diadema|silla|asus|acer|lenovo|hp\b|dell|msi|apple|macbook|huawei|samsung|gigabyte|lg\b|aoc\b)/i.test(s)) return false;
    return esLineaSpecs(s);
  }

  function esContinuacionSpecs(texto, prevNombre) {
    var s = String(texto || '').trim();
    if (!s) return false;
    if (/^[/+]/.test(s)) return true;
    var prevContinua = /[/+,]\s*$/.test(String(prevNombre || '').trim());
    if (!prevContinua && /^(port[aá]til(?!\s+ddr)|laptop|notebook|computador|consola|impresora|celular)\b/i.test(s)) return false;
    return esLineaSpecs(s);
  }

  function detectarEncabezado(filas) {
    var limite = Math.min(filas.length, 6);
    for (var r = 0; r < limite; r++) {
      var f = filas[r] || [];
      var mapa = { specs: [] };
      var hits = 0;
      for (var c = 0; c < f.length; c++) {
        var h = norm(f[c]);
        if (!h) continue;
        if (mapa.sku == null && RE_COL.sku.test(h)) { mapa.sku = c; hits++; }
        else if (mapa.marca == null && RE_COL.marca.test(h)) { mapa.marca = c; hits++; }
        else if (mapa.nombre == null && (RE_COL.nombre.test(h) || (mapa.sku != null && /^(ref|ref\.|referencia|parte|modelo)$/.test(h)))) { mapa.nombre = c; hits++; }
        else if (mapa.precio == null && RE_COL.precio.test(h)) { mapa.precio = c; hits++; }
        else if (mapa.categoria == null && RE_COL.categoria.test(h)) { mapa.categoria = c; hits++; }
        else if (mapa.stock == null && RE_COL.stock.test(h)) { mapa.stock = c; hits++; }
        else if (RE_SPEC_COL.test(h) || RE_COL.nombre.test(h)) { mapa.specs.push({ c: c, tipo: clasificarColSpec(h) }); hits++; }
      }
      // Si la hoja usa "Referencia" como nombre del modelo (sin columna "Producto" aparte)
      if (mapa.nombre == null && mapa.precio != null) {
        if (mapa.sku != null && (mapa.marca != null || mapa.specs.length > 0)) {
          var muestraRef = filas.slice(r + 1, r + 12).map(function (x) { return String((x && x[mapa.sku]) || '').trim(); }).filter(Boolean);
          var pareceModelo = muestraRef.some(function (v) { return /\s/.test(v) || v.length > 14 || /[a-z]/i.test(v); });
          if (pareceModelo) {
            mapa.nombre = mapa.sku;
            if (muestraRef.some(function (v) { return /\s/.test(v); })) mapa.sku = null;
          }
        } else if (mapa.marca != null && mapa.specs.length > 0) {
          mapa.nombre = mapa.marca;
          mapa.marca = null;
        }
      }
      if ((hits >= 2 && mapa.nombre != null) || (mapa.nombre != null && mapa.precio != null)) {
        return { fila: r, cols: mapa };
      }
    }
    return null;
  }

  function inferirColumnas(filas) {
    var maxCols = 0;
    var muestra = filas.slice(0, 40);
    muestra.forEach(function (f) { if (f.length > maxCols) maxCols = f.length; });
    if (maxCols < 2) return null;

    var stats = [];
    for (var c = 0; c < maxCols; c++) {
      var noVacias = 0, precios = 0, precioGrande = 0, letras = 0, largoSum = 0, codCorto = 0;
      for (var r = 0; r < muestra.length; r++) {
        var v = String(muestra[r][c] == null ? '' : muestra[r][c]).trim();
        if (!v) continue;
        noVacias++;
        largoSum += v.length;
        var p = parsePrecio(v);
        if (p != null) {
          precios++;
          if (p >= 1000) precioGrande++;
        }
        if (/[a-záéíóúñ]{3,}/i.test(v)) letras++;
        if (/^[A-Za-z0-9._-]{2,20}$/.test(v) && !/[a-z]{5,}/.test(v)) codCorto++;
      }
      stats.push({ c: c, noVacias: noVacias, precios: precios, precioGrande: precioGrande, letras: letras, largoAvg: noVacias ? largoSum / noVacias : 0, codCorto: codCorto });
    }

    // Columna de precio: la que más precios válidos tiene (preferir >= 1000 y más a la derecha)
    var colPrecio = null, mejorP = 0;
    stats.forEach(function (s) {
      if (!s.noVacias) return;
      var score = s.precios + s.precioGrande * 0.6;
      if (score >= mejorP && s.precios >= Math.max(1, s.noVacias * 0.4)) {
        mejorP = score;
        colPrecio = s.c;
      }
    });
    if (colPrecio == null) return null;

    // Columnas con texto descriptivo (no numéricas ni de precios)
    var candidatasTexto = stats.filter(function (s) {
      return s.c !== colPrecio && s.letras > 0 && s.precios < Math.max(1, s.noVacias * 0.4);
    });
    if (!candidatasTexto.length) return null;

    // Columna de SKU opcional: a la izquierda del texto, corta y mayormente alfanumérica
    var primeraTexto = candidatasTexto[0].c;
    var colSku = null;
    stats.forEach(function (s) {
      if (colSku != null || s.c === colPrecio) return;
      if (s.c < primeraTexto && s.noVacias && s.codCorto >= s.noVacias * 0.6 && s.largoAvg <= 18) colSku = s.c;
    });
    if (colSku == null && candidatasTexto.length >= 2) {
      var c0 = candidatasTexto[0];
      if (c0.codCorto >= c0.noVacias * 0.7 && c0.largoAvg <= 14) {
        colSku = c0.c;
        candidatasTexto = candidatasTexto.slice(1);
      }
    }

    var colNombre = candidatasTexto[0].c;
    var specsCols = candidatasTexto.slice(1).map(function (s) { return { c: s.c, tipo: 'libre' }; });

    return { sku: colSku, marca: null, nombre: colNombre, specs: specsCols, precio: colPrecio, categoria: null, stock: null };
  }

  function esFilaSeccion(f) {
    var llenas = f.map(function (x) { return String(x == null ? '' : x).trim(); }).filter(Boolean);
    if (llenas.length !== 1) return null;
    var t = llenas[0];
    if (t.length < 2 || t.length > 55) return null;
    if (parsePrecio(t) != null) return null;
    if (!/[a-záéíóúñ]{2,}/i.test(t)) return null;
    if (esLineaSpecs(t)) return null;
    return t.replace(/^[-=*•·\s]+|[-=*•·\s:]+$/g, '').trim();
  }

  function parseTabla(filas, opts) {
    opts = opts || {};
    var limpias = (filas || [])
      .slice(0, MAX_FILAS)
      .map(function (f) { return Array.isArray(f) ? f.map(function (c) { return String(c == null ? '' : c).trim(); }) : []; })
      .filter(function (f) { return f.some(Boolean); });

    if (!limpias.length) return { items: [], errores: ['No hay filas para leer'], columnas: null, pareceEnMiles: false };

    var enc = detectarEncabezado(limpias);
    var inicio = enc ? enc.fila + 1 : 0;
    var cols = enc ? enc.cols : inferirColumnas(limpias);

    if (!cols || cols.nombre == null || cols.precio == null) {
      // Último intento si vino con 2 o 3 columnas simples
      var anchas = limpias.filter(function (f) { return f.length >= 2; });
      if (!anchas.length) return { items: [], errores: ['No pude detectar qué columna es el producto y cuál es el precio'], columnas: null, pareceEnMiles: false };
      cols = anchas[0].length >= 3 ? { sku: 0, marca: null, nombre: 1, specs: [], precio: anchas[0].length - 1 } : { sku: null, marca: null, nombre: 0, specs: [], precio: 1 };
    }
    if (!cols.specs) cols.specs = [];

    var crudos = [];
    var catActual = opts.categoriaDefecto || '';
    var tituloPendiente = '';

    function textoFilaTabla(f) {
      var base = unirMarcaYNombre(cols.marca != null ? f[cols.marca] : '', f[cols.nombre] || '');
      var extras = cols.specs.map(function (sc) { return formatearCeldaSpec(f[sc.c], sc.tipo); }).filter(Boolean);
      return unirNombreYSpecs(base, extras);
    }

    for (var i = inicio; i < limpias.length; i++) {
      var f = limpias[i];
      var precioRaw = f[cols.precio] || '';
      var tienePrecio = parsePrecio(precioRaw) != null;
      var skuCelda = cols.sku != null && cols.sku !== cols.nombre ? (f[cols.sku] || '') : '';
      var nombreCompleto = textoFilaTabla(f);

      // Ignorar sub-encabezados repetidos (ej. cada página de un PDF/Excel)
      if (RE_COL.nombre.test(norm(f[cols.nombre] || '')) && RE_COL.precio.test(norm(precioRaw))) {
        tituloPendiente = '';
        continue;
      }

      if (!tienePrecio && !precioRaw) {
        var llenasFila = f.filter(Boolean);
        var textoUnico = llenasFila.length === 1 ? llenasFila[0] : '';
        var textoCand = nombreCompleto || textoUnico;
        // ¿La fila siguiente trae el precio y arranca con las especificaciones (o solo SKU) de este modelo?
        var sig = i + 1 < limpias.length ? limpias[i + 1] : null;
        var sigPrecio = sig ? parsePrecio(sig[cols.precio] || '') : null;
        var sigTexto = sig ? textoFilaTabla(sig) : '';
        if (textoCand && !RE_ENCABEZADO_SECCION.test(textoCand) && sigPrecio != null && (!sigTexto || esSoloSku(sigTexto) || esInicioSpecs(sigTexto)) && (!skuCelda || llenasFila.length === 1)) {
          tituloPendiente = tituloPendiente ? unirNombreYSpecs(tituloPendiente, textoCand) : textoCand;
          continue;
        }
        // ¿Es continuación de especificaciones del producto inmediatamente anterior?
        var tieneSkuPropio = Boolean(skuCelda && llenasFila.length >= 2 && esSoloSku(skuCelda));
        var textoLibre = nombreCompleto || llenasFila.join(' + ');
        if (!tieneSkuPropio && crudos.length > 0 && textoLibre && esContinuacionSpecs(textoLibre, crudos[crudos.length - 1].nombre)) {
          crudos[crudos.length - 1].nombre = unirNombreYSpecs(crudos[crudos.length - 1].nombre, textoLibre);
          continue;
        }
        var sec = esFilaSeccion(f);
        if (sec) { catActual = sec; tituloPendiente = ''; continue; }
      }

      if (!nombreCompleto && !precioRaw) continue;
      var skuFinal = cols.sku != null ? f[cols.sku] : '';
      if (tituloPendiente) {
        if (!skuFinal && esSoloSku(nombreCompleto)) {
          skuFinal = nombreCompleto;
          nombreCompleto = tituloPendiente;
        } else {
          nombreCompleto = unirNombreYSpecs(tituloPendiente, nombreCompleto);
        }
        tituloPendiente = '';
      }
      crudos.push({
        sku: skuFinal,
        nombre: nombreCompleto,
        precio: precioRaw,
        categoria: cols.categoria != null && f[cols.categoria] ? f[cols.categoria] : catActual,
        stock: cols.stock != null ? f[cols.stock] : null
      });
    }

    var r = normalizar(crudos, opts);
    r.columnas = cols;
    return r;
  }

  // ── Líneas sueltas (WhatsApp / notas / PDF libre) ────────────
  function extraerPrecioFinLinea(raw) {
    var l = String(raw || '').replace(/^[\s•·*–—-]+/, '').trim();
    if (!l) return null;
    var m = /(?:^|[\s:\-–—|])((?:\$\s*)?(?:\d{1,3}(?:[.,']\d{3})+|\d{4,9})(?:[.,]\d{1,2})?)\s*(?:cop)?\s*$/i.exec(l);
    if (!m) return { texto: l, precio: null, resto: l };
    return {
      texto: l,
      precio: parsePrecio(m[1]),
      resto: l.slice(0, m.index).replace(/[\s:\-–—|]+$/, '').trim()
    };
  }

  function parseLineasLibres(lineas, opts) {
    var crudos = [];
    var catActual = '';
    var errores = [];
    var tituloPendiente = '';

    for (var idx = 0; idx < lineas.length; idx++) {
      var info = extraerPrecioFinLinea(lineas[idx]);
      if (!info) continue;
      var l = info.texto;

      if (info.precio == null) {
        var sec = l.replace(/^[-=*#\s]+|[-=*#:\s]+$/g, '').trim();
        var sigInfo = idx + 1 < lineas.length ? extraerPrecioFinLinea(lineas[idx + 1]) : null;
        var sigResto = sigInfo && sigInfo.precio != null ? sigInfo.resto : '';
        var sigSoloSku = sigResto && esSoloSku(sigResto);

        // Caso 1: modelo arriba y (SKU + precio) o (specs + precio) justo abajo
        if (sec && !RE_ENCABEZADO_SECCION.test(sec) && !/^[-=*#]/.test(l) && sigInfo && sigInfo.precio != null && (sigSoloSku || !sigResto || esInicioSpecs(sigResto))) {
          tituloPendiente = tituloPendiente ? unirNombreYSpecs(tituloPendiente, sec) : sec;
          continue;
        }
        // Caso 2: renglón de especificaciones debajo del producto con precio
        if (crudos.length > 0 && esContinuacionSpecs(sec, crudos[crudos.length - 1].nombre)) {
          crudos[crudos.length - 1].nombre = unirNombreYSpecs(crudos[crudos.length - 1].nombre, sec);
          continue;
        }
        // Caso 3: título de categoría (ej. "CONSOLAS", "=== PROCESADORES ===")
        if (sec.length >= 2 && sec.length <= 55 && /[a-záéíóúñ]{2,}/i.test(sec) && (!/\d{4,}/.test(sec) || RE_ENCABEZADO_SECCION.test(sec))) {
          catActual = sec;
          tituloPendiente = '';
        } else {
          errores.push('Línea ' + (idx + 1) + ': no encontré precio (' + l.slice(0, 40) + ')');
        }
        continue;
      }

      var precio = info.precio;
      var resto = info.resto;
      var sku = '';

      if (tituloPendiente && /^[A-Za-z0-9._-]{3,16}$/.test(resto) && /\d/.test(resto)) {
        sku = resto;
        resto = tituloPendiente;
        tituloPendiente = '';
      } else {
        var ms = /^([A-Za-z0-9._-]{3,16})(?:\s{2,}|\t+|\s*[-|]\s+)(.+)$/.exec(resto);
        if (ms && /\d/.test(ms[1])) {
          sku = ms[1];
          resto = ms[2].trim();
        }
        if (tituloPendiente) {
          resto = unirNombreYSpecs(tituloPendiente, resto);
          tituloPendiente = '';
        }
      }

      if (!resto) {
        errores.push('Línea ' + (idx + 1) + ': falta el nombre del producto');
        continue;
      }

      crudos.push({ sku: sku, nombre: resto, precio: precio, categoria: catActual });
    }

    var r = normalizar(crudos, opts);
    r.errores = errores.concat(r.errores);
    return r;
  }

  // ── JSON (del parser PDF o plano) ────────────────────────────
  function parseJson(texto, opts) {
    var j;
    try { j = JSON.parse(texto); } catch (e) { return null; }
    var crudos = [];
    var fecha = null;
    if (j && Array.isArray(j.categories)) {
      if (j.publishedAt || j.parsedAt) fecha = String(j.publishedAt || j.parsedAt).slice(0, 10);
      j.categories.forEach(function (c) {
        (c && Array.isArray(c.products) ? c.products : []).forEach(function (p) {
          crudos.push({ sku: p.sku, nombre: p.name || p.nombre, precio: p.price != null ? p.price : p.precio, categoria: p.category || c.name || '' });
        });
      });
    } else if (Array.isArray(j)) {
      j.forEach(function (p) {
        if (!p || typeof p !== 'object') return;
        var precio = p.precio != null ? p.precio : (p.costo != null ? p.costo : p.price);
        crudos.push({ sku: p.sku || p.ref, nombre: p.nombre || p.name, precio: precio, categoria: p.categoria || p.cat || p.category || '', stock: p.stock });
      });
    } else if (j && Array.isArray(j.items)) {
      crudos = j.items;
    } else {
      return null;
    }
    var r = normalizar(crudos, opts);
    r.formato = 'json';
    if (fecha) r.fecha = fecha;
    return r;
  }

  // ── Punto de entrada para texto / CSV / TSV / JSON ───────────
  function parseTexto(texto, opts) {
    opts = opts || {};
    var s = String(texto || '').replace(/^\uFEFF/, '').trim();
    if (!s) return { items: [], errores: ['No hay datos para leer'], formato: 'vacio', pareceEnMiles: false };

    if (/^[\[{]/.test(s)) {
      var rj = parseJson(s, opts);
      if (rj) return rj;
    }

    var lineas = s.split(/\r?\n/).filter(function (l) { return l.trim(); });
    if (!lineas.length) return { items: [], errores: ['No hay datos para leer'], formato: 'vacio', pareceEnMiles: false };

    // Elegir separador tabular si la mayoría de las primeras líneas lo usan
    var muestra = lineas.slice(0, 15);
    var seps = ['\t', ';', ','];
    var sepElegido = null;
    for (var si = 0; si < seps.length; si++) {
      var sep = seps[si];
      var conSep = muestra.filter(function (l) { return partirCsv(l, sep).length >= 2; }).length;
      if (conSep >= Math.max(1, Math.ceil(muestra.length * 0.5))) {
        // Evitar confundir una coma de precio ("1,450,000") en texto libre con CSV
        if (sep === ',' && muestra.every(function (l) { return !/"/.test(l) && /\d,\d{3}/.test(l) && partirCsv(l, ',').length <= 3; })) {
          continue;
        }
        sepElegido = sep;
        break;
      }
    }

    if (sepElegido) {
      var filas = lineas.map(function (l) { return partirCsv(l, sepElegido); });
      var rt = parseTabla(filas, opts);
      if (rt.items.length) {
        rt.formato = 'tabla';
        return rt;
      }
    }

    var rl = parseLineasLibres(lineas, opts);
    rl.formato = 'texto';
    return rl;
  }

  // ── Agrupar texto extraído de PDF (pdf.js) en líneas tabulares ──
  // textItems: [{ str, x, y }] de una página (y crece hacia abajo o arriba: tolerancia 5 px)
  function agruparItemsPdf(textItems) {
    var limpios = (textItems || [])
      .map(function (it) {
        var str = String(it && it.str != null ? it.str : (it && it.text != null ? it.text : '')).trim();
        return str ? { str: str, x: Number(it.x) || 0, y: Number(it.y) || 0, w: Number(it.w) || 0 } : null;
      })
      .filter(Boolean);
    if (!limpios.length) return [];

    // En PDF estándar (pdf.js transform[5]), Y más grande está ARRIBA de la página.
    limpios.sort(function (a, b) { return b.y - a.y || a.x - b.x; });
    var grupos = [];
    limpios.forEach(function (it) {
      var ult = grupos[grupos.length - 1];
      if (ult && Math.abs(ult.y - it.y) <= 5) ult.items.push(it);
      else grupos.push({ y: it.y, items: [it] });
    });

    return grupos.map(function (g) {
      g.items.sort(function (a, b) { return a.x - b.x; });
      var out = g.items[0].str;
      for (var i = 1; i < g.items.length; i++) {
        var prev = g.items[i - 1];
        var cur = g.items[i];
        var finPrev = prev.w > 0 ? prev.x + prev.w : prev.x + prev.str.length * 4.5;
        var hueco = cur.x - finPrev;
        out += (hueco > 16 ? '\t' : ' ') + cur.str;
      }
      return out.trim();
    }).filter(Boolean);
  }

  // ── Lector Excel (.xlsx) sin dependencias (ZIP + XML) ────────
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

  function leerEntradasZip(bytes) {
    if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
    if (bytes.length > MAX_ZIP_BYTES) throw new Error('El archivo Excel supera el tamaño máximo (15 MB).');
    if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      throw new Error('Este archivo no es un Excel .xlsx válido. Si es .xls antiguo, guárdalo como .xlsx o .csv, o copia y pega las filas.');
    }
    // Buscar End of Central Directory (PK\x05\x06) desde el final
    var eocd = -1;
    var minPos = Math.max(0, bytes.length - 65557);
    for (var p = bytes.length - 22; p >= minPos; p--) {
      if (bytes[p] === 0x50 && bytes[p + 1] === 0x4b && bytes[p + 2] === 0x05 && bytes[p + 3] === 0x06) {
        eocd = p;
        break;
      }
    }
    if (eocd < 0) throw new Error('No pude leer el archivo Excel (.xlsx dañado o incompleto).');

    var total = u16(bytes, eocd + 10);
    var cdOffset = u32(bytes, eocd + 16);
    var dec = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
    function decStr(arr) {
      if (dec) return dec.decode(arr);
      var s = '';
      for (var k = 0; k < arr.length; k++) s += String.fromCharCode(arr[k]);
      return s;
    }

    var mapa = {};
    var off = cdOffset;
    for (var i = 0; i < total && off + 46 <= bytes.length; i++) {
      if (u32(bytes, off) !== 0x02014b50) break;
      var metodo = u16(bytes, off + 10);
      var tamComp = u32(bytes, off + 20);
      var tamOrig = u32(bytes, off + 24);
      var nLen = u16(bytes, off + 28);
      var eLen = u16(bytes, off + 30);
      var cLen = u16(bytes, off + 32);
      var locOff = u32(bytes, off + 42);
      var nombre = decStr(bytes.subarray(off + 46, off + 46 + nLen));
      off += 46 + nLen + eLen + cLen;

      if (locOff + 30 > bytes.length || u32(bytes, locOff) !== 0x04034b50) continue;
      var lnLen = u16(bytes, locOff + 26);
      var leLen = u16(bytes, locOff + 28);
      var dataStart = locOff + 30 + lnLen + leLen;
      var dataEnd = dataStart + tamComp;
      if (dataEnd > bytes.length) continue;

      mapa[nombre] = { metodo: metodo, tamOrig: tamOrig, datos: bytes.subarray(dataStart, dataEnd) };
    }
    return mapa;
  }

  async function leerTextoZip(entry, inflateRaw) {
    if (!entry) return '';
    if (entry.tamOrig > MAX_XML_BYTES) throw new Error('Una hoja del archivo Excel es demasiado grande.');
    var raw;
    if (entry.metodo === 0) {
      raw = entry.datos;
    } else if (entry.metodo === 8) {
      if (typeof inflateRaw !== 'function') throw new Error('Tu navegador no soporta descomprimir archivos .xlsx.');
      raw = await inflateRaw(entry.datos);
      if (raw.length > MAX_XML_BYTES) throw new Error('Una hoja del archivo Excel es demasiado grande.');
    } else {
      throw new Error('Compresión de Excel no soportada (método ' + entry.metodo + ').');
    }
    return new TextDecoder('utf-8').decode(raw);
  }

  function decXml(s) {
    return String(s || '')
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(parseInt(d, 10)); })
      .replace(/&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&gt;/g, '>')
      .replace(/&lt;/g, '<')
      .replace(/&amp;/g, '&');
  }

  function colIdx(ref) {
    var m = /^([A-Z]+)/i.exec(String(ref || ''));
    if (!m) return -1;
    var s = m[1].toUpperCase(), n = 0;
    for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n - 1;
  }

  function parseSharedStrings(xml) {
    var out = [];
    if (!xml) return out;
    var reSi = /<si\b[^>]*>([\s\S]*?)<\/si>/g, m;
    while ((m = reSi.exec(xml))) {
      var partes = [], reT = /<t\b[^>]*>([\s\S]*?)<\/t>/g, mt;
      while ((mt = reT.exec(m[1]))) partes.push(decXml(mt[1]));
      out.push(partes.join(''));
    }
    return out;
  }

  function resolverHojas(entradas, wbXml, relsXml) {
    var hojas = [];
    if (wbXml && relsXml) {
      var relMapa = {};
      var reRel = /<Relationship\b[^>]*>/g, mr;
      while ((mr = reRel.exec(relsXml))) {
        var mid = /\bId="([^"]+)"/.exec(mr[0]);
        var mt = /\bTarget="([^"]+)"/.exec(mr[0]);
        if (mid && mt) {
          var ruta = mt[1].replace(/^\/+/, '');
          if (ruta.indexOf('xl/') !== 0) ruta = 'xl/' + ruta;
          relMapa[mid[1]] = ruta;
        }
      }
      var reSh = /<sheet\b[^>]*>/g, ms;
      while ((ms = reSh.exec(wbXml))) {
        var tag = ms[0];
        if (/\bstate="(?:hidden|veryHidden)"/i.test(tag)) continue;
        var mNom = /\bname="([^"]*)"/.exec(tag);
        var mRid = /\br:id="([^"]*)"/.exec(tag);
        var rRuta = mRid ? relMapa[mRid[1]] : '';
        if (rRuta && entradas[rRuta]) {
          hojas.push({ ruta: rRuta, nombre: mNom ? decXml(mNom[1]) : 'Hoja ' + (hojas.length + 1) });
        }
      }
    }
    if (!hojas.length) {
      if (entradas['xl/worksheets/sheet1.xml']) hojas.push({ ruta: 'xl/worksheets/sheet1.xml', nombre: 'Hoja 1' });
      else {
        Object.keys(entradas).filter(function (k) { return /^xl\/worksheets\/sheet\d+\.xml$/i.test(k); }).sort().forEach(function (k, idx) {
          hojas.push({ ruta: k, nombre: 'Hoja ' + (idx + 1) });
        });
      }
    }
    return hojas;
  }

  function parseSheetXml(xml, sst) {
    var filas = [];
    var reRow = /<row\b[^>]*>([\s\S]*?)<\/row>/g, mr;
    while ((mr = reRow.exec(xml)) && filas.length < MAX_FILAS) {
      var fila = [];
      var reCell = /<c\b([^>]*)>([\s\S]*?)<\/c>/g, mc;
      while ((mc = reCell.exec(mr[1]))) {
        var attrs = mc[1], body = mc[2];
        var rAttr = /\br="([^"]+)"/.exec(attrs);
        var tAttr = /\bt="([^"]+)"/.exec(attrs);
        var tipo = tAttr ? tAttr[1] : '';
        var idx = rAttr ? colIdx(rAttr[1]) : fila.length;
        if (idx < 0 || idx > 200) continue;

        var val = '';
        if (tipo === 'inlineStr') {
          var partes = [], reT = /<t\b[^>]*>([\s\S]*?)<\/t>/g, mt;
          while ((mt = reT.exec(body))) partes.push(decXml(mt[1]));
          val = partes.join('');
        } else {
          var mv = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
          if (mv) {
            var crudo = decXml(mv[1]);
            if (tipo === 's') {
              var si = parseInt(crudo, 10);
              val = isFinite(si) && sst[si] != null ? sst[si] : '';
            } else {
              val = crudo;
            }
          }
        }
        fila[idx] = val;
      }
      if (fila.some(function (x) { return x != null && String(x).trim() !== ''; })) {
        for (var k = 0; k < fila.length; k++) if (fila[k] == null) fila[k] = '';
        filas.push(fila);
      }
    }
    return filas;
  }

  async function parseXlsx(bytes, inflateRaw, opts) {
    opts = opts || {};
    var entradas = leerEntradasZip(bytes);
    var sstXml = entradas['xl/sharedStrings.xml'] ? await leerTextoZip(entradas['xl/sharedStrings.xml'], inflateRaw) : '';
    var wbXml = entradas['xl/workbook.xml'] ? await leerTextoZip(entradas['xl/workbook.xml'], inflateRaw) : '';
    var relsXml = entradas['xl/_rels/workbook.xml.rels'] ? await leerTextoZip(entradas['xl/_rels/workbook.xml.rels'], inflateRaw) : '';
    var hojas = resolverHojas(entradas, wbXml, relsXml);
    if (!hojas.length) throw new Error('No encontré hojas de cálculo dentro del archivo Excel.');
    var sst = parseSharedStrings(sstXml);

    var resultados = [];
    for (var i = 0; i < hojas.length; i++) {
      var h = hojas[i];
      var sheetXml = await leerTextoZip(entradas[h.ruta], inflateRaw);
      var filas = parseSheetXml(sheetXml, sst);
      if (!filas.length) continue;
      var catHoja = (hojas.length > 1 || RE_ENCABEZADO_SECCION.test(h.nombre)) && !/^hoja\s*\d+$/i.test(h.nombre) ? h.nombre : '';
      var rh = parseTabla(filas, { enMiles: opts.enMiles, categoriaDefecto: catHoja });
      if (rh.items.length) resultados.push({ nombre: h.nombre, res: rh });
      else if (!resultados.length && i === hojas.length - 1) {
        rh.formato = 'xlsx';
        rh.hoja = h.nombre;
        return rh;
      }
    }

    if (!resultados.length) {
      return { items: [], errores: ['No encontré productos con precio en el archivo Excel.'], formato: 'xlsx', hoja: hojas[0].nombre, pareceEnMiles: false };
    }
    if (resultados.length === 1) {
      var unico = resultados[0].res;
      unico.formato = 'xlsx';
      unico.hoja = resultados[0].nombre;
      return unico;
    }

    var combinados = [];
    var errores = [];
    resultados.forEach(function (x) {
      combinados = combinados.concat(x.res.items);
      errores = errores.concat(x.res.errores);
    });
    var final = normalizar(combinados, { enMiles: false });
    final.errores = errores.concat(final.errores);
    final.pareceEnMiles = !opts.enMiles && detectarEnMiles(final.items);
    final.formato = 'xlsx';
    final.hoja = resultados.map(function (x) { return x.nombre; }).join(' + ');
    return final;
  }

  // ── Foto de lista (IA perfil 'leer') ─────────────────────────
  var PROMPT_FOTO = 'Eres un lector de listas de precios de tiendas de tecnología en Colombia. '
    + 'Mira la imagen y devuelve SOLO JSON válido con esta forma, sin texto antes ni después: '
    + '{"items":[{"sku":"","nombre":"Nombre completo del producto","precio":2350000,"categoria":"","stock":null}],"notas":""}. '
    + 'Reglas: precio siempre como entero en pesos colombianos sin puntos ni signos (si en la lista dice 1.450.000 escribe 1450000; si dice 1.450 y son precios en miles escribe 1450000). '
    + 'En portátiles, computadores y combos incluye TODAS las especificaciones visibles dentro de "nombre" (marca, modelo/referencia, procesador, RAM, almacenamiento SSD/HDD, gráfica, pantalla, sistema operativo y color, por ejemplo "ASUS Vivobook X1504VA / Core i5 1334U + 16GB DDR5 + SSD 512GB + 15.6\\" FHD"), aunque en la imagen vengan en columnas separadas o en renglones debajo del modelo. '
    + 'Si no hay código o SKU, deja "". Si hay existencias o cantidad visible, pon el entero en stock, si no null. '
    + 'No inventes productos ni precios; si una fila es ilegible, omítela y menciónalo en notas.';

  function interpretarFoto(texto, opts) {
    var s = String(texto || '');
    var a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return { items: [], errores: ['La IA no devolvió una lista legible. Intenta con una foto más nítida.'], notas: '', formato: 'foto', pareceEnMiles: false };
    var j;
    try { j = JSON.parse(s.slice(a, b + 1)); } catch (e) {
      return { items: [], errores: ['No se pudo leer la respuesta de la IA. Intenta de nuevo.'], notas: '', formato: 'foto', pareceEnMiles: false };
    }
    var r = normalizar(Array.isArray(j.items) ? j.items : [], opts);
    r.notas = txt(j.notas, 200);
    r.formato = 'foto';
    return r;
  }

  // ── Vista previa de cambios antes de aplicar ─────────────────
  // actuales: [{ sku, name|nombre, price (miles)|precio (COP)|costo (COP) }]
  function resumenCambios(nuevos, actuales, opts) {
    opts = opts || {};
    var actualesEnMiles = opts.actualesEnMiles === true;
    var porSku = {}, porNom = {};
    (actuales || []).forEach(function (p) {
      if (!p) return;
      var precio = p.precio != null ? Math.round(Number(p.precio))
        : (p.costo != null ? Math.round(Number(p.costo))
        : (p.price != null ? Math.round(Number(p.price) * (actualesEnMiles ? 1000 : 1)) : 0));
      var sku = limpiarSku(p.sku || p.ref);
      var nom = norm(p.nombre || p.name);
      if (sku) porSku[sku] = precio;
      if (nom) porNom[nom] = precio;
    });

    var cNuevos = 0, subieron = 0, bajaron = 0, sinCambio = 0;
    var filas = (nuevos || []).map(function (it) {
      var prev = porSku[it.sku] != null ? porSku[it.sku] : (porNom[norm(it.nombre)] != null ? porNom[norm(it.nombre)] : null);
      var cambio = 'nuevo';
      if (prev != null && prev > 0) {
        if (it.precio > prev) { cambio = 'subio'; subieron++; }
        else if (it.precio < prev) { cambio = 'bajo'; bajaron++; }
        else { cambio = 'igual'; sinCambio++; }
      } else {
        cNuevos++;
      }
      return Object.assign({}, it, { cambio: cambio, precioAnterior: prev });
    });

    return {
      total: filas.length,
      nuevos: cNuevos,
      subieron: subieron,
      bajaron: bajaron,
      cambiaron: subieron + bajaron,
      sinCambio: sinCambio,
      filas: filas
    };
  }

  // Conversión al formato interno del catálogo (precios en MILES de COP)
  function aCatalogo(items) {
    var arr = (items || []).map(function (it) {
      return {
        sku: it.sku,
        name: it.nombre,
        price: Math.round(it.precio / 1000),
        cat: it.categoria || ''
      };
    });
    arr._alreadyNormalized = true;
    return arr;
  }

  // Conversión al formato de listas de vecinos (costos en COP entero)
  function aVecino(items) {
    return (items || []).map(function (it) {
      return { ref: it.sku, nombre: it.nombre, costo: it.precio };
    });
  }

  var api = {
    MAX_ITEMS: MAX_ITEMS,
    PROMPT_FOTO: PROMPT_FOTO,
    parsePrecio: parsePrecio,
    parseStock: parseStock,
    normalizar: normalizar,
    parseTabla: parseTabla,
    parseTexto: parseTexto,
    agruparItemsPdf: agruparItemsPdf,
    parseXlsx: parseXlsx,
    interpretarFoto: interpretarFoto,
    resumenCambios: resumenCambios,
    aCatalogo: aCatalogo,
    aVecino: aVecino
  };
  root.ImportarLista = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
