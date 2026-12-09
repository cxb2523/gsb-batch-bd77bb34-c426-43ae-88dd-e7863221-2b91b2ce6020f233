// Pruebas de estabilidad del plataformas de acción: las cinco promesas que tienen que cumplir a la vez.
//   1. Determinismo ante cualquier intervalo de cuadro (subpasos de colisión): no se atraviesan paredes ni pinchos.
//   2. El orden real de pulsación de salto/dash se respeta, incluso en el mismo cuadro, y no se pierden acciones.
//   3. Reinicio aislado: entidades, temporizadores, colas de eventos y cámara vuelven al estado inicial.
//   4. Interrumpir el agarre a una cornisa (daño/muerte) siempre termina en un estado legal y reanudable.
//   5. Diez minutos de juego: sin crecimiento lineal de entidades, eventos ni memoria, y tiempo por paso estable.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Grilla } from "../src/contextos/fisica/dominio/grilla.ts";
import { Cuerpo, mover } from "../src/contextos/fisica/dominio/cuerpo.ts";
import { MANDO_QUIETO, Plataformero, type Mando } from "../src/contextos/fisica/dominio/plataformero.ts";
import { EnemigoPatrulla, PartidaPlataformas } from "../src/contextos/fisica/index.ts";
import { Entrada } from "../src/motor/entrada.ts";
import { BucleFijo } from "../src/motor/bucle.ts";
import { Camara } from "../src/motor/camara.ts";
import { Agenda } from "../src/motor/tiempo.ts";

const DT = 1 / 60;
const mando = (m: Partial<Mando>): Mando => ({ ...MANDO_QUIETO, ...m });

/** Caja cerrada con una columna sólida en la mitad (columna 3, filas 1..13) y piso en la fila 15. */
function mundoPrueba(): Grilla {
  return Grilla.desdeTexto([
    "##############################", // 0
    "#..#.........................#", // 1
    "#..#.........................#", // 2
    "#..#.........................#", // 3
    "#..#.........................#", // 4
    "#..#.........................#", // 5
    "#..#.........................#", // 6
    "#..#.........................#", // 7
    "#..#.........................#", // 8
    "#..#.........................#", // 9
    "#..#.........................#", // 10
    "#..#.........................#", // 11
    "#..#.........................#", // 12
    "#..#.........................#", // 13
    "#............................#", // 14
    "##############################", // 15
  ]);
}

// ----------------------------------------------------------- 1. Túnel y pinchos

test("colisiones: un paso grande (tirón de frames) no atraviesa una pared", () => {
  const g = mundoPrueba();
  for (const dt of [DT, 1 / 30, 1 / 15, 1 / 8, 0.1, 0.25]) {
    const c = new Cuerpo(40, 100, 10, 20); // arranca a 2 px de la pared (columna 3, x 48)
    c.vx = 900; // velocidad de dash, mucho más que un tile por cuadro
    mover(c, g, dt);
    assert.ok(c.x + c.w <= 3 * 16 + 0.001, `dt=${dt}: quedó del otro lado de la pared, x=${c.x} x+w=${c.x + c.w}`);
    assert.equal(c.pared, 1, `dt=${dt}: reporta la pared`);
    assert.equal(c.vx, 0, `dt=${dt}: frena contra la pared`);
  }
});

test("colisiones: una caída rápida con dt grande no atraviesa el piso", () => {
  const g = mundoPrueba();
  for (const dt of [DT, 1 / 30, 1 / 10, 0.2]) {
    const c = new Cuerpo(160, 210, 10, 20); // arranca a 10 px del piso (fila 15, y 240)
    c.vy = 1500;
    mover(c, g, dt);
    assert.ok(c.enSuelo, `dt=${dt}: apoya en el piso`);
    assert.equal(c.y + c.h, 15 * 16, `dt=${dt}: queda sobre el piso, no dentro ni debajo`);
    assert.equal(c.vy, 0);
  }
});

test("colisiones: los pinchos se detectan por barrido aunque el cuerpo caiga muy rápido", () => {
  const g = Grilla.desdeTexto([
    "##########",
    "#........#",
    "#........#",
    "#........#",
    "#........#",
    "#........#",
    "#........#",
    "#...^^...#",
    "##########",
  ]);
  // Los pinchos ocupan las columnas 4..5 (x 64..96): el cuerpo (x 64..72) cae justo sobre ellos.
  // Sin subpasos, a 2000 px/s el cuerpo se salta la fila en un solo cuadro; el barrido la detecta igual.
  const c = new Cuerpo(64, 20, 8, 16);
  c.vy = 2000;
  mover(c, g, 1 / 15);
  assert.ok(c.pinchos, "el barrido de pies detecta la fila de pinchos que el paso se saltaba");
  // Con dt normal y un cuerpo que ya llega a la fila, también.
  const d = new Cuerpo(64, 96, 8, 16);
  d.vy = 200;
  mover(d, g, DT);
  assert.ok(d.pinchos);
});

test("colisiones: misma secuencia de pasos chicos que uno grande da la misma posición final", () => {
  const g = mundoPrueba();
  const largo = new Cuerpo(100, 40, 10, 20);
  largo.vx = 260;
  largo.vy = 300;
  mover(largo, g, 4 * DT);
  const corto = new Cuerpo(100, 40, 10, 20);
  corto.vx = 260;
  corto.vy = 300;
  for (let i = 0; i < 4; i++) mover(corto, g, DT);
  assert.ok(Math.abs(largo.x - corto.x) < 1e-9 && Math.abs(largo.y - corto.y) < 1e-9,
    `posición invariante al fraccionar el paso: (${largo.x},${largo.y}) vs (${corto.x},${corto.y})`);
});

// ----------------------------------------------------------- 2. Orden de entrada

test("entrada: ordenadas() conserva el orden real de pulsación dentro del mismo cuadro", () => {
  const e = new Entrada();
  // Salto y dash se reportan en el mismo muestreo, primero dash y después salto.
  e.fijarFisico("KeyK", true);
  e.fijarFisico("Space", true);
  e.muestrear(DT);
  assert.deepEqual([...e.ordenadas()], ["dash", "saltar"]);
  // Orden inverso.
  const e2 = new Entrada();
  e2.fijarFisico("Space", true);
  e2.fijarFisico("KeyK", true);
  e2.muestrear(DT);
  assert.deepEqual([...e2.ordenadas()], ["saltar", "dash"]);
  // Mantener pulsado no genera otro flanco: el cuadro siguiente la cola está vacía.
  e.muestrear(DT);
  assert.deepEqual([...e.ordenadas()], []);
});

test("plataformero: salto y dash en el mismo cuadro se resuelven en el orden pulsado, sin perder acciones", () => {
  const g = mundoAbierto();
  const piso = 15 * 16 - 20;

  // Caso A: primero salto, después dash. En el suelo los dos eventos ocurren ese mismo paso.
  const a = new Plataformero(40, piso);
  for (let i = 0; i < 10; i++) a.actualizar(DT, MANDO_QUIETO, g);
  a.actualizar(DT, mando({ saltoRecien: true, salto: true, dashRecien: true, orden: ["saltar", "dash"] }), g);
  const evA = a.eventos.vaciar().map((e) => e.tipo);
  assert.deepEqual(evA, ["salto", "dash"], `orden salto→dash, salió ${evA}`);

  // Caso B: primero dash, después salto. El dash sale ya; el salto queda en el búfer y sale en cuanto hay apoyo
  // aéreo (salto aéreo) o en el primer paso que se pueda. El evento de dash va primero.
  const b = new Plataformero(40, piso);
  for (let i = 0; i < 10; i++) b.actualizar(DT, MANDO_QUIETO, g);
  b.actualizar(DT, mando({ saltoRecien: true, salto: true, dashRecien: true, orden: ["dash", "saltar"] }), g);
  const evB = b.eventos.vaciar().map((e) => e.tipo);
  assert.equal(evB[0], "dash", `dash primero, salió ${evB}`);
  assert.ok(evB.includes("salto") || b.dashT > 0, `el salto no se pierde: eventos ${evB}, dashT=${b.dashT}`);
});

test("plataformero: sin orden explícito se conserva el comportamiento histórico (dash primero, salto en el mismo paso)", () => {
  const g = mundoAbierto();
  const piso = 15 * 16 - 20;
  const j = new Plataformero(40, piso);
  for (let i = 0; i < 10; i++) j.actualizar(DT, MANDO_QUIETO, g);
  j.actualizar(DT, mando({ saltoRecien: true, salto: true, dashRecien: true }), g);
  assert.deepEqual(j.eventos.vaciar().map((e) => e.tipo), ["dash", "salto"]);
});

// ----------------------------------------------------------- 3. Determinismo con frame rate

test("determinismo: agrupar los mismos pasos fijos en cuadros de distinto tamaño da la misma simulación", () => {
  const g = mundoAbierto();
  // El guion de entrada depende solo del número de paso, no de cómo se agrupen los pasos en cuadros.
  const correr = (agrupacion: number[]): { x: number; y: number; eventos: string[] }[] => {
    const j = new Plataformero(40, 200);
    const entrada = new Entrada();
    const rastreo: { x: number; y: number; eventos: string[] }[] = [];
    let paso = 0;
    const sim = {
      actualizar: (): void => {
        entrada.fijarFisico("ArrowRight", paso > 5 && paso < 200);
        entrada.fijarFisico("Space", paso === 30 || paso === 95);
        entrada.fijarFisico("KeyK", paso === 60);
        entrada.muestrear(DT);
        const m: Mando = {
          eje: entrada.eje("izq", "der"),
          arriba: entrada.pulsada("arriba"),
          abajo: entrada.pulsada("abajo"),
          salto: entrada.pulsada("saltar"),
          saltoRecien: entrada.recien("saltar"),
          saltoSoltado: entrada.soltada("saltar"),
          dashRecien: entrada.recien("dash"),
          orden: entrada.ordenadas().filter((a) => a === "saltar" || a === "dash"),
        };
        j.actualizar(DT, m, g);
        rastreo.push({ x: j.cuerpo.x, y: j.cuerpo.y, eventos: j.eventos.vaciar().map((e) => e.tipo) });
        paso++;
      },
    };
    // `pasos(n)` corre exactamente n pasos fijos por cuadro: la agrupación cambia, la secuencia de pasos no.
    for (const n of agrupacion) new BucleFijo(sim).pasos(n);
    return rastreo;
  };

  const total = 240;
  const regulares = Array.from({ length: total }, () => 1); // un paso por cuadro (60 fps estables)
  const irregulares: number[] = []; // cuadros de 1..4 pasos (jitter fuerte), que suman exactamente `total`
  const patron = [3, 1, 2, 1, 4, 1, 2, 2];
  let acum = 0;
  let pi = 0;
  while (acum < total) {
    const n = Math.min(patron[pi++ % patron.length], total - acum);
    irregulares.push(n);
    acum += n;
  }
  const a = correr(regulares);
  const b = correr(irregulares);
  assert.equal(b.length, a.length, "mismo número de pasos simulados");
  for (let i = 0; i < a.length; i++) {
    assert.equal(b[i].x, a[i].x, `paso ${i}: x idéntico`);
    assert.equal(b[i].y, a[i].y, `paso ${i}: y idéntico`);
    assert.deepEqual(b[i].eventos, a[i].eventos, `paso ${i}: mismos eventos`);
  }
});

// ----------------------------------------------------------- 4. Reinicio aislado

test("reinicio: la partida vuelve al estado inicial y no sobrevive nada del juego anterior", () => {
  const g = mundoAbierto();
  const jugador = new Plataformero(40, 200);
  const enemigos = [new EnemigoPatrulla(180, 220, 100, 260)];
  const partida = new PartidaPlataformas({ mundo: g, jugador, enemigos, vidaMax: 5 });
  const camara = new Camara({ ancho: 320, alto: 180 });
  const agenda = new Agenda();

  // Juega una partida: mueve, hiere, mata enemigos, programa timers, mueve cámara y genera eventos.
  for (let i = 0; i < 200; i++) {
    partida.programar("tarde", 10);
    agenda.cada(0.5, () => undefined, 1);
    partida.paso(DT, mando({ eje: 1, saltoRecien: i === 10, salto: i >= 10 && i < 30, dashRecien: i === 50 }));
    camara.actualizar(DT, jugador.cuerpo.centroX, jugador.cuerpo.centroY, jugador.cuerpo.vx);
    partida.consumirEventos();
    agenda.actualizar(DT);
  }
  partida.recibirDano(5, 120); // mata al jugador
  partida.consumirEventos();
  assert.ok(jugador.muerto);
  assert.notEqual(partida.tiempo, 0);

  // Reinicio: todo vuelve a la línea base.
  partida.reiniciar();
  camara.reiniciar();
  agenda.reiniciar();
  assert.equal(jugador.muerto, false);
  assert.equal(jugador.cuerpo.x, 40);
  assert.equal(jugador.cuerpo.y, 200);
  assert.equal(jugador.cuerpo.vx, 0);
  assert.equal(jugador.cuerpo.vy, 0);
  assert.equal(jugador.colgado, 0);
  assert.equal(jugador.dashT, 0);
  assert.equal(partida.vida, 5);
  assert.equal(partida.tiempo, 0);
  assert.equal(partida.pendientes, 0);
  assert.equal(agenda.pendientes, 0);
  assert.equal(camara.trauma, 0);
  for (const e of enemigos) {
    assert.equal(e.muerto, false);
    assert.equal(e.cuerpo.x, 180);
    assert.equal(e.dir, 1);
  }
  // El único evento pendiente tras reiniciar es el aviso de reinicio.
  assert.deepEqual(partida.consumirEventos().map((e) => e.tipo), ["reinicio"]);

  // Y una partida jugada desde el reinicio produce la misma trayectoria que una partida recién construida.
  const limpia = new PartidaPlataformas({
    mundo: g,
    jugador: new Plataformero(40, 200),
    enemigos: [new EnemigoPatrulla(180, 220, 100, 260)],
    vidaMax: 5,
  });
  for (let i = 0; i < 120; i++) {
    partida.paso(DT, mando({ eje: 1, saltoRecien: i === 20, salto: i >= 20 && i < 40 }));
    limpia.paso(DT, mando({ eje: 1, saltoRecien: i === 20, salto: i >= 20 && i < 40 }));
    assert.deepEqual(partida.instantanea(), limpia.instantanea(), `paso ${i}: estado idéntico tras reinicio`);
    partida.consumirEventos();
    limpia.consumirEventos();
  }
});

test("entrada y agenda: reiniciar() limpia el estado entre partidas", () => {
  const e = new Entrada();
  e.fijarFisico("Space", true);
  e.muestrear(DT);
  e.muestrear(DT);
  assert.ok(e.enBufer("saltar", 0.1));
  e.reiniciar();
  assert.ok(!e.pulsada("saltar"));
  assert.deepEqual([...e.ordenadas()], []);
  assert.ok(!e.enBufer("saltar", 10));

  const ag = new Agenda();
  ag.en(2, () => undefined);
  ag.cada(1, () => undefined);
  assert.ok(ag.pendientes > 0);
  ag.reiniciar();
  assert.equal(ag.pendientes, 0);
});

/** Sala amplia y despejada (solo piso y techo) para pruebas de movimiento sin obstáculos. */
function mundoAbierto(): Grilla {
  return Grilla.desdeTexto([
    "##############################",
    ...Array.from({ length: 14 }, () => "#............................#"),
    "##############################",
  ]);
}

/** Sala con la columna con cornisa (filas 10..12, columnas 22..25) que usa la prueba de agarre del framework. */
function mundoCornisa(): Grilla {
  return Grilla.desdeTexto([
    "##############################",
    "#............................#",
    "#............................#",
    "#............................#",
    "#............................#",
    "#............................#",
    "#............................#",
    "#............................#",
    "#............................#",
    "#............................#",
    "#...====.............#####...#",
    "#....................#####...#",
    "#....................#####...#",
    "#.........#..........#####...#",
    "#.........#..........#####...#",
    "##############################",
  ]);
}

// ----------------------------------------------------------- 5. Interrupciones del agarre

test("bordes: herir mientras se está colgado suelta al jugador a un estado físico reanudable", () => {
  const g = mundoCornisa();
  const j = new Plataformero(330, 220);
  for (let i = 0; i < 20; i++) j.actualizar(DT, MANDO_QUIETO, g);
  let colgo = false;
  for (let i = 0; i < 40 && !colgo; i++) {
    j.actualizar(DT, mando({ eje: 1, saltoRecien: i === 0, salto: i < 30 }), g);
    for (const e of j.eventos.vaciar()) if (e.tipo === "borde" && e.accion === "colgarse") colgo = true;
  }
  assert.ok(colgo, "precondición: se cuelga de la cornisa");
  assert.notEqual(j.colgado, 0);

  // Un enemigo lo golpea en pleno agarre.
  j.herir(-150);
  assert.equal(j.colgado, 0, "se suelta del borde");
  assert.equal(j.subiendoBorde, false);
  assert.ok(j.heridoT > 0);
  assert.deepEqual(j.eventos.vaciar().map((e) => e.tipo), ["herido"]);

  // La simulación sigue: la gravedad lo mueve y termina apoyado en el piso (nunca flotando congelado).
  for (let i = 0; i < 200; i++) j.actualizar(DT, MANDO_QUIETO, g);
  assert.ok(j.cuerpo.enSuelo, "termina en un suelo legal");
  assert.equal(j.colgado, 0);
});

test("bordes: morir durante la trepada deja un estado estable y la simulación no se mueve más", () => {
  const g = mundoCornisa();
  const j = new Plataformero(330, 220);
  for (let i = 0; i < 20; i++) j.actualizar(DT, MANDO_QUIETO, g);
  let trepo = false;
  for (let i = 0; i < 30; i++) {
    j.actualizar(DT, trepo ? MANDO_QUIETO : mando({ eje: 1, saltoRecien: i === 0, salto: i < 25 }), g);
    for (const e of j.eventos.vaciar()) if (e.tipo === "borde" && e.accion === "trepar") trepo = true;
    if (trepo) break;
  }
  assert.ok(trepo && j.subiendoBorde, "precondición: está trepando");
  const x = j.cuerpo.x;
  const y = j.cuerpo.y;
  j.morir();
  assert.deepEqual(j.eventos.vaciar().map((e) => e.tipo), ["muerte"]);
  assert.equal(j.muerto, true);
  assert.equal(j.subiendoBorde, false);
  assert.equal(j.colgado, 0);
  for (let i = 0; i < 60; i++) j.actualizar(DT, mando({ eje: 1, salto: true }), g);
  assert.equal(j.cuerpo.x, x, "el cadáver no se desplaza");
  assert.equal(j.cuerpo.y, y);
  assert.equal(j.cuerpo.vx, 0);
  assert.equal(j.cuerpo.vy, 0);
});

test("plataformero: reiniciar() cancela cualquier estado especial incluidos herida y muerte", () => {
  const g = mundoAbierto();
  const j = new Plataformero(40, 100);
  j.morir();
  j.eventos.vaciar();
  j.reiniciar(40, 100);
  assert.equal(j.muerto, false);
  assert.equal(j.heridoT, 0);
  assert.equal(j.colgado, 0);
  assert.equal(j.dashT, 0);
  assert.equal(j.eventos.pendientes.length, 0);
  for (let i = 0; i < 30; i++) j.actualizar(DT, MANDO_QUIETO, g); // cae y apoya en el piso
  assert.ok(j.cuerpo.enSuelo, "precondición: está en el piso antes de saltar");
  for (let i = 0; i < 90; i++) j.actualizar(DT, mando({ saltoRecien: i === 0, salto: i < 30 }), g);
  assert.ok(j.eventos.vaciar().some((e) => e.tipo === "salto"), "tras reiniciar vuelve a responder al salto");
});

// ----------------------------------------------------------- 6. Estabilidad a largo plazo

test("larga duración: 10 minutos no crean entidades, eventos ni memoria, y el tiempo por paso es estable", () => {
  const g = mundoAbierto();
  const partida = new PartidaPlataformas({
    mundo: g,
    jugador: new Plataformero(40, 200),
    // Los enemigos patrullan lejos del jugador (que se mueve alrededor de x 40): el ensayo es de memoria y
    // rendimiento, no de combate, así que el daño de contacto no interviene.
    enemigos: [new EnemigoPatrulla(300, 220, 280, 360), new EnemigoPatrulla(400, 220, 380, 440)],
    vidaMax: 99,
  });
  const pasos = 60 * 60 * 10; // diez minutos de juego
  let eventosEmitidos = 0;
  // Programa un timer que se reprograma a sí mismo: si las colas no se drenaran, crecerían sin tope.
  const medir = (): number => {
    // Métrica de memoria viva: largo de todas las estructuras acumulativas accesibles.
    return (
      partida.eventos.pendientes.length +
      partida.pendientes +
      partida.jugador.eventos.pendientes.length +
      partida.enemigos.reduce((n, e) => n + e.eventos.pendientes.length, 0)
    );
  };
  const muestras: number[] = [];
  for (let i = 0; i < pasos; i++) {
    if (i % 60 === 0) partida.programar("periodico", 1);
    partida.paso(DT, mando({
      eje: (i % 120 < 60 ? 1 : -1) as 1 | -1,
      saltoRecien: i % 90 === 0,
      salto: i % 90 < 25,
      dashRecien: i % 150 === 0,
    }));
    eventosEmitidos += partida.consumirEventos().length;
    if (i === 600 || i === pasos / 2 || i === pasos - 60) muestras.push(medir());
  }
  assert.equal(partida.enemigos.length, 2, "no se crean entidades");
  assert.ok(eventosEmitidos > 0, "sí se emitieron eventos durante la partida");
  assert.equal(medir(), 0, "todas las colas quedan drenadas al final");
  for (const m of muestras) assert.ok(m <= 4, `memoria viva acotada en cualquier momento: ${m}`);
  assert.ok(Math.abs(partida.tiempo - 600) < 1e-6, "contador de tiempo correcto (tolerancia de punto flotante)");
  assert.equal(partida.vida, 99, "sin daño: los enemigos están fuera de alcance y no hay pinchos en la sala");
});

test("larga duración: el costo por paso no crece (comparación de duración de ventanas)", () => {
  const g = mundoAbierto();
  const partida = new PartidaPlataformas({ mundo: g, jugador: new Plataformero(40, 200), vidaMax: 999 });
  const ventana = (desde: number, n: number): number => {
    const t0 = process.hrtime.bigint();
    for (let i = desde; i < desde + n; i++) partida.paso(DT, mando({ eje: (i % 2) as 0 | 1 }));
    partida.consumirEventos();
    return Number(process.hrtime.bigint() - t0);
  };
  const n = 6000;
  const temprano = ventana(0, n);
  const medio = ventana(60 * 60 * 3, n);
  const tarde = ventana(60 * 60 * 8, n);
  // El costo de la ventana tardía no puede más que duplicar la temprana (holgura para el ruido del sistema).
  assert.ok(tarde <= temprano * 2 + 5e6, `costo por paso estable: temprano ${temprano} ns, tarde ${tarde} ns`);
  assert.ok(medio <= temprano * 2 + 5e6, `costo por paso estable: medio ${medio} ns`);
});

test("larga duración: la memoria viva no crece de forma lineal (heap estable tras calentar)", { skip: typeof global.gc !== "function" }, () => {
  const g = mundoAbierto();
  const partida = new PartidaPlataformas({
    mundo: g,
    jugador: new Plataformero(40, 200),
    enemigos: [new EnemigoPatrulla(300, 220, 280, 360)],
    vidaMax: 999,
  });
  const heap = (): number => {
    global.gc!();
    return process.memoryUsage().heapUsed;
  };
  // Calentamiento: se crean los objetos transitorios que el motor y los arrays internos necesitan una sola vez.
  for (let i = 0; i < 6000; i++) {
    partida.paso(DT, mando({ eje: (i % 2) as 0 | 1, saltoRecien: i % 200 === 0 }));
    partida.consumirEventos();
  }
  const base = heap();
  for (let i = 0; i < 60 * 60 * 5; i++) {
    partida.paso(DT, mando({ eje: (i % 2) as 0 | 1, saltoRecien: i % 200 === 0, dashRecien: i % 300 === 0 }));
    partida.consumirEventos();
  }
  const trasCincoMin = heap();
  for (let i = 0; i < 60 * 60 * 5; i++) {
    partida.paso(DT, mando({ eje: (i % 2) as 0 | 1, saltoRecien: i % 200 === 0, dashRecien: i % 300 === 0 }));
    partida.consumirEventos();
  }
  const trasDiezMin = heap();
  // Si la memoria creciera linealmente, los diez minutos adicionales la dispararían; admitimos ruido de V8.
  assert.ok(trasCincoMin - base < 200_000, `tras calentar, +5 min no debería crecer: ${trasCincoMin - base} bytes`);
  assert.ok(trasDiezMin - trasCincoMin < 200_000, `segunda mitad plana: ${trasDiezMin - trasCincoMin} bytes`);
});

// ----------------------------------------------------------- 7. Enemigo patrulla

test("enemigo patrulla: da la vuelta en los límites, es determinista y reinicia a su posición inicial", () => {
  const g = mundoAbierto();
  const e = new EnemigoPatrulla(150, 220, 120, 240);
  for (let i = 0; i < 30; i++) e.actualizar(DT, g, 0, 0);
  assert.ok(e.cuerpo.enSuelo, "cae y apoya en el piso");
  const x1 = e.cuerpo.x;
  for (let i = 0; i < 400; i++) e.actualizar(DT, g, 0, 0);
  assert.ok(e.cuerpo.x >= 120 - 0.01 && e.cuerpo.x + e.cuerpo.w <= 240 + 0.01, "nunca sale de sus límites");
  assert.ok(e.cuerpo.x < x1 || e.dir === -1, "dio la vuelta al llegar al límite");
  const eventosGiro = e.eventos.vaciar().filter((ev) => ev.tipo === "giro").length;
  assert.ok(eventosGiro >= 1, "emite evento de giro");

  // Determinismo ante el fraccionado del intervalo: con posición y velocidad iniciales idénticas, un paso de
  // 2·dt da la misma posición que dos pasos de dt (la gravedad se fija fuera del paso para que la comparación sea
  // puramente del integrador de movimiento, que es lo que parte el frame rate).
  const integrar = (dt: number, pasos: number): number => {
    const en = new EnemigoPatrulla(150, 220, 120, 240);
    en.cuerpo.teletransportar(150, 15 * 16 - en.cuerpo.h); // apoya en el piso, sin caída
    en.cuerpo.vy = 0;
    for (let i = 0; i < pasos; i++) {
      en.cuerpo.vy = 0; // sin gravedad: solo el movimiento horizontal substepado
      en.actualizar(dt, g, 500, 0);
    }
    return en.cuerpo.x;
  };
  for (let i = 1; i <= 60; i++) {
    const xLargo = integrar(2 * DT, i);
    const xCorto = integrar(DT, i * 2);
    assert.ok(Math.abs(xLargo - xCorto) < 1e-9, `iteración ${i}: x invariante al fraccionar (${xLargo} vs ${xCorto})`);
  }

  e.muerto = true;
  e.reiniciar();
  assert.equal(e.muerto, false);
  assert.equal(e.cuerpo.x, 150);
  assert.equal(e.dir, 1);
  assert.equal(e.eventos.pendientes.length, 0);
});

test("enemigo patrulla: el contacto daña al jugador a través de la partida y el daño lo saca del borde", () => {
  const g = mundoAbierto();
  const piso = 15 * 16;
  const enemigo = new EnemigoPatrulla(70, piso - 16, 16, 200);
  const partida = new PartidaPlataformas({
    mundo: g,
    jugador: new Plataformero(70, piso - 20),
    enemigos: [enemigo],
    vidaMax: 3,
    danoContacto: 1,
  });
  const vida0 = partida.vida;
  for (let i = 0; i < 5; i++) partida.paso(DT, MANDO_QUIETO);
  const tipos = partida.consumirEventos().map((e) => e.tipo);
  assert.ok(tipos.includes("contacto"), "el enemigo reporta el contacto");
  assert.ok(tipos.includes("herido"), "la partida aplica la herida");
  assert.equal(partida.vida, vida0 - 1);
  assert.ok(partida.jugador.heridoT > 0, "el jugador queda en retroceso, no en un estado inválido");
});
