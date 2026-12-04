// ============================================================
// CATÁLOGO DENTRO DE COTIZAR (PC)
// ============================================================
// Cotizar sin catálogo no se puede: al entrar a Cotizar con la cotización
// vacía, el área principal muestra el catálogo y el formulario de la
// izquierda (cliente, productos, total) sigue a la vista. Con productos,
// muestra la hoja de la cotización. Un selector "Catálogo | Cotización" en
// la barra de arriba cambia entre los dos sin salir de Cotizar.
//
// Solo en PC (barra de ui/riel.js, body.con-riel). En celular sigue el
// comportamiento de mobile-nav.js.
//
// Globales que expone (window.*): ninguna; envuelve switchTab.
// Depende de: ui.js (switchTab), services.js (generateQuote, items),
//             ui/riel.js (body.con-riel, data-vista)
// Requiere DOM: #panel-q, #panel-c, .pv-top
// Estilos: styles/cotizar-catalogo.css
// ============================================================
(function () {
  'use strict';

  var _modo = '';

  function enPc() { return document.body.classList.contains('con-riel'); }
  function hayItems() { return typeof items !== 'undefined' && items.length > 0; }

  function pintarSelector() {
    var top = document.querySelector('.pv-top');
    if (!top) return;
    var sel = document.getElementById('cotModo');
    if (!sel) {
      sel = document.createElement('div');
      sel.id = 'cotModo';
      sel.className = 'cot-modo';
      sel.setAttribute('role', 'tablist');
      sel.innerHTML = '<button type="button" role="tab" data-cot-modo="catalogo">Catálogo</button>'
        + '<button type="button" role="tab" data-cot-modo="hoja">Cotización</button>';
      top.insertBefore(sel, top.firstChild);
      sel.addEventListener('click', function (e) {
        var b = e.target.closest('[data-cot-modo]');
        if (!b) return;
        mostrar(b.getAttribute('data-cot-modo'), true);
      });
    }
    var bs = sel.querySelectorAll('[data-cot-modo]');
    for (var i = 0; i < bs.length; i++) {
      var on = bs[i].getAttribute('data-cot-modo') === _modo;
      bs[i].classList.toggle('on', on);
      bs[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }

  // modo: 'catalogo' | 'hoja'. armar: volver a dibujar la hoja.
  function mostrar(modo, armar) {
    var q = document.getElementById('panel-q'), c = document.getElementById('panel-c');
    if (!q || !c) return;
    _modo = modo;
    document.body.setAttribute('data-cot', modo);
    q.style.display = modo === 'hoja' ? 'flex' : 'none';
    c.style.display = modo === 'catalogo' ? 'flex' : 'none';
    if (modo === 'hoja' && armar && hayItems() && typeof generateQuote === 'function') {
      try { generateQuote(true); } catch (e) {}
    }
    if (modo === 'catalogo') {
      if (typeof window.renderCatSiHaceFalta === 'function') window.renderCatSiHaceFalta();
      var b = document.getElementById('catSearch');
      if (b) setTimeout(function () { try { b.focus({ preventScroll: true }); } catch (e) {} }, 50);
    }
    pintarSelector();
    liberarSiOculto();
  }

  // El catálogo dibujado son ~12.000 nodos: fuera de la vista se libera y se
  // vuelve a dibujar al mostrarlo (services.js, liberarCat / renderCat).
  function liberarSiOculto() {
    var c = document.getElementById('panel-c');
    if (c && c.style.display === 'none' && typeof window.liberarCat === 'function') window.liberarCat();
  }

  if (typeof window.switchTab === 'function' && !window.switchTab._cotCat) {
    var original = window.switchTab;
    var envuelta = function (t) {
      var r = original.apply(this, arguments);
      if (!enPc()) { document.body.removeAttribute('data-cot'); return r; }
      if (t === 'q') mostrar(hayItems() ? 'hoja' : 'catalogo', false);
      else document.body.removeAttribute('data-cot');
      liberarSiOculto();
      return r;
    };
    envuelta._cotCat = true;
    envuelta._riel = window.switchTab._riel;
    window.switchTab = envuelta;
  }

  // Al cargar: si la app abre en Cotizar con la cotización vacía, catálogo.
  function inicio() {
    if (enPc() && document.body.getAttribute('data-vista') === 'q') mostrar(hayItems() ? 'hoja' : 'catalogo', false);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(inicio, 0); });
  else setTimeout(inicio, 0);
})();
