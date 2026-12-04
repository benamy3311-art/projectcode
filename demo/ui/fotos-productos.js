// ============================================================
// FOTOS REALES DE PRODUCTOS + LÍMITES DE ADMIN — ui/fotos-productos.js
// ============================================================
// Sección dentro de Mi empresa (ui/mi-empresa.js) que permite:
//   1. Al jefe / administrador: encender o apagar el envío de fotos por el bot
//      y el buscador asistido, y fijar los límites diarios/mensuales y por
//      cliente (config/fotos_productos) viendo el consumo real (config/fotos_uso).
//   2. Al equipo de la tienda: buscar un producto del catálogo por nombre o SKU,
//      buscar fotos oficiales asistidas (/api/producto-foto) o pegar una URL
//      HTTPS verificada, aprobarla y guardarla en productos_fotos/{sku}.
//
// Globales que expone (window.*):
//   FotosProductosUI.html()    — devuelve el HTML de la sección
//   FotosProductosUI.cargar()  — carga config, uso y fotos guardadas
// ============================================================
(function () {
  'use strict';

  var _cfg = null;
  var _uso = null;
  var _fotos = {}; // sku -> { sku, nombre, url, fuente, aprobadoPor, updatedAt }
  var _q = '';
  var _selSku = '';
  var _candidatas = [];
  var _buscando = false;
  var _guardando = false;
  var _msgBusc = '';
  var _cargado = false;

  function FP() { return window.FotosProductos; }
  function db() { return window._slDb; }
  function esc(v) { return window.esc ? window.esc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function toast(m, t) { if (window.showToast) window.showToast(m, t || 'info', null, 3200); }
  function esJefe() { return window._slUserRol === 'jefe' || window._slUserRol === 'admin' || window._slIsSuperAdmin === true; }
  function emailActual() { return (window._slAuth && window._slAuth.currentUser && window._slAuth.currentUser.email) || ''; }

  function catalogo() {
    if (window.OfertaUI && typeof window.OfertaUI.catalogo === 'function') return window.OfertaUI.catalogo() || [];
    return Array.isArray(window.CATALOG) ? window.CATALOG : [];
  }

  function buscarCatalogo(q) {
    var t = String(q || '').trim().toLowerCase();
    var lista = catalogo();
    if (!t) return lista.slice(0, 8);
    var tokens = t.split(/\s+/).filter(Boolean);
    var out = [];
    for (var i = 0; i < lista.length && out.length < 10; i++) {
      var p = lista[i];
      var txt = ((p.sku || '') + ' ' + (p.name || p.nombre || '') + ' ' + (p._cat || '')).toLowerCase();
      var ok = true;
      for (var k = 0; k < tokens.length; k++) {
        if (txt.indexOf(tokens[k]) < 0) { ok = false; break; }
      }
      if (ok) out.push(p);
    }
    return out;
  }

  function productoSel() {
    if (!_selSku) return null;
    var lista = catalogo();
    for (var i = 0; i < lista.length; i++) {
      if (FP().limpiarSku(lista[i].sku) === _selSku) return lista[i];
    }
    return _fotos[_selSku] ? { sku: _selSku, name: _fotos[_selSku].nombre } : null;
  }

  function repintar() {
    var el = document.getElementById('meFotosSec');
    if (el) el.outerHTML = html();
  }

  function cargar() {
    if (!db() || !FP()) return Promise.resolve();
    var tareas = [
      db().collection('config').doc('fotos_productos').get().then(function (d) {
        _cfg = FP().normalizarConfig(d.exists ? d.data() : null);
      }, function () { _cfg = FP().normalizarConfig(null); }),
      db().collection('productos_fotos').limit(200).get().then(function (snap) {
        var map = {};
        snap.forEach(function (d) { var x = d.data(); if (x && x.url) map[d.id] = x; });
        _fotos = map;
      }, function () {})
    ];
    if (esJefe()) {
      tareas.push(db().collection('config').doc('fotos_uso').get().then(function (d) {
        _uso = FP().normalizarUso(d.exists ? d.data() : null);
      }, function () { _uso = FP().normalizarUso(null); }));
    }
    return Promise.all(tareas).then(function () { _cargado = true; repintar(); });
  }

  function html() {
    if (!FP()) return '';
    var cfg = _cfg || FP().normalizarConfig(null);
    var uso = _uso || FP().normalizarUso(null);
    var totalFotos = Object.keys(_fotos).length;
    var jefe = esJefe();
    var prods = buscarCatalogo(_q);
    var sel = productoSel();
    var fotoActual = _selSku ? _fotos[_selSku] : null;

    var adminHtml = '';
    if (jefe) {
      adminHtml =
        '<div class="fp-admin">'
        + '<h4>Control de administrador y límites</h4>'
        + '<p class="me-sub">Controla si el bot puede enviar fotos reales por WhatsApp y cuánto puede gastar el buscador asistido.</p>'
        + '<div class="fp-checks">'
        + '<label class="fp-chk"><input type="checkbox" id="fpBotOn"' + (cfg.botEnviarFotos ? ' checked' : '') + '> <span>El bot puede enviar fotos reales guardadas cuando el cliente pregunte cómo se ve</span></label>'
        + '<label class="fp-chk"><input type="checkbox" id="fpBuscOn"' + (cfg.buscadorActivo ? ' checked' : '') + '> <span>Activar buscador asistido de fotos oficiales</span></label>'
        + '</div>'
        + '<div class="fp-grid">'
        + '<label><span>Máx. búsquedas al día</span><input type="number" min="0" max="5000" id="fpMaxDia" value="' + esc(cfg.maxBusquedasDia) + '"></label>'
        + '<label><span>Máx. búsquedas al mes</span><input type="number" min="0" max="50000" id="fpMaxMes" value="' + esc(cfg.maxBusquedasMes) + '"></label>'
        + '<label><span>Máx. fotos del bot por cliente/día</span><input type="number" min="0" max="20" id="fpMaxCli" value="' + esc(cfg.maxFotosPorClienteDia) + '"></label>'
        + '</div>'
        + '<div class="fp-bar">'
        + '<span class="fp-uso">Consumo buscador: hoy <b>' + esc(uso.usadosDia) + '/' + esc(cfg.maxBusquedasDia) + '</b> · mes <b>' + esc(uso.usadosMes) + '/' + esc(cfg.maxBusquedasMes) + '</b> · fotos guardadas: <b>' + esc(totalFotos) + '</b></span>'
        + '<button type="button" class="me-btn" data-fp="guardar-cfg"' + (_guardando ? ' disabled' : '') + '>Guardar límites</button>'
        + '</div>'
        + '</div>';
    }

    var selHtml = '';
    if (sel) {
      var nombreSel = sel.name || sel.nombre || _selSku;
      selHtml =
        '<div class="fp-editor">'
        + '<div class="fp-ed-cab"><b>' + esc(nombreSel) + '</b><span class="fp-sku">' + esc(_selSku) + '</span></div>'
        + (fotoActual
          ? '<div class="fp-actual"><img src="' + esc(fotoActual.url) + '" alt="' + esc(nombreSel) + '" class="fp-img"><div><small>Foto guardada (' + esc(fotoActual.fuente || 'manual') + ')</small>' + (jefe ? '<button type="button" class="fp-link" data-fp="borrar">Quitar foto</button>' : '') + '</div></div>'
          : '<p class="me-sub">Este producto aún no tiene foto guardada.</p>')
        + '<div class="fp-acciones">'
        + '<button type="button" class="me-btn" data-fp="buscar-oficial"' + (_buscando || !cfg.buscadorActivo ? ' disabled' : '') + '>' + (_buscando ? 'Buscando…' : 'Buscar foto oficial') + '</button>'
        + '<input type="url" id="fpUrlManual" class="fp-url" placeholder="O pega una URL HTTPS de foto oficial…">'
        + '<button type="button" class="me-btn fp-sec" data-fp="guardar-url">Guardar URL</button>'
        + '</div>'
        + (_msgBusc ? '<p class="fp-msg">' + esc(_msgBusc) + '</p>' : '')
        + (_candidatas.length
          ? '<div class="fp-cands">' + _candidatas.map(function (c, i) {
              return '<div class="fp-cand"><img src="' + esc(c.thumb || c.url) + '" alt="' + esc(c.titulo) + '" class="fp-thumb"><small>' + esc(c.fuente || c.titulo) + '</small><button type="button" class="me-btn fp-sec" data-fp="usar-cand" data-idx="' + i + '">Usar esta</button></div>';
            }).join('') + '</div>'
          : '')
        + '</div>';
    }

    return '<section class="me-sec" id="meFotosSec">'
      + '<h3>Fotos reales de productos</h3>'
      + '<p class="me-sub">Asocia fotos reales por SKU (cajas, portátiles, monitores, consolas). El bot solo enviará fotos aprobadas aquí y nunca inventará imágenes.</p>'
      + adminHtml
      + '<div class="fp-cat">'
      + '<input type="search" id="fpBuscarProd" class="fp-busc" value="' + esc(_q) + '" placeholder="Buscar producto o SKU para asignar foto…">'
      + '<div class="fp-lista">' + prods.map(function (p) {
          var s = FP().limpiarSku(p.sku);
          var tiene = !!_fotos[s];
          var activo = s === _selSku;
          return '<button type="button" class="fp-item' + (activo ? ' on' : '') + '" data-fp="sel" data-sku="' + esc(s) + '"><span>' + esc(p.name || p.nombre || s) + '</span><small>' + esc(s) + (tiene ? ' · Con foto' : ' · Sin foto') + '</small></button>';
        }).join('') + '</div>'
      + selHtml
      + '</div>'
      + '</section>';
  }

  function guardarConfig() {
    if (!esJefe() || !db() || !FP()) return;
    var g = function (id) { return document.getElementById(id); };
    var next = FP().normalizarConfig({
      botEnviarFotos: g('fpBotOn') ? g('fpBotOn').checked : true,
      buscadorActivo: g('fpBuscOn') ? g('fpBuscOn').checked : true,
      maxBusquedasDia: g('fpMaxDia') ? g('fpMaxDia').value : 30,
      maxBusquedasMes: g('fpMaxMes') ? g('fpMaxMes').value : 300,
      maxFotosPorClienteDia: g('fpMaxCli') ? g('fpMaxCli').value : 3
    });
    _guardando = true;
    repintar();
    db().collection('config').doc('fotos_productos').set(Object.assign({}, next, {
      updatedAt: Date.now(),
      updatedBy: emailActual().slice(0, 120)
    })).then(function () {
      _cfg = next;
      _guardando = false;
      toast('Límites de fotos guardados', 'success');
      repintar();
    }, function () {
      _guardando = false;
      toast('No se pudieron guardar los límites', 'warn');
      repintar();
    });
  }

  function guardarFoto(urlRaw, fuente) {
    if (!db() || !FP() || !_selSku) return;
    var url = FP().urlFotoSegura(urlRaw);
    if (!url) { toast('La URL debe empezar con https:// y ser válida', 'warn'); return; }
    var sel = productoSel();
    var doc = {
      sku: _selSku,
      nombre: String((sel && (sel.name || sel.nombre)) || _selSku).slice(0, 200),
      url: url,
      fuente: String(fuente || 'manual').slice(0, 120),
      aprobadoPor: emailActual().slice(0, 120),
      updatedAt: Date.now()
    };
    db().collection('productos_fotos').doc(_selSku).set(doc).then(function () {
      _fotos[_selSku] = doc;
      _candidatas = [];
      _msgBusc = '';
      toast('Foto real guardada para ' + _selSku, 'success');
      repintar();
    }, function () {
      toast('No se pudo guardar la foto', 'warn');
    });
  }

  function buscarOficial() {
    var sel = productoSel();
    if (!sel || _buscando) return;
    var user = window._slAuth && window._slAuth.currentUser;
    if (!user || typeof user.getIdToken !== 'function') { toast('Inicia sesión para buscar fotos', 'warn'); return; }
    _buscando = true;
    _msgBusc = '';
    _candidatas = [];
    repintar();
    user.getIdToken().then(function (tok) {
      return fetch('/api/producto-foto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok },
        body: JSON.stringify({ consulta: sel.name || sel.nombre || _selSku })
      });
    }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, data: j }; });
    }).then(function (res) {
      _buscando = false;
      if (res.data && res.data.uso) _uso = FP().normalizarUso(res.data.uso);
      if (!res.ok) {
        _msgBusc = (res.data && res.data.error) || 'No se pudo buscar fotos.';
      } else {
        _candidatas = Array.isArray(res.data.resultados) ? res.data.resultados : [];
        if (!_candidatas.length) _msgBusc = 'No aparecieron fotos oficiales para esta referencia. Puedes pegar la URL manualmente.';
      }
      repintar();
    }).catch(function () {
      _buscando = false;
      _msgBusc = 'Error de conexión al buscar fotos.';
      repintar();
    });
  }

  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-fp]') : null;
    if (!b) return;
    var a = b.getAttribute('data-fp');
    if (a === 'guardar-cfg') guardarConfig();
    else if (a === 'sel') {
      _selSku = b.getAttribute('data-sku') || '';
      _candidatas = [];
      _msgBusc = '';
      repintar();
    } else if (a === 'buscar-oficial') buscarOficial();
    else if (a === 'guardar-url') {
      var inp = document.getElementById('fpUrlManual');
      guardarFoto(inp ? inp.value : '', 'manual');
    } else if (a === 'usar-cand') {
      var idx = Number(b.getAttribute('data-idx'));
      var c = _candidatas[idx];
      if (c) guardarFoto(c.url, c.fuente || 'buscador');
    } else if (a === 'borrar' && _selSku && esJefe() && db()) {
      db().collection('productos_fotos').doc(_selSku).delete().then(function () {
        delete _fotos[_selSku];
        toast('Foto eliminada', 'info');
        repintar();
      }, function () { toast('No se pudo eliminar la foto', 'warn'); });
    }
  });

  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'fpBuscarProd') {
      _q = e.target.value || '';
      var lista = document.querySelector('#meFotosSec .fp-lista');
      if (lista) {
        var prods = buscarCatalogo(_q);
        lista.innerHTML = prods.map(function (p) {
          var s = FP().limpiarSku(p.sku);
          var tiene = !!_fotos[s];
          var activo = s === _selSku;
          return '<button type="button" class="fp-item' + (activo ? ' on' : '') + '" data-fp="sel" data-sku="' + esc(s) + '"><span>' + esc(p.name || p.nombre || s) + '</span><small>' + esc(s) + (tiene ? ' · Con foto' : ' · Sin foto') + '</small></button>';
        }).join('');
      }
    }
  });

  window.FotosProductosUI = { html: html, cargar: cargar };
})();
