// ============================================================
// ISLA DE LA COTIZACIÓN (PC)
// ============================================================
// Píldora negra flotante abajo al centro de Cotizar: el total de la
// cotización y sus acciones (Historial, PDF, Copiar imagen) siempre a mano
// mientras se recorre el catálogo. Con la cotización vacía queda chica (solo
// Historial). Al añadir desde el catálogo se estira un momento con el nombre
// del producto en vez de mostrar el aviso de abajo.
//
// No copia nada: MUEVE los botones y cifras reales (#btnCopy, #liveTotal,
// #liveCount, Historial con sus contadores, PDF) para que sus onclick, el
// tour, el bloqueo de plan Lite y las cifras que ruedan sigan igual. En
// pantallas de menos de 1025 px los devuelve a su sitio.
//
// Globales que expone (window.*):
//   Isla.avisar(nombre) — anuncia un producto añadido; devuelve false si la
//                         isla no está a la vista (entonces va el aviso normal)
//
// Depende de: application/state.js (items), ui/riel.js (body.con-riel,
//   data-vista), ui/tacto.js (opcional, vibración)
// Requiere DOM: .pv-top, #btnCopy, #liveTotal, #liveCount
// Estilos: styles/isla.css
// ============================================================
(function () {
  'use strict';

  var PC = window.matchMedia ? window.matchMedia('(min-width: 1025px)') : { matches: true, addEventListener: function () {} };
  var _isla = null, _cuerpo = null, _aviso = null, _avisoTxt = null;
  var _movidos = [];       // [{ el, marca }] para devolver cada pieza a su sitio
  var _dentro = false, _tAviso = 0;

  function hayItems() { return typeof items !== 'undefined' && items.length > 0; }
  function reducido() { return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; }

  function crear() {
    _isla = document.createElement('div');
    _isla.className = 'isla';
    _isla.setAttribute('role', 'region');
    _isla.setAttribute('aria-label', 'Cotización actual');
    _isla.innerHTML =
      '<div class="isla-cuerpo">' +
        '<div class="isla-total"></div>' +
        '<div class="isla-acciones"></div>' +
      '</div>' +
      '<div class="isla-aviso" aria-live="polite">' +
        '<span class="isla-ok" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 12 10 17 19 7"/></svg></span>' +
        '<span class="isla-aviso-txt"></span>' +
      '</div>';
    _cuerpo = _isla.querySelector('.isla-cuerpo');
    _aviso = _isla.querySelector('.isla-aviso');
    _avisoTxt = _isla.querySelector('.isla-aviso-txt');
    document.body.appendChild(_isla);
  }

  // Lleva un nodo a la isla dejando una marca en su lugar original
  function llevar(el, destino) {
    if (!el) return;
    var marca = document.createComment('isla');
    el.parentNode.insertBefore(marca, el);
    destino.appendChild(el);
    _movidos.push({ el: el, marca: marca });
  }

  function entrar() {
    if (_dentro) return;
    var top = document.querySelector('.pv-top');
    var copiar = document.getElementById('btnCopy');
    var total = document.getElementById('liveTotal');
    if (!top || !copiar || !total) return;
    if (!_isla) crear();
    var hist = top.querySelector('button[onclick*="openHist"]');
    var pdf = top.querySelector('button[onclick*="print"]');
    var zt = _isla.querySelector('.isla-total'), za = _isla.querySelector('.isla-acciones');
    llevar(total, zt);
    llevar(document.getElementById('liveCount'), zt);
    llevar(hist, za);
    llevar(pdf, za);
    llevar(copiar, za);
    // El bloque del total en la columna izquierda queda vacío: se oculta
    var bloque = zt.firstChild && _movidos[0].marca.parentNode;
    if (bloque) bloque.classList.add('isla-vaciado');
    _dentro = true;
    document.body.classList.add('con-isla');
    estado();
  }

  function salir() {
    if (!_dentro) return;
    for (var i = _movidos.length - 1; i >= 0; i--) {
      var m = _movidos[i];
      if (m.marca.parentNode) {
        if (m.marca.parentNode.classList) m.marca.parentNode.classList.remove('isla-vaciado');
        m.marca.parentNode.insertBefore(m.el, m.marca);
        m.marca.remove();
      }
    }
    _movidos = [];
    _dentro = false;
    document.body.classList.remove('con-isla');
  }

  // Cambia el contenido midiendo antes y después: el ancho viaja con muelle
  function conAncho(cambio) {
    if (!_isla || reducido() || !aVista()) { cambio(); return; }
    var w0 = _isla.offsetWidth;
    _isla.style.width = '';
    cambio();
    var w1 = _isla.offsetWidth;
    if (Math.abs(w1 - w0) < 1) return;
    _isla.style.width = w0 + 'px';
    void _isla.offsetWidth;
    _isla.style.width = w1 + 'px';
    clearTimeout(_isla._tw);
    _isla._tw = setTimeout(function () { _isla.style.width = ''; }, 520);
  }

  function estado() {
    if (!_isla) return;
    var vacia = !hayItems();
    if (_isla.classList.contains('vacia') === vacia) return;
    conAncho(function () { _isla.classList.toggle('vacia', vacia); });
  }

  function aVista() {
    // La isla es fija: offsetParent siempre es null, se mira si tiene caja
    return _dentro && !!_isla && _isla.getClientRects().length > 0;
  }

  function avisar(nombre) {
    if (!aVista()) return false;
    clearTimeout(_tAviso);
    conAncho(function () {
      _avisoTxt.textContent = String(nombre || '').slice(0, 48);
      _isla.classList.remove('vacia');
      _isla.classList.add('avisando');
    });
    _isla.classList.remove('golpe'); void _isla.offsetWidth; _isla.classList.add('golpe');
    _tAviso = setTimeout(function () {
      conAncho(function () { _isla.classList.remove('avisando'); _isla.classList.toggle('vacia', !hayItems()); });
    }, 1600);
    return true;
  }

  // Centrada sobre el área principal (no sobre la ventana: la columna izquierda la correría)
  function centrar() {
    var pv = document.querySelector('.pv');
    if (!_isla || !pv) return;
    var r = pv.getBoundingClientRect();
    if (r.width) _isla.style.setProperty('--isla-x', Math.round(r.left + r.width / 2) + 'px');
  }

  function seguir() { if (PC.matches) { entrar(); centrar(); } else salir(); }

  function iniciar() {
    seguir();
    if (PC.addEventListener) PC.addEventListener('change', seguir);
    else if (PC.addListener) PC.addListener(seguir);
    window.addEventListener('resize', centrar);
    // Al entrar a Cotizar la isla aparece: se centra con el área ya dibujada
    if (window.MutationObserver) {
      new MutationObserver(function () { requestAnimationFrame(centrar); })
        .observe(document.body, { attributes: true, attributeFilter: ['data-vista'] });
    }
    // El total se reescribe en cada cambio de la cotización: ahí se revisa si quedó vacía
    var count = document.getElementById('liveCount');
    if (count && window.MutationObserver) {
      new MutationObserver(function () { if (!_isla || !_isla.classList.contains('avisando')) estado(); })
        .observe(count, { childList: true, characterData: true, subtree: true });
    }
  }

  window.Isla = { avisar: avisar };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
