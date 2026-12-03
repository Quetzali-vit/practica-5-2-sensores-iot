// Punto de entrada. La clase App conecta sensores, motores, árbitro, API, WSS y
// la interfaz. Los motores no conocen el DOM ni la red; la red no conoce los sensores.
//
// Control: el teléfono horizontal funciona como volante. No hay botón para mover:
// mientras los sensores estén activos, calibrados y el teléfono esté horizontal, el
// árbitro obedece al teléfono. Si deja de estar horizontal, se detiene.
import { CONFIG, etiquetaComando } from "./config.js";
import { SensorManager, SimulatedSensorSource, ESTADO_SENSOR } from "./sensor-manager.js";
import { VolanteEngine } from "./volante-engine.js";
import { GravityProjector, ShakeEngine } from "./shake-engine.js";
import { CommandController, GESTO_SACUDIDA } from "./command-controller.js";
import { ApiClient, ErrorApi, TokenStore } from "./api-client.js";
import { WsClient } from "./ws-client.js";
import { Ui } from "./ui.js";

export class App {
  #ui;
  #api;
  #ws;
  #sensores;
  #simulador;
  #fuente = null;              // SensorManager o SimulatedSensorSource activo
  #volante = new VolanteEngine();
  #gravedad = new GravityProjector();
  #sacudida = new ShakeEngine();
  #arbitro;
  #catalogo = new Map();       // nombre → codigo (catálogo real de la unidad)
  #idVehiculo = CONFIG.VEHICLE_ID_POR_DEFECTO;
  #enVuelo = false;            // hay una solicitud HTTP pendiente
  #errorActivo = false;
  #ultimaMuestra = 0;
  #ultimoDetener = 0;
  #sinGravedadAvisado = false;
  #ultimaGravedad = null;      // gravedad usada por el volante en la última muestra
  #correo = "";

  constructor() {
    this.#api = new ApiClient({ token: TokenStore.leer() });
    this.#ui = new Ui({
      onActivar: () => this.#alternarSensores(),
      onCalibrar: () => this.#calibrar(),
      onSimular: () => this.#alternarSimulador(),
      onDetener: () => this.#detenerManual(),
      onModo: () => this.#pintarEstado(),
      onLogin: (correo, contrasena) => this.#iniciarSesion(correo, contrasena),
      onSalir: () => this.#cerrarSesion(),
      onBoton: (nombre) => this.#pulsarBoton(nombre),
    });
    this.#sensores = new SensorManager({
      onMuestra: (m) => this.#procesarMuestra(m),
      onEstado: (estado, detalle) => this.#sensorCambio(estado, detalle),
    });
    this.#simulador = new SimulatedSensorSource({
      onMuestra: (m) => this.#procesarMuestra(m),
      onEstado: (estado) => this.#sensorCambio(estado),
    });
    this.#arbitro = new CommandController({
      comandos: CONFIG.COMANDOS,
      onComando: (nombre, gesto) => this.#enviar(nombre, gesto),
      onDetener: (motivo) => this.emitirDetener(motivo),
    });
    this.#ws = new WsClient({
      onEstado: (estado, detalle) => this.#ui.pintarWsChip(estado, detalle),
      onEvento: (evento) => this.#eventoWs(evento),
    });
  }

  /** Arranca: diagnóstico de la API y RDS, y sesión si ya había una. */
  async iniciar() {
    this.#ui.pintarSensores(ESTADO_SENSOR.DESACTIVADO);
    this.#ui.pintarEstadoApp("DESARMADO");
    this.#ui.pintarSesion({ conectada: false });
    this.#ui.log("Aplicación lista. Modo local por defecto: nada se envía al carrito.");
    if (window.matchMedia("(pointer: fine)").matches) this.#ui.mostrarSimulador(true);
    this.#diagnostico();
    this.#pintarBotonesUnicos();
    if (this.#api.conSesion) await this.#cargarSesion();
    this.#conectarControlesSimulador();
  }

  // =================================================================
  // Sensores
  // =================================================================
  async #alternarSensores() {
    if (this.#fuente?.activo) return this.#apagarSensores();
    if (!SensorManager.disponible() || !SensorManager.contextoSeguro()) {
      return this.#sensorCambio(SensorManager.contextoSeguro() ? ESTADO_SENSOR.SIN_API : ESTADO_SENSOR.NO_HTTPS);
    }
    let permiso;
    try {
      permiso = await this.#sensores.pedirPermiso();
    } catch {
      permiso = "denegado";
    }
    if (permiso === "denegado") return this.#sensorCambio(ESTADO_SENSOR.DENEGADO);
    this.#fuente = this.#sensores;
    this.#sensores.start();
    this.#vigilarDatos();
    this.#ui.setBotonesActivar(true);
    this.#ui.log(`Sensores activados (permiso: ${permiso}). Pon el teléfono horizontal como volante y calibra.`);
  }

  #alternarSimulador() {
    if (this.#fuente === this.#simulador && this.#simulador.activo) return this.#apagarSensores();
    if (this.#fuente?.activo) this.#apagarSensores();
    this.#fuente = this.#simulador;
    this.#simulador.start();
    this.#ui.setBotonesActivar(true);
    this.#ui.log("SIMULADOR de escritorio activo (local). No son sensores reales del teléfono.", "aviso");
  }

  #apagarSensores() {
    this.#fuente?.stop();
    this.#fuente = null;
    this.#arbitro.desarmar("sensores-apagados");
    this.#volante.reiniciar();
    this.#gravedad.reiniciar();
    this.#sacudida.reiniciar();
    this.#ui.setBotonesActivar(false);
    this.#ui.pintarSensores(ESTADO_SENSOR.DESACTIVADO);
    this.#ui.pintarSinDatos();
    this.#ui.pintarGesto("—");
    this.#ui.log("Sensores desactivados. Se detuvo cualquier movimiento.");
    this.#pintarEstado();
  }

  #sensorCambio(estado, detalle = "") {
    this.#ui.pintarSensores(estado, detalle);
    if (estado === ESTADO_SENSOR.DENEGADO) this.#ui.log("Permiso de sensores denegado. Revisa la configuración del navegador.", "error");
    if (estado === ESTADO_SENSOR.SIN_API) this.#ui.log("Este navegador no tiene sensores de movimiento.", "error");
    if (estado === ESTADO_SENSOR.NO_HTTPS) this.#ui.log("Abre la página en HTTPS (GitHub Pages) para usar los sensores.", "error");
    this.#pintarEstado();
  }

  /** Si no llegan datos en 3 s, se avisa en vez de quedarse en silencio. */
  #vigilarDatos() {
    const inicio = performance.now();
    setTimeout(() => {
      if (this.#fuente?.activo && this.#ultimaMuestra < inicio) {
        this.#sensorCambio(ESTADO_SENSOR.SIN_DATOS, "no llegan lecturas");
      }
    }, 3000);
  }

  /** Captura el neutral: teléfono horizontal y quieto. */
  #calibrar() {
    const gravedad = this.#ultimaGravedad;
    if (!gravedad) return this.#ui.log("Aún no hay lecturas de aceleración. Espera un segundo.", "aviso");
    if (!this.#volante.calibrar(gravedad)) {
      return this.#ui.log("Pon el teléfono horizontal, como volante, quieto, y vuelve a calibrar.", "aviso");
    }
    this.#ui.log("Neutral capturado: teléfono horizontal y recto. Ya puedes mover el carrito con el teléfono.", "ok");
    this.#pintarEstado();
  }

  // =================================================================
  // Procesamiento de cada muestra (el «bucle» de la aplicación)
  // =================================================================
  #procesarMuestra(m) {
    this.#ultimaMuestra = m.t;
    this.#ui.pintarMuestra(m);

    // Gravedad y sacudidas (vertical y lateral). Sin gravedad fiable, nada se habilita.
    const proyeccion = this.#gravedad.procesar(m);
    if (proyeccion === null && !this.#sinGravedadAvisado) {
      this.#sinGravedadAvisado = true;
      this.#ui.log("Sin aceleración fiable: no se puede mover el carrito con el teléfono.", "aviso");
    }

    // Habilitado = sensores activos + calibrado. El volante decide si está horizontal.
    const habilitado = Boolean(this.#fuente?.activo) && this.#volante.calibrado;
    this.#arbitro.setHabilitado(habilitado);
    const gravedad = this.#gravedadVolante(m);
    this.#ultimaGravedad = gravedad;
    this.#ui.pintarVolante(habilitado && gravedad ? this.#volante.relativo(gravedad) : null);

    const sacudida = proyeccion === null ? null : this.#sacudida.procesar({
      t: m.t, vertical: proyeccion.vertical, lateral: proyeccion.lateral,
    });
    if (sacudida) {
      this.#ui.pintarGesto(GESTO_SACUDIDA[sacudida], null);
      this.#arbitro.procesarSacudida(sacudida, m.t);
    } else if (habilitado && !this.#sacudida.ocupado(m.t)) {
      // El volante se suspende mientras se reconoce o bloquea una sacudida
      const gesto = this.#volante.procesar(gravedad, m.t);
      this.#ui.pintarGesto(gesto);
      this.#arbitro.procesarGesto(gesto, m.t);
    }

    if (habilitado) this.#arbitro.armar();
    this.#arbitro.tick(m.t);
    this.#pintarEstado();
  }

  /**
   * Gravedad para el volante: la lectura del instante si es de reposo (sin retraso),
   * y si no, la estimación filtrada. Durante una sacudida el volante se suspende.
   */
  #gravedadVolante(m) {
    const g = m.incluyeGravedad;
    if (g && [g.x, g.y, g.z].every(Number.isFinite)) {
      const mod = Math.hypot(g.x, g.y, g.z);
      if (mod >= 7 && mod <= 12) return g;
    }
    return this.#gravedad.estimacion;
  }

  // =================================================================
  // Estado
  // =================================================================
  #pintarEstado() {
    let estado = "DESARMADO";
    if (this.#arbitro.armado) estado = this.#ui.modo === "enviar" ? "ARMADO" : "LOCAL";
    if (this.#enVuelo) estado = "ENVIANDO";
    if (this.#errorActivo) estado = "ERROR";
    this.#ui.pintarEstadoApp(estado);
  }

  // =================================================================
  // Envío de comandos (solo en modo Enviar, con sesión)
  // =================================================================
  async #enviar(nombre, gesto) {
    if (this.#ui.modo !== "enviar") {
      this.#ui.pintarGesto(gesto, `${etiquetaComando(nombre)} (local, no enviado)`);
      this.#ui.log(`Local: se habría enviado ${etiquetaComando(nombre)}. Cambia a «Enviar al carrito» para mandarlo.`);
      return;
    }
    if (!this.#api.conSesion) {
      this.#ui.log("Inicia sesión para enviar comandos.", "aviso");
      this.#arbitro.desarmar("sin-sesion");
      return;
    }
    const codigo = this.#catalogo.get(nombre);
    if (codigo === undefined) {
      this.#ui.log(`«${etiquetaComando(nombre)}» no está en el catálogo de la unidad: no se envía.`, "aviso");
      return this.#arbitro.desarmar("sin-comando");
    }
    if (this.#enVuelo) {
      this.#ui.log("Espera la respuesta anterior: no se envían órdenes repetidas.", "aviso");
      return;
    }
    this.#enVuelo = true;
    this.#ui.pintarGesto(gesto, etiquetaComando(nombre));
    this.#ui.pintarHttp("Enviando…");
    this.#pintarEstado();
    try {
      await this.#api.enviarComando(this.#idVehiculo, codigo);
      this.#ui.pintarHttp(`Aceptado por la API (${etiquetaComando(nombre)}, código ${codigo})`, "ok");
      this.#ui.log(`Solicitud aceptada por la API: ${etiquetaComando(nombre)} (código ${codigo}). Espera el evento WSS.`, "ok");
    } catch (error) {
      this.#ui.pintarHttp(`Error: ${error.message}`, "error");
      this.#ui.log(`No se envió ${etiquetaComando(nombre)}: ${error.message}`, "error");
      this.#arbitro.desarmar("error-http");
      this.#marcarError(true);
    } finally {
      this.#enVuelo = false;
      this.#pintarEstado();
    }
  }

  /** Botón de un toque (encender/apagar, sonido): una sola orden, sin movimiento continuo. */
  #pulsarBoton(nombre) {
    if (this.#ui.modo !== "enviar") {
      return this.#ui.log(`Local: «${nombre}» no se envía. Cambia a «Enviar al carrito» para mandarlo.`, "aviso");
    }
    if (!this.#api.conSesion) return this.#ui.log("Inicia sesión para enviar comandos.", "aviso");
    this.#enviar(nombre, "boton");
  }

  #marcarError(activo) {
    this.#errorActivo = activo;
    if (activo) setTimeout(() => this.#marcarError(false), 4000);
  }

  /** DETENER al carrito. Limitado a una petición cada 300 ms para evitar ráfagas. */
  async emitirDetener(motivo) {
    const ahora = performance.now();
    if (ahora - this.#ultimoDetener < 300) return;
    this.#ultimoDetener = ahora;
    this.#ui.log(`DETENER (${motivo}).`, "aviso");
    if (this.#ui.modo !== "enviar" || !this.#api.conSesion) return;
    const codigo = this.#catalogo.get(CONFIG.COMANDOS.detener);
    if (codigo === undefined) return this.#ui.log("El catálogo no tiene DETENER.", "error");
    try {
      await this.#api.enviarComando(this.#idVehiculo, codigo);
      this.#ui.pintarHttp("DETENER aceptado por la API", "ok");
    } catch (error) {
      this.#ui.pintarHttp(`DETENER no enviado: ${error.message}`, "error");
    }
  }

  #detenerManual() {
    this.#arbitro.desarmar("boton-detener");
    this.emitirDetener("botón");
  }

  // =================================================================
  // Sesión, catálogo y WSS
  // =================================================================
  async #iniciarSesion(correo, contrasena) {
    this.#ui.setCargandoLogin(true);
    try {
      const datos = await this.#api.login(correo, contrasena);
      TokenStore.guardar(datos.token);
      this.#api.token = datos.token;
      this.#correo = correo;
      this.#ui.log("Sesión iniciada.", "ok");
      await this.#cargarSesion();
    } catch (error) {
      this.#ui.setMensajeLogin(error.status === 401 ? "Correo o contraseña incorrectos." : error.message);
    } finally {
      this.#ui.setCargandoLogin(false);
    }
  }

  async #cargarSesion() {
    try {
      const yo = await this.#api.yo();
      this.#ui.pintarSesion({ conectada: true, correo: yo?.correo || this.#correo, unidad: `ID ${this.#idVehiculo}` });
    } catch (error) {
      if (error.status === 401) return this.#cerrarSesion("Tu sesión venció. Vuelve a iniciar sesión.");
      this.#ui.log(`No se pudo confirmar la sesión: ${error.message}`, "error");
    }
    await this.#cargarCatalogo();
    this.#ws.conectar(this.#idVehiculo, this.#api.token);
    this.#pintarBotonesUnicos();
  }

  async #cargarCatalogo() {
    try {
      const lista = await this.#api.catalogo(this.#idVehiculo);
      this.#catalogo = new Map(lista.map((c) => [c.nombre, c.codigo]));
      const faltan = Object.entries(CONFIG.COMANDOS)
        .filter(([, nombre]) => nombre && !this.#catalogo.has(nombre))
        .map(([gesto, nombre]) => `${gesto} → ${nombre}`);
      this.#ui.log(`Catálogo cargado: ${this.#catalogo.size} comandos.`, "ok");
      if (faltan.length) this.#ui.log(`Sin comando en el catálogo: ${faltan.join(", ")}`, "aviso");
    } catch (error) {
      this.#ui.log(`No se pudo leer el catálogo: ${error.message}`, "error");
    }
  }

  #cerrarSesion(mensaje = "Sesión cerrada.") {
    this.#arbitro.desarmar("cierre-sesion");
    this.#ws.cerrar();
    if (this.#api.conSesion) this.#api.logout().catch(() => {}); // el cierre local basta si falla
    TokenStore.borrar();
    this.#api.token = "";
    this.#catalogo = new Map();
    this.#ui.pintarSesion({ conectada: false });
    this.#ui.setMensajeLogin(mensaje);
    this.#ui.log(mensaje);
    this.#pintarBotonesUnicos();
    this.#pintarEstado();
  }

  #eventoWs(evento) {
    if (evento.evento === "pong") return;
    const cuando = evento.timestamp ? new Date(evento.timestamp).toLocaleTimeString("es-MX") : "";
    const texto = evento.evento === "movimiento"
      ? `Evento movimiento: ${etiquetaComando(evento.comando) ?? "?"} (código ${evento.codigo ?? "?"}) ${cuando}`
      : `Evento ${evento.evento}${evento.mensaje ? `: ${evento.mensaje}` : ""}`;
    this.#ui.pintarWss(texto);
    this.#ui.log(`WSS → ${texto}`);
  }

  // =================================================================
  // Diagnóstico y botones de un toque
  // =================================================================
  async #diagnostico() {
    try {
      await this.#api.servicio();
      this.#ui.pintarDiagnostico("api", "ok");
    } catch {
      this.#ui.pintarDiagnostico("api", "error");
    }
    try {
      await this.#api.salud();
      this.#ui.pintarDiagnostico("rds", "ok");
    } catch (error) {
      this.#ui.pintarDiagnostico("rds", error instanceof ErrorApi && error.status === 503 ? "error" : "sin");
    }
  }

  #pintarBotonesUnicos() {
    this.#ui.montarBotonesUnicos(CONFIG.BOTONES_UNICOS.map((b) => ({
      ...b, disponible: this.#catalogo.has(b.nombre),
    })));
  }

  /** Simulador (solo local): sliders de giro e inclinación, y botones de sacudida. */
  #conectarControlesSimulador() {
    const campos = document.querySelectorAll("#simulador input[data-campo]");
    for (const input of campos) {
      input.addEventListener("input", () => this.#simulador.fijar(input.dataset.campo, input.value));
    }
    for (const boton of document.querySelectorAll("#simulador [data-sacudida]")) {
      boton.addEventListener("click", () => this.#simulador.sacudir(boton.dataset.sacudida));
    }
    document.getElementById("simulador").hidden = false;
  }
}

new App().iniciar();
