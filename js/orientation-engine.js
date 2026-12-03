// Motor de orientación: convierte alpha/beta/gamma en un candidato de gesto.
// Puro: no toca el DOM ni la red. Recibe muestras con tiempo monotónico (ms).
//
// Mapa (teléfono en posición normal):
//   beta relativo  hacia adelante  → adelante (AVANZAR)
//   beta relativo  hacia atrás     → atras (RETROCEDER)
//   gamma relativo a la izquierda  → izquierda (giro de orugas)
//   gamma relativo a la derecha    → derecha (giro de orugas)
//   alpha relativo (circular)      → cabinaIzquierda / cabinaDerecha
// Zona muerta, histéresis y estabilidad evitan falsas órdenes.

import { CONFIG } from "./config.js";

/** Diferencia circular de ángulos en −180…180°. */
export function diferenciaCircular(a, b) {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

export class OrientationEngine {
  #neutral = null;          // { alpha, beta, gamma } capturado al calibrar
  #actual = "neutral";      // candidato estable actual
  #candidato = null;        // candidato que espera la estabilidad
  #desde = 0;               // desde cuándo sostiene el candidato

  get calibrado() {
    return this.#neutral !== null;
  }

  /** Guarda la posición neutral (se llama con el teléfono quieto). */
  calibrar(muestra) {
    this.#neutral = { alpha: muestra.alpha, beta: muestra.beta, gamma: muestra.gamma };
    this.#actual = "neutral";
    this.#candidato = null;
  }

  /** Quita la calibración: sin neutral no hay gestos. */
  reiniciar() {
    this.#neutral = null;
    this.#actual = "neutral";
    this.#candidato = null;
  }

  /** Diferencias relativas al neutral (o null si no hay neutral o datos inválidos). */
  relativo(muestra) {
    if (!this.#neutral) return null;
    const { alpha, beta, gamma } = muestra;
    if (![alpha, beta, gamma].every((v) => typeof v === "number" && Number.isFinite(v))) return null;
    return {
      alpha: diferenciaCircular(alpha, this.#neutral.alpha),
      beta: beta - this.#neutral.beta,
      gamma: gamma - this.#neutral.gamma,
    };
  }

  /**
   * Procesa una muestra y devuelve el gesto estable actual:
   * "neutral" | "adelante" | "atras" | "izquierda" | "derecha" |
   * "cabinaIzquierda" | "cabinaDerecha" | "conflicto" | "invalido".
   */
  procesar(muestra) {
    const r = this.relativo(muestra);
    if (!r) return "invalido";

    const crudo = this.#clasificar(r);
    const t = muestra.t;

    // Histéresis: para salir de un gesto hay que volver más cerca del neutral
    if (this.#actual !== "neutral" && this.#actual !== "conflicto" && crudo === "neutral") {
      // se mantiene el gesto activo hasta cruzar la zona muerta menos la histéresis
      if (this.#dentroDeHisteresis(r, this.#actual)) return this.#fijar(this.#actual, t);
    }

    if (crudo === this.#actual) {
      this.#candidato = null;
      return this.#actual;
    }
    if (crudo !== this.#candidato) {
      this.#candidato = crudo;
      this.#desde = t;
    }
    // Estabilidad: el candidato debe sostenerse ESTABILIDAD_MS antes de cambiar
    if (t - this.#desde >= CONFIG.ESTABILIDAD_MS || crudo === "conflicto") {
      return this.#fijar(crudo, t);
    }
    return this.#actual;
  }

  #fijar(gesto, t) {
    if (gesto !== this.#actual) {
      this.#actual = gesto;
      this.#candidato = null;
      this.#desde = t;
    }
    return this.#actual;
  }

  #clasificar(r) {
    const zonaOrugas = CONFIG.ZONA_MUERTA_ORUGAS_GRADOS;
    const zonaCabina = CONFIG.ZONA_MUERTA_CABINA_GRADOS;
    const enBeta = Math.abs(r.beta) >= zonaOrugas;
    const enGamma = Math.abs(r.gamma) >= zonaOrugas;
    const enAlpha = Math.abs(r.alpha) >= zonaCabina;

    // Inclinación (beta/gamma) y rotación (alpha) a la vez: conflicto → DETENER
    const inclinado = enBeta || enGamma;
    if (inclinado && enAlpha) return "conflicto";
    if (inclinado) {
      if (enBeta && enGamma) return "conflicto";
      if (enBeta) return r.beta > 0 ? "adelante" : "atras";
      return r.gamma > 0 ? "derecha" : "izquierda";
    }
    if (enAlpha) return r.alpha > 0 ? "cabinaDerecha" : "cabinaIzquierda";
    return "neutral";
  }

  #dentroDeHisteresis(r, gesto) {
    const h = CONFIG.HISTERESIS_GRADOS;
    const zona = gesto.startsWith("cabina") ? CONFIG.ZONA_MUERTA_CABINA_GRADOS : CONFIG.ZONA_MUERTA_ORUGAS_GRADOS;
    const valor = gesto === "adelante" || gesto === "atras" ? r.beta
      : gesto === "izquierda" || gesto === "derecha" ? r.gamma : r.alpha;
    return Math.abs(valor) > zona - h;
  }
}
