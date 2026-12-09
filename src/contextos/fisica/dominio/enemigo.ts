// Enemigo patrullero determinista: camina entre dos límites en el suelo, da la vuelta en paredes y cornisas, y daña
// al jugador por contacto. Lógica pura (sin azar ni tiempo del sistema): mismo `dt` y mismas entradas dan la misma
// posición y los mismos eventos en cualquier cuadro. Usa el mismo `mover` por subpasos que el jugador, así que un
// tirón de frames no lo hace atravesar paredes. Toda su vida vive en memoria acotada: no crea listas ni clausuras.

import { ColaEventos } from "../../../nucleo/eventos.ts";
import { Cuerpo, mover } from "./cuerpo.ts";
import { esSolida, type MundoTiles } from "./grilla.ts";

export type EventoEnemigo =
  | { readonly tipo: "giro"; readonly dir: 1 | -1 }
  | { readonly tipo: "contacto"; readonly empujeX: number };

export interface ConfigEnemigo {
  /** Velocidad de patrulla (px/s). */
  readonly vel: number;
  /** Gravedad (px/s²). */
  readonly gravedad: number;
  /** Caída máxima (px/s). */
  readonly caidaMax: number;
  /** Empuje horizontal aplicado al jugador al chocar. */
  readonly empuje: number;
  /** Radio de contacto en px (mitad del cuerpo suele bastar). */
  readonly contacto: number;
}

export const CONFIG_ENEMIGO_BASE: ConfigEnemigo = {
  vel: 48,
  gravedad: 980,
  caidaMax: 420,
  empuje: 170,
  contacto: 14,
};

/**
 * Enemigo que patrulla un tramo de suelo. El estado completo (posición, velocidad, sentido, temporizadores) vive en
 * la instancia y vuelve a su valor inicial con `reiniciar`: una partida nueva no hereda nada de la anterior.
 */
export class EnemigoPatrulla {
  readonly cuerpo: Cuerpo;
  /** 1 mira a la derecha, -1 a la izquierda. */
  dir: 1 | -1;
  readonly eventos = new ColaEventos<EventoEnemigo>();
  /** Muerto: se ignora en la simulación hasta `reiniciar`. */
  muerto = false;
  private readonly x0: number;
  private readonly y0: number;
  private readonly dir0: 1 | -1;
  private readonly minX: number;
  private readonly maxX: number;
  private readonly cfg: ConfigEnemigo;

  constructor(x: number, y: number, minX: number, maxX: number, cfg: ConfigEnemigo = CONFIG_ENEMIGO_BASE, w = 12, h = 16, dir: 1 | -1 = 1) {
    this.cuerpo = new Cuerpo(x, y, w, h);
    this.x0 = x;
    this.y0 = y;
    this.dir0 = dir;
    this.minX = minX;
    this.maxX = maxX;
    this.cfg = cfg;
    this.dir = dir;
  }

  private girar(nueva: 1 | -1): void {
    if (this.dir === nueva) return;
    this.dir = nueva;
    this.eventos.emitir({ tipo: "giro", dir: nueva });
  }

  /** Un paso de simulación puro. El rebote en pared/cornisa y los límites deciden el sentido; el daño por contacto
   * lo reporta `contacta`, la capa de juego aplica `Plataformero.herir`. */
  actualizar(dt: number, mundo: MundoTiles, jugadorX: number, jugadorCentroY: number): void {
    if (this.muerto) {
      this.cuerpo.congelar();
      return;
    }
    const c = this.cuerpo;
    const T = mundo.tile;
    // ¿Hay suelo justo delante? Si no, cornisa: da la vuelta antes de caer.
    const frenteX = this.dir > 0 ? c.x + c.w + 2 : c.x - 2;
    const filaPies = Math.floor((c.y + c.h + 2) / T);
    const haySueloDelante = esSolida(mundo.celda(Math.floor(frenteX / T), filaPies)) || mundo.celda(Math.floor(frenteX / T), filaPies) === 2;
    if (c.pared !== 0) this.girar((-c.pared) as 1 | -1);
    else if (!haySueloDelante && c.enSuelo) this.girar((-this.dir) as 1 | -1);
    if (c.x <= this.minX && this.dir < 0) this.girar(1);
    if (c.x + c.w >= this.maxX && this.dir > 0) this.girar(-1);

    c.vx = this.dir * this.cfg.vel;
    c.vy = Math.min(this.cfg.caidaMax, c.vy + this.cfg.gravedad * dt);
    mover(c, mundo, dt);
    if (this.contacta(jugadorX, jugadorCentroY)) this.eventos.emitir({ tipo: "contacto", empujeX: this.dir * this.cfg.empuje });
  }

  /** ¿El jugador (punto central) está dentro del radio de contacto de este enemigo? */
  contacta(jugadorX: number, jugadorCentroY: number): boolean {
    const c = this.cuerpo;
    return (
      Math.abs(jugadorX - c.centroX) <= this.cfg.contacto &&
      Math.abs(jugadorCentroY - c.centroY) <= c.h / 2 + 10
    );
  }

  /** Estado de fábrica: la nueva partida empieza con el enemigo exactamente donde se definió. */
  reiniciar(): void {
    this.cuerpo.teletransportar(this.x0, this.y0);
    this.cuerpo.vx = 0;
    this.cuerpo.vy = 0;
    this.cuerpo.enSuelo = false;
    this.cuerpo.pared = 0;
    this.cuerpo.techo = false;
    this.cuerpo.pinchos = false;
    this.dir = this.dir0;
    this.muerto = false;
    this.eventos.vaciar();
  }
}
