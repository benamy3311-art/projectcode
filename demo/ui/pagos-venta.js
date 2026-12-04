// ============================================================
// PAGOS DENTRO DE LA VENTA (y su revisión desde el Panel)
// ============================================================
// El pantallazo del pago vive en su venta, no en una página aparte:
//   - En el detalle de cada venta (ui/vender.js) sale la sección "Pagos" con
//     cada comprobante, su estado y la imagen grande. Se busca por la venta,
//     así que aparece igual a los tres meses. Si falta, se pega ahí mismo.
//   - El jefe revisa los pendientes uno por uno desde el Panel: imagen,
//     valor registrado contra el leído, Aprobar (A) o Rechazar (R).
// Lo que se ve aquí es interno: nunca va en la remisión que recibe el cliente.
//
// Globales que expone (window.*):
//   PagosVenta.html(venta)        — el hueco de la sección (se llena solo)
//   PagosVenta.cargar(venta)      — trae y pinta los comprobantes de esa venta
//   PagosVenta.subiendo(id, p)    — Vender avisa que está subiendo los de esa venta
//   PagosVenta.revisar()          — abre la revisión de pendientes (jefe)
//   PagosVenta.contarPendientes() — Promise<n> pendientes por revisar (jefe)
//
// Depende de: infrastructure/comprobantes.js (Comprobantes), domain.js
//             (esc, fmtCOP), ui.js (showToast), tacto.js (opcional)
// Requiere DOM: #venModal (ui/vender.js) para la sección; el diálogo se crea solo
// ============================================================
(function () {
  'use strict';

  var fecha = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', year: 'numeric' });
  var _venta = null;      // venta abierta en el detalle
  var _lista = [];        // comprobantes de esa venta
  var _cola = [];         // revisión: pendientes por revisar
  var _pos = 0;
  var _total = 0, _hechos = 0; // revisión: cuántos había y cuántos se decidieron
  var _modo = '';         // 'ver' | 'revisar'
  var _dlg = null;
  var _subiendo = {};     // ventaId → true mientras Vender sube sus comprobantes
  var _editPagos = null;  // borrador [{ medio, valor }] cuando se corrigen medios de pago
  var _guardandoPagos = false;
  var _errPagos = '';

  function e(s) { return typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function plata(n) { return typeof fmtCOP === 'function' ? fmtCOP(Math.round(Number(n) || 0)) : '$' + Math.round(Number(n) || 0).toLocaleString('es-CO'); }
  function toast(m, t) { if (window.showToast) showToast(m, t || 'success'); }
  function sentir(t) { if (window.tacto) tacto.sentir(t); }
  function C() { return window.Comprobantes || null; }
  function miniOk(s) { return /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s || '') ? s : ''; }
  function esEfectivo(m) { return /^efectivo$/i.test(String(m || '').trim()); }
  function nombreDe(correo) { return String(correo || '').split('@')[0]; }

  var CHECK = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function chipEstado(x) {
    if (x.estado === 'aprobado') return '<span class="pvv-chip pvv-ok">' + CHECK + 'Aprobado' + (x.revisadoPor ? ' por ' + e(nombreDe(x.revisadoPor)) : '') + (x.revisadoMs ? ' · ' + e(fecha.format(new Date(x.revisadoMs))) : '') + '</span>';
    if (x.estado === 'rechazado') return '<span class="pvv-chip pvv-no">Rechazado' + (x.nota ? ': ' + e(x.nota) : '') + '</span>';
    if (x.estado === 'en-cola') return '<span class="pvv-chip">Esperando conexión</span>';
    return '<span class="pvv-chip pvv-espera">Por revisar</span>';
  }
  function chipLectura(x) {
    if (!x.montoLeido) return '';
    return Math.abs(x.montoLeido - (x.valor || 0)) <= 1
      ? '<span class="pvv-leido">Valor verificado</span>'
      : '<span class="pvv-leido pvv-leido-ojo">El comprobante dice ' + plata(x.montoLeido) + '</span>';
  }

  // ── Sección en el detalle de la venta ─────────────────────
  function html(venta) {
    if (!C() || !venta || !venta.id) return '';
    return '<section class="pvv" id="pvSeccion" aria-label="Pagos de esta venta"><div class="pvv-cab"><small>Pagos</small><span>Interno: no sale en la remisión</span></div><div class="pvv-cuerpo"><div class="pvv-hueso"></div></div></section>';
  }

  function subiendo(ventaId, promesa) {
    _subiendo[ventaId] = true;
    var fin = function () { delete _subiendo[ventaId]; if (_venta && _venta.id === ventaId) cargar(_venta); };
    promesa.then(fin, fin);
  }

  function cargar(venta) {
    if (!_venta || !venta || _venta.id !== venta.id) { _editPagos = null; _errPagos = ''; _guardandoPagos = false; }
    _venta = venta;
    if (!C() || !C().porVenta) return;
    if (_subiendo[venta.id]) {
      var s = document.getElementById('pvSeccion');
      if (s) s.querySelector('.pvv-cuerpo').innerHTML = '<p class="pvv-vacio tv-comp-leyendo">Guardando el comprobante en esta venta…</p>';
      return;
    }
    C().porVenta(venta.id).then(function (l) {
      if (_venta !== venta) return;
      _lista = l.sort(function (a, b) { return a.creadoMs - b.creadoMs; });
      pintar();
    }, function () {
      var s = document.getElementById('pvSeccion');
      if (s) s.querySelector('.pvv-cuerpo').innerHTML = '<p class="pvv-vacio">No se pudieron traer los comprobantes. Revisa la conexión.</p>';
    });
  }

  // Cuántos pagos (no efectivo) siguen sin su pantallazo
  function faltantes() {
    var pagos = ((_venta && _venta.pagos) || []).filter(function (p) { return !esEfectivo(p.medio) && (Number(p.valor) || 0) > 0; });
    return Math.max(0, pagos.length - _lista.length);
  }
  function pagoSinComp() {
    var usados = _lista.map(function (x) { return x.medio + '|' + x.valor; });
    return ((_venta && _venta.pagos) || []).filter(function (p) {
      if (esEfectivo(p.medio) || !(Number(p.valor) > 0)) return false;
      var k = p.medio + '|' + Math.round(p.valor), i = usados.indexOf(k);
      if (i >= 0) { usados.splice(i, 1); return false; }
      return true;
    })[0] || null;
  }

  function pintar(nuevoId) {
    var s = document.getElementById('pvSeccion');
    if (!s) return;
    var cuerpo = s.querySelector('.pvv-cuerpo');
    var filas = _lista.map(function (x, i) {
      var mini = miniOk(x.miniatura);
      var monto = x.valor || x.montoLeido || 0;
      var titulo = e(x.medio || 'Comprobante') + (monto ? ' · ' + plata(monto) : '');
      return '<div class="pvv-fila">' +
        '<button type="button" class="pvv-foto' + (x.id === nuevoId ? ' pvv-cae' : '') + '" data-pvv="ver" data-i="' + i + '" aria-label="Ver el comprobante grande">' + (mini ? '<img src="' + mini + '" alt="">' : '<span class="pvv-cerrado">Cifrado</span>') + '</button>' +
        '<div class="pvv-info"><b>' + titulo + '</b>' + chipLectura(x) + '<small>Subido el ' + e(fecha.format(new Date(x.creadoMs || Date.now()))) + (x.referencia ? ' · Ref. ' + e(x.referencia) : '') + '</small>' + chipEstado(x) + '</div>' +
        '<button type="button" class="pvv-link" data-pvv="ver" data-i="' + i + '">Ver</button></div>';
    }).join('');
    var activa = !!(_venta && _venta.estado !== 'anulada');
    var puedeEdPagos = activa && _venta.estado === 'confirmada' && !!(window.TiendaApp && window.TiendaApp.db && window.Tienda);
    var falta = activa ? faltantes() : 0;
    var hueco = falta > 0
      ? '<button type="button" class="pvv-hueco" data-pvv="adjuntar"><span class="tv-comp-cel" aria-hidden="true"><i></i></span><span><b>Falta el comprobante' + (falta > 1 ? ' de ' + falta + ' pagos' : '') + '</b><small>Pega el pantallazo con Ctrl V o toca para elegirlo</small></span></button>'
      : '';
    var acciones = '';
    if (activa && !_editPagos) {
      var btnExtra = falta === 0 ? '<button type="button" class="pvv-mas" data-pvv="adjuntar">+ Agregar otro comprobante</button>' : '';
      var btnPagos = puedeEdPagos ? '<button type="button" class="pvv-mas" data-pvv="editar-pagos">Corregir medios de pago</button>' : '';
      if (btnExtra || btnPagos) acciones = '<div class="pvv-acciones">' + btnExtra + btnPagos + '</div>';
    }
    var editor = puedeEdPagos && _editPagos ? editorPagosHtml() : '';
    var sinNada = !filas && !hueco ? '<p class="pvv-vacio">' + (((_venta && _venta.pagos) || []).length ? 'Pagó en efectivo: no lleva comprobante.' : 'Esta venta no tiene pagos registrados.') + '</p>' : '';
    cuerpo.innerHTML = filas + hueco + sinNada + acciones + editor;
  }

  function opcionesMediosPv(sel) {
    var T = window.Tienda;
    var ms = T && T.mediosPago ? T.mediosPago() : ['Efectivo', 'Transferencia', 'Nequi', 'Daviplata', 'Tarjeta débito', 'Tarjeta crédito'];
    if (sel && ms.indexOf(sel) < 0) ms = [sel].concat(ms);
    return ms.map(function (m) { return '<option' + (m === sel ? ' selected' : '') + '>' + e(m) + '</option>'; }).join('');
  }

  function textoDifPagos() {
    if (!_venta || !_editPagos) return '';
    var tot = Math.round(Number(_venta.total) || 0);
    var pagado = _editPagos.reduce(function (a, p) { return a + (Math.round(Number(p.valor)) || 0); }, 0);
    var dif = tot - pagado;
    if ((_venta.tipo || 'recibo') === 'recibo') {
      if (dif === 0) return 'Total cubierto: ' + plata(tot);
      return dif > 0 ? 'Falta registrar ' + plata(dif) + ' para completar ' + plata(tot) : 'Sobran ' + plata(-dif) + ' sobre ' + plata(tot);
    }
    return 'Saldo pendiente: ' + plata(Math.max(0, dif));
  }

  function editorPagosHtml() {
    var esRemi = (_venta && _venta.tipo) === 'remision';
    var puedeQuitar = _editPagos.length > 1 || esRemi;
    var filasEd = _editPagos.map(function (p, i) {
      return '<div class="pvv-ed-fila" data-pvi="' + i + '">' +
        '<select data-pv-medio aria-label="Medio de pago ' + (i + 1) + '">' + opcionesMediosPv(p.medio) + '</select>' +
        '<input data-pv-valor inputmode="numeric" value="' + (p.valor ? Math.round(p.valor).toLocaleString('es-CO') : '') + '" placeholder="$ 0" aria-label="Valor del pago ' + (i + 1) + '">' +
        (puedeQuitar ? '<button type="button" class="pvv-ed-quitar" data-pvv="quitar-pago" data-pvi="' + i + '" aria-label="Quitar este medio">×</button>' : '') +
      '</div>';
    }).join('');
    return '<div class="pvv-ed" role="group" aria-label="Corregir medios de pago">' +
      filasEd +
      '<div class="pvv-ed-sub">' +
        '<button type="button" class="pvv-link" data-pvv="otro-pago">+ Dividir / agregar otro medio</button>' +
        '<small id="pvEdDif">' + e(textoDifPagos()) + '</small>' +
      '</div>' +
      (_errPagos ? '<p class="pvv-ed-err" role="alert">' + e(_errPagos) + '</p>' : '') +
      '<div class="pvv-ed-pie">' +
        '<button type="button" class="pvv-mas" data-pvv="cancelar-pagos"' + (_guardandoPagos ? ' disabled' : '') + '>Cancelar</button>' +
        '<button type="button" class="pvv-guardar" data-pvv="guardar-pagos"' + (_guardandoPagos ? ' disabled' : '') + '>' + (_guardandoPagos ? 'Guardando…' : 'Guardar medios de pago') + '</button>' +
      '</div>' +
    '</div>';
  }

  function abrirEditorPagos() {
    if (!_venta || _venta.estado !== 'confirmada') return;
    var base = (_venta.pagos || []).map(function (p) { return { medio: p.medio || 'Efectivo', valor: Math.round(Number(p.valor) || 0) }; });
    if (!base.length && (_venta.tipo || 'recibo') === 'recibo') base = [{ medio: 'Efectivo', valor: Math.round(Number(_venta.total) || 0) }];
    _editPagos = base;
    _errPagos = '';
    pintar();
  }

  function agregarMedioEd() {
    if (!_venta || !_editPagos) return;
    var T = window.Tienda;
    var tot = Math.round(Number(_venta.total) || 0);
    var pagado = _editPagos.reduce(function (a, p) { return a + (Math.round(Number(p.valor)) || 0); }, 0);
    var medios = T && T.mediosPago ? T.mediosPago() : ['Efectivo', 'Transferencia', 'Nequi'];
    var libre = medios.filter(function (m) { return !_editPagos.some(function (x) { return x.medio === m; }); })[0] || 'Transferencia';
    _editPagos.push({ medio: libre, valor: Math.max(0, tot - pagado) });
    _errPagos = '';
    pintar();
    var s = document.getElementById('pvSeccion');
    var inp = s && s.querySelector('.pvv-ed-fila[data-pvi="' + (_editPagos.length - 1) + '"] [data-pv-valor]');
    if (inp) { inp.focus(); if (inp.select) inp.select(); }
  }

  function guardarEditorPagos() {
    if (!_venta || !_editPagos || _guardandoPagos || !window.TiendaApp) return;
    var A = window.TiendaApp, db = A.db && A.db();
    if (!db || !db.editarVenta) return;
    _guardandoPagos = true; _errPagos = ''; pintar();
    var ventaOrig = _venta;
    db.editarVenta(ventaOrig.id, {
      pagos: _editPagos.map(function (p) { return { medio: p.medio, valor: Math.round(Number(p.valor) || 0) }; }),
      motivo: 'Se corrigió la forma de pago'
    }, { usuario: A.usuario ? A.usuario() : '', correo: A.correo ? A.correo() : '' }).then(function (r) {
      _guardandoPagos = false;
      _editPagos = null;
      _errPagos = '';
      return db.historialDe(r.venta.id).then(function (h) { r.venta._historial = h; return r.venta; }, function () { return r.venta; });
    }).then(function (vNueva) {
      _venta = vNueva;
      var m = document.getElementById('venModal');
      if (m && m._venta && m._venta.id === vNueva.id) {
        m._venta = vNueva;
        var docWrap = m.querySelector('.tv-modal-doc');
        if (docWrap && A.documentoHTML) {
          var prim = docWrap.firstElementChild;
          if (prim && prim.id !== 'pvSeccion') prim.outerHTML = A.documentoHTML(vNueva);
          var sec = document.getElementById('pvSeccion');
          if (sec && A.historialHTML) {
            while (sec.nextSibling) sec.parentNode.removeChild(sec.nextSibling);
            sec.insertAdjacentHTML('afterend', A.historialHTML(vNueva));
          }
        }
      }
      pintar();
      toast('Medios de pago actualizados en ' + vNueva.numero);
    }, function (err) {
      _guardandoPagos = false;
      _errPagos = (err && err.message) || 'No se pudieron actualizar los pagos.';
      pintar();
    });
  }

  function medioPorDefecto() {
    var ps = (_venta && _venta.pagos) || [];
    for (var i = 0; i < ps.length; i++) {
      if (ps[i] && ps[i].medio && !esEfectivo(ps[i].medio)) return ps[i].medio;
    }
    return 'Transferencia';
  }

  function adjuntar(blob) {
    if (!_venta || _venta.estado === 'anulada') return;
    var p = pagoSinComp();
    var medioBase = p ? p.medio : medioPorDefecto();
    var valorBase = p ? Math.round(Number(p.valor) || 0) : 0;
    var venta = _venta;
    C().comprimir(blob).then(function (r) {
      var temp = { id: 'tmp', medio: medioBase, valor: valorBase, miniatura: r.miniatura, estado: 'en-cola', creadoMs: Date.now() };
      _lista.push(temp);
      pintar('tmp');
      sentir('encaje');
      return C().leer(r.imagen).then(function (l) {
        var valorFinal = valorBase > 0 ? valorBase : (l && l.monto > 0 ? Math.round(l.monto) : 0);
        return C().subir({ ventaId: venta.id, ventaNumero: venta.numero, cliente: (venta.cliente || {}).nombre || '', medio: medioBase, valor: valorFinal, imagen: r.imagen, miniatura: r.miniatura, lectura: l || null });
      }).then(function () {
        toast('Comprobante guardado en la venta ' + venta.numero);
        if (_venta === venta) cargar(venta);
      }, function (err) {
        toast(err.message || 'No se pudo guardar el comprobante', 'warn');
        if (_venta === venta) cargar(venta);
      });
    }, function (err) { toast(err.message || 'No se pudo leer la imagen', 'warn'); });
  }
  function elegirArchivo() {
    var inp = document.getElementById('pvArchivo');
    if (!inp) {
      inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*'; inp.hidden = true; inp.id = 'pvArchivo';
      inp.addEventListener('change', function () { if (inp.files && inp.files[0]) adjuntar(inp.files[0]); inp.value = ''; });
      document.body.appendChild(inp);
    }
    inp.click();
  }
  function seccionVisible() { var s = document.getElementById('pvSeccion'); return !!s && s.offsetParent !== null; }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('#pvSeccion [data-pvv]');
    if (!b) return;
    var acc = b.getAttribute('data-pvv');
    if (acc === 'adjuntar') elegirArchivo();
    else if (acc === 'ver') abrirDialogo('ver', _lista, Number(b.getAttribute('data-i')) || 0);
    else if (acc === 'editar-pagos') abrirEditorPagos();
    else if (acc === 'cancelar-pagos') { _editPagos = null; _errPagos = ''; pintar(); }
    else if (acc === 'otro-pago') agregarMedioEd();
    else if (acc === 'quitar-pago') {
      var qi = Number(b.getAttribute('data-pvi'));
      if (_editPagos && _editPagos[qi]) {
        _editPagos.splice(qi, 1);
        if (_editPagos.length === 1 && (_venta.tipo || 'recibo') === 'recibo') _editPagos[0].valor = Math.round(Number(_venta.total) || 0);
        _errPagos = '';
        pintar();
      }
    }
    else if (acc === 'guardar-pagos') guardarEditorPagos();
  });
  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (!_editPagos || !t || !t.hasAttribute || !t.hasAttribute('data-pv-medio')) return;
    var f = t.closest && t.closest('#pvSeccion .pvv-ed-fila');
    var i = f ? Number(f.getAttribute('data-pvi')) : -1;
    if (_editPagos[i]) _editPagos[i].medio = t.value;
  });
  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (!_editPagos || !_venta || !t || !t.hasAttribute || !t.hasAttribute('data-pv-valor')) return;
    var f = t.closest && t.closest('#pvSeccion .pvv-ed-fila');
    var i = f ? Number(f.getAttribute('data-pvi')) : -1;
    if (!_editPagos[i]) return;
    var val = Math.round(Number(String(t.value).replace(/\D/g, ''))) || 0;
    var tot = Math.round(Number(_venta.total) || 0);
    var T = window.Tienda;
    if ((_venta.tipo || 'recibo') === 'recibo' && _editPagos.length > 1 && tot > 0 && T && T.repartirPagos) {
      var nv = T.repartirPagos(_editPagos.map(function (p) { return p.valor; }), tot, i, val);
      _editPagos.forEach(function (p, j) {
        p.valor = nv[j];
        if (j !== i) {
          var otro = document.querySelector('#pvSeccion .pvv-ed-fila[data-pvi="' + j + '"] [data-pv-valor]');
          if (otro) otro.value = nv[j] ? nv[j].toLocaleString('es-CO') : '';
        }
      });
    } else {
      _editPagos[i].valor = val;
    }
    var difEl = document.getElementById('pvEdDif');
    if (difEl) difEl.textContent = textoDifPagos();
  });
  document.addEventListener('paste', function (ev) {
    if (!seccionVisible() || (_dlg && _dlg.open) || !_venta || _venta.estado === 'anulada') return;
    var items = (ev.clipboardData && ev.clipboardData.items) || [];
    for (var k = 0; k < items.length; k++) {
      if (items[k].kind === 'file' && /^image\//.test(items[k].type)) { ev.preventDefault(); adjuntar(items[k].getAsFile()); return; }
    }
  });
  document.addEventListener('dragover', function (ev) {
    var h = ev.target.closest && ev.target.closest('.pvv-hueco');
    if (h) { ev.preventDefault(); h.classList.add('tv-comp-encima'); }
  });
  document.addEventListener('dragleave', function (ev) { var h = ev.target.closest && ev.target.closest('.pvv-hueco'); if (h && !h.contains(ev.relatedTarget)) h.classList.remove('tv-comp-encima'); });
  document.addEventListener('drop', function (ev) {
    var h = ev.target.closest && ev.target.closest('.pvv-hueco');
    var f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
    if (!h || !f) return;
    ev.preventDefault();
    if (/^image\//.test(f.type)) adjuntar(f); else toast('Eso no es una imagen', 'warn');
  });

  // ── Diálogo: ver uno o revisar la cola ────────────────────
  function dialogo() {
    if (_dlg) return _dlg;
    _dlg = document.createElement('dialog');
    _dlg.className = 'pvv-dlg';
    _dlg.setAttribute('aria-label', 'Comprobante de pago');
    document.body.appendChild(_dlg);
    _dlg.addEventListener('click', function (ev) {
      if (ev.target === _dlg) { _dlg.close(); return; }
      var b = ev.target.closest('[data-pd]');
      if (!b) return;
      var acc = b.getAttribute('data-pd');
      if (acc === 'cerrar') _dlg.close();
      else if (acc === 'copiar') copiar();
      else if (acc === 'aprobar') decidir('aprobado');
      else if (acc === 'rechazar') pedirNota();
      else if (acc === 'confirmar-rechazo') decidir('rechazado');
      else if (acc === 'ant') mover(-1);
      else if (acc === 'sig') mover(1);
    });
    _dlg.addEventListener('keydown', function (ev) {
      if (ev.target && /^(INPUT|TEXTAREA)$/.test(ev.target.tagName)) {
        if (ev.key === 'Enter' && ev.target.id === 'pdNota') { ev.preventDefault(); decidir('rechazado'); }
        return;
      }
      var x = _cola[_pos];
      var puede = x && C().esRevisor() && x.estado === 'pendiente';
      if ((ev.key === 'a' || ev.key === 'A') && puede) { ev.preventDefault(); decidir('aprobado'); }
      else if ((ev.key === 'r' || ev.key === 'R') && puede) { ev.preventDefault(); pedirNota(); }
      else if (ev.key === 'ArrowRight') mover(1);
      else if (ev.key === 'ArrowLeft') mover(-1);
    });
    _dlg.addEventListener('close', function () { if (_modo === 'revisar') document.dispatchEvent(new CustomEvent('sl:comprobantes')); });
    return _dlg;
  }

  function abrirDialogo(modo, lista, pos) {
    if (!C()) return;
    _modo = modo; _cola = lista.slice(); _pos = Math.max(0, Math.min(pos || 0, _cola.length - 1));
    _total = _cola.length; _hechos = 0;
    var d = dialogo();
    pintarDialogo();
    if (!d.open) d.showModal();
  }
  function mover(k) {
    var n = _pos + k;
    if (n < 0 || n >= _cola.length) return;
    _pos = n; pintarDialogo(k);
  }

  function pintarDialogo(dir) {
    var x = _cola[_pos];
    if (!x) { pintarFin(); return; }
    var revisor = C().esRevisor(), pendiente = x.estado === 'pendiente';
    var total = _cola.length;
    _dlg.innerHTML =
      '<div class="pd-caja' + (dir ? ' pd-entra-' + (dir > 0 ? 'der' : 'izq') : '') + '">' +
        '<div class="pd-img"><div class="pd-hueso"></div></div>' +
        '<aside class="pd-lado">' +
          '<header class="pd-cab"><small>' + (_modo === 'revisar' ? 'Por revisar · ' + (_hechos + 1) + ' de ' + _total : 'Comprobante' + (total > 1 ? ' ' + (_pos + 1) + ' de ' + total : '')) + '</small>' +
            '<span class="pd-cab-acc"><button type="button" class="pd-copiar" data-pd="copiar">Copiar imagen</button><button type="button" class="pd-x" data-pd="cerrar" aria-label="Cerrar">×</button></span></header>' +
          (_modo === 'revisar' && _total > 1 ? '<div class="pd-puntos" aria-hidden="true">' + Array.apply(null, Array(_total)).map(function (y, i) { return '<i class="' + (i < _hechos ? 'hecho' : i === _hechos ? 'aqui' : '') + '"></i>'; }).join('') + '</div>' : '') +
          '<div class="pd-valor"><small>' + e(x.medio || 'Pago') + '</small><b>' + plata(x.valor) + '</b>' + chipLectura(x) + '</div>' +
          '<dl class="pd-datos">' +
            (x.ventaNumero ? '<div><dt>Venta</dt><dd>' + e(x.ventaNumero) + '</dd></div>' : '') +
            (x.cliente && !x._piiLocked ? '<div><dt>Cliente</dt><dd>' + e(x.cliente) + '</dd></div>' : '') +
            (x.referencia ? '<div><dt>Referencia</dt><dd>' + e(x.referencia) + '</dd></div>' : '') +
            (x.bancoLeido ? '<div><dt>Entidad</dt><dd>' + e(x.bancoLeido) + '</dd></div>' : '') +
            (x.email ? '<div><dt>Lo subió</dt><dd>' + e(nombreDe(x.email)) + '</dd></div>' : '') +
            '<div><dt>Fecha</dt><dd>' + e(fecha.format(new Date(x.creadoMs || Date.now()))) + '</dd></div>' +
          '</dl>' +
          (pendiente ? '' : chipEstado(x)) +
          '<div class="pd-rechazo" id="pdRechazo" hidden><label for="pdNota">Por qué se rechaza</label><input id="pdNota" maxlength="300" placeholder="Ej: el valor no llegó a la cuenta"><button type="button" class="pd-btn pd-btn-rosa" data-pd="confirmar-rechazo">Rechazar pago</button></div>' +
          '<footer class="pd-pie">' +
            (revisor && pendiente
              ? '<button type="button" class="pd-btn pd-btn-suave" data-pd="rechazar">Rechazar<kbd>R</kbd></button><button type="button" class="pd-btn pd-btn-tinta" data-pd="aprobar">Aprobar<kbd>A</kbd></button>'
              : '') +
            (_modo === 'ver' && total > 1 ? '<span class="pd-nav"><button type="button" class="pd-btn pd-btn-suave" data-pd="ant" aria-label="Anterior"' + (_pos ? '' : ' disabled') + '>‹</button><button type="button" class="pd-btn pd-btn-suave" data-pd="sig" aria-label="Siguiente"' + (_pos < total - 1 ? '' : ' disabled') + '>›</button></span>' : '') +
          '</footer>' +
        '</aside>' +
      '</div>';
    var foco = _dlg.querySelector('[data-pd="aprobar"]') || _dlg.querySelector('[data-pd="cerrar"]');
    if (foco) foco.focus();
    var cont = _dlg.querySelector('.pd-img');
    var mostrar = function (src) {
      if (_cola[_pos] !== x || !cont) return;
      cont.innerHTML = '<img src="' + src + '" alt="Comprobante de pago">';
      cont._src = src;
    };
    if (x._local) mostrar(x._local);
    else C().imagen(x.id).then(mostrar, function (err) {
      if (_cola[_pos] === x && cont) cont.innerHTML = '<p class="pvv-vacio">' + e(err.message || 'No se pudo abrir la imagen') + '</p>';
    });
  }

  function pintarFin() {
    _dlg.innerHTML = '<div class="pd-caja pd-fin"><span class="pd-fin-marca">' + CHECK.replace('width="14" height="14"', 'width="28" height="28"') + '</span><b>Pagos al día</b><small>No queda nada por revisar.</small><button type="button" class="pd-btn pd-btn-tinta" data-pd="cerrar">Listo</button></div>';
    sentir('exito');
    var b = _dlg.querySelector('[data-pd="cerrar"]'); if (b) b.focus();
  }

  function copiar() {
    var cont = _dlg && _dlg.querySelector('.pd-img');
    if (!cont || !cont._src) { toast('La imagen todavía está cargando', 'warn'); return; }
    C().copiar(cont._src).then(function () { toast('Imagen copiada'); }, function (err) { toast(err.message || 'No se pudo copiar', 'warn'); });
  }

  function pedirNota() {
    var r = _dlg.querySelector('#pdRechazo');
    if (!r) return;
    r.hidden = false;
    var i = r.querySelector('input'); if (i) i.focus();
  }

  var _decidiendo = false;
  function decidir(estado) {
    var x = _cola[_pos];
    if (!x || _decidiendo) return;
    var nota = estado === 'rechazado' ? String((_dlg.querySelector('#pdNota') || {}).value || '').trim() : '';
    if (estado === 'rechazado' && !nota) { pedirNota(); toast('Escribe por qué se rechaza', 'warn'); return; }
    _decidiendo = true;
    C().revisar(x.id, estado, nota).then(function () {
      _decidiendo = false;
      x.estado = estado; x.nota = nota; x.revisadoMs = Date.now();
      sentir(estado === 'aprobado' ? 'encaje' : 'toque');
      if (_modo === 'revisar') {
        _hechos++;
        _cola.splice(_pos, 1);
        if (_pos >= _cola.length) _pos = Math.max(0, _cola.length - 1);
        pintarDialogo(1);
      } else {
        pintarDialogo();
        pintar();
      }
    }, function (err) {
      _decidiendo = false;
      toast(err.message || 'No se pudo guardar la revisión', 'warn');
    });
  }

  // ── Revisión desde el Panel ───────────────────────────────
  function revisar() {
    if (!C() || !C().pendientes) return;
    C().pendientes().then(function (l) {
      if (!l.length) { toast('No hay pagos por revisar'); return; }
      abrirDialogo('revisar', l, 0);
    }, function (err) { toast(err.message || 'No se pudieron traer los pagos', 'warn'); });
  }
  function contarPendientes() {
    if (!C() || !C().pendientes || !C().esRevisor()) return Promise.resolve(0);
    return C().pendientes().then(function (l) { return l.length; }, function () { return 0; });
  }

  window.PagosVenta = { html: html, cargar: cargar, subiendo: subiendo, revisar: revisar, contarPendientes: contarPendientes };
})();
