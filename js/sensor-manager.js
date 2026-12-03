// Capa de sensores del teléfono (DeviceOrientationEvent + DeviceMotionEvent).
//
// Entrega muestras normalizadas con tiempo monotónico (performance.now()):
//   { t, alpha, beta, gamma, aceleracion: {x,y,z}|null, incluyeGravedad: {x,y,z}|null }
// Los motores de gesto reciben solo esto; no conocen el navegador.
//
// Requisitos del navegador: contexto HTTPS (GitHub Pages) y, en iOS, permiso
// pedido desde un gesto del usuario (requestPermission).

export const ESTADO_SENSOR = Object.freeze({
  DESACTIVADO: "desactivado",
  ACTIVO: "activo",
  SIN_API: "sin-api",
  DENEGADO: "denegado",
  NO_HTTPS: "no-https",
  SIN_DATOS: "sin-datos",
});

/** Gira ejes según la orientación de pantalla para que beta/gamma sigan al teléfono. */
export class NormalizadorOrientacion {
  static angulo() {
    const angulo = globalThis.screen?.orientation?.angle ?? globalThis.orientation ?? 0;
    return ((angulo % 360) + 360) % 360;
  }

  static aplicar({ alpha, beta, gamma }, angulo = NormalizadorOrientacion.angulo()) {
    if (angulo === 90) return { alpha, beta: gamma, gamma: -beta };
    if (angulo === 270 || angulo === -90) return { alpha, beta: -gamma, gamma: beta };
    if (angulo === 180) return { alpha, beta: -beta, gamma: -gamma };
    return { alpha, beta, gamma };
  }
}

/** Fuente real: escucha los eventos del teléfono. */
export class SensorManager {
  #onMuestra;
  #onEstado;
  #orientacion = null;     // última orientación recibida (grados)
  #movimiento = null;      // última aceleración recibida
  #escuchando = false;
  #ultimoMovimiento = 0;   // para marcar datos atrasados
  #manejarOrientacion = (e) => this.#orientacionRecibida(e);
  #manejarMovimiento = (e) => this.#movimientoRecibido(e);

  /**
   * @param {{onMuestra: (m: object) => void, onEstado: (e: string, detalle?: string) => void}} opciones
   */
  constructor({ onMuestra, onEstado }) {
    this.#onMuestra = onMuestra;
    this.#onEstado = onEstado;
  }

  /** ¿Existe la API en este navegador? */
  static disponible() {
    return typeof globalThis.DeviceOrientationEvent === "function";
  }

  /** ¿Estamos en un contexto seguro (HTTPS o localhost)? */
  static contextoSeguro() {
    return globalThis.isSecureContext === true;
  }

  /**
   * Pide permiso con un gesto del usuario (iOS 13+). En otros navegadores no hace falta.
   * @returns {Promise<"concedido"|"denegado"|"no-requerido">}
   */
  async pedirPermiso() {
    const orientacion = globalThis.DeviceOrientationEvent;
    const movimiento = globalThis.DeviceMotionEvent;
    const pedir = async (api) => {
      if (api && typeof api.requestPermission === "function") {
        return (await api.requestPermission()) === "granted";
      }
      return null;
    };
    const resultados = [await pedir(orientacion), await pedir(movimiento)].filter((r) => r !== null);
    if (resultados.length === 0) return "no-requerido";
    return resultados.every(Boolean) ? "concedido" : "denegado";
  }

  start() {
    if (this.#escuchando) return;
    if (!SensorManager.disponible()) return this.#onEstado(ESTADO_SENSOR.SIN_API);
    if (!SensorManager.contextoSeguro()) return this.#onEstado(ESTADO_SENSOR.NO_HTTPS);
    this.#escuchando = true;
    globalThis.addEventListener("deviceorientation", this.#manejarOrientacion);
    globalThis.addEventListener("devicemotion", this.#manejarMovimiento);
    this.#onEstado(ESTADO_SENSOR.ACTIVO);
  }

  stop() {
    if (!this.#escuchando) return;
    this.#escuchando = false;
    globalThis.removeEventListener("deviceorientation", this.#manejarOrientacion);
    globalThis.removeEventListener("devicemotion", this.#manejarMovimiento);
    this.#orientacion = null;
    this.#movimiento = null;
    this.#onEstado(ESTADO_SENSOR.DESACTIVADO);
  }

  get activo() {
    return this.#escuchando;
  }

  #orientacionRecibida(evento) {
    const { alpha, beta, gamma } = evento;
    if ([alpha, beta, gamma].some((v) => v === null || !Number.isFinite(v))) return;
    this.#orientacion = NormalizadorOrientacion.aplicar({ alpha, beta, gamma });
    this.#emitir();
  }

  #movimientoRecibido(evento) {
    const acc = evento.acceleration;
    const grav = evento.accelerationIncludingGravity;
    const aceleracion = acc && [acc.x, acc.y, acc.z].every(Number.isFinite) ? { x: acc.x, y: acc.y, z: acc.z } : null;
    const incluyeGravedad = grav && [grav.x, grav.y, grav.z].every(Number.isFinite) ? { x: grav.x, y: grav.y, z: grav.z } : null;
    this.#movimiento = { aceleracion, incluyeGravedad };
    this.#ultimoMovimiento = performance.now();
    this.#emitir();
  }

  #emitir() {
    if (!this.#orientacion) return;
    const t = performance.now();
    // Si el movimiento no llega (o está atrasado) se entrega sin aceleración: la sacudida se pausa
    const movimientoFresco = this.#movimiento && t - this.#ultimoMovimiento < 500;
    this.#onMuestra({
      t,
      ...this.#orientacion,
      aceleracion: movimientoFresco ? this.#movimiento.aceleracion : null,
      incluyeGravedad: movimientoFresco ? this.#movimiento.incluyeGravedad : null,
    });
  }
}

/**
 * Fuente simulada para escritorio (solo local): mismas muestras que el teléfono,
 * controladas con sliders. Permite probar la lógica sin sensores.
 */
export class SimulatedSensorSource {
  #onMuestra;
  #onEstado;
  #estado = { alpha: 0, beta: 0, gamma: 0, ax: 0, ay: 0, az: 0 };
  #intervalo = null;

  constructor({ onMuestra, onEstado }) {
    this.#onMuestra = onMuestra;
    this.#onEstado = onEstado;
  }

  get activo() {
    return this.#intervalo !== null;
  }

  /** Cambia un valor simulado: alpha, beta, gamma, ax, ay o az. */
  fijar(campo, valor) {
    this.#estado[campo] = Number(valor);
  }

  start() {
    if (this.#intervalo) return;
    this.#intervalo = setInterval(() => this.#emitir(), 50);
    this.#onEstado(ESTADO_SENSOR.ACTIVO);
  }

  stop() {
    if (!this.#intervalo) return;
    clearInterval(this.#intervalo);
    this.#intervalo = null;
    this.#onEstado(ESTADO_SENSOR.DESACTIVADO);
  }

  #emitir() {
    const e = this.#estado;
    // Gravedad de reposo: el eje Z apunta hacia arriba cuando el teléfono está plano
    this.#onMuestra({
      t: performance.now(),
      alpha: e.alpha,
      beta: e.beta,
      gamma: e.gamma,
      aceleracion: { x: e.ax, y: e.ay, z: e.az },
      incluyeGravedad: { x: e.ax, y: e.ay, z: e.az + 9.81 },
    });
  }
}
