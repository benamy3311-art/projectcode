// ============================================================
// FOTOS REALES DE PRODUCTOS Y LÍMITES — domain/fotos-productos.js
// ============================================================
// Lógica pura (navegador + Node/Vercel):
//   - Normalización de la configuración de administrador (config/fotos_productos)
//   - Control de cuotas diarias y mensuales del buscador asistido de fotos
//   - Control de límite diario de fotos que el bot envía por cliente
//   - Validación de URL segura (HTTPS, sin IPs privadas ni esquemas raros)
// ============================================================
(function (root) {
  'use strict';

  var DEFECTO = {
    botEnviarFotos: true,
    buscadorActivo: true,
    maxBusquedasDia: 30,
    maxBusquedasMes: 300,
    maxFotosPorClienteDia: 3
  };

  function entero(v, def, min, max) {
    var n = Number(v);
    if (!isFinite(n)) return def;
    n = Math.round(n);
    if (n < min) return min;
    if (n > max) return max;
    return n;
  }

  function normalizarConfig(raw) {
    var r = raw && typeof raw === 'object' ? raw : {};
    return {
      botEnviarFotos: r.botEnviarFotos !== false,
      buscadorActivo: r.buscadorActivo !== false,
      maxBusquedasDia: entero(r.maxBusquedasDia, DEFECTO.maxBusquedasDia, 0, 5000),
      maxBusquedasMes: entero(r.maxBusquedasMes, DEFECTO.maxBusquedasMes, 0, 50000),
      maxFotosPorClienteDia: entero(r.maxFotosPorClienteDia, DEFECTO.maxFotosPorClienteDia, 0, 20)
    };
  }

  function clavesBogota(ts) {
    var d = new Date(ts || Date.now());
    try {
      var dia = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(d);
      return { dia: dia, mes: dia.slice(0, 7) };
    } catch (e) {
      var iso = d.toISOString();
      return { dia: iso.slice(0, 10), mes: iso.slice(0, 7) };
    }
  }

  function normalizarUso(raw, ts) {
    var cl = clavesBogota(ts);
    var r = raw && typeof raw === 'object' ? raw : {};
    var usadosDia = r.dia === cl.dia ? entero(r.usadosDia, 0, 0, 100000) : 0;
    var usadosMes = r.mes === cl.mes ? entero(r.usadosMes, 0, 0, 1000000) : 0;
    return { dia: cl.dia, mes: cl.mes, usadosDia: usadosDia, usadosMes: usadosMes };
  }

  function puedeBuscar(cfgRaw, usoRaw, ts) {
    var cfg = normalizarConfig(cfgRaw);
    var uso = normalizarUso(usoRaw, ts);
    if (!cfg.buscadorActivo) {
      return { si: false, motivo: 'El buscador asistido de fotos está apagado por el administrador.', cfg: cfg, uso: uso };
    }
    if (cfg.maxBusquedasDia === 0 || uso.usadosDia >= cfg.maxBusquedasDia) {
      return { si: false, motivo: 'Se alcanzó el límite diario de búsquedas de fotos (' + uso.usadosDia + '/' + cfg.maxBusquedasDia + ').', cfg: cfg, uso: uso };
    }
    if (cfg.maxBusquedasMes === 0 || uso.usadosMes >= cfg.maxBusquedasMes) {
      return { si: false, motivo: 'Se alcanzó el límite mensual de búsquedas de fotos (' + uso.usadosMes + '/' + cfg.maxBusquedasMes + ').', cfg: cfg, uso: uso };
    }
    return { si: true, motivo: '', cfg: cfg, uso: uso };
  }

  function puedeEnviarBot(cfgRaw, convRaw, ts) {
    var cfg = normalizarConfig(cfgRaw);
    var cl = clavesBogota(ts);
    if (!cfg.botEnviarFotos) {
      return { si: false, motivo: 'El envío automático de fotos está apagado por el administrador.', dia: cl.dia, usados: 0 };
    }
    var reg = convRaw && convRaw.iaFotos && typeof convRaw.iaFotos === 'object' ? convRaw.iaFotos : {};
    var usados = reg.dia === cl.dia ? entero(reg.usos, 0, 0, 100) : 0;
    if (cfg.maxFotosPorClienteDia === 0 || usados >= cfg.maxFotosPorClienteDia) {
      return { si: false, motivo: 'Se alcanzó el límite diario de fotos para este chat (' + usados + '/' + cfg.maxFotosPorClienteDia + ').', dia: cl.dia, usados: usados };
    }
    return { si: true, motivo: '', dia: cl.dia, usados: usados };
  }

  function urlFotoSegura(u) {
    if (typeof u !== 'string') return '';
    var s = u.trim();
    if (!s || s.length > 1000 || s.slice(0, 8).toLowerCase() !== 'https://') return '';
    try {
      var parsed = new URL(s);
      if (parsed.protocol !== 'https:') return '';
      var h = (parsed.hostname || '').toLowerCase();
      if (!h || h === 'localhost' || h.endsWith('.local') || /^(\d{1,3}\.){3}\d{1,3}$/.test(h) || h.indexOf(':') >= 0) return '';
      return parsed.href;
    } catch (e) {
      return '';
    }
  }

  function limpiarSku(sku) {
    return String(sku || '').trim().replace(/[\/\s]+/g, '_').slice(0, 64);
  }

  var api = {
    DEFECTO: DEFECTO,
    normalizarConfig: normalizarConfig,
    normalizarUso: normalizarUso,
    clavesBogota: clavesBogota,
    puedeBuscar: puedeBuscar,
    puedeEnviarBot: puedeEnviarBot,
    urlFotoSegura: urlFotoSegura,
    limpiarSku: limpiarSku
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FotosProductos = api;
})(typeof window !== 'undefined' ? window : globalThis);
