// ============================================================
// COMPATIBILIDAD DE PIEZAS DE PC — se decide con código, no con la IA
// ============================================================
// La IA elige y vende; esto garantiza que lo que propone funciona junto.
// Lee cada pieza por su NOMBRE (las listas de precios lo dicen casi todo):
//
//   "AMD RYZEN 5 5500 (4,2-6COR RADEON) NO VIDEO AM4"   → procesador AM4, sin video
//   "ASUS PRIME B850M-A WIFI 2 GPU 4DDR5 RYZ"           → board AM5, DDR5
//   "INTEL CORE i5 14400F ... XIV NO VIDEO"            → procesador LGA1700, sin video
//   "FUENTE CORSAIR CX650 80P BRONZE"                  → fuente 650 W
//
// También corrige la categoría para armar PCs: en las listas reales, bajo
// "FUENTE" vienen ventiladores y disipadores, bajo "BOARD" un monitor, bajo
// "ALMACENAMIENTO" memorias USB. pieza(nombre).cat dice qué es de verdad.
//
//   pieza(nombre)       → { cat, socket, ddr, video, consumo, watts, ... } o { cat: null }
//   verificar(piezas)   → { ok, problemas: [texto], avisos: [texto], consumo, fuenteMinima }
//
// Globales que expone: Compatibilidad (también module.exports)
// Depende de: nada (se prueba en tests/compatibilidad.test.js)
// ============================================================
(function (root) {
  'use strict';

  function norm(s) { return String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, ' ').replace(/\s+/g, ' '); }

  // ── Procesador ───────────────────────────────────────────
  function procesador(n) {
    if (!/\b(RYZEN|CORE ?I[3579]|CORE ULTRA|INTEL CORE|ATHLON|PENTIUM|CELERON)\b/.test(n) || /\bPORTATIL|LAPTOP|NOTEBOOK\b/.test(n)) return null;
    if (/\b(BOARD|FUENTE|CAJA|DISIPADOR)\b/.test(n)) return null;
    var p = { cat: 'PROCESADOR', marca: /RYZEN|ATHLON|AMD/.test(n) ? 'AMD' : 'INTEL' };
    if (p.marca === 'AMD') {
      var m = /RYZEN\s*[3579]\s*-?\s*(\d{4})\s*(X3D|X 3D|XT|GT|GE|G|F|X)?/.exec(n);
      var modelo = m ? Number(m[1]) : 0, suf = m ? String(m[2] || '').replace(' ', '') : '';
      p.socket = /\bAM5\b/.test(n) ? 'AM5' : /\bAM4\b/.test(n) ? 'AM4' : modelo >= 7000 ? 'AM5' : modelo ? 'AM4' : '';
      // AM4: solo los G traen video. AM5: todos menos los F (y lo que diga "NO VIDEO")
      p.video = /NO ?VID/.test(n) ? false : p.socket === 'AM4' ? /^G/.test(suf) : !/^F/.test(suf);
      p.consumo = /9950|9900|7950|7900/.test(String(modelo)) ? 170 : /X3D/.test(suf) ? 120 : suf === 'X' ? 120 : 88;
    } else {
      var u = /CORE ULTRA\s*[3579]?\s*(\d{3})\s*(KF|K|F)?/.exec(n);
      var c = /\bI([3579])\s*-?\s*(\d{4,5})\s*(KF|KS|K|F|T)?\b/.exec(n);
      var gen = c ? Number(String(c[2]).slice(0, 2)) : 0;
      if (u || /CORE ULTRA/.test(n)) p.socket = 'LGA1851';
      else if (/\bXII|XIII|XIV\b/.test(n) || (gen >= 12 && gen <= 14)) p.socket = 'LGA1700';
      else if (gen === 10 || gen === 11) p.socket = 'LGA1200';
      else p.socket = '';
      var sufI = c ? String(c[3] || '') : u ? String(u[2] || '') : '';
      p.video = /NO ?VID/.test(n) ? false : !/F/.test(sufI);
      var tier = c ? Number(c[1]) : 5;
      p.consumo = /K/.test(sufI) ? (tier >= 7 ? 250 : 180) : (tier >= 7 ? 200 : 120);
    }
    return p;
  }

  // ── Board ────────────────────────────────────────────────
  var CHIPSETS = [
    [/\b(A320|B350|X370|B450|X470|A520|B550|X570)M?\b/, 'AM4'],
    [/\b(A620|B650E?|X670E?|B840|B850|X870E?)M?\b/, 'AM5'],
    [/\b(H610|B660|H670|Z690|B760|H770|Z790)M?\b/, 'LGA1700'],
    [/\b(H810|B860|Z890)M?\b/, 'LGA1851'],
    [/\b(H410|B460|H470|Z490|H510|B560|H570|Z590)M?\b/, 'LGA1200']
  ];
  function board(n) {
    if (/\b(MONITOR|OLED|LED|IPS|PULGADAS|HZ|DIADEMA|AUDIFONO|MOUSE|TECLADO|RYZEN|INTEL CORE|CORE I[3579])\b|"/.test(n)) return null;
    // Una board dice algo de board: memoria, ranuras, red, tamaño o la plataforma
    if (!/DDR[45]|PCI|ATX|MICRO|WIFI|\bRYZ\b|\bX(II|III|IV)\b|\bGPU\b/.test(n)) return null;
    var socket = '';
    for (var i = 0; i < CHIPSETS.length; i++) {
      var m = CHIPSETS[i][0].exec(n.replace(/-/g, ' '));
      if (m) { socket = CHIPSETS[i][1]; break; }
    }
    if (!socket) { var s = /\b(AM4|AM5|LGA ?1700|LGA ?1851|LGA ?1200)\b/.exec(n); if (s) socket = s[1].replace(' ', ''); }
    if (!socket) return null;
    var ddr = /DDR5/.test(n) ? 'DDR5' : /DDR4/.test(n) ? 'DDR4' : socket === 'AM5' || socket === 'LGA1851' ? 'DDR5' : socket === 'AM4' || socket === 'LGA1200' ? 'DDR4' : '';
    return { cat: 'BOARD', socket: socket, ddr: ddr, micro: /\b[A-Z]\d{3}M\b|MICRO|MATX|\bM-/.test(n) };
  }

  // ── Memoria (de escritorio) ──────────────────────────────
  function memoria(n) {
    if (!/^(KIT )?DDR[45]\b/.test(n.trim()) || /PORTATIL|SODIMM|LAPTOP|USADA/.test(n)) return null;
    var gb = /(\d{1,3})\s*G(B)?\b/.exec(n);
    return { cat: 'MEMORIA', ddr: /DDR5/.test(n) ? 'DDR5' : 'DDR4', gb: gb ? Number(gb[1]) : 0 };
  }

  // ── Tarjeta gráfica ──────────────────────────────────────
  var CONSUMO_GPU = [
    [/RTX\s*-?\s*5090/, 575], [/RTX\s*-?\s*5080/, 360], [/RTX\s*-?\s*5070\s*TI/, 300], [/RTX\s*-?\s*5070/, 250],
    [/RTX\s*-?\s*5060\s*TI/, 180], [/RTX\s*-?\s*5060/, 150], [/RTX\s*-?\s*5050/, 130],
    [/RTX\s*-?\s*4090/, 450], [/RTX\s*-?\s*4080/, 320], [/RTX\s*-?\s*4070/, 220], [/RTX\s*-?\s*4060\s*TI/, 165], [/RTX\s*-?\s*4060/, 115],
    [/RTX\s*-?\s*3060/, 170], [/RTX\s*-?\s*3050/, 130], [/GTX\s*-?\s*16[56]0/, 120],
    [/RX\s*-?\s*9070\s*XT/, 304], [/RX\s*-?\s*9070/, 220], [/RX\s*-?\s*9060\s*XT/, 160], [/RX\s*-?\s*90[56]0/, 140],
    [/RX\s*-?\s*7[89]00/, 300], [/RX\s*-?\s*7[67]00/, 220], [/RX\s*-?\s*[67]600/, 165]
  ];
  function grafica(n) {
    if (!/\b(RTX|GTX|RADEON RX|RX ?\d{4}|GEFORCE|ARC A\d)/.test(n) || /\b(RYZEN|CORE|PORTATIL|LAPTOP|CABLE|SOPORTE|EXTENSOR)\b/.test(n)) return null;
    var w = 200;
    for (var i = 0; i < CONSUMO_GPU.length; i++) if (CONSUMO_GPU[i][0].test(n)) { w = CONSUMO_GPU[i][1]; break; }
    return { cat: 'GRÁFICA', consumo: w };
  }

  // ── Fuente ───────────────────────────────────────────────
  function fuente(n) {
    if (!/^FUENTE\b/.test(n.trim()) && !/\bFUENTE (DE PODER )?\w/.test(n)) return null;
    if (/\b(VENTILADOR|DISIPADOR|REFRIGERACION|CABLE)\b/.test(n)) return null;
    var m = /(\d{3,4})\s*W\b/.exec(n) || /\b(?:CX|RM|NE|G|BF|HCG PRO |MEGA )(\d{3,4})/.exec(n);
    return m ? { cat: 'FUENTE', watts: Number(m[1]) } : null;
  }

  // ── Almacenamiento interno, caja y disipador ─────────────
  function almacenamiento(n) {
    if (/\b(USB|EXTERNO|EXTERNA|MICRO ?SD|\bSD\b|MEMORIA USB)\b/.test(n)) return null;
    if (!/\b(SSD|SOLIDO|NVME|M\.?2|HDD|DISCO DURO|\d+\s*TERAS?\s+SATA|CAVIAR|BARRACUDA)\b/.test(n)) return null;
    return { cat: 'ALMACENAMIENTO', nvme: /NVME|M\.?2/.test(n) };
  }
  function caja(n) {
    if (!/^CAJA\b/.test(n.trim()) || /\bEXTERNA|2\.5|HDD|SSD\b/.test(n)) return null;
    return { cat: 'CAJA', fuenteIncluida: /\bCON FUENTE|\+ ?FUENTE|FUENTE \d{3}/.test(n) };
  }
  function disipador(n) {
    if (!/^(DISIPADOR|REFRIGERACION|ENFRIAMIENTO LIQUIDO)\b/.test(n.trim())) return null;
    return { cat: 'DISIPADOR', liquida: /REFRIGERACION|LIQUID|\b(240|280|360)\b/.test(n) };
  }

  function pieza(nombre) {
    var n = norm(nombre);
    // "CAJA .../RYZ 7 5700X+16GB+NVMe" (equipo armado) o "LENOVO .../CORE i5+16GB" (portátil): no es una pieza suelta
    if (/\/.*\+/.test(n)) return { cat: null, equipo: true };
    return fuente(n) || disipador(n) || caja(n) || memoria(n) || board(n) || procesador(n) || grafica(n) || almacenamiento(n) || { cat: null };
  }

  function nombreCorto(x) { return String(x.nombre || x.name || '').split(/\s+/).slice(0, 6).join(' '); }

  // piezas: [{ nombre (o name), cantidad? }], opts?: { sinGrafica?, yaTiene?: ['CAJA', 'FUENTE'…] }
  // → qué falla y qué conviene. Lo que el cliente ya tiene no falta: queda como aviso para confirmar.
  function verificar(piezas, opts) {
    opts = opts || {};
    var ya = Array.isArray(opts.yaTiene) ? opts.yaTiene : [];
    var sinGrafica = opts.sinGrafica === true || ya.indexOf('GRÁFICA') >= 0;
    var tiene = function (cat) { return ya.indexOf(cat) >= 0; };
    var p = (piezas || []).map(function (x) { return Object.assign({ nombre: x.nombre || x.name || '' }, pieza(x.nombre || x.name || '')); });
    var de = function (cat) { return p.filter(function (x) { return x.cat === cat; }); };
    var cpu = de('PROCESADOR'), mb = de('BOARD'), ram = de('MEMORIA'), gpu = de('GRÁFICA'), psu = de('FUENTE'), disco = de('ALMACENAMIENTO'), gab = de('CAJA'), fan = de('DISIPADOR');
    var problemas = [], avisos = [];

    if (cpu.length !== 1) problemas.push(cpu.length ? 'Hay ' + cpu.length + ' procesadores: un PC lleva uno.' : 'Falta el procesador.');
    if (mb.length !== 1) problemas.push(mb.length ? 'Hay ' + mb.length + ' boards: un PC lleva una.' : 'Falta la board.');
    if (!ram.length) { if (tiene('MEMORIA')) avisos.push('Usa la memoria del cliente: confirma que es ' + ((mb[0] && mb[0].ddr) || 'del tipo de la board') + '.'); else problemas.push('Falta la memoria RAM.'); }
    if (!disco.length && !tiene('ALMACENAMIENTO')) problemas.push('Falta el almacenamiento (SSD).');
    var c = cpu[0], b = mb[0];
    if (c && b && c.socket && b.socket && c.socket !== b.socket) problemas.push('El procesador ' + nombreCorto(c) + ' es ' + c.socket + ' y la board ' + nombreCorto(b) + ' es ' + b.socket + ': no encajan.');
    if (b && b.ddr) ram.forEach(function (r) { if (r.ddr !== b.ddr) problemas.push('La memoria ' + nombreCorto(r) + ' es ' + r.ddr + ' y la board usa ' + b.ddr + '.'); });
    if (c && c.video === false && !gpu.length) {
      if (sinGrafica) avisos.push('Sin tarjeta gráfica (el cliente ya tiene una): confirma el modelo para validar el consumo y tamaño.');
      else problemas.push('El procesador ' + nombreCorto(c) + ' no trae video: necesita tarjeta gráfica.');
    }
    if (gpu.length > 1) avisos.push('Lleva ' + gpu.length + ' tarjetas gráficas.');

    var consumoGpu = gpu.length ? gpu.reduce(function (s, g) { return s + g.consumo; }, 0) : (sinGrafica ? 220 : 0);
    var consumo = (c ? c.consumo || 100 : 100) + consumoGpu + 80;
    var fuenteMinima = Math.ceil((consumo * 1.3) / 50) * 50;
    var incluida = gab.some(function (g) { return g.fuenteIncluida; });
    if (!psu.length && !incluida) {
      if (tiene('FUENTE')) avisos.push('Usa la fuente del cliente: confirma que da mínimo ' + fuenteMinima + ' W.');
      else problemas.push('Falta la fuente (mínimo ' + fuenteMinima + ' W).');
    }
    psu.forEach(function (f) { if (f.watts < fuenteMinima) problemas.push('La fuente de ' + f.watts + ' W se queda corta: este equipo pide mínimo ' + fuenteMinima + ' W.'); });
    if (!gab.length) avisos.push(tiene('CAJA') ? 'Usa la caja del cliente: confirma que le cabe la board.' : 'No lleva caja.');
    if (c && !fan.length && (c.consumo >= 120 || /NO ?FAN/.test(norm(c.nombre)))) {
      avisos.push(tiene('DISIPADOR')
        ? 'Usa la refrigeración del cliente: confirma que trae soporte para ' + (c.socket || 'el socket del procesador') + '.'
        : 'El procesador ' + nombreCorto(c) + ' no trae disipador: conviene agregar uno.');
    }

    return { ok: !problemas.length, problemas: problemas, avisos: avisos, consumo: consumo, fuenteMinima: fuenteMinima };
  }

  var api = { pieza: pieza, verificar: verificar };
  root.Compatibilidad = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
