import type * as d3 from "d3";
import type { ChainConstraint, Link, Node } from "./types";
import { clamp } from "./utils";

export type ChainStraightenOpts = {
  /** maximal erlaubter Knick, z.B. 10 */
  maxAngleDeg: number;
  /** Stärke der Korrektur, z.B. 0.18–0.35 */
  strength: number;
  /** wie stark B als "Gelenk" mitbewegt wird (0..0.3) */
  backPull?: number;
};

export function chainStraightenForce(
  nodeById: Map<string, Node>,
  constraints: ChainConstraint[],
  opts: ChainStraightenOpts,
) {
  const maxAngleRad = (opts.maxAngleDeg * Math.PI) / 180;
  const cosThreshold = Math.cos(maxAngleRad);
  const strength = opts.strength;
  const backPull = opts.backPull ?? 0.12;

  function force() {
    for (const c of constraints) {
      const a = nodeById.get(c.a);
      const b = nodeById.get(c.b);
      const n = nodeById.get(c.c);

      if (!a || !b || !n) continue;

      const ax = a.x ?? 0;
      const ay = a.y ?? 0;
      const bx = b.x ?? 0;
      const by = b.y ?? 0;
      const cx = n.x ?? 0;
      const cy = n.y ?? 0;

      const v1x = bx - ax;
      const v1y = by - ay;
      const v2x = cx - bx;
      const v2y = cy - by;

      const len1 = Math.hypot(v1x, v1y);
      const len2 = Math.hypot(v2x, v2y);

      if (len1 < 1e-6 || len2 < 1e-6) continue;

      const dot = (v1x * v2x + v1y * v2y) / (len1 * len2);
      const cosAng = clamp(dot, -1, 1);

      // wenn schon fast gerade (<= maxAngle): nichts tun
      if (cosAng >= cosThreshold) continue;

      // Zielpunkt für C: in Richtung AB, gleiche Segmentlänge wie BC
      const dirx = v1x / len1;
      const diry = v1y / len1;

      const desiredCx = bx + dirx * len2;
      const desiredCy = by + diry * len2;

      const dx = desiredCx - cx;
      const dy = desiredCy - cy;

      // je stärker der Knick, desto stärker die Korrektur
      const w = cosThreshold - cosAng; // 0..~2
      const k = strength * w;

      n.vx = (n.vx ?? 0) + dx * k;
      n.vy = (n.vy ?? 0) + dy * k;

      // kleines Gegengewicht aufs Gelenk, damit nicht nur C "zerrt"
      b.vx = (b.vx ?? 0) - dx * k * backPull;
      b.vy = (b.vy ?? 0) - dy * k * backPull;
    }
  }

  force.initialize = (_: Node[]) => {
    // nix nötig – wir arbeiten über nodeById + constraints
  };

  return force as unknown as d3.Force<Node, Link>;
}
