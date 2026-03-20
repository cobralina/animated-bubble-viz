export type NodeType = "main" | "sub";

export type WiggleParams = {
  a1: number;
  a2: number;
  s1: number;
  s2: number;
  p1: number;
  p2: number;
};

export interface Node {
  id: string;
  label: string;
  type: NodeType;
  taskId: number;
  mainId: string;
  sequenceIndex?: number;
  clusterRadius?: number;

  x?: number;
  y?: number;
  vx?: number;
  vy?: number;

  bx?: number;
  by?: number;

  introDelay?: number;
  wiggle?: WiggleParams;
}

export interface Link {
  source: string | Node;
  target: string | Node;

  key: string;
  introDelay?: number;
}

export type ChainConstraint = { a: string; b: string; c: string };
