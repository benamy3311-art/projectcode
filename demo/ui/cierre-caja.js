// ============================================================
// CIERRE DE CAJA CALCULADO — ui/cierre-caja.js
// ============================================================
// Calcula el cierre del día desde las ventas reales (TiendaApp), los
// comprobantes de pago (Comprobantes) y los movimientos de caja del día
// (base, ingresos, egresos). Al cerrar guarda un documento inmutable en
// Firestore: cierres_caja/{fecha}__{caja} y lo anota en auditoria.
// El jefe puede revisar y marcar cada cierre como aprobado u observado.
//
// Globales que expone (window.*):
//   CierreCajaUI.abrir()
//
// Depende de: domain/cierre-caja.js (CierreCaja), ui/tienda-app.js (TiendaApp),
//             firebase-auth.js (_slDb, _slAuth, _slUserRol), ui.js (switchTab,
//             showToast), domain.js (esc, fmtCOP); opcionales: Comprobantes,
//             Registro
// Estilos: styles/cierre-caja.css
// ============================================================
(function () {
  'use strict';

  var _fecha = '';
  var _caja = 'TODAS';
  var _miCaja = 'C1';
  var _ventas = [];
  var _comprobantes = [];
  var _cierres = [];
  var _movs = [];
  var _base = '0';
  var _contado = '';
  var _nota = '';
  var _cargando = false;
  var _guardando = false;
  var _error = '';
  var _ventasFallo = false;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function pesos(n) { return window.fmtCOP ? window.fmtCOP(n) : '$ ' + Math.round(Number(n) || 0).toLocaleString('es-CO'); }
  function toast(m, t) { if (window.showToast) window.showToast(m, t || 'info', null, 2800); }
  function rol() { return window._slUserRol || ''; }
  function esJefe() { return rol() === 'jefe' || rol() === 'admin'; }
  function correo() { var u = window._slAuth && window._slAuth.currentUser; return u ? String(u.email || '').toLowerCase() : ''; }
  function visible() { var p = $('panel-cierre'); return !!p && p.style.display !== 'none'; }
  function hoy() { return window.CierreCaja ? window.CierreCaja.diaBogota(Date.now()) : new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10); }
  function enteroTexto(s) {
    var limpio = String(s == null ? '' : s).replace(/[^\d]/g, '');
    return limpio === '' ? null : parseInt(limpio, 10);
  }

  function panel() {
    var p = $('panel-cierre');
    if (p) return p;
    var pv = document.querySelector('.pv');
    if (!pv) return null;
    p = document.createElement('div');
    p.id = 'panel-cierre';
    p.className = 'ivapanel cc';
    p.style.display = 'none';
    pv.appendChild(p);
    enlazar(p);
    return p;
  }

  function cajasDisponibles() {
    var set = {};
    if (_miCaja) set[_miCaja] = true;
    _ventas.forEach(function (v) { if (v && v.caja) set[String(v.caja).toUpperCase()] = true; });
    var lista = Object.keys(set).sort();
    return ['TODAS'].concat(lista);
  }

  function cierreActual() {
    if (!window.CierreCaja) return null;
    return window.CierreCaja.calcular({
      fecha: _fecha || hoy(),
      caja: _caja,
      ventas: _ventas,
      movimientos: _movs,
      comprobantes: _comprobantes,
      baseInicial: enteroTexto(_base) || 0,
      contadoEfectivo: _contado === '' ? null : enteroTexto(_contado),
      nota: _nota
    });
  }

  function cierreGuardadoPara(fecha, caja) {
    var id = fecha + '__' + caja;
    return _cierres.filter(function (c) { return c.id === id; })[0] || null;
  }

  function cargarDatos() {
    if (_cargando) return;
    _cargando = true;
    _error = '';
    if (!_fecha) _fecha = hoy();
    _ventasFallo = false;

    // Solo las ventas del día elegido (hora de Bogotá), todas: con un tope fijo
    // de "las más recientes" un día viejo o muy movido salía incompleto.
    var desde = Date.parse(_fecha + 'T00:00:00-05:00');
    var filtro = isFinite(desde) ? { desde: desde, hasta: desde + 86400000 - 1, limite: 100000 } : { limite: 2000 };
    var pVentas = window.TiendaApp && window.TiendaApp.listo
      ? window.TiendaApp.listo.then(function (db) {
        return Promise.all([
          db.ventas(filtro),
          // config() devuelve el objeto completo ({ caja: 'C1', ... }), no un valor suelto
          typeof db.config === 'function' ? db.config() : Promise.resolve({ caja: 'C1' })
        ]).then(function (res) {
          _ventas = Array.isArray(res[0]) ? res[0] : [];
          var cfg = res[1];
          var codigo = cfg && typeof cfg === 'object' ? cfg.caja : cfg;
          if (typeof codigo === 'string' && codigo) _miCaja = codigo.toUpperCase();
        });
      }).catch(function () {
        _ventas = [];
        _ventasFallo = true;
        _error = 'No se pudieron leer las ventas de este computador: el cierre no se puede guardar hasta recargar.';
      })
      : Promise.resolve();

    var pComp = window.Comprobantes && typeof window.Comprobantes.listar === 'function'
      ? window.Comprobantes.listar().then(function (l) { _comprobantes = Array.isArray(l) ? l : []; }).catch(function () { _comprobantes = []; })
      : Promise.resolve();

    var pCierres = Promise.resolve();
    if (window._slDb && correo()) {
      var ref = window._slDb.collection('cierres_caja');
      var q = esJefe() ? ref.orderBy('cerradoAt', 'desc').limit(30) : ref.where('cerradoPor', '==', correo()).limit(30);
      pCierres = q.get().then(function (snap) {
        var out = [];
        snap.forEach(function (d) { var x = d.data() || {}; x.id = d.id; out.push(x); });
        out.sort(function (a, b) {
          var ta = a.cerradoAt && a.cerradoAt.toMillis ? a.cerradoAt.toMillis() : 0;
          var tb = b.cerradoAt && b.cerradoAt.toMillis ? b.cerradoAt.toMillis() : 0;
          return tb - ta;
        });
        _cierres = out;
      }).catch(function (e) {
        if (e && e.code === 'permission-denied') _error = 'Faltan publicar las reglas de cierres_caja en Firestore para guardar o ver historial.';
      });
    }

    Promise.all([pVentas, pComp, pCierres]).then(function () {
      _cargando = false;
      if (visible()) pintar();
    });
  }

  function guardarCierre() {
    if (_guardando || !window.CierreCaja) return;
    if (!window._slDb || !window.firebase || !correo()) {
      toast('Inicia sesión para guardar el cierre en la nube.', 'warn');
      return;
    }
    if (_ventasFallo || _cargando) {
      toast('Las ventas del día no se han podido leer: el cierre saldría incompleto.', 'warn');
      return;
    }
    var calc = cierreActual();
    var val = window.CierreCaja.validarCierre(calc);
    if (!val.ok) {
      toast(val.errores[0], 'warn');
      return;
    }
    if (cierreGuardadoPara(val.doc.fecha, val.doc.caja)) {
      toast('Ya existe un cierre guardado para esa fecha y caja.', 'warn');
      return;
    }
    _guardando = true;
    pintar();
    var payload = Object.assign({}, val.doc, {
      cerradoPor: correo(),
      cerradoAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    window._slDb.collection('cierres_caja').doc(val.id).set(payload).then(function () {
      _guardando = false;
      toast('Cierre de caja guardado.', 'success');
      if (window.Registro) {
        var det = 'Vendido ' + pesos(val.doc.totalVendido) + ' · dif. ' + pesos(val.doc.diferencia);
        window.Registro.anotar('caja.cerrada', det, val.id);
      }
      _movs = [];
      _contado = '';
      _nota = '';
      cargarDatos();
    }, function (e) {
      _guardando = false;
      toast(e && e.code === 'permission-denied'
        ? 'No se pudo guardar (revisa que las reglas de cierres_caja estén publicadas).'
        : 'No se pudo guardar el cierre.', 'warn');
      pintar();
    });
  }

  function revisarCierre(id, estado) {
    if (!esJefe() || !window._slDb || !window.firebase) return;
    var notaJefe = '';
    if (estado === 'observado') {
      notaJefe = window.prompt('Nota de observación para este cierre:', '') || '';
      if (!notaJefe.trim()) return;
    }
    window._slDb.collection('cierres_caja').doc(id).update({
      estado: estado,
      revisadoPor: correo(),
      revisadoAt: firebase.firestore.FieldValue.serverTimestamp(),
      notaJefe: String(notaJefe).trim().slice(0, 500)
    }).then(function () {
      toast(estado === 'aprobado' ? 'Cierre aprobado.' : 'Cierre marcado con observación.', 'success');
      if (window.Registro) window.Registro.anotar('caja.revisada', estado + (notaJefe ? ': ' + notaJefe : ''), id);
      cargarDatos();
    }, function (e) {
      toast(e && e.code === 'permission-denied' ? 'Solo el jefe revisa cierres (o faltan reglas).' : 'No se pudo actualizar el cierre.', 'warn');
    });
  }

  function copiarResumen() {
    var calc = cierreActual();
    if (!calc || !window.CierreCaja) return;
    var brand = $('sidebarBrandText') ? $('sidebarBrandText').textContent.trim() : '';
    var txt = window.CierreCaja.resumenTexto(calc, brand);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () { toast('Resumen copiado para WhatsApp.', 'success'); }, function () { toast('No se pudo copiar.', 'warn'); });
    }
  }

  function pintar() {
    var p = panel();
    if (!p || !window.CierreCaja) return;
    var calc = cierreActual();
    var yaCerrado = cierreGuardadoPara(calc.fecha, calc.caja);
    var difCls = calc.estadoCuadre === 'cuadra' ? 'ok' : (calc.estadoCuadre === 'sobrante' ? 'aviso' : (calc.estadoCuadre === 'faltante' ? 'alerta' : ''));
    var difTxt = calc.diferencia == null ? 'Sin contar'
      : (calc.diferencia === 0 ? '$ 0' : ((calc.diferencia > 0 ? '+' : '-') + pesos(Math.abs(calc.diferencia))));
    var difSub = calc.estadoCuadre === 'cuadra' ? 'Cuadra exacto'
      : calc.estadoCuadre === 'sobrante' ? 'Sobrante en efectivo'
      : calc.estadoCuadre === 'faltante' ? 'Faltante en efectivo'
      : 'Escribe el efectivo contado';

    var medios = Object.keys(calc.porMedio);
    var mediosHtml = medios.length
      ? '<ul class="cc-lista">' + medios.map(function (m) {
        return '<li class="cc-fila"><span>' + esc(m) + '</span><b>' + esc(pesos(calc.porMedio[m])) + '</b></li>';
      }).join('') + '</ul>'
      : '<p class="cc-vacio">Todavía no hay ventas registradas en Vender para esta fecha y caja.</p>';

    var movsHtml = _movs.length
      ? '<ul class="cc-lista">' + _movs.map(function (m, i) {
        return '<li class="cc-fila"><span>' + esc(m.tipo === 'ingreso' ? 'Ingreso' : 'Egreso') + ' · ' + esc(m.medio) + (m.nota ? '<small>' + esc(m.nota) + '</small>' : '') + '</span>'
          + '<span><b>' + (m.tipo === 'ingreso' ? '+' : '-') + esc(pesos(m.valor)) + '</b>'
          + '<button type="button" class="cc-quitar" data-cc-del="' + i + '" aria-label="Quitar movimiento">×</button></span></li>';
      }).join('') + '</ul>'
      : '<p class="cc-vacio">Sin ingresos ni egresos extra de caja.</p>';

    var avisosHtml = (_error ? '<div class="cc-aviso aviso">' + esc(_error) + '</div>' : '')
      + (yaCerrado ? '<div class="cc-aviso ok">Este día y caja ya fueron cerrados por ' + esc(String(yaCerrado.cerradoPor || '').split('@')[0]) + ' (estado: ' + esc(yaCerrado.estado || 'cerrado') + ').</div>' : '')
      + calc.avisos.map(function (a) { return '<div class="cc-aviso ' + esc(a.tipo) + '">' + esc(a.texto) + '</div>'; }).join('');

    var histHtml = _cierres.length
      ? '<div class="cc-hist">' + _cierres.map(function (c) {
        var est = c.estado || 'cerrado';
        var dif = Number(c.diferencia) || 0;
        var difLabel = dif === 0 ? 'Cuadra' : (dif > 0 ? 'Sobrante +' + pesos(dif) : 'Faltante -' + pesos(Math.abs(dif)));
        return '<div class="cc-hist-fila">'
          + '<div><b>' + esc(c.fecha) + ' · ' + esc(c.caja === 'TODAS' ? 'Todas las cajas' : 'Caja ' + c.caja) + '</b>'
          + '<small>Vendido ' + esc(pesos(c.totalVendido)) + ' · Esperado ' + esc(pesos(c.efectivoEsperado)) + ' · Contado ' + esc(pesos(c.contadoEfectivo)) + ' · ' + esc(difLabel) + '</small>'
          + (c.nota ? '<small>Nota: ' + esc(c.nota) + '</small>' : '')
          + (c.notaJefe ? '<small>Revisión: ' + esc(c.notaJefe) + '</small>' : '')
          + '</div>'
          + '<div class="cc-acciones">'
          + '<span class="cc-chip cc-chip-' + esc(est) + '">' + esc(est) + '</span>'
          + (esJefe() && est !== 'aprobado'
            ? '<button type="button" class="cc-btn cc-btn-chico cc-btn-tinta" data-cc-rev="aprobado" data-cc-id="' + esc(c.id) + '">Aprobar</button>'
              + (est !== 'observado' ? '<button type="button" class="cc-btn cc-btn-chico" data-cc-rev="observado" data-cc-id="' + esc(c.id) + '">Observar</button>' : '')
            : '')
          + '</div></div>';
      }).join('') + '</div>'
      : '<p class="cc-vacio">Todavía no hay cierres guardados.</p>';

    var optsCaja = cajasDisponibles().map(function (c) {
      return '<option value="' + esc(c) + '"' + (c === _caja ? ' selected' : '') + '>' + esc(c === 'TODAS' ? 'Todas las cajas' : 'Caja ' + c) + '</option>';
    }).join('');

    p.innerHTML = '<div class="cc-in">'
      + '<header class="cc-cab">'
        + '<div><p class="cc-eti">Cierre de caja calculado</p><h1>' + esc(calc.fecha) + '</h1>'
        + '<p class="cc-sub">Calculado automáticamente desde las ventas de Vender. Al cerrar queda guardado y no se puede alterar.</p></div>'
        + '<div class="cc-filtros">'
          + '<label class="cc-campo"><span>Fecha</span><input type="date" id="ccFecha" value="' + esc(calc.fecha) + '" max="' + esc(hoy()) + '"></label>'
          + '<label class="cc-campo"><span>Caja</span><select id="ccCaja">' + optsCaja + '</select></label>'
          + '<button type="button" class="cc-btn" data-cc="recargar">Actualizar</button>'
        + '</div>'
      + '</header>'
      + '<section class="cc-kpis">'
        + '<div class="cc-kpi"><span>Vendido</span><b>' + esc(pesos(calc.totalVendido)) + '</b><small>' + calc.nVentas + (calc.nVentas === 1 ? ' venta' : ' ventas') + (calc.nAnuladas ? ' · ' + calc.nAnuladas + ' anul.' : '') + '</small></div>'
        + '<div class="cc-kpi"><span>Recaudado</span><b>' + esc(pesos(calc.totalRecaudado)) + '</b><small>' + (calc.saldoPendiente ? 'Saldo ' + esc(pesos(calc.saldoPendiente)) : 'Sin saldos pendientes') + '</small></div>'
        + '<div class="cc-kpi"><span>Efectivo esperado</span><b>' + esc(pesos(calc.efectivoEsperado)) + '</b><small>Base + efectivo ventas ± movs.</small></div>'
        + '<div class="cc-kpi ' + difCls + '"><span>Diferencia</span><b>' + esc(difTxt) + '</b><small>' + esc(difSub) + '</small></div>'
      + '</section>'
      + (avisosHtml ? '<section class="cc-avisos">' + avisosHtml + '</section>' : '')
      + '<div class="cc-grid">'
        + '<section class="cc-tarjeta">'
          + '<h2>Por medio de pago</h2>' + mediosHtml
          + (calc.comprasVecinos ? '<p class="cc-vacio">Compras a vecinos registradas hoy: <b>' + esc(pesos(calc.comprasVecinos)) + '</b></p>' : '')
          + '<h2>Movimientos de caja</h2>'
          + '<div class="cc-mov-form">'
            + '<select id="ccMovTipo" aria-label="Tipo"><option value="egreso">Egreso</option><option value="ingreso">Ingreso</option></select>'
            + '<input id="ccMovVal" inputmode="numeric" placeholder="Valor $" aria-label="Valor en pesos">'
            + '<input id="ccMovNota" maxlength="160" placeholder="Motivo (ej. domicilio, sencillo)" aria-label="Motivo">'
            + '<button type="button" class="cc-btn cc-btn-chico" data-cc="add-mov">Sumar</button>'
          + '</div>'
          + movsHtml
        + '</section>'
        + '<section class="cc-tarjeta">'
          + '<h2>Conteo y cierre</h2>'
          + '<label class="cc-campo"><span>Base inicial en efectivo ($)</span><input id="ccBase" inputmode="numeric" value="' + esc(_base) + '" placeholder="0"></label>'
          + '<label class="cc-campo"><span>Efectivo contado en caja ($)</span><input id="ccContado" inputmode="numeric" value="' + esc(_contado) + '" placeholder="Cuánto efectivo hay físicamente"></label>'
          + '<label class="cc-campo"><span>Nota del cierre (obligatoria si hay diferencia)</span><textarea id="ccNota" maxlength="500" placeholder="Observaciones del día…">' + esc(_nota) + '</textarea></label>'
          + '<div class="cc-acciones">'
            + '<button type="button" class="cc-btn cc-btn-tinta" data-cc="cerrar"' + (yaCerrado || _guardando ? ' disabled' : '') + '>' + (_guardando ? 'Guardando…' : (yaCerrado ? 'Ya cerrado' : 'Cerrar caja')) + '</button>'
            + '<button type="button" class="cc-btn" data-cc="copiar">Copiar resumen</button>'
          + '</div>'
        + '</section>'
      + '</div>'
      + '<section class="cc-tarjeta"><h2>Cierres guardados</h2>' + histHtml + '</section>'
      + '</div>';
  }

  function enlazar(p) {
    p.addEventListener('click', function (e) {
      var del = e.target.closest('[data-cc-del]');
      if (del) {
        _movs.splice(Number(del.getAttribute('data-cc-del')), 1);
        pintar();
        return;
      }
      var rev = e.target.closest('[data-cc-rev]');
      if (rev) {
        revisarCierre(rev.getAttribute('data-cc-id'), rev.getAttribute('data-cc-rev'));
        return;
      }
      var b = e.target.closest('[data-cc]');
      if (!b) return;
      var acc = b.getAttribute('data-cc');
      if (acc === 'recargar') { cargarDatos(); return; }
      if (acc === 'copiar') { copiarResumen(); return; }
      if (acc === 'cerrar') { guardarCierre(); return; }
      if (acc === 'add-mov') {
        var tipo = $('ccMovTipo') ? $('ccMovTipo').value : 'egreso';
        var valor = enteroTexto($('ccMovVal') ? $('ccMovVal').value : '');
        var nota = $('ccMovNota') ? $('ccMovNota').value.trim() : '';
        if (!valor) { toast('Escribe un valor válido en pesos.', 'warn'); return; }
        // El cálculo y la nube guardan hasta 100: el 101 no sumaría
        if (_movs.length >= 100) { toast('Máximo 100 movimientos por cierre.', 'warn'); return; }
        _movs.push({ tipo: tipo, medio: 'Efectivo', valor: valor, nota: nota });
        pintar();
      }
    });
    p.addEventListener('change', function (e) {
      if (e.target.id === 'ccFecha') { _fecha = e.target.value || hoy(); pintar(); cargarDatos(); }
      else if (e.target.id === 'ccCaja') { _caja = e.target.value || 'TODAS'; pintar(); }
    });
    p.addEventListener('input', function (e) {
      if (e.target.id === 'ccBase') { _base = e.target.value; actualizarKpis(); }
      else if (e.target.id === 'ccContado') { _contado = e.target.value; actualizarKpis(); }
      else if (e.target.id === 'ccNota') { _nota = e.target.value; }
    });
  }

  function actualizarKpis() {
    var calc = cierreActual();
    var p = $('panel-cierre');
    if (!calc || !p) return;
    var kpis = p.querySelectorAll('.cc-kpi');
    if (kpis.length >= 4) {
      kpis[2].querySelector('b').textContent = pesos(calc.efectivoEsperado);
      var difCls = calc.estadoCuadre === 'cuadra' ? 'ok' : (calc.estadoCuadre === 'sobrante' ? 'aviso' : (calc.estadoCuadre === 'faltante' ? 'alerta' : ''));
      kpis[3].className = 'cc-kpi ' + difCls;
      kpis[3].querySelector('b').textContent = calc.diferencia == null ? 'Sin contar' : (calc.diferencia === 0 ? '$ 0' : ((calc.diferencia > 0 ? '+' : '-') + pesos(Math.abs(calc.diferencia))));
      kpis[3].querySelector('small').textContent = calc.estadoCuadre === 'cuadra' ? 'Cuadra exacto' : calc.estadoCuadre === 'sobrante' ? 'Sobrante en efectivo' : calc.estadoCuadre === 'faltante' ? 'Faltante en efectivo' : 'Escribe el efectivo contado';
    }
  }

  if (typeof window.switchTab === 'function') {
    var original = window.switchTab;
    var envuelta = function (t) {
      if (t === 'cierre') panel();
      var r = original.apply(this, arguments);
      if (t === 'cierre') {
        pintar();
        cargarDatos();
      }
      return r;
    };
    envuelta._riel = original._riel;
    envuelta._cotCat = original._cotCat;
    window.switchTab = envuelta;
  }

  function entradaMovil() {
    var g = document.querySelector('.mobsheet-grid');
    if (!g || document.getElementById('mobCierre')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'mobsheet-item'; b.id = 'mobCierre';
    b.innerHTML = '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/></svg>Cierre de caja';
    b.addEventListener('click', function () { if (window._mobSheet) window._mobSheet('tab:cierre'); else switchTab('cierre'); });
    g.appendChild(b);
  }

  function iniciar() { panel(); entradaMovil(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();

  window.CierreCajaUI = { abrir: function () { switchTab('cierre'); } };
})();
