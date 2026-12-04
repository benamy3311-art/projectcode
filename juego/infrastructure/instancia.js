// ============================================================
// INSTANCIA — a qué empresa pertenece este despliegue
// ============================================================
// Cada empresa cliente tiene SU proyecto de Firebase y SU despliegue de
// Vercel: así sus datos quedan aislados por Google, no por el código. El
// mismo código sirve a todas; lo único que cambia es este bloque, elegido por
// el dominio en el que se abre la página.
//
// Alta de un cliente nuevo: ver INSTANCIAS.md.
//
// Globales que expone (window.*):
//   INSTANCIA  — { id, nombre, hosts, admins, firebase, catalogoPropio, equiposCliente, porDefecto, todas }
//                equiposCliente: los equipos de cada cliente (domain/equipos.js,
//                ui/equipos-cliente.js). Activo en todas las empresas; una que no lo
//                quiera pone equiposCliente: false en su bloque y no se dibuja ni se
//                lee nada de ellos.
//                catalogoPropio: no se precarga data/store ni data/lago; el cliente
//                sube sus listas y cada día tiene que subir la de hoy (ui/lista-diaria.js).
//                admins va en minúsculas; porDefecto es true si el dominio no
//                está en ninguna instancia (desarrollo local, previews).
//
// Va ANTES de firebase-auth.js: lo lee de forma síncrona al arrancar.
// Los correos de admin de acá tienen que coincidir con isAdmin() de las
// reglas de esa instancia (tools/generar-reglas.mjs las genera) y con la
// variable SUPER_ADMINS de su proyecto de Vercel (api/).
//
// Lo que hay acá es público: la configuración web de Firebase no es secreta
// (la barrera real son las reglas) y el correo del admin ya viaja en el código.
// ============================================================
(function () {
  var INSTANCIAS = {
    projectcode: {
      nombre: 'Projectcode',
      hosts: ['app.projectcodetools.com'],
      admins: ['admin@ejemplo.co'],
      firebase: {
        apiKey: "demo-sin-clave",
        authDomain: "demo",
        projectId: "demo",
        storageBucket: "demo",
        messagingSenderId: "demo",
        appId: "demo",
        measurementId: "demo"
      }
    },
    // Un bloque por cliente (copiar el de arriba, ver INSTANCIAS.md):
    // cliente: { nombre: '', hosts: ['...'], admins: ['...'], firebase: { ... } },
  };

  // Lo que se abre en un dominio desconocido (localhost, previews de Vercel).
  var POR_DEFECTO = 'projectcode';

  var host = '';
  try { host = String(location.hostname || '').toLowerCase(); } catch (e) {}

  var id = POR_DEFECTO;
  var porDefecto = true;
  Object.keys(INSTANCIAS).forEach(function (k) {
    if (INSTANCIAS[k].hosts.indexOf(host) >= 0) { id = k; porDefecto = false; }
  });

  var elegida = INSTANCIAS[id];
  window.INSTANCIA = {
    id: id,
    nombre: elegida.nombre,
    hosts: elegida.hosts.slice(),
    admins: elegida.admins.map(function (e) { return String(e).toLowerCase().trim(); }),
    firebase: elegida.firebase,
    catalogoPropio: !!elegida.catalogoPropio,
    equiposCliente: elegida.equiposCliente !== false, // activa salvo que la empresa ponga false
    porDefecto: porDefecto,
    todas: INSTANCIAS
  };
})();
