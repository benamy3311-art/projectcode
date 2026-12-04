// ============================================================
// LA IMAGEN DE COTIZACIÓN, DESDE EL CHAT
// ============================================================
// La misma imagen de siempre ("Copiar imagen" en Cotizar), pero sin salir del
// chat: se arma o se abre la cotización del cliente, se dibuja, se copia al
// portapapeles y se abre su WhatsApp para pegarla (Ctrl+V) y enviarla.
// WhatsApp Web no deja adjuntar una imagen por enlace; cuando llegue el envío
// por la API (fase 2), este mismo paso la mandará directo.
//
// Globales que expone (window.*):
//   CotizacionImagen.armar({ cliente, tel, productos })  — cotización nueva con esos productos
//   CotizacionImagen.abrir(id)                            — deja abierta una cotización del historial
//   CotizacionImagen.enviar({ waId, texto, alListo })     — imagen de la abierta → portapapeles → WhatsApp
//   CotizacionImagen.agregar(id, { name, price })        — suma una línea manual (el envío estimado)
//
// Depende de: services.js (capturaCotizacion, loadHist, getHist, addItem,
//             generateQuote, saveCurrentQuoteImmediately, histKey),
//             ui.js (clearAll, switchTab), state.js (items, S),
//             storage.js (_ls), quotes-sync.js (pushCrm)
// ============================================================
(function () {
  'use strict';

  function toast(m, t, ms) { if (window.showToast) showToast(m, t || 'info', null, ms || 3200); }

  // Cargar o armar sin que Cotizar se ponga al frente: el asesor sigue en el chat.
  function sinCambiarVista(fn) {
    var sw = window.switchTab;
    window.switchTab = function () {};
    try { return fn(); } finally { window.switchTab = sw; }
  }

  function abrir(id) {
    if (typeof S !== 'undefined' && S.currentQuoteId === id && typeof items !== 'undefined' && items.length) {
      sinCambiarVista(function () { generateQuote(true); });
      return true;
    }
    var h = typeof getHist === 'function' ? getHist() : [];
    for (var i = 0; i < h.length; i++) {
      if (h[i].id === id) {
        var ok = true;
        sinCambiarVista(function () { loadHist(i); });
        if (typeof S === 'undefined' || S.currentQuoteId !== id) ok = false;
        return ok;
      }
    }
    return false;
  }

  // productos: [{ sku, name, price (en miles, como el catálogo), _cat, qty }]
  function armar(o) {
    o = o || {};
    if (typeof saveCurrentQuoteImmediately === 'function') saveCurrentQuoteImmediately();
    var id = null;
    sinCambiarVista(function () {
      clearAll();
      var cli = document.getElementById('cliente');
      if (cli) { cli.value = o.cliente || ''; cli.dispatchEvent(new Event('input', { bubbles: true })); }
      (o.productos || []).forEach(function (p) {
        addItem({ sku: p.sku, name: p.name, price: p.price, qty: p.qty || 1, _cat: p._cat || null, note: '', source: p.source || (typeof S !== 'undefined' ? S.activePriceList : ''), nivel: p.nivel, fuente: p.fuente, fechaFuente: p.fechaFuente });
      });
      if (typeof items !== 'undefined' && items.length) generateQuote(true);
      // Guardarla ya (normalmente se guarda con un pequeño retraso): la ficha
      // y la imagen la necesitan en el historial en este mismo momento.
      if (typeof saveCurrentQuoteImmediately === 'function') saveCurrentQuoteImmediately();
      id = typeof S !== 'undefined' ? S.currentQuoteId : null;
    });
    // El celular del chat queda en la cotización: así Seguimiento y la ficha la encuentran.
    if (id && o.tel && typeof getHist === 'function') {
      var h = getHist();
      for (var i = 0; i < h.length; i++) {
        if (h[i].id === id && !h[i].clienteTel) {
          h[i].clienteTel = String(o.tel).replace(/\D/g, '').slice(-10);
          try { _ls.setJSON(histKey(), h); } catch (e) {}
          if (window._slQuotesSync) _slQuotesSync.pushCrm(id, { clienteTel: h[i].clienteTel });
          break;
        }
      }
    }
    return id;
  }

  function aBlob(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (b) { if (b) resolve(b); else reject(new Error('No se pudo preparar la imagen')); }, 'image/png');
    });
  }
  function miniatura(canvas) {
    var c = document.createElement('canvas');
    var w = Math.min(960, canvas.width || 960);
    var k = w / (canvas.width || w);
    c.width = w; c.height = Math.round(canvas.height * k);
    var ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.88);
  }

  // Imagen de la cotización abierta → portapapeles → WhatsApp del cliente.
  // Se llama desde un clic: la ventana de WhatsApp se abre dentro del margen
  // que da el navegador después de ese clic (si lo bloquea, se ofrece un botón).
  function enviar(o) {
    o = o || {};
    if (typeof capturaCotizacion !== 'function') return Promise.reject(new Error('No se pudo generar la imagen'));
    var canvas;
    // Fase 2: con la API de WhatsApp activa, la imagen sale directo al chat
    if (window.WaApi && WaApi.activa()) {
      return capturaCotizacion().then(function (c) {
        canvas = c;
        return WaApi.enviarImagen(o.waId, c, o.texto || '', o.autoId);
      }).then(function () {
        if (typeof o.alListo === 'function') o.alListo({ copiada: true, miniatura: miniatura(canvas) });
        return { copiada: true, api: true };
      });
    }
    return capturaCotizacion().then(function (c) { canvas = c; return aBlob(c); }).then(function (blob) {
      var copiada = navigator.clipboard && window.ClipboardItem
        ? navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function () { return true; }, function () { return false; })
        : Promise.resolve(false);
      return copiada.then(function (ok) {
        if (!ok) {
          // Sin portapapeles: se descarga para arrastrarla a WhatsApp.
          var a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'cotizacion.png';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
        }
        var url = 'https://wa.me/' + encodeURIComponent(o.waId) + (o.texto ? '?text=' + encodeURIComponent(o.texto) : '');
        window.open(url, '_blank', 'noopener');
        toast(ok ? 'Imagen de la cotización copiada: pégala en el chat de WhatsApp con Ctrl+V y envía.' : 'La imagen se descargó: arrástrala al chat de WhatsApp.', 'success', 6000);
        if (typeof o.alListo === 'function') o.alListo({ copiada: ok, miniatura: miniatura(canvas) });
        return { copiada: ok };
      });
    });
  }

  // Una línea manual en una cotización del historial, sin salir del chat.
  // price en miles, como el catálogo. En Vender queda como producto manual.
  function agregar(id, item) {
    if (typeof saveCurrentQuoteImmediately === 'function') saveCurrentQuoteImmediately();
    if (!abrir(id)) return false;
    var ok = false;
    sinCambiarVista(function () {
      ok = addItem({ sku: 'CUSTOM', name: item.name, price: item.price, qty: 1, _cat: 'ADICIONAL', note: '', source: typeof S !== 'undefined' ? S.activePriceList : '' }) !== false;
      if (ok) {
        generateQuote(true);
        if (typeof saveCurrentQuoteImmediately === 'function') saveCurrentQuoteImmediately();
      }
    });
    return ok;
  }

  // Hoja estilizada de "Opciones disponibles" (sin sumar un total confuso):
  // mismo estilo oficial de ProjectCode, para mostrar 2..6 alternativas con
  // precio individual y enviarla como imagen PNG al chat.
  // html2canvas es diferido (infrastructure/carga-diferida.js)
  function conHtml2canvas() {
    if (typeof html2canvas === 'function' || !window.CargaDiferida) return Promise.resolve();
    return window.CargaDiferida.modulo('html2canvas').catch(function () {});
  }
  function capturaOpciones(o) {
    return conHtml2canvas().then(function () { return capturaOpcionesYa(o); });
  }
  function capturaOpcionesYa(o) {
    if (typeof html2canvas !== 'function') return Promise.reject(new Error('No está disponible html2canvas'));
    var esc = window.esc || function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
    var pesos = function (n) { return window.fmtCOP ? fmtCOP(n) : '$ ' + Math.round(Number(n) || 0).toLocaleString('es-CO'); };
    var marca = (document.getElementById('brandTitle') && document.getElementById('brandTitle').textContent.trim()) || 'ProjectCode';
    var fecha = new Date().toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }).toUpperCase();
    var lista = (o.productos || []).slice(0, 6);
    var wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;left:-9999px;top:0;width:820px;background:#fff;color:#141519;font-family:Inter,system-ui,-apple-system,sans-serif;border-top:6px solid #141519;border-radius:18px;box-sizing:border-box;padding:28px 32px 26px;';
    wrap.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;padding-bottom:18px;border-bottom:1px solid rgba(20,21,25,.08);">' +
        '<div style="font-size:26px;font-weight:800;letter-spacing:-.03em;">' + esc(marca) + '</div>' +
        '<div style="font-size:12px;font-weight:600;letter-spacing:.08em;color:#6B6E79;">' + esc(fecha) + '</div>' +
        '<div style="padding:8px 16px;border-radius:14px;background:#F2F3F6;text-align:center;">' +
          '<div style="font-size:10px;font-weight:700;letter-spacing:.08em;color:#6B6E79;">COMPARATIVA</div>' +
          '<div style="font-size:16px;font-weight:800;color:#141519;">' + lista.length + ' OPCIONES</div>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 0 12px;font-size:13.5px;color:#50535E;">' +
        '<div><b style="color:#141519;">Cliente:</b> ' + esc(o.cliente || '—') + '</div>' +
        '<span style="padding:4px 12px;border-radius:999px;background:#E4DEFC;color:#3F3470;font-size:11.5px;font-weight:700;">PRECIOS INDIVIDUALES</span>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:64px 1fr 130px 140px;gap:12px;padding:11px 16px;border-radius:10px;background:#141519;color:#fff;font-size:11px;font-weight:700;letter-spacing:.06em;">' +
        '<span>OPCIÓN</span><span>DESCRIPCIÓN</span><span>CATEGORÍA</span><span style="text-align:right;">PRECIO</span>' +
      '</div>' +
      '<div>' +
        lista.map(function (p, idx) {
          var rawNom = p.nombre || p.name || '';
          var nc = window.NombreComercial ? window.NombreComercial.formatear(rawNom, p.categoria || p._cat || '') : null;
          var tit = nc && nc.titulo ? nc.titulo : rawNom;
          var sub = nc ? [nc.specs, nc.ref ? 'Ref. ' + nc.ref : ''].filter(Boolean).join(' · ') : '';
          return '<div style="display:grid;grid-template-columns:64px 1fr 130px 140px;gap:12px;align-items:center;padding:14px 16px;border-bottom:1px solid rgba(20,21,25,.08);">' +
            '<span style="display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:999px;background:#F2F3F6;font-size:13px;font-weight:700;color:#141519;">' + (idx + 1) + '</span>' +
            '<span style="display:flex;flex-direction:column;gap:3px;min-width:0;">' +
              '<span style="font-size:14.5px;font-weight:700;line-height:1.3;color:#141519;">' + esc(tit) + '</span>' +
              (sub ? '<span style="font-size:12px;font-weight:500;line-height:1.35;color:#6B6E79;">' + esc(sub) + '</span>' : '') +
            '</span>' +
            '<span>' + (p.categoria ? '<span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#F2F3F6;color:#50535E;font-size:11px;font-weight:600;">' + esc(p.categoria) + '</span>' : '') + '</span>' +
            '<span style="text-align:right;font-size:16px;font-weight:800;font-variant-numeric:tabular-nums;color:#141519;">' + esc(pesos(p.precio)) + '</span>' +
          '</div>';
        }).join('') +
      '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:16px;">' +
        '<div style="font-size:12px;color:#6B6E79;">' + (lista.some(function (p) { return p.nivel === 'C'; }) ? 'Precio válido hoy · Confirmamos disponibilidad antes de tu pago' : (lista.every(function (p) { return p.nivel === 'A' || p.nivel === 'B'; }) ? 'Disponibilidad confirmada hoy · Precios sujetos a cambios' : 'Precios por unidad · sujetos a cambios y/o disponibilidad')) + '</div>' +
        '<div style="padding:8px 16px;border-radius:999px;background:#141519;color:#fff;font-size:12px;font-weight:700;">Elige tu opción y te armamos la cotización</div>' +
      '</div>';
    document.body.appendChild(wrap);
    var podar = function (el) {
      if (el === wrap || wrap.contains(el) || el.contains(wrap)) return false;
      return document.body.contains(el);
    };
    return html2canvas(wrap, { scale: 2, backgroundColor: '#ffffff', useCORS: true, allowTaint: true, logging: false, ignoreElements: podar }).then(function (canvas) {
      wrap.remove();
      return canvas;
    }, function (err) {
      wrap.remove();
      throw err;
    });
  }

  function enviarOpciones(o) {
    o = o || {};
    var canvas;
    if (window.WaApi && WaApi.activa()) {
      return capturaOpciones(o).then(function (c) {
        canvas = c;
        return WaApi.enviarImagen(o.waId, c, o.texto || '', o.autoId);
      }).then(function () {
        if (typeof o.alListo === 'function') o.alListo({ copiada: true, miniatura: miniatura(canvas) });
        return { copiada: true, api: true };
      });
    }
    return capturaOpciones(o).then(function (c) { canvas = c; return aBlob(c); }).then(function (blob) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'opciones-projectcode.png';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      if (typeof o.alListo === 'function') o.alListo({ copiada: false, miniatura: miniatura(canvas) });
      return { copiada: false };
    });
  }

  window.CotizacionImagen = { armar: armar, abrir: abrir, enviar: enviar, enviarOpciones: enviarOpciones, agregar: agregar };
})();
