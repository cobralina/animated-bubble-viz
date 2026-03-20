import type * as d3 from "d3";
import type { Link, Node } from "./types";
import { clamp } from "./utils";

export type BoundsOpts = {
  width: number;
  height: number;
  padding: number;
  mainRadius: number;
  subRadius: number;
  mainPad?: number;
  subPad?: number;
};

export function boundsForce(opts: BoundsOpts) {
  let _nodes: Node[] = [];
  const { width, height, padding, mainRadius, subRadius } = opts;
  const mainPad = opts.mainPad ?? 10;
  const subPad = opts.subPad ?? 6;

  function force() {
    for (const n of _nodes) {
      const r = n.type === "main" ? mainRadius + mainPad : subRadius + subPad;

      if (n.x != null) n.x = clamp(n.x, padding + r, width - padding - r);
      if (n.y != null) n.y = clamp(n.y, padding + r, height - padding - r);
    }
  }

  force.initialize = (ns: Node[]) => {
    _nodes = ns;
  };

  return force as unknown as d3.Force<Node, Link>;
}

export function clampAllToBounds(nodes: Node[], opts: BoundsOpts) {
  const { width, height, padding, mainRadius, subRadius } = opts;
  const mainPad = opts.mainPad ?? 10;
  const subPad = opts.subPad ?? 6;

  for (const n of nodes) {
    const r = n.type === "main" ? mainRadius + mainPad : subRadius + subPad;

    if (n.x != null) n.x = clamp(n.x, padding + r, width - padding - r);
    if (n.y != null) n.y = clamp(n.y, padding + r, height - padding - r);
  }
}

export function enforceMinMainSubDistance(nodes: Node[], mainById: Map<string, Node>, minMainSubDistance: number) {
  for (const n of nodes) {
    if (n.type !== "sub") continue;

    const main = mainById.get(n.mainId);
    if (!main) continue;

    if (n.x == null || n.y == null || main.x == null || main.y == null) continue;

    let dx = n.x - main.x;
    let dy = n.y - main.y;
    let dist = Math.hypot(dx, dy);

    if (dist < 0.001) {
      dx = 1;
      dy = 0;
      dist = 1;
    }

    if (dist < minMainSubDistance) {
      const k = (minMainSubDistance - dist) / dist;
      n.x += dx * k;
      n.y += dy * k;
    }
  }
}

export type ClusterRingOpts = {
  baseRadius: number;
  stepRadius: number;
  minMainSubDistance: number;
  strength: number;
};

export function clusterRingForce(mainById: Map<string, Node>, opts: ClusterRingOpts) {
  let _nodes: Node[] = [];

  function force() {
    for (const n of _nodes) {
      if (n.type !== "sub") continue;

      const main = mainById.get(n.mainId);
      if (!main) continue;

      const mx = main.x ?? 0;
      const my = main.y ?? 0;
      const nx = n.x ?? 0;
      const ny = n.y ?? 0;

      let dx = nx - mx;
      let dy = ny - my;
      let dist = Math.hypot(dx, dy);

      if (dist < 0.001) {
        dx = (Math.random() - 0.5) * 0.01;
        dy = (Math.random() - 0.5) * 0.01;
        dist = Math.hypot(dx, dy);
      }

      const seq = n.sequenceIndex ?? 0;
      const desired = opts.baseRadius + seq * opts.stepRadius;
      const target = Math.max(desired, opts.minMainSubDistance);

      const delta = dist - target;
      const k = -delta * opts.strength;

      const ux = dx / dist;
      const uy = dy / dist;

      n.vx = (n.vx ?? 0) + ux * k;
      n.vy = (n.vy ?? 0) + uy * k;

      main.vx = (main.vx ?? 0) - ux * k * 0.06;
      main.vy = (main.vy ?? 0) - uy * k * 0.06;
    }
  }

  force.initialize = (ns: Node[]) => {
    _nodes = ns;
  };

  return force as unknown as d3.Force<Node, Link>;
}

export function mainSeparationForce(minDistance: number, strength: number) {
  let mains: Node[] = [];

  function force() {
    const m = mains.length;
    for (let i = 0; i < m; i++) {
      for (let j = i + 1; j < m; j++) {
        const a = mains[i];
        const b = mains[j];

        const ax = a.x ?? 0;
        const ay = a.y ?? 0;
        const bx = b.x ?? 0;
        const by = b.y ?? 0;

        let dx = bx - ax;
        let dy = by - ay;
        let dist = Math.hypot(dx, dy);

        if (dist < 0.001) {
          dx = (Math.random() - 0.5) * 0.01;
          dy = (Math.random() - 0.5) * 0.01;
          dist = Math.hypot(dx, dy);
        }

        if (dist >= minDistance) continue;

        const push = (minDistance - dist) * strength;
        const ux = dx / dist;
        const uy = dy / dist;

        a.vx = (a.vx ?? 0) - ux * push;
        a.vy = (a.vy ?? 0) - uy * push;
        b.vx = (b.vx ?? 0) + ux * push;
        b.vy = (b.vy ?? 0) + uy * push;
      }
    }
  }

  force.initialize = (ns: Node[]) => {
    mains = ns.filter((n) => n.type === "main");
  };

  return force as unknown as d3.Force<Node, Link>;
}

export function mainSeparationByRadiusForce(getRadius: (n: Node) => number, margin: number, strength: number) {
  let mains: Node[] = [];

  function force() {
    const m = mains.length;
    for (let i = 0; i < m; i++) {
      for (let j = i + 1; j < m; j++) {
        const a = mains[i];
        const b = mains[j];

        const ax = a.x ?? 0;
        const ay = a.y ?? 0;
        const bx = b.x ?? 0;
        const by = b.y ?? 0;

        let dx = bx - ax;
        let dy = by - ay;
        let dist = Math.hypot(dx, dy);

        if (dist < 0.001) {
          dx = (Math.random() - 0.5) * 0.01;
          dy = (Math.random() - 0.5) * 0.01;
          dist = Math.hypot(dx, dy);
        }

        const minDist = getRadius(a) + getRadius(b) + margin;
        if (dist >= minDist) continue;

        const push = (minDist - dist) * strength;
        const ux = dx / dist;
        const uy = dy / dist;

        a.vx = (a.vx ?? 0) - ux * push;
        a.vy = (a.vy ?? 0) - uy * push;
        b.vx = (b.vx ?? 0) + ux * push;
        b.vy = (b.vy ?? 0) + uy * push;
      }
    }
  }

  force.initialize = (ns: Node[]) => {
    mains = ns.filter((n) => n.type === "main");
  };

  return force as unknown as d3.Force<Node, Link>;
}

export function buildPhyllotaxisAnchors(mainIds: string[], width: number, height: number, padding: number) {
  const anchors = new Map<string, { x: number; y: number }>();
  const n = Math.max(1, mainIds.length);

  const cx = width / 2;
  const cy = height / 2;

  const usableW = Math.max(1, width - 2 * padding);
  const usableH = Math.max(1, height - 2 * padding);
  const R = Math.min(usableW, usableH) * 0.48;

  const goldenAngle = Math.PI * (3 - Math.sqrt(5)); // ~2.399...

  for (let i = 0; i < mainIds.length; i++) {
    const t = (i + 0.5) / n; // 0..1
    const r = Math.sqrt(t) * R;
    const a = i * goldenAngle;

    // aspect-correct a bit
    const x = cx + Math.cos(a) * r * (usableW / Math.min(usableW, usableH));
    const y = cy + Math.sin(a) * r * (usableH / Math.min(usableW, usableH));

    anchors.set(mainIds[i], {
      x: clamp(x, padding, width - padding),
      y: clamp(y, padding, height - padding),
    });
  }

  return anchors;
}

export function mainAnchorForce(anchors: Map<string, { x: number; y: number }>, strength: number) {
  let mains: Node[] = [];

  function force() {
    for (const n of mains) {
      const a = anchors.get(n.id);
      if (!a) continue;

      const dx = a.x - (n.x ?? 0);
      const dy = a.y - (n.y ?? 0);

      n.vx = (n.vx ?? 0) + dx * strength;
      n.vy = (n.vy ?? 0) + dy * strength;
    }
  }

  force.initialize = (ns: Node[]) => {
    mains = ns.filter((n) => n.type === "main");
  };

  return force as unknown as d3.Force<Node, Link>;
}

export function subSeparationByRadiusForce(getRadius: (n: Node) => number, margin: number, strength: number) {
  let groups: Map<string, Node[]> = new Map();

  function force() {
    for (const subs of groups.values()) {
      const m = subs.length;
      for (let i = 0; i < m; i++) {
        for (let j = i + 1; j < m; j++) {
          const a = subs[i];
          const b = subs[j];

          const ax = a.x ?? 0;
          const ay = a.y ?? 0;
          const bx = b.x ?? 0;
          const by = b.y ?? 0;

          let dx = bx - ax;
          let dy = by - ay;
          let dist = Math.hypot(dx, dy);

          if (dist < 0.001) {
            dx = (Math.random() - 0.5) * 0.01;
            dy = (Math.random() - 0.5) * 0.01;
            dist = Math.hypot(dx, dy) || 1;
          }

          const minDist = getRadius(a) + getRadius(b) + margin;
          if (dist >= minDist) continue;

          const push = (minDist - dist) * strength;
          const ux = dx / dist;
          const uy = dy / dist;

          a.vx = (a.vx ?? 0) - ux * push;
          a.vy = (a.vy ?? 0) - uy * push;
          b.vx = (b.vx ?? 0) + ux * push;
          b.vy = (b.vy ?? 0) + uy * push;
        }
      }
    }
  }

  force.initialize = (ns: Node[]) => {
    groups = new Map();

    for (const n of ns) {
      if (n.type !== "sub") continue;
      const key = n.mainId;
      if (!key) continue;

      const arr = groups.get(key);
      if (arr) arr.push(n);
      else groups.set(key, [n]);
    }
  };

  return force as unknown as d3.Force<Node, Link>;
}
