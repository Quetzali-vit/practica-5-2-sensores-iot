// Pruebas unitarias con muestras sintéticas de los motores puros.
// Se ejecutan en el navegador: abre pruebas/pruebas.html (no requieren sensores ni red).
import { CONFIG } from "../js/config.js";
import { anguloVolante, VolanteEngine } from "../js/volante-engine.js";
import { GravityProjector, ShakeEngine } from "../js/shake-engine.js";
import { CommandController } from "../js/command-controller.js";
import { etiquetaComando } from "../js/config.js";

const resultados = [];
function prueba(nombre, fn) {
  try {
    fn();
    resultados.push({ nombre, ok: true });
  } catch (error) {
    resultados.push({ nombre, ok: false, error: error.message });
  }
}
function igual(esperado, real, mensaje = "") {
  if (esperado !== real) throw new Error(`${mensaje} esperado ${JSON.stringify(esperado)}, real ${JSON.stringify(real)}`);
}
function cerca(esperado, real, tolerancia, mensaje = "") {
  if (typeof real !== "number" || Math.abs(esperado - real) > tolerancia) {
    throw new Error(`${mensaje} esperado ${esperado} ± ${tolerancia}, real ${real}`);
  }
}

const G = 9.81;
/** Gravedad de un teléfono horizontal girado `giro` grados e inclinado `incl` grados. */
function gravedad(giro, incl = 0) {
  const g = (giro * Math.PI) / 180;
  const i = (incl * Math.PI) / 180;
  return { x: G * Math.cos(i) * Math.cos(g), y: G * Math.cos(i) * Math.sin(g), z: G * Math.sin(i) };
}

// ----- Volante: ángulos -----
prueba("teléfono horizontal y recto: giro e inclinación 0", () => {
  const a = anguloVolante(gravedad(0, 0));
  cerca(0, a.giro, 0.01, "giro");
  cerca(0, a.inclinacion, 0.01, "inclinación");
});

prueba("teléfono de pie (no horizontal) no da ángulos", () => {
  igual(null, anguloVolante({ x: 0, y: 0, z: G }));
});

prueba("gravedad null, NaN o fuera de reposo no da ángulos", () => {
  igual(null, anguloVolante(null));
  igual(null, anguloVolante({ x: G, y: NaN, z: 0 }));
  igual(null, anguloVolante({ x: 30, y: 0, z: 0 }), "magnitud 30");
});

prueba("el giro se mide en grados: 20° da giro ≈ 20", () => {
  cerca(20, anguloVolante(gravedad(20)).giro, 0.01);
  cerca(-20, anguloVolante(gravedad(-20)).giro, 0.01);
});

// ----- Volante: gestos -----
prueba("sin calibrar todo es inválido", () => {
  const v = new VolanteEngine();
  igual("invalido", v.procesar(gravedad(0), 0));
});

prueba("calibrar en posición no horizontal se rechaza", () => {
  const v = new VolanteEngine();
  igual(false, v.calibrar({ x: 0, y: 0, z: G }));
  igual(false, v.calibrado);
});

prueba("volante a la derecha tras la estabilidad (250 ms), no antes", () => {
  const v = new VolanteEngine();
  v.calibrar(gravedad(0));
  igual("neutral", v.procesar(gravedad(20), 0));
  igual("neutral", v.procesar(gravedad(20), 240), "a 240 ms aún no");
  igual("derecha", v.procesar(gravedad(20), 260), "a 260 ms ya confirma");
});

prueba("volante a la izquierda con giro negativo", () => {
  const v = new VolanteEngine();
  v.calibrar(gravedad(0));
  v.procesar(gravedad(-22), 0);
  igual("izquierda", v.procesar(gravedad(-22), 300));
});

prueba("inclinar la parte de arriba lejos de ti = adelante", () => {
  const v = new VolanteEngine();
  v.calibrar(gravedad(0));
  v.procesar(gravedad(0, 25), 0);
  igual("adelante", v.procesar(gravedad(0, 25), 300));
});

prueba("inclinar hacia ti = atrás", () => {
  const v = new VolanteEngine();
  v.calibrar(gravedad(0));
  v.procesar(gravedad(0, -25), 0);
  igual("atras", v.procesar(gravedad(0, -25), 300));
});

prueba("giro e inclinación a la vez es conflicto (DETENER) de inmediato", () => {
  const v = new VolanteEngine();
  v.calibrar(gravedad(0));
  igual("conflicto", v.procesar(gravedad(20, 25), 0));
});

prueba("zona muerta: 10° de giro no es un gesto", () => {
  const v = new VolanteEngine();
  v.calibrar(gravedad(0));
  igual("neutral", v.procesar(gravedad(10), 0));
  igual("neutral", v.procesar(gravedad(10), 400));
});

prueba("calibración relativa: el neutral es la posición donde calibraste", () => {
  const v = new VolanteEngine();
  v.calibrar(gravedad(10));
  igual("neutral", v.procesar(gravedad(10), 0));
  igual("neutral", v.procesar(gravedad(10), 400), "mismo ángulo que el neutral");
  v.procesar(gravedad(35), 500);
  igual("derecha", v.procesar(gravedad(35), 800), "25° más que el neutral");
});

prueba("histéresis: un gesto activo no se corta por una oscilación pequeña", () => {
  const v = new VolanteEngine();
  v.calibrar(gravedad(0));
  v.procesar(gravedad(20), 0);
  igual("derecha", v.procesar(gravedad(20), 300));
  // 14° está por debajo de la zona (15°) pero dentro de la histéresis (15 − 3 = 12)
  igual("derecha", v.procesar(gravedad(14), 400), "oscilación de 14°");
});

prueba("sacar el teléfono de horizontal da inválido (y para)", () => {
  const v = new VolanteEngine();
  v.calibrar(gravedad(0));
  v.procesar(gravedad(20), 0);
  igual("derecha", v.procesar(gravedad(20), 300));
  igual("invalido", v.procesar({ x: 0, y: 0, z: G }, 400));
});

// ----- Gravedad y sacudidas -----
prueba("teléfono quieto en horizontal: aceleración vertical ~0", () => {
  const g = new GravityProjector();
  let p = null;
  for (let i = 0; i < 5; i++) p = g.procesar({ incluyeGravedad: gravedad(0), aceleracion: { x: 0, y: 0, z: 0 } });
  cerca(0, p.vertical, 0.05, "vertical");
});

prueba("gravedad fiable: aceleración en el eje de la gravedad es vertical", () => {
  const g = new GravityProjector();
  g.procesar({ incluyeGravedad: gravedad(0), aceleracion: { x: 0, y: 0, z: 0 } });
  const p = g.procesar({ incluyeGravedad: gravedad(0), aceleracion: { x: 5, y: 0, z: 0 } });
  cerca(5, p.vertical, 0.05, "vertical");
});

prueba("aceleración a lo ancho de la pantalla es lateral (cabina)", () => {
  const g = new GravityProjector();
  g.procesar({ incluyeGravedad: gravedad(0), aceleracion: { x: 0, y: 0, z: 0 } });
  const p = g.procesar({ incluyeGravedad: gravedad(0), aceleracion: { x: 0, y: 6, z: 0 } });
  cerca(6, p.lateral, 0.05, "lateral");
  cerca(0, p.vertical, 0.05, "vertical");
});

prueba("teléfono de pie: no hay eje lateral", () => {
  const g = new GravityProjector();
  g.procesar({ incluyeGravedad: { x: 0, y: 0, z: G }, aceleracion: { x: 0, y: 0, z: 0 } });
  const p = g.procesar({ incluyeGravedad: { x: 0, y: 0, z: G }, aceleracion: { x: 0, y: 0, z: 0 } });
  igual(null, p.lateral);
});

prueba("sin gravedad fiable devuelve null (sacudidas y volante deshabilitados)", () => {
  const g = new GravityProjector();
  igual(null, g.procesar({ incluyeGravedad: null, aceleracion: null }));
  igual(null, g.procesar({ incluyeGravedad: { x: 0, y: 0, z: 30 }, aceleracion: { x: 0, y: 0, z: 0 } }), "gravedad fuera de rango");
});

prueba("una sacudida fuerte no contamina la gravedad: vertical ≈ 15 m/s²", () => {
  const g = new GravityProjector();
  for (let i = 0; i < 5; i++) g.procesar({ incluyeGravedad: gravedad(0), aceleracion: { x: 0, y: 0, z: 0 } });
  // Durante la sacudida la lectura total sube a 24.8 m/s²; la lineal es 15 en el eje de la gravedad
  const p = g.procesar({ incluyeGravedad: { x: G + 15, y: 0, z: 0 }, aceleracion: { x: 15, y: 0, z: 0 } });
  cerca(15, p.vertical, 0.5, "vertical");
});

prueba("sacudida arriba reconocida una sola vez; el frenado no genera otra orden", () => {
  const s = new ShakeEngine();
  igual("arriba", s.procesar({ t: 1000, vertical: 6 }));
  igual(null, s.procesar({ t: 1100, vertical: -7 }), "frenado dentro del bloqueo");
  igual(null, s.procesar({ t: 1500, vertical: 6 }), "aún bloqueado a 500 ms");
});

prueba("tras el bloqueo (800 ms) se puede reconocer otra sacudida", () => {
  const s = new ShakeEngine();
  s.procesar({ t: 0, vertical: 6 });
  igual("abajo", s.procesar({ t: 850, vertical: -6 }));
});

prueba("sacudida lateral: derecha e izquierda (cabina)", () => {
  const d = new ShakeEngine();
  igual("derecha", d.procesar({ t: 0, lateral: 6 }));
  const i = new ShakeEngine();
  igual("izquierda", i.procesar({ t: 0, lateral: -6 }));
});

prueba("por debajo del umbral no hay sacudida", () => {
  const s = new ShakeEngine();
  const bajo = CONFIG.UMBRAL_SACUDIDA_MS2 - 0.1;
  igual(null, s.procesar({ t: 0, vertical: bajo, lateral: bajo }));
  igual(null, s.procesar({ t: 10, vertical: -bajo, lateral: -bajo }));
  igual(null, s.procesar({ t: 20, vertical: null, lateral: null }));
});

// ----- Árbitro -----
function arbitro() {
  const enviados = [];
  const detenidos = [];
  const c = new CommandController({
    comandos: CONFIG.COMANDOS,
    onComando: (nombre) => enviados.push(nombre),
    onDetener: (motivo) => detenidos.push(motivo),
  });
  return { c, enviados, detenidos };
}

function armado() {
  const todo = arbitro();
  todo.c.setHabilitado(true);
  todo.c.procesarGesto("neutral", 0);
  todo.c.armar();
  return todo;
}

prueba("sin armar no se envía nada", () => {
  const { c, enviados } = arbitro();
  c.procesarGesto("adelante", 0);
  igual(0, enviados.length);
});

prueba("armar exige habilitado (horizontal) y un neutral visto", () => {
  const { c } = arbitro();
  igual(false, c.armar(), "sin habilitar");
  c.setHabilitado(true);
  igual(false, c.armar(), "sin neutral");
  c.procesarGesto("neutral", 0);
  igual(true, c.armar());
});

prueba("una sola orden por transición, no una por muestra", () => {
  const { c, enviados } = armado();
  c.procesarGesto("adelante", 10);
  c.procesarGesto("adelante", 20);
  c.procesarGesto("adelante", 30);
  igual(1, enviados.length);
  igual("AVANZAR", enviados[0]);
});

prueba("volante a la derecha envía GIRAR_DERECHA", () => {
  const { c, enviados } = armado();
  c.procesarGesto("derecha", 10);
  igual("GIRAR_DERECHA", enviados[0]);
});

prueba("neutral detiene el movimiento con DETENER", () => {
  const { c, detenidos } = armado();
  c.procesarGesto("izquierda", 10);
  c.procesarGesto("neutral", 20);
  igual("neutral", detenidos[0]);
});

prueba("salir de horizontal (inválido) desarma y manda DETENER", () => {
  const { c, enviados, detenidos } = armado();
  c.procesarGesto("adelante", 10);
  c.procesarGesto("invalido", 20);
  igual("AVANZAR", enviados[0]);
  igual("invalido", detenidos[0]);
  igual(false, c.armado);
});

prueba("conflicto mientras hay movimiento: DETENER y desarme", () => {
  const { c, enviados, detenidos } = armado();
  c.procesarGesto("adelante", 10);
  c.procesarGesto("derecha", 20);
  igual("AVANZAR", enviados[0]);
  igual("conflicto", detenidos[0]);
  igual(false, c.armado);
});

prueba("quitar la habilitación desarma y manda DETENER una sola vez", () => {
  const { c, detenidos } = armado();
  c.procesarGesto("adelante", 10);
  c.setHabilitado(false);
  c.setHabilitado(false);
  igual(1, detenidos.length);
  igual(false, c.armado);
});

prueba("sacudir a la derecha envía cabina derecha; a la izquierda, cabina izquierda", () => {
  const { c, enviados } = armado();
  c.procesarSacudida("derecha", 100);
  igual("ABRIR_PALA", enviados[0]);
  const otro = armado();
  otro.c.procesarSacudida("izquierda", 100);
  igual("CERRAR_PALA", otro.enviados[0]);
});

prueba("sacudida arriba envía SUBIR_BRAZO como pulso y el tick lo detiene", () => {
  const { c, enviados, detenidos } = armado();
  c.procesarSacudida("arriba", 100);
  igual("SUBIR_BRAZO", enviados[0]);
  c.tick(400);
  igual(0, detenidos.length, "aún dentro del pulso");
  c.tick(600);
  igual("pulso-terminado", detenidos[0]);
});

prueba("en pantalla y WSS el comando de cabina se llama cabina derecha / izquierda", () => {
  igual("cabina derecha", etiquetaComando("ABRIR_PALA"));
  igual("cabina izquierda", etiquetaComando("CERRAR_PALA"));
  igual("AVANZAR", etiquetaComando("AVANZAR"), "los demás no cambian");
});

prueba("sin armar, una sacudida no envía nada", () => {
  const { c, enviados } = arbitro();
  c.procesarSacudida("derecha", 100);
  igual(0, enviados.length);
});

// ----- Pintado -----
const salida = document.getElementById("resultados");
const total = resultados.length;
const fallos = resultados.filter((r) => !r.ok);
const resumen = document.getElementById("resumen");
resumen.textContent = fallos.length === 0
  ? `Todas las pruebas pasaron: ${total} de ${total}.`
  : `Fallaron ${fallos.length} de ${total} pruebas.`;
resumen.dataset.tono = fallos.length === 0 ? "ok" : "error";
for (const r of resultados) {
  const li = document.createElement("li");
  li.textContent = `${r.ok ? "✔" : "✘"} ${r.nombre}${r.ok ? "" : ` — ${r.error}`}`;
  li.dataset.tono = r.ok ? "ok" : "error";
  salida.append(li);
}
document.title = fallos.length === 0 ? "PRUEBAS OK" : "PRUEBAS FALLAN";
