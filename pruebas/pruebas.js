// Pruebas unitarias con muestras sintéticas de los motores puros.
// Se ejecutan en el navegador: abre pruebas/pruebas.html (no requieren sensores ni red).
import { CONFIG } from "../js/config.js";
import { OrientationEngine, diferenciaCircular } from "../js/orientation-engine.js";
import { GravityProjector, ShakeEngine } from "../js/shake-engine.js";
import { CommandController } from "../js/command-controller.js";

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

// Muestra orientación con tiempo t (ms) y ángulos dados
const m = (t, alpha, beta, gamma) => ({ t, alpha, beta, gamma });

// ----- Circularidad -----
prueba("diferencia circular cruza 359°/0° sin saltos", () => {
  igual(2, diferenciaCircular(1, 359), "1 − 359");
  igual(-2, diferenciaCircular(359, 1), "359 − 1");
  igual(0, diferenciaCircular(0, 360), "0 − 360");
  igual(180, diferenciaCircular(180, 0), "180");
});

// ----- Orientación -----
prueba("sin calibrar todo es inválido", () => {
  const o = new OrientationEngine();
  igual("invalido", o.procesar(m(0, 0, 0, 0)));
});

prueba("datos null o NaN son inválidos", () => {
  const o = new OrientationEngine();
  o.calibrar(m(0, 0, 0, 0));
  igual("invalido", o.procesar(m(10, null, 0, 0)));
  igual("invalido", o.procesar(m(20, 0, NaN, 0)));
});

prueba("neutral dentro de la zona muerta", () => {
  const o = new OrientationEngine();
  o.calibrar(m(0, 100, 5, -3));
  igual("neutral", o.procesar(m(10, 100, 8, -1)));
});

prueba("adelante se confirma tras la estabilidad (250 ms), no antes", () => {
  const o = new OrientationEngine();
  o.calibrar(m(0, 0, 0, 0));
  igual("neutral", o.procesar(m(10, 0, 20, 0)));
  igual("neutral", o.procesar(m(200, 0, 20, 0)), "a 190 ms aún no");
  igual("adelante", o.procesar(m(270, 0, 20, 0)), "a 260 ms ya confirma");
});

prueba("gamma negativo es izquierda y positivo derecha", () => {
  const o = new OrientationEngine();
  o.calibrar(m(0, 0, 0, 0));
  o.procesar(m(0, 0, 0, -25)); o.procesar(m(300, 0, 0, -25));
  igual("izquierda", o.procesar(m(310, 0, 0, -25)));
  const d = new OrientationEngine();
  d.calibrar(m(0, 0, 0, 0));
  d.procesar(m(0, 0, 0, 25)); d.procesar(m(300, 0, 0, 25));
  igual("derecha", d.procesar(m(310, 0, 0, 25)));
});

prueba("cruce 359°/0°: neutral real no dispara cabina", () => {
  const o = new OrientationEngine();
  o.calibrar(m(0, 359, 0, 0));
  igual("neutral", o.procesar(m(10, 1, 0, 0)), "2° de diferencia");
});

prueba("cabina: rotación de 20° a la derecha tras estabilidad", () => {
  const o = new OrientationEngine();
  o.calibrar(m(0, 359, 0, 0));
  o.procesar(m(0, 19, 0, 0));
  igual("cabinaDerecha", o.procesar(m(300, 19, 0, 0)));
});

prueba("inclinar y rotar a la vez es conflicto (DETENER)", () => {
  const o = new OrientationEngine();
  o.calibrar(m(0, 0, 0, 0));
  igual("conflicto", o.procesar(m(0, 40, 25, 0)));
});

prueba("histéresis: no sale del gesto por una oscilación pequeña", () => {
  const o = new OrientationEngine();
  o.calibrar(m(0, 0, 0, 0));
  o.procesar(m(0, 0, 30, 0)); o.procesar(m(300, 0, 30, 0));
  igual("adelante", o.procesar(m(310, 0, 30, 0)));
  // 9° está dentro de (zona 10 − histéresis 3) → se mantiene
  igual("adelante", o.procesar(m(400, 0, 9, 0)), "oscilación de 9°");
});

// ----- Gravedad y sacudidas -----
prueba("teléfono plano en reposo: aceleración vertical ~0", () => {
  const g = new GravityProjector();
  let v = null;
  for (let i = 0; i < 5; i++) v = g.procesar({ incluyeGravedad: { x: 0, y: 0, z: 9.81 }, aceleracion: { x: 0, y: 0, z: 0 } });
  if (Math.abs(v) > 0.05) throw new Error(`vertical ${v}`);
});

prueba("una sacudida fuerte no contamina la gravedad: vertical ≈ 15 m/s²", () => {
  const g = new GravityProjector();
  for (let i = 0; i < 5; i++) g.procesar({ incluyeGravedad: { x: 0, y: 0, z: 9.81 }, aceleracion: { x: 0, y: 0, z: 0 } });
  // Durante la sacudida la lectura total sube a 24.8 m/s²; la lineal es 15 hacia arriba
  const v = g.procesar({ incluyeGravedad: { x: 0, y: 0, z: 24.81 }, aceleracion: { x: 0, y: 0, z: 15 } });
  if (Math.abs(v - 15) > 0.5) throw new Error(`vertical ${v}`);
});

prueba("sin gravedad fiable devuelve null (sacudidas deshabilitadas)", () => {
  const g = new GravityProjector();
  igual(null, g.procesar({ incluyeGravedad: null, aceleracion: null }));
  igual(null, g.procesar({ incluyeGravedad: { x: 0, y: 0, z: 30 }, aceleracion: { x: 0, y: 0, z: 0 } }), "gravedad fuera de rango");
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

prueba("por debajo del umbral (5 m/s²) no hay sacudida", () => {
  const s = new ShakeEngine();
  igual(null, s.procesar({ t: 0, vertical: 4.9 }));
  igual(null, s.procesar({ t: 10, vertical: -4.9 }));
  igual(null, s.procesar({ t: 20, vertical: null }));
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

prueba("sin armar no se envía nada", () => {
  const { c, enviados } = arbitro();
  c.procesarGesto("adelante", 0);
  igual(0, enviados.length);
});

prueba("armar exige habilitación mantenida y un neutral visto", () => {
  const { c } = arbitro();
  igual(false, c.armar(), "sin habilitación");
  c.setHabilitado(true);
  igual(false, c.armar(), "sin neutral");
  c.procesarGesto("neutral", 0);
  igual(true, c.armar());
});

prueba("una sola orden por transición, no una por muestra", () => {
  const { c, enviados } = arbitro();
  c.setHabilitado(true); c.procesarGesto("neutral", 0); c.armar();
  c.procesarGesto("adelante", 10);
  c.procesarGesto("adelante", 20);
  c.procesarGesto("adelante", 30);
  igual(1, enviados.length);
  igual("AVANZAR", enviados[0]);
});

prueba("neutral detiene el movimiento con DETENER", () => {
  const { c, detenidos } = arbitro();
  c.setHabilitado(true); c.procesarGesto("neutral", 0); c.armar();
  c.procesarGesto("izquierda", 10);
  c.procesarGesto("neutral", 20);
  igual("neutral", detenidos[0]);
});

prueba("soltar la habilitación desarma y manda DETENER una vez", () => {
  const { c, detenidos } = arbitro();
  c.setHabilitado(true); c.procesarGesto("neutral", 0); c.armar();
  c.procesarGesto("adelante", 10);
  c.setHabilitado(false);
  c.setHabilitado(false);
  igual(1, detenidos.length);
  igual(false, c.armado);
});

prueba("conflicto mientras hay movimiento: DETENER y desarme", () => {
  const { c, enviados, detenidos } = arbitro();
  c.setHabilitado(true); c.procesarGesto("neutral", 0); c.armar();
  c.procesarGesto("adelante", 10);
  c.procesarGesto("derecha", 20);
  igual("AVANZAR", enviados[0]);
  igual("conflicto", detenidos[0]);
  igual(false, c.armado);
});

prueba("gesto sin comando en el catálogo (cabina) no envía nada", () => {
  const { c, enviados } = arbitro();
  c.setHabilitado(true); c.procesarGesto("neutral", 0); c.armar();
  c.procesarGesto("cabinaIzquierda", 10);
  igual(0, enviados.length, "cabina bloqueada");
});

prueba("sacudida envía su comando como pulso y el tick lo detiene", () => {
  const { c, enviados, detenidos } = arbitro();
  c.setHabilitado(true); c.procesarGesto("neutral", 0); c.armar();
  c.procesarSacudida("arriba", 100);
  igual("SUBIR_BRAZO", enviados[0]);
  c.tick(400);
  igual(0, detenidos.length, "aún dentro del pulso");
  c.tick(600);
  igual("pulso-terminado", detenidos[0]);
});

prueba("datos inválidos desarman y detienen", () => {
  const { c, detenidos } = arbitro();
  c.setHabilitado(true); c.procesarGesto("neutral", 0); c.armar();
  c.procesarGesto("adelante", 10);
  c.procesarGesto("invalido", 20);
  igual("invalido", detenidos[0]);
  igual(false, c.armado);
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
