// Cliente WSS de la app 5.2: observa eventos del vehículo (solo lectura).
// Reconexión con espera creciente y límite. Filtra por vehículo.
// Un evento WSS confirma que el servidor lo publicó; no confirma movimiento físico.

import { CONFIG } from "./config.js";

export class WsClient {
  #onEstado;
  #onEvento;
  #url = "";
  #socket = null;
  #intentos = 0;
  #detenido = true;
  #temporizador = null;

  /**
   * @param {{onEstado: (estado: string, detalle?: string) => void, onEvento: (evento: object) => void}} opciones
   */
  constructor({ onEstado, onEvento }) {
    this.#onEstado = onEstado;
    this.#onEvento = onEvento;
  }

  /** Abre la sesión WSS del vehículo con el token de la persona. */
  conectar(idVehiculo, token) {
    this.cerrar();
    this.#url = `${CONFIG.WS_BASE_URL}/ws/vehiculos/${idVehiculo}?token=${encodeURIComponent(token)}`;
    this.#detenido = false;
    this.#intentos = 0;
    this.#abrir(idVehiculo);
  }

  cerrar() {
    this.#detenido = true;
    clearTimeout(this.#temporizador);
    const socket = this.#socket;
    this.#socket = null;
    try {
      socket?.close(1000, "Cierre de la página");
    } catch {
      // ya estaba cerrado
    }
    this.#onEstado("desconectado");
  }

  #abrir(idVehiculo) {
    this.#onEstado(this.#intentos === 0 ? "conectando" : "reconectando");
    let socket;
    try {
      socket = new WebSocket(this.#url);
    } catch {
      return this.#programarReintento(idVehiculo);
    }
    this.#socket = socket;

    socket.addEventListener("open", () => {
      this.#intentos = 0;
      this.#onEstado("en_linea");
    });
    socket.addEventListener("message", (mensaje) => {
      let evento;
      try {
        evento = JSON.parse(mensaje.data);
      } catch {
        return; // mensaje no JSON: se ignora
      }
      // Solo eventos de esta unidad (el servidor también puede mandar pong)
      if (evento.id_vehiculo !== undefined && evento.id_vehiculo !== idVehiculo) return;
      this.#onEvento(evento);
    });
    socket.addEventListener("error", () => {
      // El cierre llega después y programa el reintento
    });
    socket.addEventListener("close", (cierre) => {
      if (this.#socket !== socket) return; // cierre de un socket viejo
      this.#socket = null;
      if (this.#detenido) return;
      if (cierre.code === 4401 || cierre.code === 4403 || cierre.code === 4404) {
        this.#detenido = true;
        this.#onEstado("desconectado", "Sin permiso para esta unidad o sesión vencida");
        return;
      }
      this.#programarReintento(idVehiculo);
    });
  }

  #programarReintento(idVehiculo) {
    this.#intentos += 1;
    const espera = Math.min(CONFIG.WS_RECONEXION_BASE_MS * 2 ** (this.#intentos - 1), CONFIG.WS_RECONEXION_MAX_MS);
    this.#onEstado("reconectando", `Reintento en ${Math.round(espera / 1000)} s`);
    clearTimeout(this.#temporizador);
    this.#temporizador = setTimeout(() => this.#abrir(idVehiculo), espera);
  }
}
