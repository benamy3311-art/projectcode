// ============================================================
// ASISTENTE DE ARRANQUE — la primera vez que el jefe entra a su empresa
// ============================================================
// Una pantalla completa, un paso a la vez, como al empezar un juego: primero
// se le cuenta al asistente cómo trabaja la tienda (IVA y medios de pago, que
// van a "Mi empresa") y después se le dan las carpetas de "Primeros pasos"
// (lista de precios, bodega, vecinos, marca, WhatsApp).
//
// Sale solo una vez por empresa: cuando config/empresa todavía no existe en
// Firestore y quien entra es jefe o admin. Al terminar (o al "Saltar por
// ahora") se guarda la configuración, y con eso queda marcado para todos los
// equipos, no solo para este navegador. Si no se pudo guardar (por ejemplo,
// reglas de Firestore sin publicar), se recuerda en este navegador para no
// insistir.
//
// Cada carpeta lleva a donde se entrega (PrimerosPasos.ir). Mientras tanto el
// asistente se esconde y queda una píldora "Volver al asistente".
//
// Globales que expone (window.*):
//   Arranque.abrir()      — abre el asistente (también sirve para repetirlo)
//   Arranque.pendiente()  — ¿le toca salir a este jefe y todavía no sale?
//
// Depende de: domain/empresa.js (Empresa), infrastructure/empresa-config.js
//             (EmpresaConfig), ui/primeros-pasos.js (PrimerosPasos),
//             domain.js (esc), firebase-auth.js (_slUserRol, evento sl:rol)
// Requiere DOM: ninguno propio (crea #arranque y #arPill)
// Estilos: styles/arranque.css (usa el asistente de styles/primeros-pasos.css)
// ============================================================
(function () {
  'use strict';

  var LS_OMITIDO = 'pc_arranque_omitido';
  var PASOS_BASE = ['hola', 'identidad', 'iva', 'medios', 'lista', 'bodega', 'vecinos', 'marca', 'whatsapp', 'fin'];
  var PASOS = PASOS_BASE.slice();
  // Colores para el logo con iniciales (el que se genera con un clic)
  var COLORES = ['#6D5BD0', '#2F9E8F', '#E07A5F', '#3D5A80', '#C2410C', '#141519'];
  var MAX_LOGO = 700000; // Firestore guarda el logo dentro del documento (límite 1 MB)
  var CARPETAS = ['lista', 'bodega', 'vecinos', 'marca', 'whatsapp'];

  var _el = null;
  var _pill = null;
  var _abierto = false;
  var _oculto = false;
  var _paso = 0;
  var _borrador = null;
  var _extras = [];
  var _guardado = false;
  var _guardando = false;
  var _error = '';
  var _animar = true;
  var _marca = { nombre: '', logo: '', auto: false, color: COLORES[0], listo: false };

  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function rol() { return window._slUserRol || ''; }
  function esJefe() { return rol() === 'jefe' || rol() === 'admin'; }
  function leer(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function guardarLS(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function carpeta(id) {
    var cs = window.PrimerosPasos && window.PrimerosPasos.carpetas ? window.PrimerosPasos.carpetas() : [];
    return cs.filter(function (c) { return c.id === id; })[0] || null;
  }

  // ── Qué le toca a quién ────────────────────────────────────
  // Pendiente: jefe o admin, sin haber omitido en este equipo, y la empresa
  // todavía sin configuración guardada (o sin saberse aún).
  function pendiente() {
    if (!esJefe() || leer(LS_OMITIDO)) return false;
    var c = window.EmpresaConfig;
    if (!c) return false;
    return !c.cargada() || !c.existe();
  }
  function revisar() {
    if (_abierto || !esJefe() || leer(LS_OMITIDO)) return;
    var c = window.EmpresaConfig;
    if (!c || !c.cargada() || c.existe()) return;
    abrir();
  }

  // ── Texto de cada paso ─────────────────────────────────────
  function frase(id) {
    if (id === 'hola') return 'Hola. Soy tu asistente. Cuéntame cómo trabaja tu tienda y la dejo lista.';
    if (id === 'identidad') return 'Ponle cara a tu tienda: así saldrá en cada cotización y cada recibo.';
    if (id === 'iva') return 'Con esto sé cuánto sumar a cada cotización.';
    if (id === 'medios') return 'Así sé cómo te pagan y lo pongo en cada venta.';
    if (id === 'fin') {
      var faltan = CARPETAS.filter(function (i) { var c = carpeta(i); return c && (c.estado === 'falta' || c.estado === 'vieja'); }).length;
      return faltan ? 'Ya puedo trabajar. Me faltan ' + faltan + (faltan === 1 ? ' carpeta' : ' carpetas') + ', las puedes darme cuando quieras.' : 'Tengo todo lo que necesito. Listo para vender.';
    }
    var c2 = carpeta(id);
    return c2 ? c2.ensena : '';
  }

  function personaje() {
    return '<svg class="pp-asis" viewBox="0 0 96 96" aria-hidden="true">' +
      '<path class="pp-asis-pest" d="M20 26c0-4.4 3.6-8 8-8h14c2.4 0 4.6 1.1 6.1 2.9L52 26z"/>' +
      '<rect class="pp-asis-cuerpo" x="14" y="24" width="68" height="56" rx="16"/>' +
      '<g class="pp-asis-cara"><circle class="pp-asis-ojo" cx="38" cy="50" r="4.2"/><circle class="pp-asis-ojo" cx="58" cy="50" r="4.2"/>' +
      '<path class="pp-asis-boca" d="M41 62c4.2 3.4 9.8 3.4 14 0" fill="none" stroke-width="3.2" stroke-linecap="round"/></g></svg>';
  }

  // ── Cuerpo de cada paso ────────────────────────────────────
  function cuerpoHola() {
    return '<ul class="ar-lista">' +
      (PASOS.indexOf('identidad') >= 0 ? '<li><b>Tu marca</b><span>Tu nombre y tu logo en cada documento.</span></li>' : '') +
      '<li><b>Tus cuentas</b><span>Si cobras IVA y con qué medios te pagan.</span></li>' +
      '<li><b>Tus carpetas</b><span>Lista de precios, bodega, vecinos, marca y WhatsApp.</span></li>' +
      '<li><b>Unos cinco minutos</b><span>Puedes dejarlo a medias y seguir cuando quieras.</span></li></ul>';
  }

  // ── Identidad: nombre y logo ───────────────────────────────
  function iniciales(n) {
    var p = String(n || '').trim().split(/\s+/).filter(Boolean);
    if (!p.length) return '?';
    var a = p[0].charAt(0), b = p.length > 1 ? p[p.length - 1].charAt(0) : (p[0].charAt(1) || '');
    return (a + b).toUpperCase();
  }
  // Logo con las iniciales sobre un color: lo que se usa cuando todavía no hay logo propio
  function monograma(nombre, color) {
    var c = document.createElement('canvas');
    c.width = c.height = 256;
    var x = c.getContext('2d');
    x.fillStyle = color;
    var r = 56, w = 256;
    x.beginPath();
    x.moveTo(r, 0); x.lineTo(w - r, 0); x.quadraticCurveTo(w, 0, w, r); x.lineTo(w, w - r); x.quadraticCurveTo(w, w, w - r, w);
    x.lineTo(r, w); x.quadraticCurveTo(0, w, 0, w - r); x.lineTo(0, r); x.quadraticCurveTo(0, 0, r, 0);
    x.closePath(); x.fill();
    x.fillStyle = '#FFFFFF';
    x.font = '700 112px system-ui, -apple-system, "Segoe UI", sans-serif';
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(iniciales(nombre), w / 2, w / 2 + 8);
    return c.toDataURL('image/png');
  }
  // Foto del logo → imagen de máximo 400 px (PNG; JPG si pesa demasiado)
  function leerLogo(file) {
    return new Promise(function (ok, mal) {
      if (!file || !/^image\//.test(file.type)) { mal(new Error('El archivo debe ser una imagen.')); return; }
      var fr = new FileReader();
      fr.onerror = function () { mal(new Error('No pude leer la imagen.')); };
      fr.onload = function () {
        var img = new Image();
        img.onerror = function () { mal(new Error('No pude abrir la imagen.')); };
        img.onload = function () {
          var k = Math.min(1, 400 / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
          var x = c.getContext('2d');
          x.drawImage(img, 0, 0, c.width, c.height);
          var d = c.toDataURL('image/png');
          if (d.length > MAX_LOGO) {
            x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, c.width, c.height);
            d = c.toDataURL('image/jpeg', 0.85);
          }
          if (d.length > MAX_LOGO) mal(new Error('La imagen es muy pesada. Prueba con una más pequeña.')); else ok(d);
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }
  function marcaInicial() {
    var b = window._slBranding;
    var nombre = b && b.brandName && b.brandName !== 'ProjectCode' ? String(b.brandName) : '';
    _marca = { nombre: nombre, logo: (b && b.logoUrl) || '', auto: false, color: COLORES[0], listo: !!(nombre && b && b.logoUrl) };
  }
  function ponerLogoAuto() {
    _marca.logo = monograma(_marca.nombre, _marca.color);
    _marca.auto = true;
  }
  function vistaLogo() {
    return _marca.logo
      ? '<img class="ar-logo-img" src="' + esc(_marca.logo) + '" alt="Logo de ' + esc(_marca.nombre || 'tu tienda') + '">'
      : '<span class="ar-logo-vacio" aria-hidden="true">+</span>';
  }
  function cuerpoIdentidad() {
    return '<div class="ar-campo"><label for="arNombre">Nombre de tu tienda</label>' +
        '<input id="arNombre" class="ar-input" type="text" maxlength="40" autocomplete="organization" placeholder="Por ejemplo, Tecno Norte" value="' + esc(_marca.nombre) + '" data-ar-nombre></div>' +
      '<div class="ar-campo"><span class="ar-etq">Tu logo</span>' +
        '<div class="ar-logo-zona' + (_marca.logo ? ' ar-logo-ok' : '') + '" data-ar-zona>' +
          '<button type="button" class="ar-logo-caja" data-ar="logo" aria-label="Subir logo">' + vistaLogo() + '</button>' +
          '<div class="ar-logo-acc">' +
            '<button type="button" class="pp-btn pp-btn-tinta ar-subir" data-ar="logo">' + (_marca.logo && !_marca.auto ? 'Cambiar logo' : 'Subir mi logo') + '</button>' +
            '<span class="ar-o">o arrástralo y suéltalo aquí</span>' +
          '</div>' +
          '<input type="file" accept="image/*" hidden data-ar-archivo>' +
        '</div>' +
        '<div class="ar-fila ar-colores"><span class="ar-o">¿Sin logo todavía? Usa tus iniciales:</span>' +
          COLORES.map(function (c) { return '<button type="button" class="ar-color' + (_marca.auto && _marca.color === c ? ' on' : '') + '" style="--ar-c:' + c + '" data-color="' + c + '" aria-label="Iniciales en este color" aria-pressed="' + (_marca.auto && _marca.color === c) + '"></button>'; }).join('') +
        '</div></div>' +
      '<div class="ar-vista" aria-label="Así se verá tu cotización">' +
        '<div class="ar-vista-logo">' + vistaLogo() + '</div>' +
        '<div><b class="ar-vista-nombre">' + esc(_marca.nombre || 'Tu tienda') + '</b><small>Cotización · 26 de noviembre</small></div>' +
        '<span class="ar-vista-tag">Así se verá</span></div>';
  }
  function guardarMarca() {
    var db = window._slDb;
    if (!db) return Promise.reject(new Error('Sin conexión con la base de datos.'));
    // firebase-auth.js recarga la página cuando cambia la marca, salvo que sea
    // el propio cambio: sin esto el asistente se perdería a mitad de camino.
    window._slBrandingToggling = true;
    return db.collection('config').doc('branding').set({ brandName: _marca.nombre, logoUrl: _marca.logo, enabled: true }, { merge: true })
      .catch(function (e) { window._slBrandingToggling = false; throw e; });
  }
  function ponerArchivo(file) {
    leerLogo(file).then(function (d) {
      _marca.logo = d; _marca.auto = false; _error = '';
      pintar();
    }, function (e) { _error = e.message; pintar(); });
  }

  function cuerpoIva() {
    var r = _borrador.iva.responsable;
    var t = _borrador.iva.tarifa;
    return '<div class="ar-dos" role="radiogroup" aria-label="¿Cobras IVA?">' +
      '<button type="button" class="ar-op' + (r ? ' on' : '') + '" role="radio" aria-checked="' + r + '" data-ar="iva-si"><b>Sí, cobro IVA</b><span>Mis precios de lista llevan IVA incluido.</span></button>' +
      '<button type="button" class="ar-op' + (!r ? ' on' : '') + '" role="radio" aria-checked="' + !r + '" data-ar="iva-no"><b>No, no cobro IVA</b><span>No soy responsable de IVA.</span></button></div>' +
      (r ? '<div class="ar-campo"><label for="arTarifa">Tarifa del IVA</label>' +
        '<div class="ar-fila"><div class="ar-pills">' +
          [19, 5].map(function (n) { return '<button type="button" class="ar-chip' + (Number(t) === n ? ' on' : '') + '" data-tarifa="' + n + '" aria-pressed="' + (Number(t) === n) + '">' + n + ' %</button>'; }).join('') +
        '</div><span class="ar-o">u otra</span>' +
        '<input id="arTarifa" class="ar-input ar-input-corto" type="number" inputmode="decimal" min="0" max="30" step="0.5" value="' + esc(t) + '" data-ar-tarifa></div></div>' : '');
  }

  function todosMedios() {
    var def = window.Empresa ? window.Empresa.porDefecto().mediosPago : [];
    var out = def.slice();
    _extras.concat(_borrador.mediosPago).forEach(function (m) { if (out.indexOf(m) < 0) out.push(m); });
    return out;
  }
  function cuerpoMedios() {
    return '<div class="ar-pills ar-pills-ancho" role="group" aria-label="Medios de pago">' +
      todosMedios().map(function (m) {
        var on = _borrador.mediosPago.indexOf(m) >= 0;
        return '<button type="button" class="ar-chip' + (on ? ' on' : '') + '" data-medio="' + esc(m) + '" aria-pressed="' + on + '">' + esc(m) + '</button>';
      }).join('') + '</div>' +
      '<div class="ar-campo"><label for="arOtro">Otro medio de pago</label><div class="ar-fila">' +
      '<input id="arOtro" class="ar-input" type="text" maxlength="40" placeholder="Por ejemplo, Bre-B" data-ar-otro>' +
      '<button type="button" class="pp-btn pp-btn-suave ar-btn-suave" data-ar="otro">Agregar</button></div></div>';
  }

  function cuerpoCarpeta(id) {
    var c = carpeta(id);
    if (!c) return '<p class="ar-nota">Esta carpeta todavía no está disponible.</p>';
    var txt = c.estado === 'vieja' ? 'Tiene ' + c.dias + (c.dias === 1 ? ' día' : ' días') : { falta: 'Falta', lista: 'Al día', despues: 'Después', jefe: 'Se conecta en Mi empresa' }[c.estado];
    var accion = c.estado === 'vieja' ? 'Darle la nueva' : c.estado === 'lista' ? 'Revisarla' : c.accion;
    return '<div class="ar-carpeta ar-e-' + c.estado + '"><span class="pp-chip pp-chip-' + c.estado + '">' + esc(txt) + '</span>' +
      '<b>' + esc(c.titulo) + '</b><span class="ar-det">' + esc(c.detalle) + '</span>' +
      (c.estado === 'jefe' ? '' : '<button type="button" class="pp-btn pp-btn-tinta ar-accion" data-ar="accion" data-id="' + esc(id) + '">' + esc(accion) + '</button>') + '</div>' +
      '<p class="ar-nota">Al abrirla, el asistente se esconde. Cuando termines, toca "Volver al asistente".</p>';
  }

  function cuerpoFin() {
    var cs = window.PrimerosPasos && window.PrimerosPasos.carpetas ? window.PrimerosPasos.carpetas() : [];
    var sabe = cs.map(function (c) { return c.sabe; }).filter(Boolean);
    var iva = _borrador.iva.responsable ? 'IVA del ' + _borrador.iva.tarifa + ' %' : 'Sin IVA';
    var li = (_marca.listo ? ['Poner ' + _marca.nombre + ' y tu logo en cada documento'] : []).concat(['Cotizar con ' + iva, 'Recibir pagos con ' + _borrador.mediosPago.length + (_borrador.mediosPago.length === 1 ? ' medio' : ' medios')]).concat(sabe);
    return '<ul class="ar-sabe" aria-label="Lo que ya sé hacer">' + li.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>';
  }

  var TITULOS = {
    hola: ['Vamos a armar tu tienda', 'Te hago unas preguntas cortas y la app queda a tu medida.'],
    identidad: ['¿Cómo se llama tu tienda?', 'Tu nombre y tu logo salen en cada cotización y cada recibo.'],
    iva: ['¿Cobras IVA?', 'Afecta el precio de cada cotización y de cada venta.'],
    medios: ['¿Con qué te pagan?', 'Marca los que aceptas. Puedes agregar los que falten.'],
    fin: ['Listo, ya me conoces', 'Esto es lo que sé hacer por ti ahora.']
  };

  // ── Pintar ─────────────────────────────────────────────────
  function pintar() {
    if (!_el) return;
    var id = PASOS[_paso];
    var n = PASOS.length;
    var t = TITULOS[id];
    if (!t) { var c = carpeta(id); t = [c ? c.titulo : 'Carpeta', 'Cada carpeta me enseña algo nuevo. Esta puedes dejarla para después.']; }
    var cuerpo = id === 'hola' ? cuerpoHola() : id === 'identidad' ? cuerpoIdentidad() : id === 'iva' ? cuerpoIva() : id === 'medios' ? cuerpoMedios() : id === 'fin' ? cuerpoFin() : cuerpoCarpeta(id);
    var sig = id === 'hola' ? 'Empezar' : id === 'fin' ? 'Entrar a la app' : id === 'medios' || id === 'identidad' ? (_guardando ? 'Guardando' : 'Guardar y seguir') : 'Siguiente';
    _el.innerHTML =
      '<div class="ar-caja">' +
        '<aside class="pp-arte">' +
          '<div class="pp-quien">' + personaje() + '<div><b>Tu asistente</b><small>Trabaja con lo que le cuentas</small></div></div>' +
          '<p class="pp-frase" aria-live="polite">' + esc(frase(id)) + '</p>' +
          '<div class="pp-progreso"><div class="pp-prog-txt"><span>Paso</span><b>' + (_paso + 1) + ' de ' + n + '</b></div>' +
            '<div class="pp-barra" role="progressbar" aria-valuemin="1" aria-valuemax="' + n + '" aria-valuenow="' + (_paso + 1) + '"><i style="--pp-avance:' + ((_paso + 1) / n) + '"></i></div></div>' +
        '</aside>' +
        '<section class="ar-paso' + (_animar ? ' ar-entra' : '') + '" aria-labelledby="arTitulo">' +
          '<header class="ar-cab"><h2 id="arTitulo" tabindex="-1">' + esc(t[0]) + '</h2><p>' + esc(t[1]) + '</p></header>' +
          '<div class="ar-cuerpo">' + cuerpo + '</div>' +
          '<p class="ar-error" role="alert">' + esc(_error) + '</p>' +
          '<footer class="ar-pie">' +
            (_paso > 0 && id !== 'fin' ? '<button type="button" class="pp-btn pp-btn-suave ar-btn-suave" data-ar="atras">Atrás</button>' : '') +
            (id !== 'fin' ? '<button type="button" class="ar-saltar" data-ar="saltar">Saltar por ahora</button>' : '') +
            '<button type="button" class="pp-btn pp-btn-tinta ar-sig" data-ar="sig"' + (_guardando ? ' disabled' : '') + '>' + esc(sig) + '</button>' +
          '</footer>' +
        '</section>' +
      '</div>';
    _animar = false;
  }

  function enfocarTitulo() {
    var h = document.getElementById('arTitulo');
    if (h) h.focus({ preventScroll: true });
  }
  function ir(i) {
    _paso = Math.max(0, Math.min(PASOS.length - 1, i));
    _error = '';
    _animar = true;
    pintar();
    enfocarTitulo();
  }

  // ── Guardar ────────────────────────────────────────────────
  function guardarEmpresa(cfg) {
    if (!window.EmpresaConfig) return Promise.reject(new Error('Sin configuración disponible.'));
    return window.EmpresaConfig.guardar(cfg).then(function () { _guardado = true; });
  }

  function seguir() {
    var id = PASOS[_paso];
    if (id === 'iva') {
      var tt = Number(_borrador.iva.tarifa);
      if (_borrador.iva.responsable && !(isFinite(tt) && tt >= 0 && tt <= 30)) { _error = 'La tarifa debe estar entre 0 y 30.'; pintar(); return; }
    }
    if (id === 'identidad') {
      var nom = String(_marca.nombre || '').replace(/\s+/g, ' ').trim();
      if (nom.length < 2) { _error = 'Escribe el nombre de tu tienda.'; pintar(); var inn = document.getElementById('arNombre'); if (inn) inn.focus(); return; }
      if (!_marca.logo) { _error = 'Falta el logo: súbelo o elige tus iniciales con un color.'; pintar(); return; }
      _marca.nombre = nom;
      if (_marca.auto) _marca.logo = monograma(nom, _marca.color);
      if (_guardando) return;
      _guardando = true; _error = ''; pintar();
      guardarMarca().then(function () { _guardando = false; _marca.listo = true; ir(_paso + 1); }, function (e) {
        _guardando = false;
        _error = 'No pude guardar tu marca: ' + ((e && e.message) || 'intenta de nuevo') + '. Puedes saltar este paso y ponerla luego en Administración.';
        pintar();
      });
      return;
    }
    if (id === 'medios') {
      var v = window.Empresa.validar(_borrador);
      if (!v.ok) { _error = v.errores[0]; pintar(); return; }
      if (_guardando) return;
      _guardando = true; _error = ''; pintar();
      guardarEmpresa(_borrador).then(function () { _guardando = false; ir(_paso + 1); }, function (e) {
        _guardando = false;
        _error = 'No pude guardar: ' + ((e && e.message) || 'intenta de nuevo') + '. Puedes saltar este paso por ahora.';
        pintar();
      });
      return;
    }
    if (id === 'fin') { cerrar(); return; }
    ir(_paso + 1);
  }

  // "Saltar por ahora": se guarda la configuración de fábrica (la app se
  // comporta igual que sin configuración) para que no vuelva a salir.
  function saltar() {
    var listo = function () { cerrar(); };
    if (_guardado) { listo(); return; }
    var def = window.Empresa ? window.Empresa.porDefecto() : null;
    if (!def) { guardarLS(LS_OMITIDO, '1'); listo(); return; }
    guardarEmpresa(def).then(listo, function () { guardarLS(LS_OMITIDO, '1'); listo(); });
  }

  // ── Abrir y cerrar ─────────────────────────────────────────
  function montar() {
    if (_el) return;
    _el = document.createElement('div');
    _el.id = 'arranque';
    _el.className = 'ar';
    _el.setAttribute('role', 'dialog');
    _el.setAttribute('aria-modal', 'true');
    _el.hidden = true;
    document.body.appendChild(_el);
    _el.addEventListener('click', alClic);
    _el.addEventListener('input', alEscribir);
    _el.addEventListener('keydown', alTeclear);
    _el.addEventListener('change', function (e) {
      if (e.target.hasAttribute && e.target.hasAttribute('data-ar-archivo')) { ponerArchivo(e.target.files && e.target.files[0]); e.target.value = ''; }
    });
    _el.addEventListener('dragover', function (e) { var z = e.target.closest && e.target.closest('[data-ar-zona]'); if (z) { e.preventDefault(); z.classList.add('ar-arrastra'); } });
    _el.addEventListener('dragleave', function (e) { var z = e.target.closest && e.target.closest('[data-ar-zona]'); if (z) z.classList.remove('ar-arrastra'); });
    _el.addEventListener('drop', function (e) {
      var z = e.target.closest && e.target.closest('[data-ar-zona]');
      if (!z) return;
      e.preventDefault(); z.classList.remove('ar-arrastra');
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) ponerArchivo(f);
    });
    _el.addEventListener('paste', function (e) {
      if (PASOS[_paso] !== 'identidad' || !e.clipboardData) return;
      var it = Array.prototype.filter.call(e.clipboardData.items || [], function (i) { return /^image\//.test(i.type); })[0];
      if (it) { e.preventDefault(); ponerArchivo(it.getAsFile()); }
    });
    _pill = document.createElement('button');
    _pill.type = 'button';
    _pill.id = 'arPill';
    _pill.className = 'ar-pill';
    _pill.hidden = true;
    _pill.textContent = 'Volver al asistente';
    _pill.addEventListener('click', volver);
    document.body.appendChild(_pill);
  }

  function abrir() {
    if (!window.Empresa || !window.PrimerosPasos) return;
    montar();
    PASOS = rol() === 'admin' ? PASOS_BASE.slice() : PASOS_BASE.filter(function (x) { return x !== 'identidad'; });
    marcaInicial();
    _borrador = window.Empresa.actual();
    _extras = [];
    _guardado = false; _guardando = false; _error = '';
    _paso = 0; _animar = true; _oculto = false; _abierto = true;
    document.body.classList.add('ar-abierto');
    _el.hidden = false; _pill.hidden = true;
    pintar();
    enfocarTitulo();
  }

  function cerrar() {
    _abierto = false; _oculto = false;
    document.body.classList.remove('ar-abierto');
    if (_el) { _el.hidden = true; _el.innerHTML = ''; }
    if (_pill) _pill.hidden = true;
  }

  function esconder(id) {
    _oculto = true;
    _el.hidden = true;
    _pill.hidden = false;
    document.body.classList.remove('ar-abierto');
    window.PrimerosPasos.ir(id);
  }
  function volver() {
    if (!_abierto) return;
    _oculto = false;
    _pill.hidden = true;
    _el.hidden = false;
    document.body.classList.add('ar-abierto');
    _animar = false;
    pintar();
    enfocarTitulo();
  }

  // ── Eventos ────────────────────────────────────────────────
  function alClic(e) {
    var med = e.target.closest('[data-medio]');
    if (med) {
      var m = med.getAttribute('data-medio');
      var i = _borrador.mediosPago.indexOf(m);
      if (i >= 0) _borrador.mediosPago.splice(i, 1); else _borrador.mediosPago.push(m);
      _error = ''; pintar();
      var back = _el.querySelector('[data-medio="' + (window.CSS && CSS.escape ? CSS.escape(m) : m) + '"]'); if (back) back.focus();
      return;
    }
    var col = e.target.closest('[data-color]');
    if (col) { _marca.color = col.getAttribute('data-color'); ponerLogoAuto(); _error = ''; pintar(); return; }
    var tar = e.target.closest('[data-tarifa]');
    if (tar) { _borrador.iva.tarifa = Number(tar.getAttribute('data-tarifa')); _error = ''; pintar(); return; }
    var b = e.target.closest('[data-ar]');
    if (!b) return;
    var a = b.getAttribute('data-ar');
    if (a === 'sig') seguir();
    else if (a === 'atras') ir(_paso - 1);
    else if (a === 'saltar') saltar();
    else if (a === 'iva-si') { _borrador.iva.responsable = true; if (!Number(_borrador.iva.tarifa)) _borrador.iva.tarifa = 19; _error = ''; pintar(); }
    else if (a === 'iva-no') { _borrador.iva.responsable = false; _error = ''; pintar(); }
    else if (a === 'otro') agregarOtro();
    else if (a === 'logo') { var fi = _el.querySelector('[data-ar-archivo]'); if (fi) fi.click(); }
    else if (a === 'accion') esconder(b.getAttribute('data-id'));
  }
  function agregarOtro() {
    var inp = _el.querySelector('[data-ar-otro]');
    var v = inp ? String(inp.value || '').replace(/\s+/g, ' ').trim() : '';
    if (!v) return;
    if (v.length > 40) { _error = 'El nombre es muy largo (máximo 40 letras).'; pintar(); return; }
    var ya = todosMedios().filter(function (x) { return x.toLowerCase() === v.toLowerCase(); })[0];
    if (ya) { if (_borrador.mediosPago.indexOf(ya) < 0) _borrador.mediosPago.push(ya); }
    else { _extras.push(v); _borrador.mediosPago.push(v); }
    _error = ''; pintar();
    var nuevo = _el.querySelector('[data-ar-otro]'); if (nuevo) nuevo.focus();
  }
  function alEscribir(e) {
    if (e.target.hasAttribute && e.target.hasAttribute('data-ar-nombre')) {
      _marca.nombre = e.target.value; _error = '';
      var vn = _el.querySelector('.ar-vista-nombre'); if (vn) vn.textContent = _marca.nombre.trim() || 'Tu tienda';
      if (_marca.auto || !_marca.logo) {
        // Mientras no haya logo propio, el de iniciales sigue lo que escribes
        if (_marca.auto) { ponerLogoAuto(); var im = _el.querySelectorAll('.ar-logo-img'); for (var q = 0; q < im.length; q++) im[q].src = _marca.logo; }
      }
      return;
    }
    if (e.target.hasAttribute && e.target.hasAttribute('data-ar-tarifa')) {
      var n = parseFloat(String(e.target.value).replace(',', '.'));
      _borrador.iva.tarifa = isFinite(n) ? n : '';
      _error = '';
      var ch = _el.querySelectorAll('[data-tarifa]');
      for (var i = 0; i < ch.length; i++) {
        var on = Number(ch[i].getAttribute('data-tarifa')) === n;
        ch[i].classList.toggle('on', on); ch[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    }
  }
  function alTeclear(e) {
    if (e.key === 'Enter' && e.target.hasAttribute && e.target.hasAttribute('data-ar-otro')) { e.preventDefault(); agregarOtro(); return; }
    if (e.key !== 'Tab') return;
    // El foco no sale del asistente mientras está abierto
    var f = _el.querySelectorAll('button:not([disabled]), input, [tabindex="-1"]');
    var vis = [];
    for (var i = 0; i < f.length; i++) if (f[i].offsetParent !== null && f[i].getAttribute('tabindex') !== '-1') vis.push(f[i]);
    if (!vis.length) return;
    var primero = vis[0], ultimo = vis[vis.length - 1];
    if (e.shiftKey && (document.activeElement === primero || document.activeElement.id === 'arTitulo')) { e.preventDefault(); ultimo.focus(); }
    else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
  }

  // Lo que cambia mientras el asistente está a la vista (una lista subida, etc.)
  ['sl:catalogo', 'sl:vecinos', 'sl:existencias'].forEach(function (ev) {
    document.addEventListener(ev, function () { if (_abierto && !_oculto && PASOS[_paso] !== 'medios' && PASOS[_paso] !== 'iva' && PASOS[_paso] !== 'identidad') { _animar = false; pintar(); } });
  });

  // Entrar el jefe y llegar su configuración: cualquiera de los dos puede
  // llegar primero, por eso se escuchan ambos.
  document.addEventListener('sl:rol', function () { setTimeout(revisar, 600); });
  document.addEventListener('sl:empresa', function () { setTimeout(revisar, 300); });

  window.Arranque = { abrir: abrir, pendiente: pendiente };
})();
