// ============================================================
// NOMBRE COMERCIAL — traduce cadenas crudas de listas de proveedor
// a título humano + especificaciones limpias + referencia discreta
// ============================================================
// Lógica pura, sin DOM ni red. Lo usan:
//   - api/_lib/asesor.js (buscar_productos → nombre_comercial para el bot)
//   - api/_lib/cotizacion-oficial.js (ítems de la cotización oficial PNG)
//   - ui/cotizacion-imagen.js (imagen comparativa PNG)
//   - catalogo.html (tarjetas del catálogo público)
//
// Globales que expone: NombreComercial (también module.exports)
//   NombreComercial.formatear(nombre, categoria?)
//     -> { titulo, specs, ref, corto, original }
// ============================================================
(function (root) {
  'use strict';

  // Marcas y siglas con capitalización oficial
  var PALABRAS_EXACTAS = {
    asus: 'ASUS', acer: 'Acer', lenovo: 'Lenovo', hp: 'HP', dell: 'Dell', lg: 'LG',
    msi: 'MSI', aoc: 'AOC', benq: 'BenQ', samsung: 'Samsung', gigabyte: 'Gigabyte',
    amd: 'AMD', intel: 'Intel', nvidia: 'NVIDIA', geforce: 'GeForce', radeon: 'Radeon',
    corsair: 'Corsair', logitech: 'Logitech', redragon: 'Redragon', razer: 'Razer',
    hyperx: 'HyperX', kingston: 'Kingston', crucial: 'Crucial', lexar: 'Lexar',
    patriot: 'Patriot', adata: 'ADATA', xpg: 'XPG', antec: 'Antec', cougar: 'Cougar',
    deepcool: 'DeepCool', iceberg: 'Iceberg', cooler: 'Cooler', master: 'Master',
    thermaltake: 'Thermaltake', nzxt: 'NZXT', lian: 'Lian', li: 'Li', noctua: 'Noctua',
    astro: 'Astro', jbl: 'JBL', sony: 'Sony', trust: 'Trust', genius: 'Genius',
    epson: 'Epson', canon: 'Canon', wacom: 'Wacom', elgato: 'Elgato', tp: 'TP',
    asrock: 'ASRock', pny: 'PNY', zotac: 'Zotac', sapphire: 'Sapphire', xfx: 'XFX',
    evga: 'EVGA', seasonic: 'Seasonic', fortron: 'FSP', apc: 'APC', cdp: 'CDP',
    forza: 'Forza', nb: 'NB', huawei: 'Huawei', xiaomi: 'Xiaomi', apple: 'Apple',
    vivobook: 'Vivobook', zenbook: 'Zenbook', expertbook: 'ExpertBook',
    ideapad: 'IdeaPad', thinkpad: 'ThinkPad', thinkbook: 'ThinkBook', yoga: 'Yoga',
    loq: 'LOQ', legion: 'Legion', aspire: 'Aspire', nitro: 'Nitro', predator: 'Predator',
    swift: 'Swift', victus: 'Victus', pavilion: 'Pavilion', omen: 'OMEN', envy: 'Envy',
    inspiron: 'Inspiron', latitude: 'Latitude', vostro: 'Vostro', alienware: 'Alienware',
    tuf: 'TUF', rog: 'ROG', strix: 'Strix', zephyrus: 'Zephyrus', proart: 'ProArt',
    ultrafine: 'UltraFine', ultragear: 'UltraGear', odyssey: 'Odyssey', prime: 'Prime',
    aorus: 'AORUS', ventus: 'Ventus', shadow: 'Shadow', dual: 'Dual', gaming: 'Gaming',
    ryzen: 'Ryzen', core: 'Core', ultra: 'Ultra', athlon: 'Athlon', celeron: 'Celeron',
    rtx: 'RTX', gtx: 'GTX', rx: 'RX', ti: 'Ti', oc: 'OC', super: 'Super',
    rgb: 'RGB', argb: 'ARGB', led: 'LED', ips: 'IPS', oled: 'OLED', va: 'VA', tn: 'TN',
    qhd: 'QHD', wqhd: 'WQHD', uhd: 'UHD', fhd: 'Full HD', wuxga: 'WUXGA',
    '4k': '4K', '5k': '5K', '2k': '2K', '3k': '3K', hd: 'HD',
    ddr4: 'DDR4', ddr5: 'DDR5', nvme: 'NVMe', ssd: 'SSD', hdd: 'HDD', sata: 'SATA',
    usb: 'USB', 'usb-c': 'USB-C', hdmi: 'HDMI', dp: 'DisplayPort', vga: 'VGA',
    wifi: 'WiFi', 'wi-fi': 'WiFi', bt: 'Bluetooth', bluetooth: 'Bluetooth',
    pcie: 'PCIe', atx: 'ATX', 'micro-atx': 'Micro-ATX', matx: 'Micro-ATX', itx: 'Mini-ITX',
    am4: 'AM4', am5: 'AM5', lga1700: 'LGA 1700', lga1851: 'LGA 1851',
    ups: 'UPS', vr: 'VR', ps5: 'PS5', ps4: 'PS4', xbox: 'Xbox', mac: 'Mac', pc: 'PC',
    lightspeed: 'Lightspeed', pro: 'Pro', max: 'Max', mini: 'Mini', lite: 'Lite',
    plus: 'Plus', slim: 'Slim', elite: 'Elite', air: 'Air', go: 'Go',
    mecanico: 'Mecánico', mecanica: 'Mecánica', inalambrico: 'Inalámbrico',
    inalambrica: 'Inalámbrica', ergonomico: 'Ergonómico', ergonomica: 'Ergonómica',
    portatil: 'Portátil', audifono: 'Audífono', audifonos: 'Audífonos',
    microfono: 'Micrófono', camara: 'Cámara', sintetico: 'Sintético', basico: 'Básico',
    optico: 'Óptico', magnetico: 'Magnético', tactil: 'Táctil', electrico: 'Eléctrico',
    liquida: 'Líquida', solido: 'Sólido', graficos: 'Gráficos', grafica: 'Gráfica',
    disipacion: 'Disipación', energia: 'Energía', regulacion: 'Regulación',
    espanol: 'Español', ingles: 'Inglés', ing: 'Inglés', cojin: 'Cojín',
    ayw: 'AYW', hcg: 'HCG', csm: 'CSM', x3d: 'X3D',
    de: 'de', del: 'del', la: 'la', el: 'el', los: 'los', las: 'las', con: 'con',
    sin: 'sin', para: 'para', en: 'en', y: 'y', o: 'o', a: 'a', por: 'por'
  };

  var COLORES_RE = /\b(NEGRO MATE|NEGRA MATE|NEGRO|NEGRA|BLANCO|BLANCA|GRIS OSCURO|GRIS|AZUL OSCURO|AZUL|ROJO|ROJA|ROSA|ROSADO|ROSADA|VERDE|MORADO|MORADA|MAGENTA|PLATA|PLATEADO|DORADO|BEIGE|GRAFITO|CARBON|TITANIO|TERRA COTTA|TERRACOTA|LILA|TURQUESA|AMARILLO|NARANJA)\b/i;

  function limpiarEspacios(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function capitalizarPalabra(w, idx) {
    if (!w) return '';
    // Mantener comillas de pulgadas y números con unidades (15,6", 27", 16GB, 180Hz)
    if (/^\d+(?:[.,]\d+)?["″']$/.test(w)) return w.replace('.', ',').replace('″', '"');
    var mUni = /^(\d+(?:[.,]\d+)?)(gb|tb|mb|hz|khz|mhz|ms|mm|w|va|mah|dpi|cm|kg|m)$/i.exec(w);
    if (mUni) {
      var u = mUni[2].toLowerCase();
      var uFmt = { gb: 'GB', tb: 'TB', mb: 'MB', hz: 'Hz', khz: 'kHz', mhz: 'MHz', ms: 'ms', mm: 'mm', w: 'W', va: 'VA', mah: 'mAh', dpi: 'DPI', cm: 'cm', kg: 'kg', m: 'm' }[u] || mUni[2];
      return mUni[1] + ' ' + uFmt;
    }
    var low = w.toLowerCase();
    var sinTilde = low.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (PALABRAS_EXACTAS[sinTilde]) {
      var ex = PALABRAS_EXACTAS[sinTilde];
      if (idx === 0 && ex.charAt(0) === ex.charAt(0).toLowerCase()) {
        return ex.charAt(0).toUpperCase() + ex.slice(1);
      }
      return ex;
    }
    // Palabras compuestas con guion: modelos como B650M-A quedan en mayúscula; colores como Negra-Gris se capitalizan
    if (w.indexOf('-') > 0) {
      if (/^[A-Z0-9]*\d[A-Z0-9]*-[A-Z0-9]{1,8}$/i.test(w)) return w.toUpperCase();
      return w.split('-').map(function (p, j) { return capitalizarPalabra(p, 0); }).join('-');
    }
    // Códigos de modelo alfanuméricos cortos/medios (K673, G305, A15, X1504VA, B650M-A, M908)
    if (/[a-zA-Z]/.test(w) && /\d/.test(w)) {
      if (/^i[3579]$/i.test(w)) return 'i' + w.charAt(1);
      if (/^\d+(?:g|gb|tb)$/i.test(w)) return w.toUpperCase();
      return w.toUpperCase();
    }
    // Siglas cortas de 2 letras en mayúscula (ej. XL, XS, LP, OC, GT, SE, XT)
    if (w.length <= 2 && /^[A-Z]+$/.test(w) && !/^(DE|EL|LA|EN|AL|UN|NO|SI|ES)$/i.test(w)) {
      return w.toUpperCase();
    }
    return low.charAt(0).toUpperCase() + low.slice(1);
  }

  function titleCase(texto) {
    return limpiarEspacios(texto).split(' ').map(function (w, i) {
      return capitalizarPalabra(w, i);
    }).join(' ');
  }

  function formatearColor(raw) {
    if (!raw) return '';
    return titleCase(raw.toLowerCase()).replace(/^Negra\b/, 'Negro').replace(/^Blanca\b/, 'Blanco').replace(/^Terra Cotta$/i, 'Terracota');
  }

  function extraerCpu(txt) {
    var s = ' ' + txt + ' ';
    var m;
    // Intel Core Ultra / Core 3-5-7-9 / Core i3-i5-i7-i9
    if ((m = /\b(?:INTEL\s+)?CORE\s+ULTRA\s+([3579])\s*(\d{3}[A-Z]{0,2})\b/i.exec(s))) return 'Core Ultra ' + m[1] + ' ' + m[2].toUpperCase();
    if ((m = /\bULTRA\s+([3579])\s+(\d{3}[A-Z]{0,2})\b/i.exec(s))) return 'Core Ultra ' + m[1] + ' ' + m[2].toUpperCase();
    if ((m = /\bULTRA\s+(\d{3}[A-Z]{1,2})\b/i.exec(s))) return 'Core Ultra ' + m[1].toUpperCase();
    if ((m = /\b(?:INTEL\s+)?CORE\s+i([3579])[\s-]?(\d{3,5}[A-Z]{0,2})\b/i.exec(s))) return 'Core i' + m[1] + ' ' + m[2].toUpperCase();
    if ((m = /\b(?:INTEL\s+)?CORE\s+([3579])\s+(\d{3,5}[A-Z]{0,2})\b/i.exec(s))) return 'Core ' + m[1] + ' ' + m[2].toUpperCase();
    // AMD Ryzen AI / Ryzen 3-5-7-9
    if ((m = /\b(?:AMD\s+)?RYZ(?:EN)?\s+AI\s+([3579])\s*(\d{3}[A-Z]{0,2})\b/i.exec(s))) return 'Ryzen AI ' + m[1] + ' ' + m[2].toUpperCase();
    if ((m = /\b(?:AMD\s+)?RYZ(?:EN)?\s+([3579])[\s-]+(\d{3,4}[A-Z]{0,2}(?:\s*3D)?)\b/i.exec(s))) return 'Ryzen ' + m[1] + ' ' + m[2].replace(/\s+/g, '').toUpperCase();
    if ((m = /\b(?:AMD\s+)?RYZ(?:EN)?\s+([3579])\s+(\d{2})\b/i.exec(s))) return 'Ryzen ' + m[1];
    if ((m = /\b(?:AMD\s+)?RYZ(?:EN)?\s+(\d{4}[A-Z]{0,2})\b/i.exec(s))) {
      var serie = m[1].charAt(0) === '5' ? '5 ' : (m[1].charAt(0) === '7' ? '7 ' : '');
      return 'Ryzen ' + serie + m[1].toUpperCase();
    }
    if ((m = /\bCELERON\s+([A-Z0-9]+)\b/i.exec(s))) return 'Celeron ' + m[1].toUpperCase();
    return '';
  }

  function cpuCorta(cpu) {
    if (!cpu) return '';
    var m;
    if ((m = /^(Core Ultra [3579]|Core i[3579]|Core [3579]|Ryzen AI [3579]|Ryzen [3579])/i.exec(cpu))) return m[1];
    return cpu;
  }

  function extraerGpuDedicada(txt) {
    var m;
    if ((m = /\b(?:(\d{1,2})\s*GB\s+)?RTX[\s-]?(\d{4}(?:\s*Ti)?)\b/i.exec(txt))) {
      return 'RTX ' + m[2].replace(/\s+/g, ' ').replace(/\bti\b/i, 'Ti') + (m[1] ? ' ' + m[1] + ' GB' : '');
    }
    if ((m = /\bRTX[\s-]?(\d{4}(?:\s*Ti)?)\s+(\d{1,2})\s*GB\b/i.exec(txt))) {
      return 'RTX ' + m[1].replace(/\s+/g, ' ').replace(/\bti\b/i, 'Ti') + ' ' + m[2] + ' GB';
    }
    if ((m = /\b(?:(\d{1,2})\s*GB\s+)?RX[\s-]?(\d{4}(?:\s*XT)?)\b/i.exec(txt))) {
      return 'RX ' + m[2].toUpperCase() + (m[1] ? ' ' + m[1] + ' GB' : '');
    }
    return '';
  }

  function extraerRam(txt) {
    // La primera "NN GB" que no sea VRAM ("8GB RTX-5060"): la RAM puede venir después
    var re = /\b(?:RAM\s*)?(\d{1,2})\s*GB(?:\s*(D[45]|DDR[45]))?\b/ig, m;
    while ((m = re.exec(txt))) {
      var despues = txt.slice(m.index + m[0].length, m.index + m[0].length + 14);
      if (!/^\s*(?:RTX|GTX|RX\b)/i.test(despues)) break;
    }
    if (!m) return '';
    var ddr = m[2] ? (m[2].toUpperCase().replace(/^D([45])$/, 'DDR$1')) : '';
    return m[1] + ' GB' + (ddr ? ' ' + ddr : ' RAM');
  }

  function extraerSsd(txt) {
    var m = /\b(?:NVM[Aa]?e|NMe|SSD|M\.?2)\s*(\d{3,4}\s*GB|\d\s*TB)\b/i.exec(txt)
      || /\b(\d{3,4}\s*GB|\d\s*TB)\s*(?:NVM[Aa]?e|NMe|SSD|M\.?2)\b/i.exec(txt);
    if (!m) return '';
    var cap = m[1].replace(/\s+/g, '').replace(/(GB|TB)$/i, ' $1').toUpperCase();
    return cap + ' SSD';
  }

  function extraerPantalla(txt) {
    var m = /\b(1[1-8](?:[.,]\d)?)\s*["″]/i.exec(txt);
    if (!m) return '';
    var pulg = m[1].replace('.', ',') + '"';
    var extra = [];
    if (/\bOLED\b/i.test(txt)) extra.push('OLED');
    if (/\b3K\b/i.test(txt)) extra.push('3K');
    else if (/\b4K|UHD\b/i.test(txt)) extra.push('4K');
    else if (/\b2K|QHD|WQHD\b/i.test(txt)) extra.push('2K');
    else if (/\bWUXGA|WAXGA\b/i.test(txt)) extra.push('WUXGA');
    else if (/\bFHD|FULL\s*HD\b/i.test(txt)) extra.push('Full HD');
    if (/\bIPS\b/i.test(txt) && !/\bOLED\b/i.test(txt)) extra.push('IPS');
    if (/\bTACTIL|TOUCH\b/i.test(txt)) extra.push('Táctil');
    return { pulg: pulg, detalle: extra.join(' ') };
  }

  // ── 1. PORTÁTILES ────────────────────────────────────────
  function formatearPortatil(raw) {
    var partes = raw.split('/');
    var izq = limpiarEspacios(partes[0] || '');
    var der = limpiarEspacios(partes.slice(1).join(' / '));
    var todo = raw;

    // Extraer referencia de fábrica del lado izquierdo (ej. X1504VA-BQ5561, AL15-21P-R7PV, FA506NCG-HN204)
    var ref = '';
    var mRef = /\b([A-Z]{1,4}\d{2,4}[A-Z0-9]{0,5}(?:-[A-Z0-9]{2,8})+)\b/i.exec(izq);
    if (mRef) {
      ref = mRef[1].toUpperCase();
      izq = limpiarEspacios(izq.replace(mRef[0], ''));
    } else {
      var mRef2 = /\b(\d{2}[A-Z]{2}\d{4}[A-Z0-9]*)\b/i.exec(izq);
      if (mRef2) {
        ref = mRef2[1].toUpperCase();
        izq = limpiarEspacios(izq.replace(mRef2[0], ''));
      }
    }
    // Quitar prefijo genérico "PORTATIL " si ya trae marca + línea
    izq = izq.replace(/^PORT[AÁ]TIL\s+/i, '');
    var base = titleCase(izq);

    var cpu = extraerCpu(der || todo);
    var gpu = extraerGpuDedicada(der || todo);
    var ram = extraerRam(der || todo);
    var ssd = extraerSsd(der || todo);
    var pant = extraerPantalla(der || todo);

    // Evitar duplicar tamaño de pantalla si la línea ya dice "15" o "A16" (ej. "Acer Aspire Go 15", "TUF Gaming A16")
    var numPulg = pant ? pant.pulg.replace(/[",].*$/, '') : '';
    var tieneNumPulg = pant && new RegExp('(?:^|\\b|[A-Z])' + numPulg + '\\b', 'i').test(base);
    var titulo = base + (pant && !tieneNumPulg ? ' ' + pant.pulg : '');
    if (gpu) titulo += ' · ' + gpu.replace(/\s+\d+\s*GB$/, '');
    else if (cpu) titulo += ' · ' + cpuCorta(cpu);

    var specs = [];
    if (cpu) specs.push(cpu);
    if (ram) specs.push(ram);
    if (ssd) specs.push(ssd);
    if (gpu) specs.push(gpu);
    if (pant && pant.detalle) specs.push(pant.pulg + ' ' + pant.detalle);
    else if (pant) specs.push(pant.pulg);
    if (/\bWIND(?:OWS)?\s*11\b/i.test(todo)) specs.push('Windows 11');
    if (/\bHUELLA\b/i.test(todo)) specs.push('Lector de huella');
    if (/\bMORRAL\b/i.test(todo) && /\bMOUSE\b/i.test(todo)) specs.push('Incluye morral y mouse');
    else if (/\bMORRAL\b/i.test(todo)) specs.push('Incluye morral');

    // Color al final
    var mCol = COLORES_RE.exec(der || izq);
    if (mCol) {
      var col = formatearColor(mCol[1]);
      if (col && titulo.toLowerCase().indexOf(col.toLowerCase()) === -1) specs.push(col);
    }

    return {
      titulo: titulo,
      specs: specs.join(' · '),
      ref: ref,
      corto: titulo,
      original: raw
    };
  }

  // ── 2. COMPUTADORES DE ESCRITORIO ENSAMBLADOS ────────────
  function formatearEnsamblado(raw) {
    var partes = raw.split('/');
    var chasis = limpiarEspacios(partes[0] || '');
    var der = limpiarEspacios(partes.slice(1).join(' / '));
    var cpu = extraerCpu(der || raw);
    var gpu = extraerGpuDedicada(der || raw);
    var ram = extraerRam(der || raw);
    var ssd = extraerSsd(der || raw);

    var titulo = 'PC de escritorio ' + (cpu || 'completo');
    if (gpu) titulo += ' · ' + gpu.replace(/\s+\d+\s*GB$/, '');

    var specs = [];
    if (ram) specs.push(ram);
    if (ssd) specs.push(ssd);
    if (gpu) specs.push(gpu);
    if (/\bWIFI\b/i.test(der)) specs.push('WiFi');
    var mMon = /\b(GIGABYTE|ASUS|AOC|LG|SAMSUNG|MSI|ACER|LENOVO)\s+(\d{2}(?:[.,]\d)?)["″][^+]*/i.exec(der);
    if (mMon) {
      var hzM = /(\d{2,3})\s*Hz/i.exec(mMon[0]);
      specs.push('Monitor ' + titleCase(mMon[1]) + ' ' + mMon[2].replace('.', ',') + '"' + (hzM ? ' ' + hzM[1] + ' Hz' : ''));
    }
    if (/\+T\+M\b|\bTECLADO\b/i.test(der)) specs.push('Teclado y mouse');

    var chasisLimpio = titleCase(chasis.replace(/\bV\.?\s*T\.?/ig, '').replace(/\+\s*\d+\s*(?:A?RGB|FAN)\b/ig, '').replace(/\s+/g, ' ').trim());
    return {
      titulo: titulo,
      specs: specs.join(' · '),
      ref: chasisLimpio ? 'Chasis ' + chasisLimpio : '',
      corto: titulo,
      original: raw
    };
  }

  // ── 3. MONITORES ─────────────────────────────────────────
  function formatearMonitor(raw) {
    var s = limpiarEspacios(raw).replace(/^LED\s+/i, '').replace(/^MONITOR\s+/i, '');
    // Extraer código de modelo al final o suelto (ej. 22B35HM23, 24G42HE, Q27G4XN, PA278QV, VG27AQ)
    var ref = '';
    var tokens = s.split(' ');
    var ultimo = tokens[tokens.length - 1] || '';
    if (/^(?=.*[A-Z])(?=.*\d)[A-Z0-9-]{5,18}$/i.test(ultimo) && !/^(1080P|1440P|2160P|100HZ|120HZ|144HZ|165HZ|180HZ|200HZ|240HZ|300HZ|360HZ|4K|5K|2K|SRGB|USB-C)$/i.test(ultimo)) {
      ref = ultimo.toUpperCase();
      tokens.pop();
      s = tokens.join(' ');
    }

    var mMarca = /^(ASUS|AOC|LG|SAMSUNG|MSI|GIGABYTE|ACER|BENQ|DELL|HP|LENOVO|VIEWSONIC|PHILIPS|XIAOMI|HUAWEI|REDDRAGON|REDRAGON|DAHUA|HIKVISION|JANUS|CORSAIR)\b/i.exec(s);
    var marca = mMarca ? titleCase(mMarca[1]) : '';
    var mPulg = /\b(\d{2}(?:[.,]\d)?)\s*["″]/i.exec(s);
    var pulg = mPulg ? mPulg[1].replace('.', ',') + '"' : '';

    var serie = '';
    var mSerie = /\b(PROART|ULTRAFINE|ULTRAGEAR|ODYSSEY|TUF\s+GAMING|ROG\s+STRIX|ROG\s+SWIFT|NITRO|LEGION|PREDATOR|AORUS|THINKVISION|MOBIUZ)\b/i.exec(s);
    if (mSerie) serie = titleCase(mSerie[1]);

    var res = '';
    if (/\b5K\b/i.test(s)) res = '5K';
    else if (/\b4K|UHD\b/i.test(s)) res = '4K UHD';
    else if (/\b2K|WQHD|QHD\b/i.test(s)) res = '2K QHD';
    else if (/\bFHD|FULL\s*HD\b/i.test(s)) res = 'Full HD';

    var mHz = /\b(\d{2,3})\s*Hz\b/i.exec(s);
    var hz = mHz ? mHz[1] + ' Hz' : '';

    var panel = '';
    if (/\bQD-?OLED\b/i.test(s)) panel = 'QD-OLED';
    else if (/\bOLED\b/i.test(s)) panel = 'OLED';
    else if (/\bFAST\s+IPS\b/i.test(s)) panel = 'Fast IPS';
    else if (/\bSS\s+IPS\b/i.test(s)) panel = 'IPS';
    else if (/\bIPS\b/i.test(s)) panel = 'IPS';
    else if (/\bFAST\s+VA\b/i.test(s)) panel = 'Fast VA';
    else if (/\bVA\b/i.test(s)) panel = 'VA';

    var mMs = /\b(\d+(?:[.,]\d+)?)\s*ms\b/i.exec(s);
    var ms = mMs ? mMs[1].replace('.', ',') + ' ms' : '';

    var tituloPartes = ['Monitor'];
    if (marca) tituloPartes.push(marca);
    if (serie) tituloPartes.push(serie);
    if (pulg) tituloPartes.push(pulg);
    if (res) tituloPartes.push(res);
    var titulo = tituloPartes.join(' ');
    if (hz) titulo += ' · ' + hz;

    var specs = [];
    if (panel) specs.push('Panel ' + panel);
    if (ms) specs.push(ms);
    if (/\bCURV[OA]\b/i.test(s)) specs.push('Curvo');
    if (/\bPIVOT\b/i.test(s)) specs.push('Base giratoria');
    if (/\b100%\s*SRGB\b/i.test(s)) specs.push('100 % sRGB');
    if (/\bDCI[\s-]?P3\b/i.test(s)) specs.push('DCI-P3');
    if (/\bUSB[\s-]?C\b/i.test(s)) specs.push('USB-C');
    if (/\bPARLANTES|SPEAKERS\b/i.test(s)) specs.push('Parlantes integrados');

    // Si no pudimos armar título rico, caer al formateador general
    if (!marca && !pulg) return formatearGeneral(raw);

    return {
      titulo: titulo,
      specs: specs.join(' · '),
      ref: ref,
      corto: titulo,
      original: raw
    };
  }

  // ── 4. TARJETAS DE VIDEO ─────────────────────────────────
  function formatearGrafica(raw) {
    var s = limpiarEspacios(raw);
    var vram = '';
    var mV = /^(\d{1,2})\s*GIGAS?\s+/i.exec(s);
    if (mV) {
      vram = mV[1] + ' GB';
      s = s.slice(mV[0].length);
    }
    s = s.replace(/\bGEF\b/ig, 'GeForce')
      .replace(/\bWINFO\b/ig, 'Windforce')
      .replace(/\bAUTO\s+E\b/ig, '')
      .replace(/\bBRACKET\s+INCLUIDO\b/ig, '');
    var titulo = titleCase(s) + (vram ? ' ' + vram : '');
    var specs = ['Tarjeta de video'];
    if (/\bLP\b/i.test(raw)) specs.push('Perfil bajo');
    if (/\bOC\b/i.test(raw)) specs.push('Edición OC');
    return { titulo: titulo, specs: specs.join(' · '), ref: '', corto: titulo, original: raw };
  }

  // ── 5. PROCESADORES ──────────────────────────────────────
  function formatearProcesador(raw) {
    var s = limpiarEspacios(raw);
    var mPar = /\(([^)]+)\)/.exec(s);
    var sinPar = limpiarEspacios(s.replace(/\([^)]+\)/g, ' '));
    var sinFan = /\bNO\s*FAN\b/i.test(sinPar);
    var sinVideo = /\bNO\s*VIDEO\b/i.test(sinPar);
    var sockM = /\b(AM[45]|LGA\s*1700|LGA\s*1851|LGA\s*1200)\b/i.exec(sinPar);
    var sock = sockM ? sockM[1].toUpperCase().replace(/^LGA(\d)/, 'LGA $1') : '';
    var base = sinPar
      .replace(/\b(AM[45]|LGA\s*\d{4}|NO\s*FAN|NO\s*VIDEO)\b/ig, '')
      .replace(/^PROCESADOR\s+/i, '')
      .replace(/\bRYZEN\s+([3579])-/i, 'Ryzen $1 ')
      .replace(/\b(\d{4}X)\s+3D\b/i, '$13D')
      .replace(/\s+/g, ' ').trim();
    var titulo = titleCase(base);
    var specs = [];
    if (sock) specs.push('Socket ' + sock);
    if (mPar) {
      var mCor = /(\d{1,2})\s*COR/i.exec(mPar[1]);
      if (mCor) specs.push(mCor[1] + ' núcleos');
    }
    if (sinVideo) specs.push('Sin video integrado');
    if (sinFan) specs.push('Requiere disipador');
    return { titulo: titulo, specs: specs.join(' · '), ref: '', corto: titulo, original: raw };
  }

  // ── 6. FORMATEADOR GENERAL (Periféricos, Boards, RAM, SSD, Cajas, Sillas, etc.) ──
  function formatearGeneral(raw) {
    var s = limpiarEspacios(raw)
      .replace(/\b80P\b/ig, '80 Plus')
      .replace(/\bV\.?\s*T\.?/ig, 'Vidrio Templado')
      .replace(/\bNVM[Aa]e\b/ig, 'NVMe')
      .replace(/\bNMe\b/ig, 'NVMe')
      .replace(/\bRYZ\b/ig, 'Ryzen')
      .replace(/\bGEF\b/ig, 'GeForce')
      .replace(/\bMICRO\s+A\.V\.R\b/ig, 'Micro-ATX')
      .replace(/\b4DDR5\b/ig, 'DDR5')
      .replace(/\b2DDR5\b/ig, 'DDR5')
      .replace(/\b4DDR4\b/ig, 'DDR4')
      .replace(/\b2DDR4\b/ig, 'DDR4')
      .replace(/\s*\/\s*/g, ' / ')
      .replace(/\s*\+\s*/g, ' + ');

    // Separar plataformas largas en diademas ("PC / MAC / PS5 / XBOX / MOBILE") a specs
    var specs = [];
    var mPlat = /\s+(PC\s*\/\s*MAC[\s\S]+)$/i.exec(s);
    if (mPlat) {
      specs.push(mPlat[1].replace(/\s*\/\s*/g, ' · ').replace(/\bSWIT\b/i, 'Switch').replace(/\bMOBIL\b/i, 'Móvil'));
      s = limpiarEspacios(s.slice(0, mPlat.index));
    }

    // Separar "+ 4 ARGB 120mm" / "+ Base Station" en cajas/diademas a specs si alarga mucho
    var mMas = /\s+\+\s+(.+)$/.exec(s);
    if (mMas && s.length > 36) {
      specs.push(titleCase(mMas[1]));
      s = limpiarEspacios(s.slice(0, mMas.index));
    }

    // Limpiar ruido técnico de boards ("3 GPU PCI 4,0")
    s = s.replace(/\b\d+\s*GPU\s+PCI\s+\d[.,]\d\b/ig, function (m) {
      var v = /\d[.,]\d/.exec(m);
      if (v) specs.push('PCIe ' + v[0].replace(',', '.'));
      return '';
    });
    s = s.replace(/\b4SLOT\b/ig, '');

    var titulo = titleCase(limpiarEspacios(s));
    return {
      titulo: titulo,
      specs: specs.join(' · '),
      ref: '',
      corto: titulo,
      original: raw
    };
  }

  function formatear(nombre, categoria) {
    var raw = limpiarEspacios(nombre);
    if (!raw) return { titulo: '', specs: '', ref: '', corto: '', original: '' };
    var cat = String(categoria || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    if (/ENSAMBLAD|COMPUTADORES DE ESCRITORIO/.test(cat) || (/V\.?\s*T\.?\s*\+/i.test(raw) && raw.indexOf('/') > 0)) {
      return formatearEnsamblado(raw);
    }
    if (/PORTATIL/.test(cat) || (raw.indexOf('/') > 0 && raw.indexOf('+') > 0 && /\b(CORE|RYZ|ULTRA|CELERON)\b/i.test(raw) && !/V\.?\s*T\.?/i.test(raw))) {
      return formatearPortatil(raw);
    }
    if (/^MONITOR/.test(cat) || (/^(LED|MONITOR)\b/i.test(raw) && /\b\d{2}(?:[.,]\d)?["″]/.test(raw))) {
      return formatearMonitor(raw);
    }
    if (/GRAFICA|TARJETAS DE VIDEO/.test(cat) || /^\d{1,2}\s*GIGAS?\s+.*\b(RTX|GTX|RX\s*\d{4})\b/i.test(raw)) {
      return formatearGrafica(raw);
    }
    if (/PROCESADOR/.test(cat) || /^(?:AMD\s+RYZEN|INTEL\s+CORE)\b/i.test(raw) && /\b(AM[45]|LGA\s*\d{4}|CORE-RADEON|NO\s*FAN|NO\s*VIDEO)\b/i.test(raw)) {
      return formatearProcesador(raw);
    }
    return formatearGeneral(raw);
  }

  // ── 7. Avisos preventivos por producto suelto (sin spamear, sin Windows) ──
  function avisosProducto(nombre, categoria) {
    var raw = limpiarEspacios(nombre);
    if (!raw) return [];
    var cat = String(categoria || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    var out = [];

    if (/TECLADO/.test(cat) || /^TECLADO\b/i.test(raw)) {
      if (/\bING\b|\bINGL[EÉ]S\b/i.test(raw)) out.push('Teclado en inglés (sin tecla Ñ marcada)');
      if (/\b(MINI|60%|65%|75%|TKL)\b/i.test(raw)) out.push('Formato compacto (sin teclado numérico)');
    } else if (/^MOUSE/.test(cat) || /^MOUSE\b/i.test(raw)) {
      if (/\bLEFT\b/i.test(raw)) out.push('Versión para zurdos');
      if (/\bUSB\b/i.test(raw) && !/\b(INAL[AÁ]MBRIC|WIRELESS|BLUETOOTH|LIGHTSPEED|2\.4\s*G)/i.test(raw)) {
        out.push('Conexión por cable USB (no inalámbrico)');
      }
    } else if (/PROCESADOR/.test(cat)) {
      if (/\bNO\s*FAN\b/i.test(raw)) out.push('Viene sin disipador en la caja');
      if (/\bNO\s*VIDEO\b|\b\d{4,5}F\b/i.test(raw)) out.push('Sin video integrado (requiere tarjeta gráfica)');
    } else if (/MEMORIA/.test(cat) && !/\b(USB|MICRO\s*SD|SD\b)\b/i.test(cat + ' ' + raw)) {
      var ddr = /\bDDR5\b/i.test(raw) ? 'DDR5' : (/\bDDR4\b/i.test(raw) ? 'DDR4' : 'DDR4/DDR5');
      if (/PORT[AÁ]TIL|SODIMM/i.test(cat + ' ' + raw)) out.push('Memoria para portátil (' + ddr + ', verificar compatibilidad)');
      else out.push('Memoria para PC de escritorio (' + ddr + ', verificar compatibilidad)');
    } else if (/GRAFICA|TARJETAS DE VIDEO/.test(cat)) {
      out.push('Verificar que tu fuente tenga vatios suficientes y espacio en el chasis');
    } else if (/ALMACENAMIENTO|SSD/.test(cat) && /\b(NVM[Aa]?e|M\.?2)\b/i.test(raw) && !/\bEXTERNA?\b/i.test(cat + ' ' + raw)) {
      out.push('Requiere ranura M.2 en la board o portátil');
    } else if (/^MONITOR/.test(cat) || (/^(LED|MONITOR)\b/i.test(raw) && /\b\d{2}(?:[.,]\d)?["″]/.test(raw))) {
      if (!/\b(PARLANTES|SPEAKERS?|ALTAVOCES|AUDIO\s+INTEGRADO)\b/i.test(raw)) {
        out.push('Sin parlantes integrados');
      }
    } else if (/SILLA|MESA|SOFA/.test(cat) || /^(SILLA|MESA|SOF[AÁ])\b/i.test(raw)) {
      out.push('Llega desarmada en caja (armado sencillo)');
    } else if (/SIMULADOR|GAME\s*PAD|VOLANTE/.test(cat) || /\b(VOLANTE|GAME\s*PAD|CONTROL)\b/i.test(raw)) {
      var plats = [];
      if (/\bPC\b/i.test(raw)) plats.push('PC');
      if (/\bPS5\b/i.test(raw)) plats.push('PS5');
      if (/\bPS4\b/i.test(raw)) plats.push('PS4');
      if (/\bXBOX\b/i.test(raw)) plats.push('Xbox');
      if (/\bSWITCH|SWIT\b/i.test(raw)) plats.push('Switch');
      if (plats.length) out.push('Compatible con ' + plats.join(' / ') + ' (confirmar plataforma)');
      else out.push('Confirmar compatibilidad de plataforma antes de comprar');
    }
    return out.slice(0, 2);
  }

  // ── 8. Resumen de inclusiones para cotizaciones de PC armada ──
  function resumenInclusionesPc(piezas) {
    var lista = Array.isArray(piezas) ? piezas : [];
    if (!lista.length) return null;
    var textoDe = function (p) { return String((p && (p.nombre || p.name)) || ''); };
    var catDe = function (p) {
      return String((p && (p.cat || p._cat || p.categoria)) || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    };
    var esTorre = lista.some(function (p) {
      var c = catDe(p), n = textoDe(p);
      return c === 'PROCESADOR' || c === 'BOARD' || /\b(RYZEN|CORE\s+i?[3579]|BOARD\s+|B[568]\d0M?|A520|A620|H610|B760|Z790|X870)\b/i.test(n);
    });
    if (!esTorre || lista.length < 2) return null;

    var tieneWifi = lista.some(function (p) {
      return /\b(WI-?FI|AX\d{3}|ADAPTADOR.*RED|USB\s+WIFI|PCI.*WIFI)\b/i.test(textoDe(p));
    });
    var tieneMonitor = lista.some(function (p) {
      var c = catDe(p), n = textoDe(p);
      return c === 'MONITOR' || /^(LED|MONITOR)\b/i.test(n) || /\bGIGABYTE\s+24|\b2[2479][.,]?\d?"\s*(?:SS\s+)?(?:IPS|VA|FHD|QHD|OLED)/i.test(n);
    });
    var tienePerifericos = lista.some(function (p) {
      var c = catDe(p), n = textoDe(p);
      return c === 'TECLADO' || c === 'MOUSE' || /\+T\+M\b|\bCOMBO\b/i.test(n);
    });

    var faltan = [];
    var partesLinea = ['Torre armada'];
    if (tieneWifi) {
      partesLinea.push('WiFi integrado');
    } else {
      partesLinea.push('Conexión por cable de red (sin WiFi/Bluetooth)');
      faltan.push('sin WiFi ni Bluetooth integrado (va por cable de red)');
    }
    var noInc = [];
    if (!tieneMonitor) noInc.push('monitor');
    if (!tienePerifericos) noInc.push('teclado/mouse');
    if (noInc.length) {
      partesLinea.push('No incluye ' + noInc.join(' ni '));
      faltan.push('solo la torre (no incluye ' + noInc.join(' ni ') + ')');
    } else {
      partesLinea.push('Incluye monitor y periféricos');
    }

    return {
      tieneWifi: tieneWifi,
      tieneMonitor: tieneMonitor,
      tienePerifericos: tienePerifericos,
      no_incluye: faltan,
      lineaImagen: 'Incluye: ' + partesLinea.join(' · ')
    };
  }

  var api = { formatear: formatear, titleCase: titleCase, avisosProducto: avisosProducto, resumenInclusionesPc: resumenInclusionesPc };
  root.NombreComercial = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
