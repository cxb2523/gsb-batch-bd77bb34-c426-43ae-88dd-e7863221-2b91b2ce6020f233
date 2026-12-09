// Partida de plataformas: raíz de estado que agrupa al jugador, los enemigos y los temporizadores, y garantiza las
// tres promesas del género de acción:
//   1. Determinismo: un paso es una función pura de (estado, mando). Ni azar ni reloj del sistema; el mundo y el
//      perfil se inyectan. Mismo mando en los mismos pasos = misma posición, eventos y daño, con cualquier dt real.
//   2. Aislamiento de reinicio: `reiniciar` reconstruye el estado inicial (entidades, temporizadores, colas de
//      eventos, tiempo de partida). Nada del juego anterior sobrevive.
//   3. Memoria acotada: las colas se vacían en cada paso y no se crean entidades ni listas sin tope; correr diez
//      minutos no hace crecer el estado ni el tiempo por paso.
// Es dominio puro: no importa del motor ni de gráficos. Quien quiera usar `Entrada`/`Camara` lo hace desde la capa
// de aplicación y arma el `Mando`; aquí solo entran datos.

import { ColaEventos } from "../../../nucleo/eventos.ts";
import { Cuerpo } from "./cuerpo.ts";
import { EnemigoPatrulla, type EventoEnemigo } from "./enemigo.ts";
import type { MundoTiles } from "./grilla.ts";
import { type Mando, Plataformero, type EventoMovimiento } from "./plataformero.ts";

export type EventoPartida = EventoMovimiento | EventoEnemigo | { readonly tipo: "reinicio" };

interface Temporizador {
  /** Segundos restantes (llega a 0 y se descarta). */
  t: number;
  /** Etiqueta para poder cancelarlo desde la capa de juego. */
  readonly clave: string;
}

export interface OpcionesPartida {
  readonly mundo: MundoTiles;
  readonly jugador: Plataformero;
  readonly enemigos?: readonly EnemigoPatrulla[];
  /** Vida inicial del jugador (la partida aplica el daño de pinchos y contacto). */
  readonly vidaMax: number;
  /** Daño de los pinchos al tocarlos. */
  readonly danoPinchos?: number;
  /** Daño del contacto con un enemigo. */
  readonly danoContacto?: number;
}

/**
 * Agregado raíz de una partida de plataformas. Toda la mutable del juego está referenciada desde aquí, por lo que
 * `reiniciar` basta para dejar el sistema como recién creado.
 */
export class PartidaPlataformas {
  readonly mundo: MundoTiles;
  readonly jugador: Plataformero;
  readonly enemigos: EnemigoPatrulla[];
  readonly eventos = new ColaEventos<EventoPartida>();
  vida: number;
  readonly vidaMax: number;
  /** Segundos de juego acumulados (solo avanza en pasos simulados; vuelve a 0 al reiniciar). */
  tiempo = 0;
  /** Número de veces que se reinició la partida (útil para pruebas y repeticiones). */
  vecesReiniciada = 0;
  /** Segundos restantes de invulnerabilidad tras recibir daño: el contacto no daña dos veces seguidas. */
  private inmuneT = 0;
  private readonly danoPinchos: number;
  private readonly danoContacto: number;
  private readonly x0: number;
  private readonly y0: number;
  private readonly temporizadores: Temporizador[] = [];

  constructor(op: OpcionesPartida) {
    this.mundo = op.mundo;
    this.jugador = op.jugador;
    this.enemigos = [...(op.enemigos ?? [])];
    this.vidaMax = op.vidaMax;
    this.vida = op.vidaMax;
    this.danoPinchos = op.danoPinchos ?? 1;
    this.danoContacto = op.danoContacto ?? 1;
    this.x0 = op.jugador.cuerpo.x;
    this.y0 = op.jugador.cuerpo.y;
    // El estado inicial es la línea base: que ninguna cola traiga eventos de antes de construir la partida.
    this.jugador.eventos.vaciar();
    for (const e of this.enemigos) e.eventos.vaciar();
  }

  /** Programar un aviso en `seg` segundos (determinista, sin setTimeout). Cancelado por reinicio. */
  programar(clave: string, seg: number): void {
    this.temporizadores.push({ clave, t: Math.max(0, seg) });
  }

  get pendientes(): number {
    return this.temporizadores.length;
  }

  /** Claves de temporizadores que vencieron en este paso (se devuelven y descartan en el mismo movimiento). */
  private avanzarTemporizadores(dt: number): string[] {
    const vencidas: string[] = [];
    const vivas: Temporizador[] = [];
    for (const t of this.temporizadores) {
      t.t -= dt;
      if (t.t <= 0) vencidas.push(t.clave);
      else vivas.push(t);
    }
    this.temporizadores.length = 0;
    this.temporizadores.push(...vivas);
    return vencidas;
  }

  /**
   * Un paso de simulación. Las colas de eventos del jugador y los enemigos se drenan SIEMPRE al final del paso,
   * aunque el jugador esté muerto: así ninguna cola crece entre pasos.
   */
  paso(dt: number, mando: Mando): void {
    this.tiempo += dt;
    this.inmuneT = Math.max(0, this.inmuneT - dt);
    void this.avanzarTemporizadores(dt);
    const j = this.jugador;
    j.actualizar(dt, mando, this.mundo);
    if (!j.muerto) {
      for (const e of this.enemigos) {
        e.actualizar(dt, this.mundo, j.cuerpo.centroX, j.cuerpo.centroY);
        for (const ev of e.eventos.vaciar()) {
          this.eventos.emitir(ev);
          if (!j.muerto && ev.tipo === "contacto") this.recibirDano(this.danoContacto, ev.empujeX);
        }
      }
    } else {
      for (const e of this.enemigos) e.eventos.vaciar();
    }
    for (const ev of j.eventos.vaciar()) {
      this.eventos.emitir(ev);
      if (ev.tipo === "pinchos" && !j.muerto) this.recibirDano(this.danoPinchos, j.dir * 160);
    }
  }

  /** Aplica daño al jugador y, si la vida llega a 0, lo deja en el estado legal de muerte. */
  recibirDano(cantidad: number, empujeX: number): void {
    if (this.jugador.muerto || this.inmuneT > 0) return; // ventana de invulnerabilidad: un contacto, un daño
    this.inmuneT = 0.5;
    this.vida = Math.max(0, this.vida - cantidad);
    if (this.vida <= 0) {
      this.jugador.morir();
      // El evento de muerte que emite `morir` se propaga por la cola de la partida.
      for (const ev of this.jugador.eventos.vaciar()) this.eventos.emitir(ev);
    } else {
      this.jugador.herir(empujeX);
      for (const ev of this.jugador.eventos.vaciar()) this.eventos.emitir(ev);
    }
  }

  /** Devuelve y vacía los eventos del paso (una vez por paso, desde la capa de aplicación). */
  consumirEventos(): EventoPartida[] {
    return this.eventos.vaciar();
  }

  /**
   * Reinicio completo y aislado: jugador a su posición y estado de fábrica, enemigos a los suyos, vida completa,
   * tiempo y temporizadores a cero, colas vacías. El mundo (grilla) es inmutable para la simulación, no se toca.
   */
  reiniciar(): void {
    this.jugador.reiniciar(this.x0, this.y0);
    for (const e of this.enemigos) e.reiniciar();
    this.vida = this.vidaMax;
    this.tiempo = 0;
    this.inmuneT = 0;
    this.temporizadores.length = 0;
    this.eventos.vaciar();
    this.vecesReiniciada++;
    this.eventos.emitir({ tipo: "reinicio" });
  }

  /** Instantánea plana del estado (pruebas, golden master y repeticiones). */
  instantanea(): {
    tiempo: number;
    vida: number;
    muerto: boolean;
    x: number;
    y: number;
    vx: number;
    vy: number;
    enSuelo: boolean;
    colgado: number;
    subiendo: boolean;
    heridoT: number;
    enemigos: ReadonlyArray<{ x: number; y: number; dir: number; muerto: boolean }>;
    pendientes: number;
    eventosPendientes: number;
  } {
    const j: Cuerpo = this.jugador.cuerpo;
    return {
      tiempo: this.tiempo,
      vida: this.vida,
      muerto: this.jugador.muerto,
      x: j.x,
      y: j.y,
      vx: j.vx,
      vy: j.vy,
      enSuelo: j.enSuelo,
      colgado: this.jugador.colgado,
      subiendo: this.jugador.subiendoBorde,
      heridoT: this.jugador.heridoT,
      enemigos: this.enemigos.map((e) => ({ x: e.cuerpo.x, y: e.cuerpo.y, dir: e.dir, muerto: e.muerto })),
      pendientes: this.pendientes,
      eventosPendientes: this.eventos.pendientes.length,
    };
  }
}
