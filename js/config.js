// Configuración pública de la aplicación 5.2 (sin claves ni tokens).
//
// Los códigos de comando NO se escriben aquí: se leen del catálogo real de la
// API (GET /vehiculos/{id}/comandos) y se buscan por nombre. Aquí solo va el
// nombre que cada gesto quiere disparar.

export const CONFIG = Object.freeze({
  API_BASE_URL: "https://quetzali-iot.duckdns.org",
  WS_BASE_URL: "wss://quetzali-iot.duckdns.org",
  VEHICLE_ID_POR_DEFECTO: 1,
  ORIGEN: "WEB-SENSORES",

  // Gesto → nombre del comando en el catálogo real.
  // null = el catálogo no tiene ese comando: el gesto queda bloqueado y se documenta.
  COMANDOS: Object.freeze({
    adelante: "AVANZAR",
    atras: "RETROCEDER",
    izquierda: "GIRAR_IZQUIERDA",
    derecha: "GIRAR_DERECHA",
    cabinaIzquierda: null,          // el catálogo no tiene giro de cabina
    cabinaDerecha: null,
    sacudirArriba: "SUBIR_BRAZO",   // no existe SUBIR_PALA; se usa el brazo más cercano
    sacudirAbajo: "BAJAR_BRAZO",
    detener: "DETENER",
  }),

  // Mecanismos que NO tienen gesto: se manejan con botones mantenidos
  MECANISMOS: Object.freeze([
    { nombre: "ABRIR_PALA", etiqueta: "Abrir pala" },
    { nombre: "CERRAR_PALA", etiqueta: "Cerrar pala" },
  ]),

  // Umbrales de la práctica (ajustables con pruebas en el teléfono)
  ZONA_MUERTA_ORUGAS_GRADOS: 10,
  ZONA_MUERTA_CABINA_GRADOS: 15,
  HISTERESIS_GRADOS: 3,
  ESTABILIDAD_MS: 250,
  UMBRAL_SACUDIDA_MS2: 5,
  BLOQUEO_SACUDIDA_MS: 800,
  PULSO_SIMULADO_MS: 500,
  FILTRO_GRAVEDAD: 0.9,           // paso bajo para estimar la gravedad
  INTERVALO_MUESTRA_MS: 50,       // no se envía un comando por cada muestra

  HTTP_TIMEOUT_MS: 8000,
  WS_RECONEXION_BASE_MS: 1000,
  WS_RECONEXION_MAX_MS: 15000,
});
