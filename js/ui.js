// Vista: pinta lecturas, estados y consola. No decide nada: solo muestra lo que
// recibe y reenvía los clics a los callbacks de la aplicación.
// Todo texto que viene de la red o de mensajes remotos se escribe con textContent.

const HORA = new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export class Ui {
  #elementos = {};
  #callbacks;
  #hold = null;

  /**
   * @param {{
   *   onActivar: () => void, onCalibrar: () => void, onSimular: () => void,
   *   onHabilitar: (activo: boolean) => void, onDetener: () => void,
   *   onModo: (modo: "local"|"enviar") => void, onLogin: (correo: string, contrasena: string) => void,
   *   onSalir: () => void, onMecanismo: (nombre: string, activo: boolean) => void,
   * }} callbacks
   */
  constructor(callbacks) {
    this.#callbacks = callbacks;
    const $ = (id) => document.getElementById(id);
    this.#elementos = {
      telefono: $("telefono"), telefonoGesto: $("telefono-gesto"), brujula: $("brujula"),
      alpha: $("lect-alpha"), beta: $("lect-beta"), gamma: $("lect-gamma"),
      ax: $("lect-ax"), ay: $("lect-ay"), az: $("lect-az"),
      sensoresNota: $("sensores-nota"),
      indSensores: $("ind-sensores"), indWs: $("ind-ws"), indApi: $("ind-api"), indRds: $("ind-rds"),
      btnActivar: $("btn-activar"), btnCalibrar: $("btn-calibrar"), btnSimular: $("btn-simular"),
      btnHabilitar: $("btn-habilitar"), btnDetener: $("btn-detener"),
      modoLocal: $("modo-local"), modoEnviar: $("modo-enviar"),
      estadoApp: $("estado-app"), gestoActual: $("gesto-actual"), comandoActual: $("comando-actual"),
      httpActual: $("http-actual"), wssActual: $("wss-actual"),
      formLogin: $("form-login"), loginCorreo: $("login-correo"), loginContrasena: $("login-contrasena"),
      btnLogin: $("btn-login"), btnSalir: $("btn-salir"), sesionEstado: $("sesion-estado"),
      unidadNombre: $("unidad-nombre"), consola: $("consola"), mecanismosLista: $("mecanismos-lista"),
    };
    this.#enlazar();
  }

  // =================================================================
  // Lecturas y gesto
  // =================================================================
  /** Muestra ángulos y aceleración; la figura del teléfono sigue la inclinación. */
  pintarMuestra(muestra) {
    const e = this.#elementos;
    const fmt = (v, d = 1) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(d) : "—");
    e.alpha.textContent = fmt(muestra.alpha);
    e.beta.textContent = fmt(muestra.beta);
    e.gamma.textContent = fmt(muestra.gamma);
    const a = muestra.aceleracion;
    e.ax.textContent = fmt(a?.x, 2);
    e.ay.textContent = fmt(a?.y, 2);
    e.az.textContent = fmt(a?.z, 2);
    // Visual: beta inclina en X, gamma en Y; alpha gira la brújula
    const inclinX = Math.max(-45, Math.min(45, muestra.beta ?? 0));
    const inclinY = Math.max(-45, Math.min(45, muestra.gamma ?? 0));
    e.telefono.style.transform = `rotateX(${-inclinX}deg) rotateY(${inclinY}deg)`;
    e.brujula.style.transform = `rotate(${muestra.alpha ?? 0}deg)`;
  }

  pintarSinDatos() {
    for (const k of ["alpha", "beta", "gamma", "ax", "ay", "az"]) this.#elementos[k].textContent = "—";
    this.#elementos.telefono.style.transform = "";
    this.#elementos.brujula.style.transform = "";
  }

  pintarGesto(gesto, comando) {
    const nombre = {
      neutral: "Neutral", adelante: "Adelante", atras: "Atrás", izquierda: "Orugas izquierda",
      derecha: "Orugas derecha", cabinaIzquierda: "Cabina izquierda", cabinaDerecha: "Cabina derecha",
      sacudirArriba: "Sacudida arriba", sacudirAbajo: "Sacudida abajo",
      conflicto: "Conflicto", invalido: "Dato inválido",
    }[gesto] ?? gesto ?? "—";
    this.#elementos.gestoActual.textContent = nombre;
    this.#elementos.telefonoGesto.textContent = nombre;
    this.#elementos.telefono.dataset.estado = gesto === "neutral" ? "neutro"
      : gesto === "conflicto" || gesto === "invalido" ? "error" : "activo";
    // Sin comando nuevo se conserva el último: se pinta en cada muestra y no debe borrarse
    if (comando !== undefined) this.#elementos.comandoActual.textContent = comando ?? "—";
  }

  pintarHttp(texto, tono = "") {
    this.#elementos.httpActual.textContent = texto;
    this.#elementos.httpActual.dataset.tono = tono;
  }

  pintarWss(texto) {
    this.#elementos.wssActual.textContent = texto;
  }

  pintarEstadoApp(estado, armado = false) {
    const el = this.#elementos.estadoApp;
    el.textContent = estado;
    el.dataset.estado = estado.toLowerCase();
    this.#elementos.btnHabilitar.classList.toggle("activo", armado);
  }

  /** Estado de los sensores (activo, denegado, sin API, no HTTPS…). */
  pintarSensores(estado, detalle = "") {
    const textos = {
      desactivado: ["Desactivados", "neutro"], activo: ["Activos", "ok"],
      "sin-api": ["No disponibles en este navegador", "error"], denegado: ["Permiso denegado", "error"],
      "no-https": ["Requiere HTTPS", "error"], "sin-datos": ["Sin datos", "aviso"],
    };
    const [texto, tono] = textos[estado] ?? ["Desconocido", "neutro"];
    this.#pintarChip(this.#elementos.indSensores, "Sensores", texto + (detalle ? ` · ${detalle}` : ""), tono);
    this.#elementos.btnCalibrar.disabled = estado !== "activo";
    this.#elementos.sensoresNota.textContent = estado === "no-https"
      ? "Los sensores solo funcionan en HTTPS. Abre la página publicada en GitHub Pages desde el teléfono."
      : "Los sensores se leen solo con el teléfono, en HTTPS.";
  }

  pintarWsChip(estado, detalle = "") {
    const textos = {
      conectando: ["Conectando", "aviso"], en_linea: ["En línea", "ok"],
      reconectando: ["Reconectando", "aviso"], desconectado: ["Desconectado", "error"],
    };
    const [texto, tono] = textos[estado] ?? ["Sin verificar", "neutro"];
    this.#pintarChip(this.#elementos.indWs, "WSS", texto + (detalle ? ` · ${detalle}` : ""), tono);
  }

  /** Diagnóstico real de API y RDS; si no hay dato se muestra «Sin verificar». */
  pintarDiagnostico(clave, estado) {
    const el = clave === "api" ? this.#elementos.indApi : this.#elementos.indRds;
    const etiqueta = clave === "api" ? "API AWS" : "RDS";
    const textos = { ok: ["Disponible", "ok"], error: ["No disponible", "error"], sin: ["Sin verificar", "neutro"] };
    const [texto, tono] = textos[estado] ?? textos.sin;
    this.#pintarChip(el, etiqueta, texto, tono);
  }

  #pintarChip(el, etiqueta, texto, tono) {
    el.dataset.tono = tono;
    el.querySelector("b").textContent = texto;
  }

  // =================================================================
  // Sesión y consola
  // =================================================================
  pintarSesion({ conectada, correo = "", unidad = "" }) {
    const e = this.#elementos;
    e.btnSalir.hidden = !conectada;
    e.btnLogin.hidden = conectada;
    e.loginCorreo.disabled = conectada;
    e.loginContrasena.disabled = conectada;
    e.sesionEstado.textContent = conectada ? `Sesión: ${correo}` : "Sin sesión (solo lectura de sensores)";
    e.unidadNombre.textContent = unidad || "ID 1 (por defecto)";
  }

  setCargandoLogin(cargando) {
    this.#elementos.btnLogin.disabled = cargando;
  }

  setMensajeLogin(texto) {
    this.#elementos.sesionEstado.textContent = texto;
  }

  setHabilitarPermitido(permitido) {
    this.#elementos.btnHabilitar.disabled = !permitido;
  }

  setBotonesActivar(activo) {
    this.#elementos.btnActivar.innerHTML = "";
    const icono = document.createElement("i");
    icono.className = "bi bi-power";
    this.#elementos.btnActivar.append(icono, activo ? " Desactivar sensores" : " Activar sensores");
  }

  mostrarSimulador(visible) {
    this.#elementos.btnSimular.hidden = !visible;
  }

  /** Agrega una línea a la consola con hora. Texto siempre con textContent. */
  log(mensaje, tono = "") {
    const fila = document.createElement("li");
    fila.dataset.tono = tono;
    const hora = document.createElement("time");
    hora.textContent = HORA.format(new Date());
    const texto = document.createElement("span");
    texto.textContent = mensaje;
    fila.append(hora, " ", texto);
    const consola = this.#elementos.consola;
    consola.append(fila);
    while (consola.children.length > 80) consola.firstElementChild.remove();
    consola.scrollTop = consola.scrollHeight;
  }

  // =================================================================
  // Mecanismos (botones mantenidos)
  // =================================================================
  /** Dibuja un botón mantenido por mecanismo del catálogo (nombre legible + comando real). */
  montarMecanismos(lista) {
    const cont = this.#elementos.mecanismosLista;
    cont.replaceChildren();
    for (const { nombre, etiqueta, disponible } of lista) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-sm btn-outline-light";
      b.dataset.comando = nombre;
      b.disabled = !disponible;
      b.textContent = etiqueta;
      b.title = disponible ? `${etiqueta}: ${nombre}` : "Inicia sesión para cargar el catálogo de la unidad";
      b.addEventListener("pointerdown", (e) => { e.preventDefault(); this.#callbacks.onMecanismo(nombre, true); });
      for (const fin of ["pointerup", "pointerleave", "pointercancel"]) {
        b.addEventListener(fin, () => this.#callbacks.onMecanismo(nombre, false));
      }
      cont.append(b);
    }
  }

  // =================================================================
  // Eventos
  // =================================================================
  #enlazar() {
    const e = this.#elementos;
    const c = this.#callbacks;
    e.btnActivar.addEventListener("click", () => c.onActivar());
    e.btnCalibrar.addEventListener("click", () => c.onCalibrar());
    e.btnSimular.addEventListener("click", () => c.onSimular());
    e.btnDetener.addEventListener("click", () => c.onDetener());
    e.modoLocal.addEventListener("change", () => c.onModo("local"));
    e.modoEnviar.addEventListener("change", () => c.onModo("enviar"));
    e.formLogin.addEventListener("submit", (ev) => {
      ev.preventDefault();
      c.onLogin(e.loginCorreo.value.trim(), e.loginContrasena.value);
      e.loginContrasena.value = "";
    });
    e.btnSalir.addEventListener("click", () => c.onSalir());

    // Habilitación mantenida: solo mientras el dedo o el mouse está presionado
    const iniciar = (ev) => {
      if (e.btnHabilitar.disabled) return;
      ev.preventDefault();
      this.#hold = true;
      c.onHabilitar(true);
    };
    const terminar = () => {
      if (!this.#hold) return;
      this.#hold = false;
      c.onHabilitar(false);
    };
    e.btnHabilitar.addEventListener("pointerdown", iniciar);
    for (const fin of ["pointerup", "pointerleave", "pointercancel"]) e.btnHabilitar.addEventListener(fin, terminar);
    e.btnHabilitar.addEventListener("keydown", (ev) => { if ((ev.key === " " || ev.key === "Enter") && !ev.repeat) iniciar(ev); });
    e.btnHabilitar.addEventListener("keyup", (ev) => { if (ev.key === " " || ev.key === "Enter") terminar(); });
    e.btnHabilitar.addEventListener("blur", terminar);

    // DETENER por teclado: Escape siempre detiene
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && !ev.repeat) c.onDetener();
    });
  }

  get modo() {
    return this.#elementos.modoEnviar.checked ? "enviar" : "local";
  }
}
