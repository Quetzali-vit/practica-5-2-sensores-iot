# Práctica 5.2 · Electrónica sensorial para IoT

Aplicación web **independiente** que usa el teléfono como **volante**: girar, inclinar y sacudir el
teléfono (sensores de movimiento) mueve la excavadora IoT a través de la API FastAPI en AWS
(REST + WSS, base de datos MySQL en Amazon RDS). **No se toca ningún botón para mover.**

- Página publicada (HTTPS, GitHub Pages): https://quetzali-vit.github.io/practica-5-2-sensores-iot/
- Repositorio: https://github.com/Quetzali-vit/practica-5-2-sensores-iot

> La aplicación **no** modifica CONTROL (4.x) ni la práctica 5.1, **no** conecta hardware
> y **no** crea backend ni base de datos. Se integrará con CONTROL después (ver «Integración futura»).

## Ejecutar

- Con teléfono: abre la URL HTTPS publicada en el navegador del teléfono (Android/Chrome o iOS/Safari),
  pulsa **Activar sensores** (iOS pide permiso en ese momento), pon el teléfono **horizontal, como volante**,
  quieto, y pulsa **Calibrar**. Después solo hay que mover el teléfono.
- Sin teléfono: `py pruebas/servidor_sin_cache.py 5530` y usa el **simulador de escritorio** (solo local).
- Pruebas unitarias: abre `pruebas/pruebas.html` (36 pruebas, sin sensores ni red).

Dependencias: Bootstrap 5.3.3 y Bootstrap Icons 1.11.3 desde jsDelivr, con SRI. Sin frameworks.

## Cómo se controla

| Movimiento del teléfono (horizontal) | Acción | Comando del catálogo |
|---|---|---|
| Girar como volante a la izquierda / derecha | Orugas izquierda / derecha | `GIRAR_IZQUIERDA` (3) / `GIRAR_DERECHA` (4) |
| Parte de arriba lejos de ti / hacia ti | Avanzar / retroceder | `AVANZAR` (1) / `RETROCEDER` (2) |
| Sacudir arriba / abajo | Subir / bajar brazo (pulso) | `SUBIR_BRAZO` (5) / `BAJAR_BRAZO` (6) |
| Sacudir a la derecha / izquierda | Cabina derecha / izquierda (pulso). Envía `ABRIR_PALA` (7) / `CERRAR_PALA` (8), que son los únicos comandos del catálogo para esto | `ABRIR_PALA` (7) / `CERRAR_PALA` (8) |
| Teléfono recto (neutral) | Detener | `DETENER` (9) |
| Sacar el teléfono de horizontal | Detener y desarmar | — |

Botones de **un toque** (no mueven el carrito y no son gestos): **Encender / apagar** (`ENCENDER_APAGAR`) y
**Sonido** (`SONIDO`). El botón rojo **DETENER** (y la tecla Esc) siempre están disponibles.

Códigos: **no se escriben a mano**. La aplicación lee `GET /vehiculos/{id}/comandos` (catálogo real, en vivo)
y busca cada nombre. Si un comando no existe en el catálogo, ese gesto queda bloqueado y la consola lo dice.

## Estructura

```
index.html              Estructura, guía visual «cómo sostener el teléfono», créditos
css/styles.css          Diseño móvil primero; escritorio en dos columnas
js/
  config.js             Configuración pública, comandos y umbrales (sin claves)
  sensor-manager.js     Sensores reales (DeviceOrientation/Motion) y simulador de escritorio
  volante-engine.js     Giro e inclinación del volante, estabilidad, histéresis (puro)
  shake-engine.js       Gravedad, proyección vertical/lateral y sacudidas (puro)
  command-controller.js Árbitro: una orden por transición, DETENER, desarme (puro)
  api-client.js         Cliente REST (Fetch, timeout, token, errores)
  ws-client.js          Cliente WSS (reconexión con espera creciente)
  ui.js                 Vista: lecturas, estados, consola con hora (textContent)
  app.js                Clase App: conecta sensores → motores → árbitro → API/WSS → vista
pruebas/
  pruebas.html/.js      36 pruebas unitarias con muestras sintéticas
  servidor_sin_cache.py Servidor local para probar sin caché
```

Los motores (`volante-engine`, `shake-engine`, `command-controller`) **no** usan el DOM ni la red: reciben
muestras y devuelven gestos. Por eso se prueban con muestras sintéticas.

## Diseño orientado a objetos

| Clase | Responsabilidad |
|---|---|
| `SensorManager` / `SimulatedSensorSource` | Fuente de muestras (mismo contrato). Principio de sustitución. |
| `NormalizadorOrientacion` | Gira los ejes según la orientación de pantalla (solo para mostrar lecturas). |
| `VolanteEngine` | Giro e inclinación desde la gravedad; zona muerta, histéresis y estabilidad. |
| `GravityProjector` | Estima la gravedad y proyecta la aceleración en el eje vertical y en el lateral. |
| `ShakeEngine` | Reconoce la primera fase de una sacudida y la bloquea 800 ms. |
| `CommandController` | Decide cuándo sale una orden, DETENER, conflicto, pulso y desarme. |
| `ApiClient`, `TokenStore`, `ErrorApi` | Contrato REST y sesión en `sessionStorage`. |
| `WsClient` | Sesión WSS del vehículo, filtrada por unidad. |
| `Ui` | Solo muestra y reenvía clics a `App`. |
| `App` | Composición: es el único que conoce a todos. |

Principios: **SRP** (cada clase una tarea), **OCP** (nuevas fuentes de sensores o gestos sin tocar el árbitro),
**DIP** (el árbitro recibe callbacks, no conoce la red) y encapsulamiento con campos privados `#`.

## Umbrales (`js/config.js`)

| Parámetro | Valor | Qué hace |
|---|---|---|
| Zona de giro del volante | 15° | Antes de girar |
| Zona de inclinación | 20° | Antes de avanzar/retroceder |
| Histéresis | 3° | Un gesto activo no se corta por una oscilación pequeña |
| Estabilidad | 250 ms | Un gesto debe sostenerse antes de enviarse |
| Umbral de sacudida | 3.5 m/s² | Sobre la gravedad (vertical o lateral); antes era 5 y costaba detectarlas |
| Bloqueo tras sacudida | 800 ms | Incluye el frenado contrario, que no genera otra orden |
| Pulso simulado | 500 ms | Después se envía DETENER |
| `INVERTIR_GIRO`, `INVERTIR_INCLINACION`, `INVERTIR_PALA` | `false` | Si al probar en el teléfono un sentido sale al revés, se cambia aquí |

## Seguridad y estados

- Estados: **DESARMADO** (sin sensores, sin calibrar o sin armar), **LOCAL** (interpreta pero no envía),
  **ARMADO** (modo Enviar, con sesión), **ENVIANDO** y **ERROR**.
- Inicia **desarmado** y en **modo local**. El modo Enviar requiere sesión iniciada.
- **Sin botón de movimiento**: el control queda habilitado mientras los sensores están activos, el teléfono
  está calibrado y **horizontal**. Si lo sacas de horizontal, pierdes sensores o cambias de modo, se desarma y
  se envía DETENER. Para volver a armar hace falta regresar a neutral.
- Un solo movimiento a la vez: giro e inclinación a la vez es **conflicto** → DETENER.
- Una orden por **transición**, no por muestra. DETENER manual limitado a una petición cada 300 ms.
- Sin gravedad fiable las sacudidas y el volante se deshabilitan (no se habilita nada con datos inválidos).
- Sin token no se envía nada. El token vive solo en `sessionStorage` de la pestaña.
- Sin claves AWS, RDS ni tokens privilegiados en el código. Mensajes remotos con `textContent`.
- Ojo: el movimiento físico **no** se confirma con esta aplicación. Un comando aceptado por la API es una
  solicitud; el carrito real no está conectado en esta práctica. La detención física (watchdog) debe ir en el dispositivo.

## Compatibilidad

- Android (Chrome): `DeviceMotionEvent` sin permiso especial en la mayoría de versiones.
- iOS (Safari 13+): requiere `requestPermission` desde un botón; la aplicación lo pide al pulsar **Activar sensores**.
- HTTPS obligatorio (GitHub Pages cumple). En HTTP los sensores no están disponibles y la app lo indica.
- Escritorio: sin sensores; el simulador permite probar la lógica.

## Pruebas

`pruebas/pruebas.html` ejecuta 36 pruebas con muestras sintéticas: ángulos del volante, teléfono de pie
(inválido), calibración relativa, estabilidad de 250 ms, histéresis, conflicto, gravedad vertical y lateral,
sacudidas con frenado y bloqueo de 800 ms, árbitro (una orden por transición, DETENER, desarme, pulso).

Pruebas que **no** se hicieron en esta versión y quedan pendientes (requieren hardware o cuenta):

- Prueba con un teléfono físico real: el sentido de giro e inclinación (ajustar `INVERTIR_*` si sale al revés),
  la calibración y las sacudidas laterales. El simulador confirma la lógica, no el sensor.
- Cliente WSS externo en Postman: conectar y ver el evento de cada comando.
- Envío real de comandos desde GitHub Pages con sesión iniciada (verificado solo con API simulada).

## Bloqueos documentados

- No existe `SUBIR_PALA` / `BAJAR_PALA` en el catálogo. Se usa `SUBIR_BRAZO` / `BAJAR_BRAZO` como más cercano.
  Confirmar con el profesor si debe ser pala o brazo.
- No existe comando de giro de cabina. El control de cabina no forma parte de esta versión (el volante gira las orugas).
- Las llamadas a la API desde `localhost` las bloquea CORS (el servidor autoriza su propio origen). En GitHub Pages
  funcionan porque el origen `https://quetzali-vit.github.io` ya está autorizado para CONTROL.

## Integración futura con CONTROL (sin modificarlo ahora)

1. `volante-engine.js`, `shake-engine.js` y `command-controller.js` no dependen del DOM ni de la red:
   se copian o se importan tal cual.
2. El adaptador de CONTROL (`AdaptadorCoordinador`) recibe nombres de comando y los envía con el mismo
   coordinador que usan el joystick y los botones. No se duplican contratos REST.
3. Selección exclusiva de fuente de control: al activar el teléfono se desactivan joystick y gestos de cámara,
   y se manda STOP al cambiar de fuente.
