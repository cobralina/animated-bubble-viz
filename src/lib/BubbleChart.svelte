<script lang="ts">
  import { tasks } from "./tasks";
  import { groupColors } from "./groupColors";
  import { onMount } from "svelte";

  const bigRadius = 70;
  const smallRadius = 15;
  const subDistance = bigRadius + 28;

  // Positionen der 5 Hauptkreise (Raster)
  const positions = [
    { x: 150, y: 150 },
    { x: 450, y: 150 },
    { x: 750, y: 150 },
    { x: 300, y: 380 },
    { x: 600, y: 380 },
  ];

  // Subtask-Positionen rund um Hauptkreis
  function getSubPositions(cx: number, cy: number, n: number) {
    const pos = [];
    const angleStep = (2 * Math.PI) / n;

    for (let i = 0; i < n; i++) {
      const angle = i * angleStep - Math.PI / 2;
      pos.push({
        x: cx + Math.cos(angle) * subDistance,
        y: cy + Math.sin(angle) * subDistance,
      });
    }
    return pos;
  }

  // Tooltip (DOM-Referenz nach Mount)
  let tooltip: HTMLDivElement | null = null;
  onMount(() => {
    tooltip = document.getElementById("tooltip") as HTMLDivElement;
  });

  function showTooltip(e: MouseEvent, text: string) {
    if (!tooltip) return;
    tooltip.textContent = text;
    tooltip.style.left = `${e.clientX}px`;
    tooltip.style.top = `${e.clientY - 10}px`;
    tooltip.classList.remove("hidden");
  }

  function hideTooltip() {
    if (!tooltip) return;
    tooltip.classList.add("hidden");
  }
</script>

<div style="position:relative;">
  <svg viewBox="0 0 900 550" style="width:100%; height:auto;" font-family="sans-serif">
    {#each tasks as task, i}
      {#key task.id}
        <g>
          <!-- Hauptkreis -->
          <circle cx={positions[i].x} cy={positions[i].y} r={bigRadius} fill={groupColors[i]} opacity="0.9" />

          <!-- Text im Hauptkreis → foreignObject für Textumbruch -->
          <foreignObject
            x={positions[i].x - bigRadius + 10}
            y={positions[i].y - bigRadius + 10}
            width={(bigRadius - 10) * 2}
            height={(bigRadius - 10) * 2}
          >
            <div
              style="
                color:white;
                font-size:13px;
                font-weight:600;
                line-height:1.2;
                text-align:center;
                display:flex;
                align-items:center;
                justify-content:center;
                width:100%;
                height:100%;
                padding:4px;
              "
            >
              {task.label}
            </div>
          </foreignObject>

          <!-- Subtask-Bubbles -->
          {#each getSubPositions(positions[i].x, positions[i].y, task.subs.length) as subPos, si}
            <g on:mouseenter={(e) => showTooltip(e, task.subs[si])} on:mouseleave={hideTooltip}>
              <circle cx={subPos.x} cy={subPos.y} r={smallRadius} fill={groupColors[i]} opacity="0.9" />

              <!-- Subtask-Text im kleinen Bubble -->
              <foreignObject
                x={subPos.x - smallRadius}
                y={subPos.y - smallRadius}
                width={smallRadius * 2}
                height={smallRadius * 2}
                style="pointer-events:none;"
              >
                <div
                  style="
                    color:white;
                    font-size:8px;
                    line-height:1.1;
                    text-align:center;
                    display:flex;
                    align-items:center;
                    justify-content:center;
                    width:100%;
                    height:100%;
                    padding:3px;
                  "
                >
                  {task.subs[si]}
                </div>
              </foreignObject>
            </g>
          {/each}
        </g>
      {/key}
    {/each}
  </svg>

  <!-- Tooltip -->
  <div id="tooltip" class="tooltip hidden"></div>
</div>

<style>
  .tooltip {
    pointer-events: none;
    position: absolute;
    background: rgba(30, 30, 30, 0.9);
    color: white;
    padding: 6px 10px;
    border-radius: 6px;
    font-size: 12px;
    max-width: 220px;
    line-height: 1.3;
    transform: translate(-50%, -120%);
    white-space: normal;
    z-index: 10;
  }

  .hidden {
    display: none;
  }
</style>
