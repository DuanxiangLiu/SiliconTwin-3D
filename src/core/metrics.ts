import type {
  BoxCutMetrics,
  CriticalPathStat,
  DesignDataset,
  FrameMetrics,
  LayoutFrame,
  ViaPoint,
} from './types';

export const GRID_RES = 20;
export const INTER_DIE_VIA_OVERHEAD_UM = 6.0;

/**
 * Evaluates all real-time physical metrics directly from the active coordinate buffers.
 * Zero hardcoded telemetry: wirelength, 3D via coordinates, routing congestion, and area density
 * are strictly derived from the current frame's SoA buffers and netlist topology.
 */
export function computeFrameMetrics(
  dataset: DesignDataset,
  frame: LayoutFrame
): FrameMetrics {
  const { instances, nets, dieSize2D, dieSize3D } = dataset;
  const { x2d, y2d, x3d, y3d, z3d } = frame;
  const nInst = instances.length;

  const half2D = dieSize2D * 0.5;
  const half3D = dieSize3D * 0.5;
  const cellW2D = dieSize2D / GRID_RES;
  const cellW3D = dieSize3D / GRID_RES;

  const areaGrid2D = new Float32Array(GRID_RES * GRID_RES);
  const areaGrid3D = new Float32Array(GRID_RES * GRID_RES);
  const congestionGrid2D = new Float32Array(GRID_RES * GRID_RES);
  const congestionGrid3D = new Float32Array(GRID_RES * GRID_RES);
  const viaGrid3D = new Float32Array(GRID_RES * GRID_RES);

  let die0Area = 0;
  let die1Area = 0;
  let snappedCount = 0;
  const binArea2D = cellW2D * cellW2D;
  const binArea3D = cellW3D * cellW3D;

  for (let i = 0; i < nInst; i++) {
    const inst = instances[i];
    const area = inst.width * inst.height;
    const z = z3d[i];
    if (z <= 0.08 || z >= 0.92) snappedCount++;
    if (z < 0.5) die0Area += area;
    else die1Area += area;

    const bx2 = Math.max(0, Math.min(GRID_RES - 1, Math.floor((x2d[i] + half2D) / cellW2D)));
    const by2 = Math.max(0, Math.min(GRID_RES - 1, Math.floor((y2d[i] + half2D) / cellW2D)));
    areaGrid2D[by2 * GRID_RES + bx2] += area / binArea2D;

    const bx3 = Math.max(0, Math.min(GRID_RES - 1, Math.floor((x3d[i] + half3D) / cellW3D)));
    const by3 = Math.max(0, Math.min(GRID_RES - 1, Math.floor((y3d[i] + half3D) / cellW3D)));
    areaGrid3D[by3 * GRID_RES + bx3] += area / (binArea3D * 2);
  }

  let wirelength2D = 0;
  let wirelength3D = 0;
  const vias: ViaPoint[] = [];
  const viaByNetId = new Map<number, ViaPoint>();
  const criticalPathStats: CriticalPathStat[] = [];

  for (let n = 0; n < nets.length; n++) {
    const net = nets[n];
    const pins = net.pins;
    const pLen = pins.length;
    if (pLen < 2) continue;

    let minX2 = Infinity;
    let maxX2 = -Infinity;
    let minY2 = Infinity;
    let maxY2 = -Infinity;

    let minX3 = Infinity;
    let maxX3 = -Infinity;
    let minY3 = Infinity;
    let maxY3 = -Infinity;
    let minZ3 = Infinity;
    let maxZ3 = -Infinity;

    let sumXDie0 = 0;
    let sumYDie0 = 0;
    let cntDie0 = 0;
    let sumXDie1 = 0;
    let sumYDie1 = 0;
    let cntDie1 = 0;

    for (let k = 0; k < pLen; k++) {
      const pid = pins[k];
      const px2 = x2d[pid];
      const py2 = y2d[pid];
      if (px2 < minX2) minX2 = px2;
      if (px2 > maxX2) maxX2 = px2;
      if (py2 < minY2) minY2 = py2;
      if (py2 > maxY2) maxY2 = py2;

      const px3 = x3d[pid];
      const py3 = y3d[pid];
      const pz3 = z3d[pid];
      if (px3 < minX3) minX3 = px3;
      if (px3 > maxX3) maxX3 = px3;
      if (py3 < minY3) minY3 = py3;
      if (py3 > maxY3) maxY3 = py3;
      if (pz3 < minZ3) minZ3 = pz3;
      if (pz3 > maxZ3) maxZ3 = pz3;

      if (pz3 < 0.5) {
        sumXDie0 += px3;
        sumYDie0 += py3;
        cntDie0++;
      } else {
        sumXDie1 += px3;
        sumYDie1 += py3;
        cntDie1++;
      }
    }

    const spanX2 = maxX2 - minX2;
    const spanY2 = maxY2 - minY2;
    const len2 = spanX2 + spanY2;

    const spanX3 = maxX3 - minX3;
    const spanY3 = maxY3 - minY3;
    const isInterDie = cntDie0 > 0 && cntDie1 > 0 && maxZ3 - minZ3 > 0.35;
    const viaPenalty = isInterDie ? INTER_DIE_VIA_OVERHEAD_UM : 0.0;
    const len3 = spanX3 + spanY3 + viaPenalty;

    wirelength2D += len2;
    wirelength3D += len3;

    // 2D rectangular wire demand
    const x0_2 = Math.max(0, Math.min(GRID_RES - 1, Math.floor((minX2 + half2D) / cellW2D)));
    const x1_2 = Math.max(0, Math.min(GRID_RES - 1, Math.floor((maxX2 + half2D) / cellW2D)));
    const y0_2 = Math.max(0, Math.min(GRID_RES - 1, Math.floor((minY2 + half2D) / cellW2D)));
    const y1_2 = Math.max(0, Math.min(GRID_RES - 1, Math.floor((maxY2 + half2D) / cellW2D)));
    const area2 = Math.max(1, (x1_2 - x0_2 + 1) * (y1_2 - y0_2 + 1));
    const demand2 = (len2 / cellW2D) / area2;
    for (let gy = y0_2; gy <= y1_2; gy++) {
      const rowOff = gy * GRID_RES;
      for (let gx = x0_2; gx <= x1_2; gx++) {
        congestionGrid2D[rowOff + gx] += demand2;
      }
    }

    // 3D rectangular wire demand across dual independent BEOL metal stacks
    const x0_3 = Math.max(0, Math.min(GRID_RES - 1, Math.floor((minX3 + half3D) / cellW3D)));
    const x1_3 = Math.max(0, Math.min(GRID_RES - 1, Math.floor((maxX3 + half3D) / cellW3D)));
    const y0_3 = Math.max(0, Math.min(GRID_RES - 1, Math.floor((minY3 + half3D) / cellW3D)));
    const y1_3 = Math.max(0, Math.min(GRID_RES - 1, Math.floor((maxY3 + half3D) / cellW3D)));
    const area3 = Math.max(1, (x1_3 - x0_3 + 1) * (y1_3 - y0_3 + 1));
    const demand3 = ((spanX3 + spanY3) / cellW3D) / (area3 * 2.0);
    for (let gy = y0_3; gy <= y1_3; gy++) {
      const rowOff = gy * GRID_RES;
      for (let gx = x0_3; gx <= x1_3; gx++) {
        congestionGrid3D[rowOff + gx] += demand3;
      }
    }

    // Register exact geometric 3D Inter-Die Via coordinate for every crossing net
    if (isInterDie) {
      const vx = 0.5 * (sumXDie0 / cntDie0 + sumXDie1 / cntDie1);
      const vy = 0.5 * (sumYDie0 / cntDie0 + sumYDie1 / cntDie1);
      const via: ViaPoint = {
        netId: net.id,
        x: vx,
        y: vy,
        zStart: minZ3,
        zEnd: maxZ3,
        isCritical: net.isCritical,
      };
      vias.push(via);
      viaByNetId.set(net.id, via);
      const vgx = Math.max(0, Math.min(GRID_RES - 1, Math.floor((vx + half3D) / cellW3D)));
      const vgy = Math.max(0, Math.min(GRID_RES - 1, Math.floor((vy + half3D) / cellW3D)));
      viaGrid3D[vgy * GRID_RES + vgx] += 1;
    }

    if (net.isCritical) {
      const reductionPct = len2 > 1e-4 ? ((len2 - len3) / len2) * 100 : 0;
      criticalPathStats.push({
        rank: net.criticalRank,
        netId: net.id,
        name: net.name,
        pinCount: pLen,
        length2D: len2,
        length3D: len3,
        reductionPct,
        viaCount: isInterDie ? 1 : 0,
      });
    }
  }

  criticalPathStats.sort((a, b) => a.rank - b.rank);

  const trackCapacity = Math.max(12, nInst / 110);
  let maxC2 = 0;
  let maxC3 = 0;
  let maxViaBin = 1;
  for (let i = 0; i < GRID_RES * GRID_RES; i++) {
    // Preserve the peak even when the display scale saturates.
    const ratio2 = congestionGrid2D[i] / trackCapacity;
    const ratio3 = congestionGrid3D[i] / trackCapacity;
    maxC2 = Math.max(maxC2, ratio2);
    maxC3 = Math.max(maxC3, ratio3);
    congestionGrid2D[i] = Math.min(1.4, ratio2);
    congestionGrid3D[i] = Math.min(1.4, ratio3);
    if (viaGrid3D[i] > maxViaBin) maxViaBin = viaGrid3D[i];
  }
  for (let i = 0; i < GRID_RES * GRID_RES; i++) {
    viaGrid3D[i] /= maxViaBin;
  }

  const singleDieArea = dieSize3D * dieSize3D;
  const footprint2D = dieSize2D * dieSize2D;
  const footprint3D = singleDieArea;

  return {
    wirelength2D,
    wirelength3D,
    wirelengthDeltaPct: wirelength2D > 1e-4 ? ((wirelength3D - wirelength2D) / wirelength2D) * 100 : 0,
    footprint2D,
    footprint3D,
    footprintDeltaPct: ((footprint3D - footprint2D) / footprint2D) * 100,
    interDieVias: vias.length,
    peakCongestion2D: maxC2 * 100,
    peakCongestion3D: maxC3 * 100,
    congestionDeltaPct: maxC2 > 1e-4 ? ((maxC3 - maxC2) / maxC2) * 100 : 0,
    tierAssignmentPct: (snappedCount / Math.max(1, nInst)) * 100,
    die0UtilPct: (die0Area / singleDieArea) * 100,
    die1UtilPct: (die1Area / singleDieArea) * 100,
    vias,
    viaByNetId,
    gridRes: GRID_RES,
    congestionGrid2D,
    congestionGrid3D,
    areaGrid2D,
    areaGrid3D,
    viaGrid3D,
    criticalPathStats,
  };
}

/** Smoothly interpolates two SoA LayoutFrames into a preallocated target buffer */
export function interpolateFrames(
  a: LayoutFrame,
  b: LayoutFrame,
  t: number,
  out: LayoutFrame
): void {
  const s = t * t * (3 - 2 * t);
  const inv = 1 - s;
  const n = out.x2d.length;
  for (let i = 0; i < n; i++) {
    out.x2d[i] = a.x2d[i] * inv + b.x2d[i] * s;
    out.y2d[i] = a.y2d[i] * inv + b.y2d[i] * s;
    out.x3d[i] = a.x3d[i] * inv + b.x3d[i] * s;
    out.y3d[i] = a.y3d[i] * inv + b.y3d[i] * s;
    out.z3d[i] = a.z3d[i] * inv + b.z3d[i] * s;
  }
}

/** Computes region cut statistics for Shift+Drag box selection */
export function computeBoxCutMetrics(
  dataset: DesignDataset,
  frame: LayoutFrame,
  instanceIds: number[],
  pane: '2d' | '3d'
): BoxCutMetrics {
  const touchedNets = new Set<number>();
  let macroCount = 0;
  for (const id of instanceIds) {
    if (dataset.instances[id].isMacro) macroCount++;
    for (const netId of dataset.instanceToNets[id]) {
      touchedNets.add(netId);
    }
  }

  let intraTierNets = 0;
  let interDieNets = 0;
  let wl2 = 0;
  let wl3 = 0;

  for (const netId of touchedNets) {
    const pins = dataset.nets[netId].pins;
    let minX2 = Infinity;
    let maxX2 = -Infinity;
    let minY2 = Infinity;
    let maxY2 = -Infinity;
    let minX3 = Infinity;
    let maxX3 = -Infinity;
    let minY3 = Infinity;
    let maxY3 = -Infinity;
    let hasD0 = false;
    let hasD1 = false;

    for (const p of pins) {
      const x2 = frame.x2d[p];
      const y2 = frame.y2d[p];
      if (x2 < minX2) minX2 = x2;
      if (x2 > maxX2) maxX2 = x2;
      if (y2 < minY2) minY2 = y2;
      if (y2 > maxY2) maxY2 = y2;

      const x3 = frame.x3d[p];
      const y3 = frame.y3d[p];
      if (x3 < minX3) minX3 = x3;
      if (x3 > maxX3) maxX3 = x3;
      if (y3 < minY3) minY3 = y3;
      if (y3 > maxY3) maxY3 = y3;
      if (frame.z3d[p] < 0.5) hasD0 = true;
      else hasD1 = true;
    }

    wl2 += maxX2 - minX2 + (maxY2 - minY2);
    wl3 += maxX3 - minX3 + (maxY3 - minY3) + (hasD0 && hasD1 ? INTER_DIE_VIA_OVERHEAD_UM : 0);
    if (hasD0 && hasD1) interDieNets++;
    else intraTierNets++;
  }

  return {
    pane,
    instanceIds,
    macroCount,
    intraTierNets,
    interDieNets,
    wirelength2D: wl2,
    wirelength3D: wl3,
    reductionPct: wl2 > 1e-4 ? ((wl2 - wl3) / wl2) * 100 : 0,
  };
}
