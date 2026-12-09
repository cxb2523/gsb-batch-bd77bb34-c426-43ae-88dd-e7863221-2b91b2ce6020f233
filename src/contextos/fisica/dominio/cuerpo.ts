// Cuerpo AABB y movimiento por ejes separados contra una grilla de tiles. Sin motor de física genérico: cada píxel
// es predecible y afinable (lo que un juego de plataformas o top-down necesita).
//   - Primero X, después Y. Plataformas de un sentido. Pinchos al tocar con los pies.
//   - Corrección de esquinas (opcional, px): si la cabeza roza un techo por ≤ N px se desliza al hueco; si el cuerpo
//     choca una cornisa que está ≤ N px sobre los pies, la sube. Nunca "un salto que se queda a un pelo".
//   - `ant` guarda la posición al empezar el paso para interpolar el dibujo (bucle de paso fijo).

import { Celda, esSolida, type MundoTiles } from "./grilla.ts";

export class Cuerpo {
  x: number;
  y: number;
  w: number;
  h: number;
  vx = 0;
  vy = 0;
  antX: number;
  antY: number;
  enSuelo = false;
  /** -1 chocó a la izquierda, 1 a la derecha, 0 nada (último paso). */
  pared = 0;
  techo = false;
  pinchos = false;

  constructor(x: number, y: number, w: number, h: number) {
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
    this.antX = x;
    this.antY = y;
  }

  get centroX(): number {
    return this.x + this.w / 2;
  }
  get centroY(): number {
    return this.y + this.h / 2;
  }
  get pies(): number {
    return this.y + this.h;
  }

  /** Posición para dibujar entre dos pasos fijos (alfa 0..1). */
  visual(alfa: number): { x: number; y: number } {
    return { x: this.antX + (this.x - this.antX) * alfa, y: this.antY + (this.y - this.antY) * alfa };
  }

  teletransportar(x: number, y: number): void {
    this.x = this.antX = x;
    this.y = this.antY = y;
  }

  /** Sin interpolación este paso (hitstop, pausa). */
  congelar(): void {
    this.antX = this.x;
    this.antY = this.y;
  }
}

export interface OpcionesMover {
  /** Ignora plataformas de un sentido (bajar con ↓ + salto, enemigos voladores). */
  atravesar?: boolean;
  /** Atraviesa todo (fantasmas, modo depuración). */
  fantasma?: boolean;
  /** Corrección de esquinas en px (0 = apagada; 4 es un buen valor para el jugador). */
  esquinas?: number;
}

const EPS = 0.001;
/** Tamaño máximo de cada subpaso de movimiento (s): ningún subpaso recorre más de ~medio tile. */
const DT_SUBPASO = 1 / 120;
/** Tope de subpasos por llamada (determinista, acota el trabajo ante un dt enorme). */
const MAX_SUBPASOS = 64;

/**
 * Divide `dt` en subpasos de como mucho `DT_SUBPASO` segundos. Así, con cualquier intervalo de cuadro (tirón de
 * frames, dt grande), un cuerpo nunca recorre más de medio tile por subpaso: no puede atravesar paredes, pisos ni
 * pinchos. La secuencia de operaciones es siempre la misma (la división solo depende de `dt`), así que el resultado
 * es idéntico paso a paso con cualquier frame rate.
 */
function subpasos(dt: number): number {
  return Math.max(1, Math.min(MAX_SUBPASOS, Math.ceil(dt / DT_SUBPASO)));
}

/** ¿El cuerpo (en su posición actual) solapa una celda sólida en la columna `col`? */
function chocaColumna(cu: Cuerpo, m: MundoTiles, col: number): boolean {
  const T = m.tile;
  const f0 = Math.floor(cu.y / T);
  const f1 = Math.floor((cu.y + cu.h - EPS) / T);
  for (let f = f0; f <= f1; f++) if (esSolida(m.celda(col, f))) return true;
  return false;
}

export function rectLibre(m: MundoTiles, x: number, y: number, w: number, h: number): boolean {
  const T = m.tile;
  for (let f = Math.floor(y / T); f <= Math.floor((y + h - 0.01) / T); f++) {
    for (let c = Math.floor(x / T); c <= Math.floor((x + w - 0.01) / T); c++) {
      if (esSolida(m.celda(c, f))) return false;
    }
  }
  return true;
}

function deslizarTecho(cu: Cuerpo, m: MundoTiles, n: number): boolean {
  for (let d = 1; d <= n; d++) {
    for (const lado of [-1, 1]) {
      if (rectLibre(m, cu.x + lado * d, cu.y, cu.w, cu.h)) {
        cu.x += lado * d;
        return true;
      }
    }
  }
  return false;
}

function subirCornisa(cu: Cuerpo, m: MundoTiles, col: number, n: number): boolean {
  const T = m.tile;
  const borde = Math.floor((cu.y + cu.h - 0.01) / T) * T;
  const sube = cu.y + cu.h - borde;
  if (sube <= 0 || sube > n) return false;
  if (!rectLibre(m, cu.x, cu.y - sube - 0.01, cu.w, cu.h) || esSolida(m.celda(col, Math.floor((borde - 1) / T)))) return false;
  cu.y -= sube + 0.01;
  return true;
}

/** Mueve el cuerpo un paso `dt` con su velocidad y resuelve colisiones. */
export function mover(cu: Cuerpo, m: MundoTiles, dt: number, op: OpcionesMover = {}): void {
  const T = m.tile;
  const n = op.esquinas ?? 0;
  cu.antX = cu.x;
  cu.antY = cu.y;
  cu.pared = 0;
  cu.techo = false;
  cu.pinchos = false;
  if (op.fantasma) {
    cu.x += cu.vx * dt;
    cu.y += cu.vy * dt;
    cu.enSuelo = false;
    return;
  }
  const k = subpasos(dt);
  const ds = dt / k;
  // --- Eje X por subpasos: un subpaso nunca recorre más de medio tile, así que ni un dash ni un tirón de frames
  // pueden dejar al cuerpo del otro lado de una pared. La corrección de esquinas se evalúa UNA sola vez, sobre la
  // posición completa del paso: así se conserva el comportamiento original (sube peldaños bajos, no escala
  // paredones altos en varios peldaños).
  if (cu.vx !== 0) {
    const yAlEntrar = cu.y;
    let choco = false;
    let colChoque = 0;
    for (let s = 0; s < k && !choco; s++) {
      cu.x += cu.vx * ds;
      const col = cu.vx > 0 ? Math.floor((cu.x + cu.w - EPS) / T) : Math.floor(cu.x / T);
      if (chocaColumna(cu, m, col)) {
        choco = true;
        colChoque = col;
      }
    }
    if (choco) {
      const col = colChoque;
      // La cornisa se evalúa con la altura que el cuerpo tenía al entrar al paso (semántica original), sin
      // asignar objetos: se restaura la y, se prueba y solo se conserva la subida si corresponde.
      const yFinal = cu.y;
      cu.y = yAlEntrar;
      if (n > 0 && subirCornisa(cu, m, col, n)) {
        // peldaño bajo: el cuerpo sube y conserva el avance en X
      } else {
        cu.y = yFinal;
        if (cu.vx > 0) {
          cu.x = col * T - cu.w;
          cu.pared = 1;
        } else {
          cu.x = (col + 1) * T;
          cu.pared = -1;
        }
        cu.vx = 0;
      }
    }
  }
  // --- Eje Y por subpasos: es el eje donde un dt grande puede saltar un piso o una fila de pinchos. Cada
  // subpaso recorre como mucho medio tile, y el aterrizaje se acumula para no perderse entre subpasos.
  let pinchos = false;
  const pieInicioY = cu.y + cu.h;
  cu.enSuelo = false;
  for (let s = 0; s < k; s++) {
    if (cu.enSuelo) break; // ya apoyado: los subpasos restantes no integran ni vuelven a escanear (como un paso único)
    const pieAntes = cu.y + cu.h;
    const vySubpaso = cu.vy; // velocidad al ENTRAR al subpaso: la de subida decide si una plataforma se atraviesa
    cu.y += cu.vy * ds;
    const c0 = Math.floor(cu.x / T);
    const c1 = Math.floor((cu.x + cu.w - EPS) / T);
    if (vySubpaso >= 0) {
      const fila = Math.floor((cu.y + cu.h - EPS) / T);
      const tope = fila * T;
      for (let c = c0; c <= c1; c++) {
        const t = m.celda(c, fila);
        // Plataforma de un sentido: solo aterriza en un subpaso que CAE y cuyo pie venía de encima de la
        // superficie. Es exactamente la condición del código sin subpasos, aplicada en cada subpaso.
        const plataforma = t === Celda.PLATAFORMA && !op.atravesar && pieAntes <= tope + 0.5;
        if (esSolida(t) || plataforma) {
          cu.y = tope - cu.h;
          cu.vy = 0;
          cu.enSuelo = true;
          break;
        }
      }
    } else {
      const fila = Math.floor(cu.y / T);
      for (let c = c0; c <= c1; c++) {
        if (!esSolida(m.celda(c, fila))) continue;
        if (n > 0 && deslizarTecho(cu, m, n)) break;
        cu.y = (fila + 1) * T;
        cu.vy = 0;
        cu.techo = true;
        break;
      }
    }
    // Pinchos de este subpaso (barrido local).
    if (barrePinchos(cu, m, pieAntes)) pinchos = true;
  }
  // Pinchos del trayecto completo: aunque un aterrizaje corte los subpasos, la franja entre el pie inicial y el
  // final se barre entera, así una caída rápida que "pisa" pinchos y termina en el piso igual los reporta.
  if (barrePinchos(cu, m, pieInicioY)) pinchos = true;
  cu.pinchos = pinchos;
}

/** ¿La franja vertical recorrida por los pies toca alguna celda de pinchos? Cubre tanto el cruce a toda velocidad
 *  (el pie salta por encima de la fila entre dos posiciones) como el cuerpo apoyado sobre pinchos. */
function barrePinchos(cu: Cuerpo, m: MundoTiles, pieAntes: number): boolean {
  const T = m.tile;
  const pieMin = Math.min(pieAntes, cu.y + cu.h);
  const pieMax = Math.max(pieAntes, cu.y + cu.h);
  // Una celda se toca si el intervalo [pieMin-16, pieMax-1] (alturas de fila que el pie ocupa o cruza) la contiene.
  const f0 = Math.floor((pieMin - T) / T);
  const f1 = Math.floor((pieMax - 1) / T);
  for (let f = f0; f <= f1; f++) {
    for (let c = Math.floor((cu.x + 2) / T); c <= Math.floor((cu.x + cu.w - 2) / T); c++) {
      if (m.celda(c, f) === Celda.PINCHOS) return true;
    }
  }
  return false;
}

/** ¿Está parado sobre una plataforma de un sentido (y no sobre roca)? Decide si ↓ + salto la atraviesa. */
export function sobrePlataforma(cu: Cuerpo, m: MundoTiles): boolean {
  const T = m.tile;
  const fila = Math.floor((cu.y + cu.h + 1) / T);
  let plataforma = false;
  for (let c = Math.floor(cu.x / T); c <= Math.floor((cu.x + cu.w - EPS) / T); c++) {
    const t = m.celda(c, fila);
    if (t === Celda.ROCA) return false;
    if (t === Celda.PLATAFORMA) plataforma = true;
  }
  return plataforma;
}

/** ¿Hay suelo justo debajo del punto? (IA que patrulla sin caerse de las cornisas). */
export function haySuelo(m: MundoTiles, px: number, piesY: number): boolean {
  const t = m.celda(Math.floor(px / m.tile), Math.floor((piesY + 2) / m.tile));
  return esSolida(t) || t === Celda.PLATAFORMA;
}
