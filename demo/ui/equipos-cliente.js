// ============================================================
// EQUIPOS DEL CLIENTE — línea de vida de cada equipo
// ============================================================
// En Vender > Clientes, el botón "Equipos" abre una ventana con los equipos
// del cliente. Cada uno cuenta su historia: venta, mejoras (con la spec
// antes y después), mantenimientos y la fecha del próximo. Desde ahí se
// agrega o corrige un equipo, se marca el mantenimiento como hecho y se
// escribe al cliente por WhatsApp.
//
// Activo en todas las instancias salvo las que pongan equiposCliente: false; apagado,
// no se dibuja nada (ver activo()).
//
// Globales que expone (window.*):
//   EquiposCliente.activo()            — true si esta instancia usa equipos
//   EquiposCliente.abrir(cliente)      — abre la ventana de equipos de un cliente
//   EquiposCliente.contar(clave)       — cuántos equipos tiene (para el botón)
//   EquiposCliente.pendientes()        — equipos con mantenimiento vencido o cerca, con su cliente
//
// Avisa con 'sl:equipos' (document) cuando cambian los equipos, para que Seguimiento
// repinte su lista y su contador.
//   (en la ficha, los computadores de compras anteriores se ofrecen para guardar con un clic)
//   EquiposCliente.propuestaHtml(venta) — franja del pie del recibo que propone guardar los
//                                        equipos recién vendidos en la ficha del cliente
//
// Depende de: domain/equipos.js (Equipos), domain/tienda.js (Tienda),
//             ui/tienda-app.js (TiendaApp), domain/domain.js (esc)
// Requiere DOM: nada previo; crea su propia ventana (#eqModal)
// ============================================================
(function () {
  var _db = null;
  var _cliente = null;      // cliente abierto: { nombre, telefono, tipoDoc, documento }
  var _clave = '';
  var _editando = null;     // equipo en edición, o { nuevo: true }
  var _tipoForm = 'portatil';

  function activo() { return !!(window.INSTANCIA && window.INSTANCIA.equiposCliente) && !!window.Equipos; }
  function E() { return window.Equipos; }
  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(m, t) { if (typeof showToast === 'function') showToast(m, t || 'success'); }
  // Ventana propia: así abre igual desde Vender que desde Seguimiento (#venModal solo se
  // ve con Vender abierto). Se cierra con la X, tocando fuera o con Escape.
  var _foco = null;
  function modal() {
    var m = document.getElementById('eqModal');
    if (m) return m;
    m = document.createElement('div');
    m.id = 'eqModal';
    m.className = 'tv-modal eq-host';
    m.hidden = true;
    document.body.appendChild(m);
    m.addEventListener('click', function (e) { if (e.target === m) cerrar(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !m.hidden) cerrar(); });
    return m;
  }
  function cerrar() {
    var m = document.getElementById('eqModal');
    if (m) { m.hidden = true; m.innerHTML = ''; }
    _servicioDe = null;
    var f = _foco; _foco = null;
    if (f && f.focus && document.contains(f)) { try { f.focus(); } catch (_) {} }
  }

  var ICONO = {
    escritorio: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9 20h6M12 16v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    portatil: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="5" y="5" width="14" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3 19h18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    'todo-en-uno': '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 21h8M12 17v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
  };
  var MAS = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

  function fecha(ms) {
    if (!ms) return '';
    try { return new Date(ms).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (_) { return ''; }
  }
  function aInputFecha(ms) {
    if (!ms) return '';
    var d = new Date(ms);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function deInputFecha(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime() : null;
  }
  function nombreEquipo(q) { return [q.marca, q.modelo].filter(Boolean).join(' ') || E().TIPOS[q.tipo] || 'Equipo'; }
  function resumenSpecs(q) {
    return E().CAMPOS_SPEC.map(function (k) { return q.specs && q.specs[k]; }).filter(Boolean).join(' · ');
  }

  function pastilla(q) {
    var s = E().estadoMant(q, Date.now());
    if (s.estado === 'vencido') return '<span class="eq-pil eq-pil-vencido">Mant. vencido hace ' + Math.max(1, Math.abs(s.dias)) + (Math.abs(s.dias) === 1 ? ' día' : ' días') + '</span>';
    if (s.estado === 'proximo') return '<span class="eq-pil eq-pil-pronto">Mant. ' + (s.dias <= 0 ? 'hoy' : 'en ' + s.dias + (s.dias === 1 ? ' día' : ' días')) + '</span>';
    if (s.estado === 'ok') return '<span class="eq-pil eq-pil-ok">Mant. ' + esc(fecha(q.proximoMant)) + '</span>';
    return '<span class="eq-pil">Sin mantenimiento programado</span>';
  }

  // ── Línea de vida ──────────────────────────────────
  function cambioHtml(c) {
    var nom = E().NOMBRE_CAMPO[c.campo] || c.campo;
    return '<span class="eq-cambio"><em>' + esc(nom) + '</em>' +
      (c.antes ? '<s>' + esc(c.antes) + '</s>' : '') +
      '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      '<b>' + esc(c.despues || 'quitado') + '</b></span>';
  }
  function lineaDeVida(q, eventos) {
    var inicio = q.origen === 'venta' ? 'Venta del equipo' : (q.origen === 'importado' ? 'Registrado desde una venta anterior' : 'Ingreso del equipo');
    var detalleInicio = [fecha(q.fechaCompra || q.creado), q.ventaNumero].filter(Boolean).join(' · ');
    var filas = '<li class="eq-hito eq-hito-ini"><span class="eq-punto" aria-hidden="true"></span><b>' + esc(inicio) + '</b><small>' + esc(detalleInicio) + '</small></li>';
    (eventos || []).forEach(function (ev) {
      if (ev.tipo === 'venta') return;
      var cls = ev.tipo === 'mantenimiento' ? 'eq-hito-mant' : 'eq-hito-cambio';
      filas += '<li class="eq-hito ' + cls + '"><span class="eq-punto" aria-hidden="true"></span><b>' + esc(E().fraseEvento(ev)) + '</b><small>' + esc(fecha(ev.fecha)) + (ev.usuario ? ' · ' + esc(ev.usuario) : '') + '</small>' +
        ((ev.cambios || []).length ? '<div class="eq-cambios">' + ev.cambios.map(cambioHtml).join('') + '</div>' : '') +
        (ev.nota ? '<p class="eq-nota">' + esc(ev.nota) + '</p>' : '') + '</li>';
    });
    var s = E().estadoMant(q, Date.now());
    var puedeWa = !!(_cliente && _cliente.telefono) && (s.estado === 'vencido' || s.estado === 'proximo');
    filas += '<li class="eq-hito eq-hito-sig"><span class="eq-punto" aria-hidden="true"></span><b>Próximo mantenimiento</b><small>' + (q.proximoMant ? esc(fecha(q.proximoMant)) : 'Sin fecha') + '</small>' +
      '<div class="eq-acc">' +
      (puedeWa ? '<button type="button" class="tv-btn tv-btn-tinta tv-btn-chico" data-eq="wa" data-id="' + esc(q.id) + '">Escribir por WhatsApp</button>' : '') +
      '<button type="button" class="tv-btn tv-btn-suave tv-btn-chico" data-eq="hecho" data-id="' + esc(q.id) + '">Marcar hecho</button>' +
      '</div></li>';
    return '<ol class="eq-linea">' + filas + '</ol>';
  }

  function tarjetaEquipo(q, eventos, abierto) {
    return '<details class="eq-card"' + (abierto ? ' open' : '') + '>' +
      '<summary><span class="eq-ico eq-ico-' + esc(q.tipo) + '">' + (ICONO[q.tipo] || ICONO.portatil) + '</span>' +
      '<span class="eq-tit"><b>' + esc(nombreEquipo(q)) + '</b><small>' + esc(resumenSpecs(q) || E().TIPOS[q.tipo]) + '</small></span>' + pastilla(q) + '</summary>' +
      '<div class="eq-cuerpo">' + lineaDeVida(q, eventos) +
      (q.serial ? '<p class="eq-meta">Serial: ' + esc(q.serial) + '</p>' : '') +
      (q.notas ? '<p class="eq-meta">' + esc(q.notas) + '</p>' : '') +
      '<div class="eq-acc eq-acc-pie"><button type="button" class="tv-btn tv-btn-suave tv-btn-chico" data-eq="editar" data-id="' + esc(q.id) + '">Editar o registrar cambio</button></div>' +
      '</div></details>';
  }

  function pintarLista() {
    var m = modal();
    if (!m || !_db) return;
    var lista = _db.equiposDeCliente(_clave).sort(function (a, b) { return (a.proximoMant || 9e15) - (b.proximoMant || 9e15); });
    Promise.all(lista.map(function (q) { return _db.eventosDeEquipo(q.id); })).then(function (evs) {
      var cuerpo = lista.length
        ? lista.map(function (q, i) { return tarjetaEquipo(q, evs[i], lista.length === 1 || i === 0); }).join('')
        : '<div class="eq-vacio"><b>Registra el primer equipo de ' + esc(_cliente.nombre.split(' ')[0]) + '</b><p>Con sus specs y la fecha del próximo mantenimiento, la próxima vez no hay que preguntar nada.</p></div>';
      m.innerHTML = '<div class="tv-modal-caja tv-modal-chica eq-modal" role="dialog" aria-modal="true" aria-label="Equipos de ' + esc(_cliente.nombre) + '">' +
        '<header class="tv-modal-cab"><b>Equipos de ' + esc(_cliente.nombre) + '</b><button type="button" class="tv-x" data-eq="cerrar" aria-label="Cerrar">×</button></header>' +
        '<div class="eq-lista">' + cuerpo + '</div>' +
        '<footer class="eq-pie"><button type="button" class="tv-btn tv-btn-tinta" data-eq="nuevo">' + MAS + ' Agregar equipo</button></footer></div>';
      m.hidden = false;
      var x = m.querySelector('.tv-x'); if (x) x.focus();
      ofrecerAnteriores();
    });
  }

  // ── Compras anteriores ─────────────────────────────
  // Los computadores de remisiones viejas (con o sin desglose de specs) se ofrecen
  // en la ficha. Se guardan con origen 'importado' y SIN fecha de mantenimiento: una
  // venta de hace años no debe llenar Seguimiento de vencidos; la fecha se pone al
  // revisar el equipo.
  var _imp = {};
  function ofrecerAnteriores() {
    _imp = {};
    var clave = _clave;
    _db.ventasDeCliente(_cliente.tipoDoc, _cliente.documento).then(function (vs) {
      if (clave !== _clave) return;
      var r = E().proponerDesdeVentas((vs || []).filter(function (v) { return v.estado === 'confirmada'; }), _db.equipos());
      var lista = r.porCliente[clave] || [];
      var caja = document.querySelector('#eqModal .eq-lista');
      if (!lista.length || !caja) return;
      lista.forEach(function (p) { p.origen = 'importado'; p.proximoMant = null; _imp[p.id] = p; });
      caja.insertAdjacentHTML('beforeend', '<section class="eq-ant" aria-label="Compras anteriores"><div class="eq-ant-cab"><b>En sus compras anteriores</b>' +
        (lista.length > 1 ? '<button type="button" class="tv-btn tv-btn-suave tv-btn-chico" data-eq="guardar-todos">Guardar todos</button>' : '') + '</div>' +
        lista.map(function (p) {
          return '<div class="eq-prop-fila"><span class="eq-ico eq-ico-' + esc(p.tipo) + '">' + (ICONO[p.tipo] || ICONO.portatil) + '</span>' +
            '<span class="eq-tit"><b>' + esc(nombreEquipo(p)) + '</b><small>' + esc([fecha(p.fechaCompra), p.ventaNumero, resumenSpecs(p)].filter(Boolean).join(' · ')) + '</small></span>' +
            '<button type="button" class="tv-btn tv-btn-tinta tv-btn-chico" data-eq="guardar-imp" data-id="' + esc(p.id) + '">Guardar</button></div>';
        }).join('') + '</section>');
    }, function () {});
  }
  function guardarImportados(ids) {
    var usuario = window.TiendaApp ? window.TiendaApp.usuario() : '';
    var cadena = Promise.resolve(), n = 0;
    ids.forEach(function (id) {
      var p = _imp[id];
      if (!p) return;
      var r = E().validarEquipo(Object.assign({}, p, { usuario: usuario }));
      if (!r.ok) return;
      cadena = cadena.then(function () { return _db.guardarEquipo(r.equipo); }).then(function () { n++; });
    });
    cadena.then(function () { toast(n === 1 ? 'Equipo guardado' : n + ' equipos guardados'); pintarLista(); }, function (e) { toast((e && e.message) || 'No se pudo guardar.', 'error'); });
  }

  // ── Formulario ─────────────────────────────────────
  function campo(id, et, valor, extra) {
    return '<div class="tv-f"><label for="eq_' + id + '">' + et + '</label><input id="eq_' + id + '" data-eqf="' + id + '" autocomplete="off" value="' + esc(valor || '') + '"' + (extra || '') + '><small class="tv-err" data-eqerr="' + id + '"></small></div>';
  }
  function pintarForm() {
    var m = modal();
    var nuevo = !!_editando.nuevo;
    var q = nuevo ? { tipo: _tipoForm, specs: {} } : _editando;
    _tipoForm = q.tipo || _tipoForm;
    var seg = Object.keys(E().TIPOS).map(function (k) {
      return '<button type="button" data-eq="tipo" data-v="' + esc(k) + '" aria-pressed="' + (k === _tipoForm) + '">' + esc(E().TIPOS[k]) + '</button>';
    }).join('');
    m.innerHTML = '<div class="tv-modal-caja tv-modal-chica eq-modal" role="dialog" aria-modal="true" aria-labelledby="eqTit">' +
      '<header class="tv-modal-cab"><b id="eqTit">' + (nuevo ? 'Agregar equipo' : 'Editar equipo') + '</b><button type="button" class="tv-x" data-eq="cerrar" aria-label="Cerrar">×</button></header>' +
      '<form class="eq-form" id="eqForm" novalidate>' +
      '<div class="tv-seg tv-seg-ancho eq-tipo" role="group" aria-label="Tipo de equipo">' + seg + '</div><small class="tv-err" data-eqerr="tipo"></small>' +
      '<div class="eq-dos">' + campo('marca', 'Marca', q.marca) + campo('modelo', 'Modelo', q.modelo) + '</div>' +
      '<div class="eq-dos">' + campo('cpu', 'Procesador', q.specs && q.specs.cpu) + campo('ram', 'Memoria', q.specs && q.specs.ram) + '</div>' +
      '<div class="eq-dos">' + campo('disco', 'Disco', q.specs && q.specs.disco) + campo('gpu', 'Gráfica', q.specs && q.specs.gpu) + '</div>' +
      campo('serial', 'Serial (opcional)', q.serial) +
      '<div class="eq-dos">' +
        '<div class="tv-f"><label for="eq_fechaCompra">Fecha de compra o ingreso</label><input id="eq_fechaCompra" data-eqf="fechaCompra" type="date" value="' + esc(aInputFecha(q.fechaCompra)) + '"></div>' +
        '<div class="tv-f"><label for="eq_proximoMant">Próximo mantenimiento</label><input id="eq_proximoMant" data-eqf="proximoMant" type="date" value="' + esc(aInputFecha(q.proximoMant === undefined && nuevo ? E().sumarMeses(Date.now(), E().MESES_MANT) : q.proximoMant)) + '"><small class="tv-err" data-eqerr="proximoMant"></small></div>' +
      '</div>' +
      campo('notas', 'Notas', q.notas) +
      (nuevo ? '' :
        '<div class="eq-cambio-box"><p class="tv-mini">Si cambiaste piezas, queda anotado en la línea de vida con lo que había antes.</p>' +
        '<div class="eq-dos"><div class="tv-f"><label for="eq_motivo">Qué fue</label><select id="eq_motivo" data-eqf="motivo"><option value="mejora">Mejora de piezas</option><option value="servicio">Servicio técnico</option></select></div>' +
        campo('nota', 'Qué se hizo (opcional)', '') + '</div></div>') +
      '<p class="tv-err" id="eqErr" role="alert"></p>' +
      '<div class="tv-acciones"><button type="submit" class="tv-btn tv-btn-tinta">' + (nuevo ? 'Guardar equipo' : 'Guardar cambios') + '</button><button type="button" class="tv-btn tv-btn-suave" data-eq="volver">Volver</button></div>' +
      '</form></div>';
    m.hidden = false;
    var f = m.querySelector('[data-eqf="marca"]'); if (f) f.focus();
  }
  function leerForm() {
    var m = modal(), v = {};
    m.querySelectorAll('[data-eqf]').forEach(function (el) { v[el.dataset.eqf] = el.value; });
    return v;
  }
  function errores(errs) {
    var m = modal();
    m.querySelectorAll('[data-eqerr]').forEach(function (el) { el.textContent = errs[el.dataset.eqerr] || ''; });
  }

  function guardarForm() {
    var v = leerForm(), usuario = window.TiendaApp ? window.TiendaApp.usuario() : '';
    var specs = { cpu: v.cpu, ram: v.ram, disco: v.disco, gpu: v.gpu };
    var nuevo = !!_editando.nuevo;
    if (nuevo) {
      var r = E().validarEquipo({ clienteClave: _clave, tipo: _tipoForm, marca: v.marca, modelo: v.modelo, specs: specs, serial: v.serial, notas: v.notas, fechaCompra: deInputFecha(v.fechaCompra), proximoMant: deInputFecha(v.proximoMant), origen: 'ingreso', usuario: usuario });
      errores(r.errores);
      if (!r.ok) return;
      var evNuevo = null;
      if (_servicioDe) {
        var lin = E().lineasServicio(_servicioDe);
        evNuevo = E().aplicarCambios(r.equipo, {}, { tipo: 'servicio', ventaId: _servicioDe.id, nota: lin.map(function (l) { return l.nombre; }).join(', '), usuario: usuario }).evento;
      }
      _db.guardarEquipo(r.equipo, evNuevo).then(function () { _servicioDe = null; toast(evNuevo ? 'Equipo guardado con su servicio' : 'Equipo guardado'); pintarLista(); }, function (e) { document.getElementById('eqErr').textContent = (e && e.message) || 'No se pudo guardar el equipo.'; });
      return;
    }
    var q = _editando;
    var cambios = { tipo: _tipoForm, marca: v.marca, modelo: v.modelo, serial: v.serial, notas: v.notas, specs: specs };
    var r2 = E().validarEquipo(Object.assign({}, q, cambios, { fechaCompra: deInputFecha(v.fechaCompra), proximoMant: deInputFecha(v.proximoMant) }));
    errores(r2.errores);
    if (!r2.ok) return;
    var res = E().aplicarCambios(q, cambios, { tipo: v.motivo === 'servicio' ? 'servicio' : 'mejora', usuario: usuario, nota: v.nota, proximoMant: deInputFecha(v.proximoMant) });
    var equipo = Object.assign({}, res.equipo, { fechaCompra: deInputFecha(v.fechaCompra) });
    _db.guardarEquipo(equipo, res.huboCambios ? res.evento : null).then(function () { toast('Cambios guardados'); pintarLista(); }, function (e) { document.getElementById('eqErr').textContent = (e && e.message) || 'No se pudieron guardar los cambios.'; });
  }

  function marcarHecho(id) {
    var q = _db.equipos().filter(function (x) { return x.id === id; })[0];
    if (!q) return;
    var r = E().marcarMantenimiento(q, { usuario: window.TiendaApp ? window.TiendaApp.usuario() : '' });
    _db.guardarEquipo(r.equipo, r.evento).then(function () { toast('Mantenimiento registrado. El siguiente quedó a ' + E().MESES_MANT + ' meses.'); pintarLista(); }, function (e) { toast((e && e.message) || 'No se pudo registrar.', 'error'); });
  }
  function escribirWhatsApp(id) {
    var q = _db.equipos().filter(function (x) { return x.id === id; })[0];
    if (!q || !_cliente || !_cliente.telefono) return;
    var tel = String(_cliente.telefono).replace(/\D/g, '');
    var destino = tel.length === 10 ? '57' + tel : tel;
    var empresa = (window.INSTANCIA && window.INSTANCIA.nombre) || '';
    var primero = String(_cliente.nombre || '').split(' ')[0];
    var texto = 'Hola ' + primero + ', te escribimos de ' + empresa + '. Ya toca el mantenimiento de tu ' + nombreEquipo(q) + '. ¿Te agendamos una cita?';
    window.open('https://wa.me/' + destino + '?text=' + encodeURIComponent(texto), '_blank', 'noopener');
  }

  // ── Propuesta al cerrar una venta ──────────────────
  // El recibo recién guardado trae, en su pie, una franja por cada computador
  // vendido: "Guardar en su ficha". El id del equipo sale de la venta y la
  // línea, así que guardar dos veces no lo duplica.
  var _prop = {};   // id de equipo propuesto → { equipo propuesto, venta }
  function ventaEquiposHtml(venta) {
    if (!activo() || !_db || !venta || venta.estado !== 'confirmada' || !venta.clienteClave) return '';
    var lista = E().propuestasDeVenta(venta, _db.equipos());
    if (!lista.length) return '';
    return '<div class="eq-prop" id="eqProp" role="group" aria-label="Equipos de esta venta"><p class="eq-prop-tit">Guardar en la ficha de ' + esc(String((venta.cliente && venta.cliente.nombre) || '').split(' ')[0] || 'el cliente') + '</p>' +
      lista.slice(0, 5).map(function (p) {
        _prop[p.id] = { equipo: p, venta: venta };
        return '<div class="eq-prop-fila" data-eq-fila="' + esc(p.id) + '"><span class="eq-ico eq-ico-' + esc(p.tipo) + '">' + (ICONO[p.tipo] || ICONO.portatil) + '</span>' +
          '<span class="eq-tit"><b>' + esc(nombreEquipo(p)) + '</b><small>' + esc(resumenSpecs(p) || E().TIPOS[p.tipo]) + '</small></span>' +
          '<button type="button" class="tv-btn tv-btn-tinta tv-btn-chico" data-eq="guardar-prop" data-id="' + esc(p.id) + '">Guardar</button></div>';
      }).join('') +
      '<p class="eq-prop-pie">Con sus specs y el mantenimiento a ' + E().MESES_MANT + ' meses. Después se puede corregir en Clientes, Equipos.</p></div>';
  }
  function guardarPropuesta(id, fila) {
    var it = _prop[id];
    if (!it || !_db) return;
    var r = E().validarEquipo(Object.assign({}, it.equipo, { usuario: window.TiendaApp ? window.TiendaApp.usuario() : '' }));
    if (!r.ok) { toast('Faltan datos del equipo: ' + Object.keys(r.errores).map(function (k) { return r.errores[k]; }).join(' '), 'warn'); return; }
    var venta = it.venta;
    _db.guardarEquipo(r.equipo).then(function () {
      delete _prop[id];
      fila.classList.add('eq-prop-hecho');
      fila.innerHTML = '<span class="eq-ico eq-ico-ok"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
        '<span class="eq-tit"><b>Guardado en la ficha</b><small>' + esc(nombreEquipo(r.equipo)) + '</small></span>' +
        '<button type="button" class="tv-btn tv-btn-suave tv-btn-chico" data-eq="ver-ficha" data-id="' + esc(venta.id) + '">Ver equipos</button>';
      _ventaVista = venta;
    }, function (e) { toast((e && e.message) || 'No se pudo guardar el equipo.', 'error'); });
  }
  var _ventaVista = null;

  // Servicio técnico: la venta lleva una línea de trabajo (mantenimiento, reparación...).
  // La franja deja elegir el equipo atendido (o agregar uno), anotar si cambiaron
  // piezas y registrar el servicio en su línea de vida. Un mantenimiento reprograma el
  // siguiente.
  var _serv = {};       // id de venta → venta
  var _servSel = '';    // equipo elegido
  var _servicioDe = null; // venta de servicio mientras se agrega un equipo nuevo
  function servicioHtml(venta) {
    if (!activo() || !_db || !venta || venta.estado !== 'confirmada' || !venta.clienteClave) return '';
    var lineas = E().lineasServicio(venta);
    if (!lineas.length) return '';
    _serv[venta.id] = venta;
    var equipos = _db.equiposDeCliente(venta.clienteClave);
    _servSel = equipos.length === 1 ? equipos[0].id : '';
    var chips = equipos.map(function (q) {
      return '<button type="button" class="eq-chip" data-eq="serv-elegir" data-id="' + esc(q.id) + '" aria-pressed="' + (q.id === _servSel) + '">' + esc(nombreEquipo(q)) + '</button>';
    }).join('');
    var campos = E().CAMPOS_SPEC.map(function (k) {
      var val = (equipos.length === 1 && equipos[0].specs && equipos[0].specs[k]) || '';
      return '<div class="tv-f"><label for="eqs_' + k + '">' + esc(E().ETIQUETA_SPEC[k]) + '</label><input id="eqs_' + k + '" data-eqs="' + k + '" autocomplete="off" value="' + esc(val) + '"></div>';
    }).join('');
    return '<div class="eq-prop eq-serv" id="eqServ" data-venta="' + esc(venta.id) + '" role="group" aria-label="Equipo atendido">' +
      '<p class="eq-prop-tit">Equipo atendido en este servicio</p>' +
      '<div class="eq-chips">' + chips + '<button type="button" class="eq-chip eq-chip-mas" data-eq="serv-nuevo">' + MAS + ' ' + (equipos.length ? 'Otro equipo' : 'Agregar equipo') + '</button></div>' +
      (equipos.length ? '<details class="eq-piezas"><summary>Cambiaron piezas</summary><div class="eq-dos eq-piezas-campos">' + campos + '</div><p class="eq-prop-pie">Lo que cambies queda en la línea de vida con lo que había antes.</p></details>' +
        '<div class="eq-serv-pie"><button type="button" class="tv-btn tv-btn-tinta tv-btn-chico" data-eq="serv-guardar">Registrar servicio</button><span class="eq-prop-pie" id="eqServMsg" role="status"></span></div>' : '') +
      '</div>';
  }
  function servElegir(id) {
    _servSel = id;
    var q = _db.equipos().filter(function (x) { return x.id === id; })[0];
    var caja = document.getElementById('eqServ');
    if (!q || !caja) return;
    caja.querySelectorAll('[data-eq="serv-elegir"]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.id === id)); });
    caja.querySelectorAll('[data-eqs]').forEach(function (el) { el.value = (q.specs && q.specs[el.dataset.eqs]) || ''; });
  }
  function servGuardar() {
    var caja = document.getElementById('eqServ');
    var msg = document.getElementById('eqServMsg');
    var venta = caja && _serv[caja.dataset.venta];
    var q = _db.equipos().filter(function (x) { return x.id === _servSel; })[0];
    if (!venta || !q) { if (msg) msg.textContent = 'Elige primero el equipo.'; return; }
    var specs = {};
    caja.querySelectorAll('[data-eqs]').forEach(function (el) { specs[el.dataset.eqs] = el.value; });
    var lineas = E().lineasServicio(venta);
    var nota = lineas.map(function (l) { return l.nombre; }).join(', ');
    var esMant = lineas.some(function (l) { return /mantenimiento|limpieza|preventiv/.test(String(l.nombre || '').toLowerCase()); });
    var ahora = Date.now();
    var ctx = { tipo: 'servicio', ventaId: venta.id, nota: nota, usuario: window.TiendaApp ? window.TiendaApp.usuario() : '', ahora: ahora };
    if (esMant) ctx.proximoMant = E().sumarMeses(ahora, E().MESES_MANT);
    var r = E().aplicarCambios(q, { specs: specs }, ctx);
    _db.guardarEquipo(r.equipo, r.evento).then(function () {
      var btn = caja.querySelector('[data-eq="serv-guardar"]'); if (btn) btn.disabled = true;
      if (msg) msg.textContent = 'Servicio registrado en ' + nombreEquipo(q) + (r.huboCambios ? ' con el cambio de piezas' : '') + (esMant ? '. Próximo mantenimiento a ' + E().MESES_MANT + ' meses.' : '.');
      _ventaVista = venta;
    }, function (e) { if (msg) msg.textContent = (e && e.message) || 'No se pudo registrar.'; });
  }
  function servNuevo() {
    var caja = document.getElementById('eqServ');
    var venta = caja && _serv[caja.dataset.venta];
    if (!venta || !venta.cliente) return;
    _servicioDe = venta;
    _cliente = venta.cliente;
    _clave = venta.clienteClave;
    _editando = { nuevo: true };
    _tipoForm = 'portatil';
    pintarForm();
  }
  function propuestaHtml(venta) { return ventaEquiposHtml(venta) + servicioHtml(venta); }

  // ── Eventos de la ventana (los botones de Vender usan data-acc; estos, data-eq) ──
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-eq]');
    var m = modal();
    if (!b || !_db) return;
    var acc = b.dataset.eq;
    if (acc === 'cerrar') cerrar();
    else if (acc === 'nuevo') { _editando = { nuevo: true }; _tipoForm = 'portatil'; pintarForm(); }
    else if (acc === 'volver') { _servicioDe = null; pintarLista(); }
    else if (acc === 'tipo') { _tipoForm = b.dataset.v; m.querySelectorAll('[data-eq="tipo"]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); }); }
    else if (acc === 'editar') { _editando = _db.equipos().filter(function (x) { return x.id === b.dataset.id; })[0] || null; if (_editando) pintarForm(); }
    else if (acc === 'hecho') marcarHecho(b.dataset.id);
    else if (acc === 'wa') escribirWhatsApp(b.dataset.id);
    else if (acc === 'guardar-imp') guardarImportados([b.dataset.id]);
    else if (acc === 'guardar-todos') guardarImportados(Object.keys(_imp));
    else if (acc === 'serv-elegir') servElegir(b.dataset.id);
    else if (acc === 'serv-guardar') servGuardar();
    else if (acc === 'serv-nuevo') servNuevo();
    else if (acc === 'guardar-prop') guardarPropuesta(b.dataset.id, b.closest('[data-eq-fila]'));
    else if (acc === 'ver-ficha') { var vta = _ventaVista; if (vta && vta.cliente) abrir(vta.cliente); }
  });
  document.addEventListener('submit', function (e) {
    if (e.target && e.target.id === 'eqForm') { e.preventDefault(); guardarForm(); }
  });

  // ── API ────────────────────────────────────────────
  function abrir(cliente) {
    if (!activo() || !cliente || !window.TiendaApp) return;
    _foco = document.activeElement;
    window.TiendaApp.listo.then(function (base) {
      _db = base;
      _cliente = cliente;
      _clave = window.Tienda.claveCliente(cliente.tipoDoc, cliente.documento);
      _servicioDe = null;
      pintarLista();
    });
  }
  function contar(clave) {
    if (!activo() || !_db) return 0;
    return _db.equiposDeCliente(clave).length;
  }
  // Equipos que ya necesitan mantenimiento (vencido o dentro de los próximos días), cada
  // uno con la ficha de su cliente. Sin ficha localizable no se puede escribir: se omite.
  function pendientes() {
    if (!activo() || !_db) return [];
    var porClave = {};
    _db.clientes().concat(_db.clientesSoloVenta ? _db.clientesSoloVenta() : []).forEach(function (c) {
      porClave[window.Tienda.claveCliente(c.tipoDoc, c.documento)] = c;
    });
    return E().pendientes(_db.equipos(), Date.now()).map(function (x) {
      return { equipo: x.equipo, estado: x.estado, dias: x.dias, cliente: porClave[x.equipo.clienteClave] || null };
    }).filter(function (x) { return x.cliente; });
  }
  function avisar() { document.dispatchEvent(new CustomEvent('sl:equipos')); }
  if (window.TiendaApp && window.TiendaApp.listo) {
    window.TiendaApp.listo.then(function (b) {
      _db = b;
      b.alCambiar(function (t) { if (activo() && (t === 'equipos' || t === 'importacion')) avisar(); });
      if (activo()) avisar();
    });
  }

  window.EquiposCliente = { activo: activo, abrir: abrir, contar: contar, pendientes: pendientes, propuestaHtml: propuestaHtml, nombreEquipo: function (q) { return nombreEquipo(q); }, pastilla: function (q) { return pastilla(q); } };
})();
