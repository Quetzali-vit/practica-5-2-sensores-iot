// Cliente REST de la API en AWS (mismo contrato que CONTROL 4.x).
// GET solo consulta; el comando se envía con POST y JSON documentado.

import { CONFIG } from "./config.js";

export class ErrorApi extends Error {
  constructor(mensaje, status = 0) {
    super(mensaje);
    this.name = "ErrorApi";
    this.status = status;
  }
}

/** Guarda el token de la sesión solo en la pestaña (sessionStorage). */
export class TokenStore {
  static #LLAVE = "sensores-iot:token";

  static leer() {
    try {
      return sessionStorage.getItem(TokenStore.#LLAVE) || "";
    } catch {
      return "";
    }
  }

  static guardar(token) {
    try {
      sessionStorage.setItem(TokenStore.#LLAVE, token);
    } catch {
      // sin almacenamiento la sesión dura solo esta carga
    }
  }

  static borrar() {
    try {
      sessionStorage.removeItem(TokenStore.#LLAVE);
    } catch {
      // nada que borrar
    }
  }
}

export class ApiClient {
  #base;
  #token;

  constructor({ baseUrl = CONFIG.API_BASE_URL, token = "" } = {}) {
    this.#base = baseUrl;
    this.#token = token;
  }

  set token(valor) {
    this.#token = valor || "";
  }

  get conSesion() {
    return this.#token !== "";
  }

  /** Solicitud con timeout. Lanza ErrorApi con el código HTTP si no es exitosa. */
  async #solicitar(ruta, { metodo = "GET", cuerpo, sinSesion = false } = {}) {
    const encabezados = { Accept: "application/json" };
    if (cuerpo !== undefined) encabezados["Content-Type"] = "application/json";
    if (!sinSesion && this.#token) encabezados.Authorization = `Bearer ${this.#token}`;

    const control = new AbortController();
    const temporizador = setTimeout(() => control.abort(), CONFIG.HTTP_TIMEOUT_MS);
    let respuesta;
    try {
      respuesta = await fetch(`${this.#base}${ruta}`, {
        method: metodo,
        headers: encabezados,
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        signal: control.signal,
        cache: "no-store",
      });
    } catch (error) {
      if (error?.name === "AbortError") throw new ErrorApi("La API no respondió a tiempo");
      throw new ErrorApi("Sin conexión con la API");
    } finally {
      clearTimeout(temporizador);
    }

    let datos = null;
    const texto = await respuesta.text();
    if (texto) {
      try {
        datos = JSON.parse(texto);
      } catch {
        throw new ErrorApi("La API respondió algo que no es JSON", respuesta.status);
      }
    }
    if (!respuesta.ok) {
      const detalle = typeof datos?.detail === "string" ? datos.detail : `HTTP ${respuesta.status}`;
      throw new ErrorApi(detalle, respuesta.status);
    }
    return datos;
  }

  /** POST /auth/login → { token, usuario }. Las credenciales las escribe la persona. */
  login(correo, contrasena) {
    return this.#solicitar("/auth/login", { metodo: "POST", cuerpo: { correo, contrasena }, sinSesion: true });
  }

  /** POST /auth/logout → cierra la sesión en el servidor. */
  logout() {
    return this.#solicitar("/auth/logout", { metodo: "POST" });
  }

  /** GET /auth/yo → quién es la persona según el token. */
  yo() {
    return this.#solicitar("/auth/yo");
  }

  /** GET /vehiculos/{id}/comandos → catálogo real (código y nombre). */
  async catalogo(idVehiculo) {
    const datos = await this.#solicitar(`/vehiculos/${idVehiculo}/comandos`);
    if (!Array.isArray(datos)) throw new ErrorApi("El catálogo no es una lista");
    return datos.filter((c) => c && Number.isInteger(c.codigo) && typeof c.nombre === "string");
  }

  /** GET /vehiculos/{id}/estado → último estado reportado. */
  estado(idVehiculo) {
    return this.#solicitar(`/vehiculos/${idVehiculo}/estado`);
  }

  /** GET / → estado del servicio (API en línea). */
  servicio() {
    return this.#solicitar("/", { sinSesion: true });
  }

  /** GET /salud → diagnóstico de Amazon RDS (503 si no responde). */
  salud() {
    return this.#solicitar("/salud", { sinSesion: true });
  }

  /** POST /vehiculos/{id}/movimientos → solicitud de comando (no es confirmación física). */
  enviarComando(idVehiculo, codigo) {
    return this.#solicitar(`/vehiculos/${idVehiculo}/movimientos`, {
      metodo: "POST", cuerpo: { codigo, origen: CONFIG.ORIGEN },
    });
  }
}
