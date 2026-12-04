// ============================================================
// RETOMAR EN LOTE — campaña a cotizaciones dormidas (Seguimiento)
// ============================================================
// Lista las cotizaciones enviadas o en negociación sin movimiento hace 7 días
// o más, con lo que costaban y lo que cuestan hoy, y les manda a las elegidas
// la plantilla de Meta "seguimiento_cotizacion" (funciona aunque pasaran las
// 24 h). Una por una, con confirmación antes de empezar; cada envío queda
// anotado en la cotización como un seguimiento más. La lógica pura está en
// domain/campanas.js.
//
// Globales que expone (window.*):
//   CampanasUI.abrir()
//
// Depende de: domain/campanas.js (Campanas), services.js (getHist,
//             quoteDisplayNum, CATALOG), infrastructure/whatsapp-api.js
//             (WaApi.enviarPlantilla), ui/seguimiento.js (Seguimiento.anotar),
//             domain.js (esc), ui.js (showToast)
// Estilos: los del modal de respuestas rápidas (.rr-modal) + .cp-*
// ============================================================
(function () {
  'use strict';

  var _modal = null, _lista = [], _marcadas = {}, _enviando = false, _hechas = {};

  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s); }
  function toast(m, t) { if (window.showToast) window.showToast(m, t || 'info'); }
  function pesos(n) { return window.fmtCOP ? window.fmtCOP(n) : '$ ' + Math.round(n || 0).toLocaleString('es-CO'); }
  function primerNombre(s) { var p = String(s || '').trim().split(/\s+/)[0] || ''; return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : ''; }
  function api() { return !!(window.WaApi && window.WaApi.activa && window.WaApi.activa() && window.WaApi.enviarPlantilla); }

  function cargar() {
    var cat = typeof CATALOG !== 'undefined' && Array.isArray(CATALOG) ? CATALOG : [];
    var precios = {};
    cat.forEach(function (p) { if (p && p.sku != null) precios[String(p.sku)] = Number(p.price); });
    var hist = typeof getHist === 'function' ? getHist() : [];
    _lista = window.Campanas ? window.Campanas.dormidas(hist, {
      precioHoy: function (sku) { return sku in precios ? precios[sku] : null; },
      numero: function (x) { return typeof quoteDisplayNum === 'function' ? quoteDisplayNum(x.num, x.asesor, x.letra) : String(x.num || ''); }
    }) : [];
    _marcadas = {};
    _lista.forEach(function (x) { if (x.tel) _marcadas[x.id] = true; });
  }

  function abrir() {
    cargar();
    _hechas = {};
    if (!_modal) {
      _modal = document.createElement('div');
      _modal.className = 'rr-modal';
      _modal.setAttribute('role', 'dialog');
      _modal.setAttribute('aria-modal', 'true');
      _modal.setAttribute('aria-label', 'Retomar en lote');
      _modal.addEventListener('click', alClic);
      _modal.addEventListener('change', function (e) {
        var c = e.target.closest('[data-cp-id]');
        if (c) { _marcadas[c.getAttribute('data-cp-id')] = c.checked; pintar(); }
      });
      document.body.appendChild(_modal);
      document.addEventListener('keydown', esc_);
    }
    pintar();
  }
  function esc_(e) { if (e.key === 'Escape' && _modal && !_enviando) cerrar(); }
  function cerrar() {
    if (!_modal || _enviando) return;
    _modal.remove(); _modal = null;
    document.removeEventListener('keydown', esc_);
  }

  function pintar() {
    if (!_modal) return;
    var elegidas = _lista.filter(function (x) { return _marcadas[x.id] && x.tel && _hechas[x.id] !== 'ok'; });
    var filas = _lista.map(function (x) {
      var dif = x.diferencia, h = _hechas[x.id];
      var cambio = x.faltan ? '<em class="cp-mal">' + x.faltan + ' ya no está' + (x.faltan === 1 ? '' : 'n') + '</em>'
        : dif > 0 ? '<em class="cp-sube">sube ' + esc(pesos(dif)) + '</em>' : dif < 0 ? '<em class="cp-baja">baja ' + esc(pesos(-dif)) + '</em>' : '<em>igual</em>';
      return '<li class="cp-fila' + (x.tel ? '' : ' cp-sin') + '">'
        + '<label><input type="checkbox" data-cp-id="' + esc(x.id) + '"' + (_marcadas[x.id] && x.tel ? ' checked' : '') + (x.tel && !_enviando && !h ? '' : ' disabled') + '>'
        + '<span class="cp-quien"><b>' + esc(x.cliente || 'Sin nombre') + '</b><small>#' + esc(x.numero) + ' · hace ' + x.dias + ' días' + (x.tel ? '' : ' · sin teléfono') + '</small></span></label>'
        + '<span class="cp-plata"><b>' + esc(pesos(x.hoy)) + '</b>' + cambio + '</span>'
        + (h ? '<span class="cp-est cp-' + h + '">' + (h === 'ok' ? 'Enviado' : h === 'enviando' ? 'Enviando…' : 'No salió') + '</span>' : '')
        + '</li>';
    }).join('');
    var ej = elegidas[0];
    var vista = ej && window.WhatsAppEnvio ? window.WhatsAppEnvio.textoPlantilla('seguimiento', [primerNombre(ej.cliente) || 'cliente', ej.numero]) : '';
    _modal.innerHTML = '<div class="rr-caja cp-caja"><header><h3>Retomar en lote</h3><button type="button" class="rr-x" data-cp="cerrar" aria-label="Cerrar">Cerrar</button></header>'
      + '<p class="rr-ayuda">Cotizaciones enviadas o en negociación que llevan 7 días o más sin movimiento. A las marcadas les llega la plantilla de seguimiento por WhatsApp, aunque hayan pasado las 24 h. El precio de hoy es para ti: la plantilla no lo dice.</p>'
      + (_lista.length ? '<ul class="cp-lista">' + filas + '</ul>' : '<div class="rr-vacio">No hay cotizaciones dormidas. Todo al día.</div>')
      + (vista ? '<p class="cp-vista"><span>Así le llega a ' + esc(ej.cliente || 'cada cliente') + ':</span>' + esc(vista) + '</p>' : '')
      + (!api() ? '<p class="rr-err">El envío por la API de WhatsApp está apagado: no se pueden mandar plantillas desde aquí.</p>' : '')
      + '<footer class="cp-pie"><span>' + elegidas.length + ' de ' + _lista.filter(function (x) { return x.tel; }).length + ' con teléfono</span>'
      + '<button type="button" class="rr-btn rr-btn-tinta" data-cp="enviar"' + (!elegidas.length || !api() || _enviando ? ' disabled' : '') + '>' + (_enviando ? 'Enviando…' : 'Enviar a ' + elegidas.length) + '</button></footer></div>';
  }

  function alClic(e) {
    if (e.target === _modal) { cerrar(); return; }
    var b = e.target.closest('[data-cp]');
    if (!b) return;
    var a = b.getAttribute('data-cp');
    if (a === 'cerrar') cerrar();
    else if (a === 'enviar') enviar();
  }

  function esperar(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function enviar() {
    var elegidas = _lista.filter(function (x) { return _marcadas[x.id] && x.tel && !_hechas[x.id]; });
    if (!elegidas.length || _enviando || !api()) return;
    if (!window.confirm('Se enviarán ' + elegidas.length + ' mensajes de WhatsApp con la plantilla de seguimiento, uno por uno. ¿Enviar?')) return;
    _enviando = true;
    var ok = 0, mal = 0;
    var cadena = Promise.resolve();
    elegidas.forEach(function (x, i) {
      cadena = cadena.then(function () {
        _hechas[x.id] = 'enviando'; pintar();
        return window.WaApi.enviarPlantilla(x.tel, 'seguimiento', [primerNombre(x.cliente) || 'cliente', x.numero], true).then(function () {
          _hechas[x.id] = 'ok'; ok++;
          if (window.Seguimiento && window.Seguimiento.anotar) window.Seguimiento.anotar(x.id, 'Seguimiento en lote (plantilla) ' + new Date().toLocaleDateString('es-CO'));
        }, function () { _hechas[x.id] = 'mal'; mal++; }).then(function () { pintar(); return i < elegidas.length - 1 ? esperar(1200) : null; });
      });
    });
    cadena.then(function () {
      _enviando = false; pintar();
      toast(ok + (ok === 1 ? ' enviada' : ' enviadas') + (mal ? ' · ' + mal + ' no salieron' : ''), mal ? 'warn' : 'success');
    });
  }

  window.CampanasUI = { abrir: abrir };
})();
