// Motor de sacudidas: detecta el movimiento vertical del teléfono.
// Puro: no toca el DOM ni la red.
//
// 1) GravityProjector: proyecta la aceleración sobre el eje vertical del mundo.
//    Si el navegador no da datos fiables, devuelve null y las sacudidas se
//    deshabilitan (regla 4.4: nunca habilitar con datos inválidos).
// 2) ShakeEngine: reconoce la PRIMERA fase del gesto (arriba o abajo). Al
//    reconocerla bloquea el gesto durante BLOQUEO_SACUDIDA_MS, así que el
//    frenado contrario no genera una segunda orden.

import { CONFIG } from "./config.js";

export class GravityProjector {
  #g = null; // estimación de gravedad en ejes del dispositivo

  /**
   * @param {{incluyeGravedad?: {x,y,z}|null, aceleracion?: {x,y,z}|null}} muestra
   * @returns {number|null} aceleración vertical en m/s² (positiva = hacia arriba) o null
   */
  procesar(muestra) {
    const incl = muestra.incluyeGravedad;
    const hayIncl = Boolean(incl) && [incl.x, incl.y, incl.z].every(Number.isFinite);
    if (hayIncl) {
      // Solo se actualiza la gravedad cuando la lectura total parece reposo (~9.8 m/s²).
      // Durante una sacudida la lectura sube y NO debe contaminar la estimación.
      const modIncl = Math.hypot(incl.x, incl.y, incl.z);
      if (modIncl >= 7 && modIncl <= 12) {
        const k = CONFIG.FILTRO_GRAVEDAD;
        this.#g = this.#g
          ? { x: k * this.#g.x + (1 - k) * incl.x, y: k * this.#g.y + (1 - k) * incl.y, z: k * this.#g.z + (1 - k) * incl.z }
          : { ...incl };
      } else if (!this.#g) {
        return null; // sin una gravedad inicial fiable no hay referencia vertical
      }
    }
    if (!this.#g) return null;

    // Lineal: la que da el sensor (sin gravedad); si no existe, se resta la gravedad estimada
    const lineal = muestra.aceleracion ?? (hayIncl ? {
      x: incl.x - this.#g.x, y: incl.y - this.#g.y, z: incl.z - this.#g.z,
    } : null);
    if (!lineal || ![lineal.x, lineal.y, lineal.z].every(Number.isFinite)) return null;

    // La gravedad debe ser razonable (~9.8 m/s²); si no, la estimación no sirve
    const mod = Math.hypot(this.#g.x, this.#g.y, this.#g.z);
    if (mod < 7 || mod > 12) return null;
    return (lineal.x * this.#g.x + lineal.y * this.#g.y + lineal.z * this.#g.z) / mod;
  }

  reiniciar() {
    this.#g = null;
  }
}

export class ShakeEngine {
  #bloqueadoHasta = 0;

  /** true mientras el gesto está bloqueado: la orientación se suspende. */
  ocupado(t) {
    return t < this.#bloqueadoHasta;
  }

  /**
   * @param {{t:number, vertical:number|null}} muestra
   * @returns {"arriba"|"abajo"|null} sacudida reconocida en este instante
   */
  procesar({ t, vertical }) {
    if (typeof vertical !== "number" || !Number.isFinite(vertical)) return null;
    if (t < this.#bloqueadoHasta) return null;
    if (vertical > CONFIG.UMBRAL_SACUDIDA_MS2) return this.#reconocer(t, "arriba");
    if (vertical < -CONFIG.UMBRAL_SACUDIDA_MS2) return this.#reconocer(t, "abajo");
    return null;
  }

  #reconocer(t, sentido) {
    this.#bloqueadoHasta = t + CONFIG.BLOQUEO_SACUDIDA_MS;
    return sentido;
  }

  reiniciar() {
    this.#bloqueadoHasta = 0;
  }
}
