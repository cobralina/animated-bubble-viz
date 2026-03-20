import type { Node, WiggleParams } from "./types";
import { hash01 } from "./utils";

export type WiggleOpts = {
  ampMain: number;
  ampSub: number;

  fpsBase: number;
  fpsMid?: number;
  fpsLow?: number;
  midThreshold?: number;
  lowThreshold?: number;

  ampScaleMid?: number;
  ampScaleLow?: number;
};

export function effectiveWiggleFps(nodeCount: number, opts: WiggleOpts): number {
  const midT = opts.midThreshold ?? 180;
  const lowT = opts.lowThreshold ?? 260;

  if (nodeCount > lowT) return opts.fpsLow ?? 12;
  if (nodeCount > midT) return opts.fpsMid ?? 16;
  return opts.fpsBase;
}

export function assignWiggleParams(nodes: Node[], opts: WiggleOpts) {
  const midT = opts.midThreshold ?? 180;
  const lowT = opts.lowThreshold ?? 260;

  let scale = 1;
  if (nodes.length > lowT) scale = opts.ampScaleLow ?? 0.75;
  else if (nodes.length > midT) scale = opts.ampScaleMid ?? 0.85;

  for (const n of nodes) {
    const r1 = hash01(n.id + "|a");
    const r2 = hash01(n.id + "|b");
    const r3 = hash01(n.id + "|c");
    const r4 = hash01(n.id + "|d");

    const baseAmp = (n.type === "main" ? opts.ampMain : opts.ampSub) * scale;

    const a1 = baseAmp * (0.7 + r1 * 0.6);
    const a2 = baseAmp * (0.22 + r2 * 0.34);

    const s1 = 0.0005 + r3 * 0.00032;
    const s2 = 0.00022 + r4 * 0.00022;

    const p1 = r2 * Math.PI * 2;
    const p2 = r1 * Math.PI * 2;

    const wiggle: WiggleParams = { a1, a2, s1, s2, p1, p2 };
    n.wiggle = wiggle;
  }
}

export function wiggleOffset(node: Node, tMs: number) {
  const p = node.wiggle;
  if (!p) return { dx: 0, dy: 0 };

  const dx = p.a1 * Math.sin(tMs * p.s1 + p.p1) + p.a2 * Math.sin(tMs * p.s2 + p.p2);
  const dy = p.a1 * Math.cos(tMs * p.s1 + p.p2) + p.a2 * Math.cos(tMs * p.s2 + p.p1);
  return { dx, dy };
}
