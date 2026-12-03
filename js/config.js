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

  // Movimientos del carrito con el teléfono horizontal (volante).
  // Encender/apagar y sonido NO son gestos: van en botones de un toque (BOTONES_UNICOS).
  // null = el catálogo no tiene ese comando: el gesto queda bloqueado y se documenta.
  COMANDOS: Object.freeze({
    adelante: "AVANZAR",            // parte de arriba del teléfono hacia afuera
    atras: "RETROCEDER",            // parte de arriba hacia ti
    izquierda: "GIRAR_IZQUIERDA",   // girar el volante a la izquierda
    derecha: "GIRAR_DERECHA",       // girar el volante a la derecha
    sacudirArriba: "SUBIR_BRAZO",   // sacudir hacia arriba: no existe SUBIR_PALA
    sacudirAbajo: "BAJAR_BRAZO",    // sacudir hacia abajo: no existe BAJAR_PALA
    cabinaDerecha: "ABRIR_PALA",    // sacudir a la derecha (nombre exigido por el catálogo de la API)
    cabinaIzquierda: "CERRAR_PALA", // sacudir a la izquierda (nombre exigido por el catálogo de la API)
    detener: "DETENER",
  }),

  // Nombre para mostrar en pantalla, consola y WSS
  ETIQUETAS_CABINA: Object.freeze({
    cabinaDerecha: "cabina derecha",
    cabinaIzquierda: "cabina izquierda",
  }),

  // Botones de un toque (no son movimiento): encender/apagar y sonido
  BOTONES_UNICOS: Object.freeze([
    { nombre: "ENCENDER_APAGAR", etiqueta: "Encender / apagar", icono: "bi-power" },
    { nombre: "SONIDO", etiqueta: "Sonido", icono: "bi-volume-up" },
  ]),

  // Umbrales (ajustables con pruebas en el teléfono)
  ZONA_VOLANTE_GRADOS: 15,        // giro del volante antes de girar
  ZONA_INCLINACION_GRADOS: 20,    // inclinación antes de avanzar/retroceder
  HISTERESIS_GRADOS: 3,
  ESTABILIDAD_MS: 250,
  UMBRAL_SACUDIDA_MS2: 3.5,       // antes 5: con 5 costaba detectar las sacudidas
  BLOQUEO_SACUDIDA_MS: 800,
  PULSO_SIMULADO_MS: 500,
  FILTRO_GRAVEDAD: 0.9,           // paso bajo para estimar la gravedad
  // Si al probar en el teléfono el sentido sale al revés, cambia el valor aquí
  INVERTIR_GIRO: false,
  INVERTIR_INCLINACION: false,
  INVERTIR_CABINA: false,

  HTTP_TIMEOUT_MS: 8000,
  WS_RECONEXION_BASE_MS: 1000,
  WS_RECONEXION_MAX_MS: 15000,
});

/**
 * Nombre para mostrar de un comando del catálogo. Busca el gesto que usa ese nombre
 * y devuelve su etiqueta; si no tiene, devuelve el nombre tal cual.
 */
export function etiquetaComando(nombre) {
  const gesto = Object.keys(CONFIG.COMANDOS).find((g) => CONFIG.COMANDOS[g] === nombre);
  return (gesto && CONFIG.ETIQUETAS_CABINA[gesto]) ?? nombre;
}
