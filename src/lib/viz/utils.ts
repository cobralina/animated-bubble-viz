import type { Link } from "./types";

export function hash01(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function linkKey(sourceId: string, targetId: string): string {
  return `${sourceId}->${targetId}`;
}

export function getLinkSourceId(l: Link): string {
  return typeof l.source === "string" ? l.source : l.source.id;
}

export function getLinkTargetId(l: Link): string {
  return typeof l.target === "string" ? l.target : l.target.id;
}
