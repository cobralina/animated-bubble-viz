<script lang="ts">
  import { tick } from "svelte";
  import { fade } from "svelte/transition";
  import { cubicOut } from "svelte/easing";
  import * as d3 from "d3";

  import type { Link, Node } from "./viz/types";
  import { linkKey, hash01 } from "./viz/utils";
  import {
    boundsForce,
    clampAllToBounds,
    clusterRingForce,
    enforceMinMainSubDistance,
    mainSeparationByRadiusForce,
    buildPhyllotaxisAnchors,
    mainAnchorForce,
    subSeparationByRadiusForce,
  } from "./viz/forces";
  import { assignIntroDelaysGrouped } from "./viz/intro";
  import { assignWiggleParams, effectiveWiggleFps, wiggleOffset } from "./viz/wiggle";
  import type { ChainConstraint } from "./viz/types";
  import { chainStraightenForce } from "./viz/chain";

  // ---------------------------------------------------------------------------
  // Props
  // ---------------------------------------------------------------------------

  interface Task {
    id: number;
    label: string;
    subs: (string | string[])[];
  }

  interface Props {
    tasks: Task[];
  }

  let { tasks }: Props = $props();

  // ---------------------------------------------------------------------------
  // Layout-Konstanten
  // ---------------------------------------------------------------------------

  const mentalColor = "#57357b";
  const mainRadius = 55;
  const subRadius = 15;
  const mobileBreakpoint = 768;
  const BOUNDS_PADDING = 20;

  // Cluster / Separation
  const CLUSTER_BASE_RADIUS = 50;
  const CLUSTER_STEP_RADIUS = 50;
  const CLUSTER_FORCE_STRENGTH = 0.75;
  const MIN_MAIN_SUB_DISTANCE = mainRadius + subRadius + 35;

  // Intro-Animation
  const INTRO_NODE_DURATION = 620;
  const INTRO_JITTER = 70;

  // Wiggle-Animation
  const WIGGLE = {
    fpsBase: 24,
    ampMain: 2.2,
    ampSub: 3.4,
  } as const;

  // Tooltip
  const TOOLTIP_OFFSET = 15;
  const TOOLTIP_PADDING = 0;
  const tooltipRadius = 50; // Muss zu CSS: clamp(100px, 16vw, 100px) / 2 passen

  // ---------------------------------------------------------------------------
  // DOM-Refs & Container-State
  // ---------------------------------------------------------------------------

  let svgElement: SVGSVGElement;
  let rootEl: HTMLDivElement;
  let tooltipEl: HTMLDivElement | null = null;

  let containerWidth = $state(0);
  let isMobile = $state(false);

  const svgWidth = $derived(Math.max(320, containerWidth || 0));
  const svgHeight = $derived(isMobile ? 2400 : 800);

  // ---------------------------------------------------------------------------
  // Layout- & Intro-State
  // ---------------------------------------------------------------------------

  let layoutReady = $state(false);
  let introActive = $state(false);

  // ---------------------------------------------------------------------------
  // Graph-Daten
  // ---------------------------------------------------------------------------

  let nodes = $state<Node[]>([]);
  let links = $state<Link[]>([]);
  let chainConstraints = $state<ChainConstraint[]>([]);
  let nodeIndex = $state<Map<string, Node>>(new Map());

  // ---------------------------------------------------------------------------
  // Simulation & Animation
  // ---------------------------------------------------------------------------

  let simulation: d3.Simulation<Node, Link> | null = null;
  let rafLayout: number | null = null;
  let rafFloat: number | null = null;
  let wiggleStartTimeoutId: number | null = null;

  let floatTime = $state(0);
  let wiggleActive = $state(false);
  let isInView = true;

  const reduceMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  // ---------------------------------------------------------------------------
  // Tooltip-State
  // ---------------------------------------------------------------------------

  let hoveredTask: string | null = $state(null);
  let tooltipMouse = $state({ x: 0, y: 0 });
  let tooltipPosition = $state({ left: 0, top: 0 });
  let hoveredNodeSvgPos = $state<{ x: number; y: number } | null>(null);
  let tooltipRaf: number | null = null;

  // ---------------------------------------------------------------------------
  // Help-Panel & Guided Tour
  // ---------------------------------------------------------------------------

  const HELP_TEXT =
    "Mental Load kann ein wahrliches Durcheinander in Ihrem Kopf verursachen. Wir haben das hier mal beispielhaft visualisiert. Hinter den kleineren Kreisen finden Sie Folgeaufgaben zu den Hauptaufgaben.";

  let helpOpen = $state(false);
  let helpTimeoutId: number | null = null;

  let tourNodeIds = $state<string[]>([]);
  let tourRunning = $state(false);
  let tourHighlightId = $state<string | null>(null);
  let tourTimeoutId: number | null = null;
  let tourToken = 0;

  // Wiggle-Start zurückgestellt, solange Tour/Panel aktiv ist
  let pendingWiggleStart = $state(false);

  // ---------------------------------------------------------------------------
  // Koordinaten-Hilfsfunktionen (SVG ↔ Client)
  // ---------------------------------------------------------------------------

  function svgToClientPoint(x: number, y: number) {
    const ctm = svgElement?.getScreenCTM?.();
    if (!ctm) return { x: 0, y: 0 };
    const p = new DOMPoint(x, y).matrixTransform(ctm);
    return { x: p.x, y: p.y };
  }

  function clientToSvgPoint(clientX: number, clientY: number) {
    const ctm = svgElement?.getScreenCTM?.();
    if (!ctm) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }

  function straightPath(sx: number, sy: number, tx: number, ty: number) {
    return `M ${sx} ${sy} L ${tx} ${ty}`;
  }

  // ---------------------------------------------------------------------------
  // Tooltip-Positionierung
  // ---------------------------------------------------------------------------

  function scheduleTooltipLayout() {
    if (tooltipRaf) return;

    tooltipRaf = requestAnimationFrame(() => {
      tooltipRaf = null;
      if (!tooltipEl) return;

      const { width, height } = tooltipEl.getBoundingClientRect();

      let left = tooltipMouse.x + TOOLTIP_OFFSET;
      let top = tooltipMouse.y + TOOLTIP_OFFSET;

      // Überlauf rechts/unten abfangen
      if (left + width + TOOLTIP_PADDING > window.innerWidth) {
        left = tooltipMouse.x - TOOLTIP_OFFSET - width;
      }
      if (top + height + TOOLTIP_PADDING > window.innerHeight) {
        top = tooltipMouse.y - TOOLTIP_OFFSET - height;
      }

      // Viewport-Clamp
      left = Math.max(TOOLTIP_PADDING, Math.min(window.innerWidth - width - TOOLTIP_PADDING, left));
      top = Math.max(TOOLTIP_PADDING, Math.min(window.innerHeight - height - TOOLTIP_PADDING, top));

      tooltipPosition = { left, top };
    });
  }

  // ---------------------------------------------------------------------------
  // Tooltip-Verbindungslinie: Endpunkte berechnen
  // Linie läuft vom Rand der Source-Node zum Rand des Tooltip-Kreises.
  // ---------------------------------------------------------------------------

  function getTooltipLinePoints(
    nodeSvgX: number,
    nodeSvgY: number,
    tooltipClientLeft: number,
    tooltipClientTop: number,
  ) {
    const tooltipSvg = clientToSvgPoint(tooltipClientLeft + tooltipRadius, tooltipClientTop + tooltipRadius);

    const dx = tooltipSvg.x - nodeSvgX;
    const dy = tooltipSvg.y - nodeSvgY;
    const dist = Math.sqrt(dx * dx + dy * dy);

    // Zu kurze Distanz → keine Linie
    if (dist < subRadius + tooltipRadius + 2) return null;

    const nx = dx / dist;
    const ny = dy / dist;

    // SVG-Skalierungsfaktor für korrekte Tooltip-Radius-Umrechnung
    const svgScale = svgElement?.getScreenCTM()?.a ?? 1;
    const tooltipRadiusSvg = tooltipRadius / svgScale;

    return {
      startX: nodeSvgX + nx * subRadius,
      startY: nodeSvgY + ny * subRadius,
      endX: tooltipSvg.x - nx * tooltipRadiusSvg,
      endY: tooltipSvg.y - ny * tooltipRadiusSvg,
    };
  }

  // Reaktiv: wird automatisch neu berechnet wenn Tooltip- oder Node-Position sich ändert
  const tooltipLinePoints = $derived(
    hoveredNodeSvgPos && hoveredTask
      ? getTooltipLinePoints(hoveredNodeSvgPos.x, hoveredNodeSvgPos.y, tooltipPosition.left, tooltipPosition.top)
      : null,
  );

  // ---------------------------------------------------------------------------
  // Tooltip-Eventhandler
  // ---------------------------------------------------------------------------

  function dismissOnScroll(node: HTMLElement) {
    const dismiss = () => {
      hoveredTask = null;
      hoveredNodeSvgPos = null;
      tourHighlightId = null;
    };

    window.addEventListener("scroll", dismiss, { passive: true, capture: true });
    window.addEventListener("touchstart", dismiss, { passive: true });
    window.addEventListener("touchleave", dismiss, { passive: true });

    return {
      destroy() {
        window.removeEventListener("scroll", dismiss, { capture: true });
        window.removeEventListener("touchstart", dismiss);
        window.removeEventListener("touchleave", dismiss);
      },
    };
  }

  async function handleMouseEnter(event: MouseEvent, node: Node) {
    onUserInteract(); // setzt tourHighlightId bereits via stopTour() zurück

    hoveredNodeSvgPos = { x: node.bx ?? node.x ?? 0, y: node.by ?? node.y ?? 0 };
    hoveredTask = node.label;
    tooltipMouse = { x: event.clientX, y: event.clientY };

    await tick();
    scheduleTooltipLayout();
  }

  function handleMouseMove(event: MouseEvent) {
    if (!hoveredTask) return;
    tooltipMouse = { x: event.clientX, y: event.clientY };
    scheduleTooltipLayout();
  }

  function handleMouseLeave() {
    hoveredTask = null;
    hoveredNodeSvgPos = null;
    tourHighlightId = null;
  }

  // ---------------------------------------------------------------------------
  // Tour-Steuerung
  // ---------------------------------------------------------------------------

  function clearTimer(id: number | null) {
    if (id != null) window.clearTimeout(id);
  }

  async function showTooltipForNodeId(id: string) {
    const n = nodeIndex.get(id);
    if (!n) return;

    const x = n.bx ?? n.x ?? 0;
    const y = n.by ?? n.y ?? 0;

    hoveredNodeSvgPos = { x, y };
    tourHighlightId = id;
    hoveredTask = n.label;
    tooltipMouse = svgToClientPoint(x, y);

    await tick();
    scheduleTooltipLayout();
  }

  function stopTour(opts?: { keepTooltip?: boolean }) {
    tourToken++;
    tourRunning = false;
    tourHighlightId = null;

    clearTimer(tourTimeoutId);
    tourTimeoutId = null;

    if (!opts?.keepTooltip) {
      hoveredTask = null;
      hoveredNodeSvgPos = null;
    }

    if (pendingWiggleStart && !helpOpen && !wiggleActive) {
      pendingWiggleStart = false;
      startFloatLoop();
    }
  }

  function startTour(opts?: { loop?: boolean }) {
    const loop = opts?.loop ?? true;
    if (!tourNodeIds.length) return;

    stopTour({ keepTooltip: false });
    const token = ++tourToken;
    tourRunning = true;

    let i = 0;
    const stepMs = 1050;
    const gapMs = 250;
    const loopPauseMs = 900;

    const step = async () => {
      if (token !== tourToken) return;

      if (i >= tourNodeIds.length) {
        if (!loop) {
          stopTour({ keepTooltip: false });
          return;
        }
        i = 0;
        tourTimeoutId = window.setTimeout(step, loopPauseMs);
        return;
      }

      await showTooltipForNodeId(tourNodeIds[i]);
      i++;
      tourTimeoutId = window.setTimeout(step, stepMs + gapMs);
    };

    tourTimeoutId = window.setTimeout(step, 350);
  }

  // ---------------------------------------------------------------------------
  // Help-Panel
  // ---------------------------------------------------------------------------

  function closeHelpPanel() {
    helpOpen = false;

    if (!tourRunning && pendingWiggleStart && !wiggleActive) {
      pendingWiggleStart = false;
      startFloatLoop();
    }
  }

  // ---------------------------------------------------------------------------
  // User-Interaktion: Tour/Panel sofort beenden wenn User selbst hoverd
  // ---------------------------------------------------------------------------

  function onUserInteract() {
    if (tourRunning) stopTour({ keepTooltip: false });
    if (helpOpen) closeHelpPanel();
  }

  // ---------------------------------------------------------------------------
  // Wiggle / Float-Animation
  // ---------------------------------------------------------------------------

  function startFloatLoop() {
    if (reduceMotion || !isInView) return;

    wiggleActive = true;

    const fps = effectiveWiggleFps(nodes.length, { ...WIGGLE });
    const frameInterval = 1000 / fps;
    let last = 0;

    const step = (now: number) => {
      if (!wiggleActive || !isInView) return;
      if (now - last >= frameInterval) {
        floatTime = now;
        last = now;
      }
      rafFloat = requestAnimationFrame(step);
    };

    rafFloat = requestAnimationFrame(step);
  }

  // ---------------------------------------------------------------------------
  // Graph-Daten erstellen
  // ---------------------------------------------------------------------------

  function createGraphData() {
    const newNodes: Node[] = [];
    const newLinks: Link[] = [];
    const constraints: ChainConstraint[] = [];
    const tourIds: string[] = [];

    let capturedTour = true;

    const padX = Math.min(180, svgWidth * 0.2);
    const padY = Math.min(180, svgHeight * 0.2);

    tasks.forEach((task, taskIndex) => {
      const taskKey = `${task.id}-${taskIndex}`;
      const mainId = `main-${taskKey}`;

      const xMin = padX;
      const xMax = Math.max(padX + 1, svgWidth - padX);
      const yMin = padY;
      const yMax = Math.max(padY + 1, svgHeight - padY);

      const cx = xMin + Math.random() * (xMax - xMin);
      const cy = yMin + Math.random() * (yMax - yMin);

      const maxSeq = task.subs.reduce((acc, s) => {
        if (Array.isArray(s)) return Math.max(acc, Math.max(0, s.length - 1));
        return acc;
      }, 0);

      const orbitMax = Math.max(CLUSTER_BASE_RADIUS + maxSeq * CLUSTER_STEP_RADIUS, MIN_MAIN_SUB_DISTANCE);
      const clusterRadius = orbitMax + subRadius + 22;

      newNodes.push({
        id: mainId,
        label: task.label,
        type: "main",
        taskId: task.id,
        mainId,
        clusterRadius,
        x: cx,
        y: cy,
      });

      let angle = Math.random() * Math.PI * 2;
      const angleStep = (Math.PI * 2) / Math.max(1, task.subs.length);

      task.subs.forEach((sub, groupIndex) => {
        if (Array.isArray(sub)) {
          let prevId = mainId;
          let firstId: string | null = null;
          let prevPrevId: string | null = null;

          const shouldCaptureThisChain = !capturedTour && sub.length > 1;

          sub.forEach((seqTask, seqIndex) => {
            const id = `sub-${taskKey}-${groupIndex}-${seqIndex}`;
            const desired = CLUSTER_BASE_RADIUS + seqIndex * CLUSTER_STEP_RADIUS;
            const dist = Math.max(desired, MIN_MAIN_SUB_DISTANCE);

            newNodes.push({
              id,
              label: seqTask,
              type: "sub",
              taskId: task.id,
              mainId,
              sequenceIndex: seqIndex,
              x: cx + Math.cos(angle) * dist + (Math.random() - 0.5) * 18,
              y: cy + Math.sin(angle) * dist + (Math.random() - 0.5) * 18,
            });

            tourIds.push(id);
            newLinks.push({ source: prevId, target: id, key: linkKey(prevId, id) });

            // Chain-Constraints für Begradigung
            if (seqIndex === 0) {
              firstId = id;
            } else if (seqIndex === 1 && firstId) {
              constraints.push({ a: mainId, b: firstId, c: id });
            } else if (seqIndex >= 2 && prevPrevId) {
              constraints.push({ a: prevPrevId, b: prevId, c: id });
            }

            if (shouldCaptureThisChain) {
              tourIds.push(id);
              if (seqIndex === sub.length - 1) capturedTour = true;
            }

            prevPrevId = prevId;
            prevId = id;
          });
        } else {
          const id = `sub-${taskKey}-${groupIndex}-0`;
          const dist = Math.max(CLUSTER_BASE_RADIUS, MIN_MAIN_SUB_DISTANCE);

          newNodes.push({
            id,
            label: sub,
            type: "sub",
            taskId: task.id,
            mainId,
            sequenceIndex: 0,
            x: cx + Math.cos(angle) * dist + (Math.random() - 0.5) * 22,
            y: cy + Math.sin(angle) * dist + (Math.random() - 0.5) * 22,
          });

          newLinks.push({ source: mainId, target: id, key: linkKey(mainId, id) });
        }

        angle += angleStep + (Math.random() - 0.5) * 0.35;
      });
    });

    return { nodes: newNodes, links: newLinks, constraints, tourIds };
  }

  // ---------------------------------------------------------------------------
  // Simulation-Hilfsfunktionen
  // ---------------------------------------------------------------------------

  function stopAll() {
    simulation?.stop();
    simulation = null;

    if (rafLayout) cancelAnimationFrame(rafLayout);
    rafLayout = null;

    if (rafFloat) cancelAnimationFrame(rafFloat);
    rafFloat = null;

    if (wiggleStartTimeoutId) {
      window.clearTimeout(wiggleStartTimeoutId);
      wiggleStartTimeoutId = null;
    }

    clearTimer(helpTimeoutId);
    helpTimeoutId = null;

    stopTour({ keepTooltip: false });

    helpOpen = false;
    pendingWiggleStart = false;
    wiggleActive = false;
  }

  function relaxCollisions(nodeList: Node[], opts: { ticks?: number } = {}) {
    const ticks = opts.ticks ?? 50;
    const SUB_COLLIDE_R = subRadius + 18;

    const sim = d3
      .forceSimulation<Node>(nodeList)
      .force(
        "collision",
        d3
          .forceCollide<Node>()
          .radius((d) => (d.type === "main" ? mainRadius + 22 : SUB_COLLIDE_R))
          .strength(1)
          .iterations(6),
      )
      .force(
        "bounds",
        boundsForce({ width: svgWidth, height: svgHeight, padding: BOUNDS_PADDING, mainRadius, subRadius }),
      )
      .alpha(1)
      .alphaDecay(0.25)
      .velocityDecay(0.6);

    for (let i = 0; i < ticks; i++) sim.tick();
    sim.stop();
  }

  function settleSimulationChunked(
    sim: d3.Simulation<Node, Link>,
    opts?: { timeBudgetMs?: number; maxTicks?: number },
  ) {
    const timeBudgetMs = opts?.timeBudgetMs ?? 10;
    const maxTicks = opts?.maxTicks ?? (isMobile ? 150 : 220);
    let ticks = 0;

    return new Promise<void>((resolve) => {
      const step = () => {
        const start = performance.now();
        while (ticks < maxTicks && performance.now() - start < timeBudgetMs) {
          sim.tick();
          ticks++;
        }
        if (ticks >= maxTicks || sim.alpha() < sim.alphaMin() + 0.001) {
          resolve();
          return;
        }
        rafLayout = requestAnimationFrame(step);
      };
      rafLayout = requestAnimationFrame(step);
    });
  }

  function freezeBasePositions() {
    for (const n of nodes) {
      if (n.x != null) n.bx = n.x;
      if (n.y != null) n.by = n.y;
    }
  }

  // ---------------------------------------------------------------------------
  // Haupt-Layout: Simulation aufbauen, settlten, Intro starten
  // ---------------------------------------------------------------------------

  async function buildLayoutThenCssIntro() {
    if (!svgElement || svgWidth <= 0 || svgHeight <= 0) return;

    stopAll();
    layoutReady = false;
    introActive = false;

    const graph = createGraphData();
    nodes = graph.nodes;
    links = graph.links;
    chainConstraints = graph.constraints;
    tourNodeIds = graph.tourIds;

    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const mainById = new Map<string, Node>(nodes.filter((n) => n.type === "main").map((n) => [n.id, n]));

    const mainIds = [...mainById.keys()].sort((a, b) => hash01(a) - hash01(b));
    const anchors = buildPhyllotaxisAnchors(mainIds, svgWidth, svgHeight, BOUNDS_PADDING);

    const SUB_COLLIDE_R = subRadius + 18;
    const MIN_SUB_LINK_LEN = 90;
    const margin = Math.max(0, MIN_SUB_LINK_LEN - 2 * SUB_COLLIDE_R);

    simulation = d3
      .forceSimulation<Node>(nodes)
      .force(
        "link",
        d3
          .forceLink<Node, Link>(links)
          .id((d) => d.id)
          .distance((d) => {
            const s = d.source as Node;
            if (s.type === "main") {
              const seq = (d.target as Node).sequenceIndex ?? 0;
              return Math.max(CLUSTER_BASE_RADIUS + seq * CLUSTER_STEP_RADIUS, MIN_MAIN_SUB_DISTANCE);
            }
            return CLUSTER_STEP_RADIUS;
          })
          .strength(1.0),
      )
      .force(
        "charge",
        d3.forceManyBody<Node>().strength((d) => (d.type === "main" ? -2400 : -60)),
      )
      .force(
        "collision",
        d3
          .forceCollide<Node>()
          .radius((d) => (d.type === "main" ? mainRadius + 22 : SUB_COLLIDE_R))
          .strength(1)
          .iterations(4),
      )
      .force(
        "clusterRing",
        clusterRingForce(mainById, {
          baseRadius: CLUSTER_BASE_RADIUS,
          stepRadius: CLUSTER_STEP_RADIUS,
          minMainSubDistance: MIN_MAIN_SUB_DISTANCE,
          strength: CLUSTER_FORCE_STRENGTH,
        }),
      )
      .force(
        "mainSep",
        mainSeparationByRadiusForce((n) => n.clusterRadius ?? MIN_MAIN_SUB_DISTANCE + subRadius + 22, 30, 0.11),
      )
      .force("mainAnchor", mainAnchorForce(anchors, 0.012))
      .force(
        "bounds",
        boundsForce({ width: svgWidth, height: svgHeight, padding: BOUNDS_PADDING, mainRadius, subRadius }),
      )
      .force("center", d3.forceCenter(svgWidth / 2, svgHeight / 2).strength(0.09))
      .force(
        "chainStraighten",
        chainStraightenForce(nodeById, chainConstraints, {
          maxAngleDeg: 10,
          strength: 0.28,
          backPull: 0.12,
        }),
      )
      .force(
        "subSeparation",
        subSeparationByRadiusForce(() => SUB_COLLIDE_R, margin, 0.08),
      )
      .alpha(1)
      .alphaMin(0.04)
      .alphaDecay(0.12)
      .velocityDecay(0.62);

    simulation.stop();

    // Simulation settlten (chunked für non-blocking UI)
    if (reduceMotion) {
      for (let i = 0; i < (isMobile ? 160 : 240); i++) simulation.tick();
    } else {
      await settleSimulationChunked(simulation, { timeBudgetMs: 10, maxTicks: isMobile ? 160 : 240 });
    }

    // Feinabstimmung: Charge reduzieren, kurz nachsettlen
    (simulation.force("charge") as ReturnType<typeof d3.forceManyBody<Node>>).strength((d) =>
      d.type === "main" ? -1600 : -20,
    );
    simulation.alpha(0.25);
    for (let i = 0; i < 100; i++) simulation.tick();

    simulation.stop();
    simulation = null;

    // Bounds, Abstände, Kollisionen final bereinigen
    clampAllToBounds(nodes, { width: svgWidth, height: svgHeight, padding: BOUNDS_PADDING, mainRadius, subRadius });
    enforceMinMainSubDistance(nodes, mainById, MIN_MAIN_SUB_DISTANCE);
    clampAllToBounds(nodes, { width: svgWidth, height: svgHeight, padding: BOUNDS_PADDING, mainRadius, subRadius });
    relaxCollisions(nodes, { ticks: isMobile ? 60 : 50 });

    freezeBasePositions();
    nodes = [...nodes];

    nodeIndex = new Map(nodes.map((n) => [n.id, n]));
    assignWiggleParams(nodes, { ...WIGGLE });

    const introMaxDelay = assignIntroDelaysGrouped(nodes, links, {
      mainStaggerTotalMs: 700,
      subsAfterMainOffsetMs: 120,
      subsStaggerTotalPerGroupMs: 650,
      jitterMs: INTRO_JITTER,
    });

    layoutReady = true;
    requestAnimationFrame(() => {
      introActive = true;
    });

    // Nach Intro: Help-Panel + Tour starten
    const afterIntroMs = introMaxDelay + INTRO_NODE_DURATION + 120;

    clearTimer(helpTimeoutId);
    helpTimeoutId = window.setTimeout(() => {
      if (!layoutReady) return;
      helpOpen = true;
      if (!reduceMotion) startTour({ loop: true });
    }, afterIntroMs);

    // Wiggle nach Intro starten (zurückgestellt wenn Tour/Panel noch aktiv)
    if (!reduceMotion) {
      if (wiggleStartTimeoutId) window.clearTimeout(wiggleStartTimeoutId);
      wiggleStartTimeoutId = window.setTimeout(() => {
        if (!layoutReady) return;
        if (helpOpen || tourRunning) {
          pendingWiggleStart = true;
          return;
        }
        startFloatLoop();
      }, afterIntroMs);
    }
  }

  // ---------------------------------------------------------------------------
  // ResizeObserver Action
  // ---------------------------------------------------------------------------

  function handleResize(node: HTMLElement) {
    let t: number | null = null;

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;

      containerWidth = entry.contentRect.width;
      isMobile = containerWidth < mobileBreakpoint;

      if (t) window.clearTimeout(t);
      t = window.setTimeout(() => {
        buildLayoutThenCssIntro();
      }, 140);
    });

    ro.observe(node);

    return {
      destroy() {
        ro.disconnect();
        if (t) window.clearTimeout(t);
        stopAll();
      },
    };
  }
</script>

<div
  bind:this={rootEl}
  class="mental-load-viz {layoutReady ? 'is-visible' : ''} {introActive ? 'is-intro' : ''}"
  use:handleResize
  use:dismissOnScroll
>
  <svg
    bind:this={svgElement}
    width="100%"
    height={svgHeight}
    viewBox={`0 0 ${svgWidth} ${svgHeight}`}
    preserveAspectRatio="xMidYMid meet"
  >
    <!-- Bestehende Verbindungslinien -->
    {#each links as link (link.key)}
      {@const s = link.source as Node}
      {@const t = link.target as Node}
      {#if s?.x != null && s?.y != null && t?.x != null && t?.y != null}
        {@const so = wiggleActive ? wiggleOffset(s, floatTime) : { dx: 0, dy: 0 }}
        {@const to = wiggleActive ? wiggleOffset(t, floatTime) : { dx: 0, dy: 0 }}
        {@const sx = (s.bx ?? s.x) + so.dx}
        {@const sy = (s.by ?? s.y) + so.dy}
        {@const tx = (t.bx ?? t.x) + to.dx}
        {@const ty = (t.by ?? t.y) + to.dy}

        <path
          d={straightPath(sx, sy, tx, ty)}
          stroke={mentalColor}
          stroke-width="3"
          fill="none"
          class="connection-line link-anim"
          style={`--delay:${link.introDelay ?? 0}ms`}
          vector-effect="non-scaling-stroke"
        />
      {/if}
    {/each}

    <!-- Tooltip-Verbindungslinie (liegt unter den Nodes) -->
    {#if tooltipLinePoints}
      <line
        class="tooltip-connector"
        x1={tooltipLinePoints.startX}
        y1={tooltipLinePoints.startY}
        x2={tooltipLinePoints.endX}
        y2={tooltipLinePoints.endY}
        stroke="#f34a4a"
        stroke-width="3"
        vector-effect="non-scaling-stroke"
      />
    {/if}

    <!-- Nodes -->
    {#each nodes as node (node.id)}
      {#if node.x != null && node.y != null}
        {@const o = wiggleActive ? wiggleOffset(node, floatTime) : { dx: 0, dy: 0 }}
        {@const x = (node.bx ?? node.x) + o.dx}
        {@const y = (node.by ?? node.y) + o.dy}

        <g class="node-wrap" transform={`translate(${x},${y})`} style={`--delay:${node.introDelay ?? 0}ms`}>
          <g class="node-anim">
            {#if node.type === "main"}
              <g class="main-task">
                <circle r={mainRadius} fill={mentalColor} />
                <foreignObject
                  x={-mainRadius + 10}
                  y={-mainRadius + 10}
                  width={mainRadius * 2 - 20}
                  height={mainRadius * 2 - 20}
                >
                  <div class="main-label">{node.label}</div>
                </foreignObject>
              </g>
            {:else}
              <g class="sub-task">
                <circle
                  r={subRadius}
                  fill={mentalColor}
                  stroke="#fff"
                  stroke-width="1.5"
                  class:tour-highlight={tourHighlightId === node.id}
                  onmouseenter={(e) => handleMouseEnter(e, node)}
                  onmousemove={handleMouseMove}
                  onmouseleave={handleMouseLeave}
                />
              </g>
            {/if}
          </g>
        </g>
      {/if}
    {/each}
  </svg>

  <!-- Tooltip -->
  {#if hoveredTask}
    <div bind:this={tooltipEl} class="tooltip" style="left: {tooltipPosition.left}px; top: {tooltipPosition.top}px;">
      {hoveredTask}
    </div>
  {/if}

  <!-- Help-Panel -->
  {#if helpOpen}
    <div
      class="help-panel"
      aria-live="polite"
      in:fade={{ duration: 260, easing: cubicOut }}
      out:fade={{ duration: 200, easing: cubicOut }}
    >
      <div class="help-text">{HELP_TEXT}</div>
      <div class="help-actions">
        <button type="button" class="help-btn" onclick={closeHelpPanel}>Schließen</button>
      </div>
    </div>
  {/if}
</div>

<style>
</style>
