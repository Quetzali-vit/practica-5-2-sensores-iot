// Punto de entrada. La clase App conecta sensores, motores, árbitro, API, WSS y
// la interfaz. Los motores no conocen el DOM ni la red; la red no conoce los sensores.
import { CONFIG } from "./config.js";
import { SensorManager, SimulatedSensorSource, ESTADO_SENSOR } from "./sensor-manager.js";
import { OrientationEngine } from "./orientation-engine.js";
import { GravityProjector, ShakeEngine } from "./shake-engine.js";
import { CommandController } from "./command-controller.js";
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
  #orientacion = new OrientationEngine();
  #gravedad = new GravityProjector();
  #sacudida = new ShakeEngine();
  #arbitro;
  #catalogo = new Map();       // nombre → codigo (catálogo real de la unidad)
  #idVehiculo = CONFIG.VEHICLE_ID_POR_DEFECTO;
  #habilitado = false;
  #enVuelo = false;            // hay una solicitud HTTP pendiente
  #ultimaMuestra = 0;
  #ultimoDetener = 0;
  #sinGravedadAvisado = false;
  #correo = "";

  constructor() {
    this.#api = new ApiClient({ token: TokenStore.leer() });
    this.#ui = new Ui({
      onActivar: () => this.#alternarSensores(),
      onCalibrar: () => this.#calibrar(),
      onSimular: () => this.#alternarSimulador(),
      onHabilitar: (activo) => this.#habilitar(activo),
      onDetener: () => this.#detenerManual(),
      onModo: () => this.#pintarEstado(),
      onLogin: (correo, contrasena) => this.#iniciarSesion(correo, contrasena),
      onSalir: () => this.#cerrarSesion(),
      onMecanismo: (nombre, activo) => this.#mecanismo(nombre, activo),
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
    if (this.#api.conSesion) await this.#cargarSesion();
    else this.#pintarMecanismos();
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
    this.#ui.log(`Sensores activados (permiso: ${permiso}). Calibra con el teléfono en posición neutral.`);
  }

  #alternarSimulador() {
    if (this.#fuente === this.#simulador && this.#simulador.activo) return this.#apagarSensores();
    if (this.#fuente?.activo) this.#apagarSensores();
    this.#fuente = this.#simulador;
    this.#simulador.start();
    this.#ui.setBotonesActivar(true);
    this.#conectarControlesSimulador();
    this.#ui.log("SIMULADOR de escritorio activo (local). No son sensores reales del teléfono.", "aviso");
  }

  #apagarSensores() {
    this.#fuente?.stop();
    this.#fuente = null;
    this.#arbitro.desarmar("sensores-apagados");
    this.#habilitado = false;
    this.#orientacion.reiniciar();
    this.#gravedad.reiniciar();
    this.#sacudida.reiniciar();
    this.#ui.setBotonesActivar(false);
    this.#ui.pintarSensores(ESTADO_SENSOR.DESACTIVADO);
    this.#ui.pintarSinDatos();
    this.#ui.setHabilitarPermitido(false);
    this.#ui.pintarGesto("—");
    this.#ui.log("Sensores desactivados. Se detuvo cualquier movimiento.");
    this.#pintarEstado();
  }

  #sensorCambio(estado, detalle = "") {
    this.#ui.pintarSensores(estado, detalle);
    if (estado === ESTADO_SENSOR.DENEGADO) this.#ui.log("Permiso de sensores denegado. Revisa la configuración del navegador.", "error");
    if (estado === ESTADO_SENSOR.SIN_API) this.#ui.log("Este navegador no tiene sensores de orientación.", "error");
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

  #calibrar() {
    const m = this.#ultimaMuestraDatos;
    if (!m) return this.#ui.log("Aún no hay lecturas para calibrar.", "aviso");
    this.#orientacion.calibrar(m);
    this.#ui.setHabilitarPermitido(true);
    this.#ui.log(`Neutral capturado: alpha ${m.alpha.toFixed(0)}°, beta ${m.beta.toFixed(0)}°, gamma ${m.gamma.toFixed(0)}°.`, "ok");
    this.#pintarEstado();
  }

  #ultimaMuestraDatos = null;

  // =================================================================
  // Procesamiento de cada muestra (el «bucle» de la aplicación)
  // =================================================================
  #procesarMuestra(m) {
    this.#ultimaMuestra = m.t;
    this.#ultimaMuestraDatos = m;
    this.#ui.pintarMuestra(m);

    // Sacudidas: si no hay gravedad fiable, se deshabilitan (regla 4.4)
    const vertical = this.#gravedad.procesar(m);
    if (vertical === null && !this.#sinGravedadAvisado) {
      this.#sinGravedadAvisado = true;
      this.#ui.log("Sin aceleración fiable: las sacudidas están deshabilitadas.", "aviso");
    }
    const sacudida = vertical === null ? null : this.#sacudida.procesar({ t: m.t, vertical });
    if (sacudida) {
      this.#ui.pintarGesto(sacudida === "arriba" ? "sacudirArriba" : "sacudirAbajo", null);
      this.#arbitro.procesarSacudida(sacudida, m.t);
    } else if (!this.#sacudida.ocupado(m.t)) {
      // La orientación se suspende mientras se reconoce o bloquea una sacudida
      const gesto = this.#orientacion.calibrado ? this.#orientacion.procesar(m) : null;
      if (gesto) {
        this.#ui.pintarGesto(gesto);
        this.#arbitro.procesarGesto(gesto, m.t);
      }
    }

    if (this.#habilitado && !this.#arbitro.armado) this.#arbitro.armar();
    this.#arbitro.tick(m.t);
    this.#pintarEstado();
  }

  // =================================================================
  // Habilitación, modo y estado
  // =================================================================
  #habilitar(activo) {
    if (activo) {
      if (!this.#orientacion.calibrado) {
        return this.#ui.log("Primero calibra con el teléfono en posición neutral.", "aviso");
      }
      this.#habilitado = true;
      this.#arbitro.setHabilitado(true);
      this.#arbitro.armar();
      if (!this.#arbitro.armado) this.#ui.log("Pon el teléfono en neutral para armar.", "aviso");
    } else {
      this.#habilitado = false;
      this.#arbitro.setHabilitado(false); // desarma y DETENER si había movimiento
    }
    this.#pintarEstado();
  }

  #pintarEstado() {
    const modo = this.#ui.modo;
    let estado = "DESARMADO";
    if (this.#fuente?.activo && this.#orientacion.calibrado && this.#habilitado) {
      estado = this.#arbitro.armado ? (modo === "enviar" ? "ARMADO" : "LOCAL") : "LOCAL";
      if (this.#enVuelo) estado = "ENVIANDO";
    }
    if (this.#errorActivo) estado = "ERROR";
    this.#ui.pintarEstadoApp(estado, this.#arbitro.armado);
    this.#ui.setHabilitarPermitido(Boolean(this.#fuente?.activo) && this.#orientacion.calibrado);
  }

  #errorActivo = false;

  // =================================================================
  // Envío de comandos (solo en modo Enviar, con sesión)
  // =================================================================
  async #enviar(nombre, gesto) {
    if (this.#ui.modo !== "enviar") {
      this.#ui.pintarGesto(gesto, `${nombre} (local, no enviado)`);
      this.#ui.log(`Local: se habría enviado ${nombre}. Cambia a «Enviar al carrito» para mandarlo.`);
      return;
    }
    if (!this.#api.conSesion) {
      this.#ui.log("Inicia sesión para enviar comandos.", "aviso");
      this.#arbitro.desarmar("sin-sesion");
      return;
    }
    const codigo = this.#catalogo.get(nombre);
    if (codigo === undefined) {
      this.#ui.log(`«${nombre}» no está en el catálogo de la unidad: no se envía.`, "aviso");
      return this.#arbitro.desarmar("sin-comando");
    }
    if (this.#enVuelo) {
      this.#ui.log("Espera la respuesta anterior: no se envían órdenes repetidas.", "aviso");
      return;
    }
    this.#enVuelo = true;
    this.#ui.pintarGesto(gesto, nombre);
    this.#ui.pintarHttp("Enviando…");
    this.#pintarEstado();
    try {
      await this.#api.enviarComando(this.#idVehiculo, codigo);
      this.#ui.pintarHttp(`Aceptado por la API (${nombre}, código ${codigo})`, "ok");
      this.#ui.log(`Solicitud aceptada por la API: ${nombre} (código ${codigo}). Espera el evento WSS.`, "ok");
    } catch (error) {
      this.#ui.pintarHttp(`Error: ${error.message}`, "error");
      this.#ui.log(`No se envió ${nombre}: ${error.message}`, "error");
      this.#arbitro.desarmar("error-http");
      this.#marcarError(true);
    } finally {
      this.#enVuelo = false;
      this.#pintarEstado();
    }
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

  #mecanismo(nombre, activo) {
    if (!this.#api.conSesion || this.#ui.modo !== "enviar") {
      if (activo) this.#ui.log(`Modo local o sin sesión: «${nombre}» no se envía.`, "aviso");
      return;
    }
    if (!activo) return this.emitirDetener("suelta");
    if (this.#arbitro.activo !== null) return this.#ui.log("Hay un movimiento activo: espera o pulsa DETENER.", "aviso");
    this.#enviar(nombre, "mecanismo");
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
    this.#pintarMecanismos();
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
    this.#pintarMecanismos();
    this.#pintarEstado();
  }

  #eventoWs(evento) {
    if (evento.evento === "pong") return;
    const cuando = evento.timestamp ? new Date(evento.timestamp).toLocaleTimeString("es-MX") : "";
    const texto = evento.evento === "movimiento"
      ? `Evento movimiento: ${evento.comando ?? "?"} (código ${evento.codigo ?? "?"}) ${cuando}`
      : `Evento ${evento.evento}${evento.mensaje ? `: ${evento.mensaje}` : ""}`;
    this.#ui.pintarWss(texto);
    this.#ui.log(`WSS → ${texto}`);
  }

  // =================================================================
  // Diagnóstico y mecanismos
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

  #pintarMecanismos() {
    this.#ui.montarMecanismos(CONFIG.MECANISMOS.map((m) => ({
      ...m, disponible: this.#catalogo.has(m.nombre),
    })));
  }

  /** Simulador: sliders y botones de sacudida (solo local). */
  #conectarControlesSimulador() {
    const campos = document.querySelectorAll("#simulador input[data-campo]");
    for (const input of campos) {
      input.addEventListener("input", () => this.#simulador.fijar(input.dataset.campo, input.value));
    }
    const sacudir = (sentido) => {
      this.#simulador.fijar("az", sentido * 15);
      setTimeout(() => this.#simulador.fijar("az", 0), 150);
    };
    document.getElementById("sim-arriba").addEventListener("click", () => sacudir(1));
    document.getElementById("sim-abajo").addEventListener("click", () => sacudir(-1));
    document.getElementById("simulador").hidden = false;
  }
}

new App().iniciar();
