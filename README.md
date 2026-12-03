# Práctica 5.2 · Electrónica sensorial para IoT

Aplicación web **independiente** que interpreta la inclinación, la rotación y la sacudida del teléfono
(giroscopio y acelerómetro) para controlar la excavadora IoT a través de la API FastAPI en AWS
(REST + WSS, base de datos MySQL en Amazon RDS).

- Página publicada (HTTPS, GitHub Pages): https://quetzali-vit.github.io/practica-5-2-sensores-iot/
- Repositorio: https://github.com/Quetzali-vit/practica-5-2-sensores-iot

> La aplicación **no** modifica CONTROL (4.x) ni la práctica 5.1, **no** conecta hardware
> y **no** crea backend ni base de datos. Se integrará con CONTROL después (ver «Integración futura»).

## Ejecutar

- Sin teléfono: abre la página con un servidor local sin caché (`py pruebas/servidor_sin_cache.py 5530`)
  y usa el **simulador de escritorio** (solo local).
- Con teléfono: abre la URL HTTPS publicada en el navegador del teléfono (Android/Chrome o iOS/Safari),
  pulsa **Activar sensores** (iOS pide permiso en ese momento) y **Calibrar** con el teléfono quieto.
- Pruebas unitarias: abre `pruebas/pruebas.html` en el navegador (no necesitan sensores ni red).

Dependencias: Bootstrap 5.3.3 y Bootstrap Icons 1.11.3 desde jsDelivr, con SRI. Sin frameworks.

## Estructura

```
index.html              Estructura, favicon, créditos
css/styles.css          Diseño móvil primero; escritorio en dos columnas
js/
  config.js             Configuración pública y umbrales (sin claves)
  sensor-manager.js     Sensores reales (DeviceOrientation/Motion) y simulador de escritorio
  orientation-engine.js Inclinación y rotación relativas al neutral (puro)
  shake-engine.js       Gravedad, proyección vertical y sacudidas (puro)
  command-controller.js Árbitro: una orden por transición, DETENER, desarme (puro)
  api-client.js         Cliente REST (Fetch, timeout, token, errores)
  ws-client.js          Cliente WSS (reconexión con espera creciente)
  ui.js                 Vista: lecturas, estados, consola con hora (textContent)
  app.js                Clase App: conecta sensores → motores → árbitro → API/WSS → vista
pruebas/
  pruebas.html/.js      25 pruebas unitarias con muestras sintéticas
  servidor_sin_cache.py Servidor local para probar sin caché
```

Los motores de gesto (`orientation-engine`, `shake-engine`, `command-controller`) **no** usan el DOM ni la red:
reciben muestras y devuelven candidatos de comando. Por eso se prueban con muestras sintéticas.

## Diseño orientado a objetos

| Clase | Responsabilidad |
|---|---|
| `SensorManager` / `SimulatedSensorSource` | Fuente de muestras (mismo contrato). Principio de sustitución. |
| `NormalizadorOrientacion` | Gira los ejes según la orientación de pantalla. |
| `OrientationEngine` | Zona muerta, histéresis y estabilidad de la orientación. |
| `GravityProjector` | Estima la gravedad y proyecta la aceleración sobre el eje vertical. |
| `ShakeEngine` | Reconoce la primera fase de una sacudida y la bloquea. |
| `CommandController` | Decide cuándo sale una orden, DETENER, conflicto y rearme. |
| `ApiClient`, `TokenStore`, `ErrorApi` | Contrato REST y sesión en `sessionStorage`. |
| `WsClient` | Sesión WSS del vehículo, filtrada por unidad. |
| `Ui` | Solo muestra y reenvía clics a `App`. |
| `App` | Composición: es el único que conoce a todos. |

Principios: **SRP** (cada clase una tarea), **OCP** (nuevas fuentes de sensores o gestos sin tocar el árbitro),
**DIP** (el árbitro recibe callbacks, no conoce la red) y encapsulamiento con campos privados `#`.

## Gestos, códigos y umbrales

Códigos: **no se escriben a mano**. La aplicación lee `GET /vehiculos/{id}/comandos` (catálogo real, en vivo) y busca
cada nombre. La tabla siguiente son los códigos del respaldo de la base de datos del backend para la unidad 1
(referencia; si el catálogo en vivo cambia, manda el catálogo en vivo):

| Gesto del teléfono | Acción | Comando del catálogo | Estado |
|---|---|---|---|
| Inclinar hacia adelante (beta +) | Avanzar | `AVANZAR` (código 1) | Activo |
| Inclinar hacia atrás (beta −) | Retroceder | `RETROCEDER` (código 2) | Activo |
| Inclinar a la izquierda (gamma −) | Giro de orugas izquierda | `GIRAR_IZQUIERDA` (código 3) | Activo |
| Inclinar a la derecha (gamma +) | Giro de orugas derecha | `GIRAR_DERECHA` (código 4) | Activo |
| Rotar a la izquierda (alpha −) | Giro de cabina izquierda | — | **Bloqueado**: no existe en el catálogo |
| Rotar a la derecha (alpha +) | Giro de cabina derecha | — | **Bloqueado**: no existe en el catálogo |
| Sacudir hacia arriba | Subir pala | `SUBIR_BRAZO` (código 5) | Usa el brazo: no existe `SUBIR_PALA` |
| Sacudir hacia abajo | Bajar pala | `BAJAR_BRAZO` (código 6) | Usa el brazo: no existe `BAJAR_PALA` |
| Regresar a neutral | Detener | `DETENER` (código 9) | Activo |
| Botón mantenido «Abrir pala» / «Cerrar pala» | Pala | `ABRIR_PALA` (7) / `CERRAR_PALA` (8) | Activo |

Umbrales iniciales (`js/config.js`, ajustables con pruebas en el teléfono):

| Parámetro | Valor |
|---|---|
| Zona muerta orugas | 10° |
| Zona muerta cabina | 15° |
| Histéresis | 3° |
| Estabilidad | 250 ms |
| Umbral de sacudida | 5 m/s² |
| Ventana de la sacudida | 100–300 ms (la primera fase se reconoce al superar el umbral) |
| Bloqueo tras sacudida | 800 ms (incluye el frenado contrario, que no genera otra orden) |
| Pulso simulado | 500 ms (después se envía DETENER) |

Si el catálogo de una unidad no tiene un comando, el gesto queda **bloqueado** y la consola lo dice. Nunca se
envía un código inventado.

## Seguridad y estados

- Estados: **DESARMADO** (sin sensores, sin calibrar o sin habilitación), **LOCAL** (interpreta pero no envía),
  **ARMADO** (modo Enviar, con sesión y habilitación), **ENVIANDO** y **ERROR**.
- Inicia **desarmado** y en **modo local**. El modo Enviar requiere sesión iniciada.
- Habilitación **mantenida**: al soltar, perder sensores, cambiar de modo o fallar la red se desarma y se envía DETENER si la API responde.
- **Neutral** o **conflicto** (inclinar y rotar a la vez) o **dato inválido** → DETENER.
- Una orden por **transición**, no por muestra. DETENER manual limitado a una petición cada 300 ms.
- Sin gravedad fiable las sacudidas se deshabilitan (no se habilita nada con datos inválidos).
- Sin token no se envía nada. El token vive solo en `sessionStorage` de la pestaña.
- Sin claves AWS, RDS ni tokens privilegiados en el código. Mensajes remotos con `textContent`.
- Ojo: el movimiento físico **no** se confirma con esta aplicación. Un comando aceptado por la API es una
  solicitud; el carrito real no está conectado en esta práctica. La detención física (watchdog) debe ir en el dispositivo.

## Compatibilidad

- Android (Chrome): `DeviceOrientationEvent` y `DeviceMotionEvent` sin permiso especial en la mayoría de versiones.
- iOS (Safari 13+): requiere `requestPermission` desde un botón; la aplicación lo pide al pulsar **Activar sensores**.
- HTTPS obligatorio (GitHub Pages cumple). En HTTP los sensores no están disponibles y la app lo indica.
- Escritorio: sin sensores; el simulador permite probar la lógica.

## Pruebas

`pruebas/pruebas.html` ejecuta 25 pruebas con muestras sintéticas: neutral, límites de zona muerta,
histéresis, cruce 359°/0°, conflicto, valores `null`/`NaN`, sacudida con frenado, bloqueo de 800 ms, gravedad
fiable y no contaminada por una sacudida, árbitro (una orden por transición, DETENER, desarme, pulso).

Pruebas que **no** se hicieron en esta versión y quedan pendientes (requieren hardware o cuenta):

- Prueba con un teléfono físico real (lecturas, signos, calibración, sacudidas).
- Cliente WSS externo en Postman (paso 1.4 y 8.x): conectar y ver el evento de cada comando.
- Envío real de comandos desde GitHub Pages con sesión iniciada (verificado solo con API simulada).

## Integración futura con CONTROL (sin modificarlo ahora)

1. `orientation-engine.js`, `shake-engine.js` y `command-controller.js` no dependen del DOM ni de la red:
   se copian o se importan tal cual.
2. El adaptador de CONTROL (`AdaptadorCoordinador`) recibe nombres de comando y los envía con el mismo
   coordinador que usan el joystick y los botones. No se duplican contratos REST.
3. Selección exclusiva de fuente de control: al activar el teléfono se desactivan joystick y gestos de cámara,
   y se manda STOP al cambiar de fuente.
4. Gestos de cabina: cuando el catálogo tenga un comando para girar la cabina, basta con poner su nombre en
   `CONFIG.COMANDOS.cabinaIzquierda` / `cabinaDerecha`.

## Bloqueos documentados (paso 1.5)

- No existe `SUBIR_PALA` / `BAJAR_PALA` en el catálogo. Se usa `SUBIR_BRAZO` / `BAJAR_BRAZO` como más cercano.
  Confirmar con el profesor si debe ser pala o brazo.
- No existe comando de giro de cabina: esos dos gestos quedan bloqueados.
- Las llamadas a la API desde `localhost` las bloquea CORS (el servidor autoriza su propio origen). En GitHub Pages
  funcionan porque el origen `https://quetzali-vit.github.io` ya está autorizado para CONTROL.
