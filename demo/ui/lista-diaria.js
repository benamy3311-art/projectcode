// ============================================================
// LISTA DE HOY — catálogo propio con subida diaria
// ============================================================
// En una instancia con catalogoPropio (infrastructure/instancia.js) no se
// precarga ninguna lista: el cliente sube las suyas (Lista 1 y Lista 2) y cada
// día tiene que subir la de hoy. Mientras la lista activa no sea de hoy:
//   - sale un aviso arriba del catálogo con el botón "Subir lista", y
//   - no se puede agregar a una cotización un producto de esa lista
//     (application/services.js → addItem llama a permiteAgregar).
// Los productos sin lista (manuales, servicio técnico) pasan siempre.
//
// La fecha de cada lista se guarda en este navegador junto con la lista
// (localStorage sl_lite_cat_fecha_<store|lago>, la escribe _liteSaveCatalog).
// El día se cuenta en hora de Colombia (UTC-5).
//
// Globales que expone (window.*):
//   ListaDiaria.propio()            — ¿esta instancia exige la lista de hoy?
//   ListaDiaria.alDia(slot)         — ¿la lista 'store' | 'lago' es de hoy?
//   ListaDiaria.permiteAgregar(it)  — false (con aviso) si el producto es de una lista vieja
//   ListaDiaria.refrescar()         — vuelve a pintar el aviso
//
// Depende de: infrastructure/instancia.js (INSTANCIA), application/services.js
//             (CATALOG, S, showToast), ui/importar-lista-ui.js (ImportarListaUI)
// Requiere DOM: #catalogBanner (el aviso se pone antes)
// Estilos: styles/lista-diaria.css
// ============================================================
(function () {
  'use strict';

  var KEY_FECHA = 'sl_lite_cat_fecha_';
  var DIA = 86400000;
  var SIN_LISTA = ['', 'CUSTOM', '55002'];

  function propio() { return !!(window.INSTANCIA && window.INSTANCIA.catalogoPropio); }
  function dia(ms) { return new Date(ms - 5 * 3600000).toISOString().slice(0, 10); }
  function fechaGuardada(slot) { try { return localStorage.getItem(KEY_FECHA + slot) || ''; } catch (e) { return ''; } }
  function slotActivo() { return typeof S !== 'undefined' && S && S.activePriceList === 'lago' ? 'lago' : 'store'; }
  function nombre(slot) { return slot === 'lago' ? 'Lista 2' : 'Lista 1'; }

  function productos(slot) {
    var src = slot === 'lago' ? (typeof S !== 'undefined' && S ? S.catalogLago : []) : (typeof CATALOG !== 'undefined' ? CATALOG : []);
    return (Array.isArray(src) ? src : []).filter(function (p) { return p && p.sku !== '55002'; }).length;
  }

  function alDia(slot) {
    var t = Date.parse(fechaGuardada(slot));
    return isFinite(t) && dia(t) === dia(Date.now());
  }

  // "de ayer", "de hace 3 días", "de otro día" (sin fecha guardada)
  function cuando(slot) {
    var t = Date.parse(fechaGuardada(slot));
    if (!isFinite(t)) return 'de otro día';
    var d = Math.round((Date.parse(dia(Date.now())) - Date.parse(dia(t))) / DIA);
    return d <= 1 ? 'de ayer' : 'de hace ' + d + ' días';
  }

  function permiteAgregar(item) {
    if (!propio() || !item) return true;
    var sku = String(item.sku == null ? '' : item.sku).trim();
    if (SIN_LISTA.indexOf(sku) >= 0 || item._propio) return true; // propio de Inventario: no viene de una lista
    var slot = item.source === 'lago' ? 'lago' : item.source === 'store' ? 'store' : slotActivo();
    if (alDia(slot)) return true;
    if (window.showToast) window.showToast(nombre(slot) + ' no es de hoy. Súbela para poder cotizar.', 'warn');
    refrescar();
    return false;
  }

  function subir() {
    if (window.ImportarListaUI && window.ImportarListaUI.abrir) window.ImportarListaUI.abrir({ modo: 'catalogo', target: slotActivo() });
  }

  function aviso() {
    var a = document.getElementById('listaDiaria');
    if (a) return a;
    var ref = document.getElementById('catalogBanner');
    if (!ref || !ref.parentNode) return null;
    a = document.createElement('div');
    a.id = 'listaDiaria';
    a.className = 'ld';
    a.hidden = true;
    a.setAttribute('role', 'status');
    ref.parentNode.insertBefore(a, ref);
    a.addEventListener('click', function (e) { if (e.target.closest('[data-ld-subir]')) subir(); });
    return a;
  }

  function refrescar() {
    if (!propio()) return;
    var a = aviso();
    if (!a) return;
    var slot = slotActivo();
    var n = productos(slot);
    if (n && alDia(slot)) { a.hidden = true; a.innerHTML = ''; return; }
    var texto = n
      ? '<b>' + nombre(slot) + ' es ' + cuando(slot) + '.</b> Sube la de hoy para poder cotizar.'
      : '<b>' + nombre(slot) + ' está vacía.</b> Sube tu lista de precios de hoy para empezar a cotizar.';
    a.innerHTML = '<span class="ld-txt">' + texto + '</span><button type="button" class="ld-btn" data-ld-subir>' + (n ? 'Subir lista de hoy' : 'Subir lista') + '</button>';
    a.hidden = false;
  }

  if (propio()) {
    document.addEventListener('sl:catalogo', function () { setTimeout(refrescar, 0); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) refrescar(); });
    // El cambio de Lista 1 a Lista 2, y el paso de la medianoche, no avisan solos
    if (typeof window.switchPriceList === 'function') {
      var original = window.switchPriceList;
      window.switchPriceList = function () { var r = original.apply(this, arguments); setTimeout(refrescar, 0); return r; };
    }
    setInterval(refrescar, 30000);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(refrescar, 800); });
    else setTimeout(refrescar, 800);
  }

  window.ListaDiaria = { propio: propio, alDia: alDia, permiteAgregar: permiteAgregar, refrescar: refrescar };
})();
