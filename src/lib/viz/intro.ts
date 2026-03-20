import type { Link, Node } from "./types";
import { clamp, getLinkSourceId, getLinkTargetId, hash01 } from "./utils";

export type GroupedIntroOpts = {
  // Gesamtdauer des Main-Staggers (alle Hauptknoten)
  mainStaggerTotalMs: number;

  // Subs starten erst nach dem eigenen Main + dieser Offset
  subsAfterMainOffsetMs: number;

  // Stagger-Budget pro Gruppe (wie lange sich die Subs eines Main verteilen)
  subsStaggerTotalPerGroupMs: number;

  jitterMs: number;

  // clamp für Schrittweiten (damit es nicht zu schnell/zu langsam wird)
  mainMinStepMs?: number;
  mainMaxStepMs?: number;
  subsMinStepMs?: number;
  subsMaxStepMs?: number;
};

/**
 * Mutates nodes[].introDelay + links[].introDelay, returns max delay in ms.
 *
 * Eigenschaften:
 * - Hauptknoten erscheinen in zufälliger, aber deterministischer Reihenfolge
 * - Subknoten erscheinen erst nach ihrem eigenen Main
 * - Subknoten pro Main in zufälliger Reihenfolge (deterministisch)
 */
export function assignIntroDelaysGrouped(nodes: Node[], links: Link[], opts: GroupedIntroOpts): number {
  const mains = nodes.filter((n) => n.type === "main");
  const subs = nodes.filter((n) => n.type === "sub");

  // 1) Mains: zufällig sortieren + gestaffelt verteilen
  const sortedMains = [...mains].sort((a, b) => hash01(a.id) - hash01(b.id));

  const mainCount = Math.max(1, sortedMains.length);
  const mainStep = clamp(opts.mainStaggerTotalMs / mainCount, opts.mainMinStepMs ?? 70, opts.mainMaxStepMs ?? 180);

  const mainDelayById = new Map<string, number>();
  let maxDelay = 0;

  for (let i = 0; i < sortedMains.length; i++) {
    const n = sortedMains[i];
    const jitter = (hash01(n.id + "|j-main") - 0.5) * 2 * opts.jitterMs;
    const delay = Math.max(0, Math.round(i * mainStep + jitter));
    n.introDelay = delay;
    mainDelayById.set(n.id, delay);
    maxDelay = Math.max(maxDelay, delay);
  }

  // 2) Subs: pro Main-Cluster erst nach Main + gestaffelt
  const subsByMainId = new Map<string, Node[]>();
  for (const s of subs) {
    const arr = subsByMainId.get(s.mainId) ?? [];
    arr.push(s);
    subsByMainId.set(s.mainId, arr);
  }

  for (const [mainId, groupSubs] of subsByMainId) {
    // deterministisch „random“ innerhalb der Gruppe
    const sortedSubs = [...groupSubs].sort((a, b) => hash01(a.id) - hash01(b.id));

    const c = Math.max(1, sortedSubs.length);
    const subStep = clamp(opts.subsStaggerTotalPerGroupMs / c, opts.subsMinStepMs ?? 18, opts.subsMaxStepMs ?? 60);

    const mainDelay = mainDelayById.get(mainId) ?? 0;
    const base = mainDelay + opts.subsAfterMainOffsetMs;

    for (let i = 0; i < sortedSubs.length; i++) {
      const n = sortedSubs[i];
      const jitter = (hash01(n.id + "|j-sub") - 0.5) * 2 * opts.jitterMs;
      const delay = Math.max(0, Math.round(base + i * subStep + jitter));
      n.introDelay = delay;
      maxDelay = Math.max(maxDelay, delay);
    }
  }

  // 3) Links: Delay = max(sourceDelay, targetDelay)
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const l of links) {
    const sid = getLinkSourceId(l);
    const tid = getLinkTargetId(l);
    const sd = byId.get(sid)?.introDelay ?? 0;
    const td = byId.get(tid)?.introDelay ?? 0;
    l.introDelay = Math.max(sd, td);
  }

  return maxDelay;
}
