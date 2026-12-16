import { computeFrameMetrics } from './metrics';
import { generateHierarchicalNetlist, PRESET_CONFIGS } from './netlistGen';
import { SeededRng } from './prng';
import type { DesignDataset, LayoutFrame, PresetId, TradeoffProfile } from './types';

interface ProfileSpec {
  id: string;
  label: string;
  shortLabel: string;
  interDiePenalty: number;
  verticalFoldRate: number;
  coplanarPairFraction: number;
  xyScale: number;
}

const PROFILE_SPECS: ProfileSpec[] = [
  { id: 'min-wl',   label: 'Min Wirelength',       shortLabel: 'Min WL',   interDiePenalty: 0.25, verticalFoldRate: 0.24, coplanarPairFraction: 0.0,  xyScale: 0.72 },
  { id: 'wl-bias',  label: 'Wirelength Biased',    shortLabel: 'WL Focus', interDiePenalty: 0.65, verticalFoldRate: 0.09, coplanarPairFraction: 0.0,  xyScale: 0.84 },
  { id: 'balanced', label: 'Balanced Strategy',    shortLabel: 'Balanced', interDiePenalty: 1.0,  verticalFoldRate: 0.0,  coplanarPairFraction: 0.0,  xyScale: 0.96 },
  { id: 'via-cons', label: 'Via Constrained',      shortLabel: 'Low Via',  interDiePenalty: 1.65, verticalFoldRate: 0.0,  coplanarPairFraction: 0.34, xyScale: 1.06 },
  { id: 'min-via',  label: 'Min 3D Interconnects', shortLabel: 'Min Vias', interDiePenalty: 2.5,  verticalFoldRate: 0.0,  coplanarPairFraction: 1.0,  xyScale: 1.14 },
];

function createEmptyFrame(count: number): LayoutFrame {
  return {
    x2d: new Float32Array(count),
    y2d: new Float32Array(count),
    x3d: new Float32Array(count),
    y3d: new Float32Array(count),
    z3d: new Float32Array(count),
  };
}

function spread2DPass(
  x: Float32Array,
  y: Float32Array,
  isMacro: boolean[],
  halfDie: number,
  iterations: number,
  tierMask?: Float32Array,
  targetTier?: number
): void {
  const n = x.length;
  const grid = 14;
  const counts = new Float32Array(grid * grid);
  const margin = halfDie * 0.88;
  const cellSize = (halfDie * 2) / grid;

  for (let it = 0; it < iterations; it++) {
    counts.fill(0);
    for (let i = 0; i < n; i++) {
      if (tierMask && targetTier !== undefined) {
        const t = tierMask[i] < 0.5 ? 0 : 1;
        if (t !== targetTier) continue;
      }
      const gx = Math.max(0, Math.min(grid - 1, Math.floor((x[i] + halfDie) / cellSize)));
      const gy = Math.max(0, Math.min(grid - 1, Math.floor((y[i] + halfDie) / cellSize)));
      counts[gy * grid + gx] += isMacro[i] ? 6.0 : 1.0;
    }

    const step = 4.2 * (1 - it / (iterations + 2));
    for (let i = 0; i < n; i++) {
      if (tierMask && targetTier !== undefined) {
        const t = tierMask[i] < 0.5 ? 0 : 1;
        if (t !== targetTier) continue;
      }
      const gx = Math.max(0, Math.min(grid - 1, Math.floor((x[i] + halfDie) / cellSize)));
      const gy = Math.max(0, Math.min(grid - 1, Math.floor((y[i] + halfDie) / cellSize)));
      const left = gx > 0 ? counts[gy * grid + (gx - 1)] : counts[gy * grid + gx];
      const right = gx < grid - 1 ? counts[gy * grid + (gx + 1)] : counts[gy * grid + gx];
      const down = gy > 0 ? counts[(gy - 1) * grid + gx] : counts[gy * grid + gx];
      const up = gy < grid - 1 ? counts[(gy + 1) * grid + gx] : counts[gy * grid + gx];

      const mobility = isMacro[i] ? 0.25 : 1.0;
      const dx = (left - right) * 0.045 * step * mobility;
      const dy = (down - up) * 0.045 * step * mobility;
      x[i] = Math.max(-margin, Math.min(margin, x[i] + dx));
      y[i] = Math.max(-margin, Math.min(margin, y[i] + dy));
    }
  }
}

export function buildPresetDataset(presetId: PresetId): DesignDataset {
  const cfg = PRESET_CONFIGS[presetId];
  const netlist = generateHierarchicalNetlist(cfg);
  const n = netlist.instances.length;
  const isMacroArr = netlist.instances.map((d) => d.isMacro);
  const half2D = cfg.dieSize2D * 0.5;
  const half3D = cfg.dieSize3D * 0.5;
  const totalPairs = Math.floor(netlist.clusterCount / 2);

  // Strict control 2D baseline shared across all 3D trade-off profiles
  const rng2D = new SeededRng(cfg.seed + 101);
  const base2D = Array.from({ length: 4 }, () => ({
    x: new Float32Array(n),
    y: new Float32Array(n),
  }));

  for (let i = 0; i < n; i++) {
    const inst = netlist.instances[i];
    const center = netlist.clusterCenters2D[inst.clusterId];
    const spreadRadius = inst.isMacro ? 14 : 44;

    base2D[0].x[i] = center.x * 0.14 + rng2D.gaussian() * (cfg.dieSize2D * 0.06);
    base2D[0].y[i] = center.y * 0.14 + rng2D.gaussian() * (cfg.dieSize2D * 0.06);

    base2D[1].x[i] = center.x * 0.72 + rng2D.gaussian() * spreadRadius * 0.72;
    base2D[1].y[i] = center.y * 0.72 + rng2D.gaussian() * spreadRadius * 0.72;

    const cx = center.x + (inst.isMacro ? 0 : rng2D.gaussian() * spreadRadius);
    const cy = center.y + (inst.isMacro ? 0 : rng2D.gaussian() * spreadRadius);
    base2D[2].x[i] = Math.max(-half2D * 0.86, Math.min(half2D * 0.86, cx));
    base2D[2].y[i] = Math.max(-half2D * 0.86, Math.min(half2D * 0.86, cy));
    base2D[3].x[i] = base2D[2].x[i];
    base2D[3].y[i] = base2D[2].y[i];
  }

  spread2DPass(base2D[2].x, base2D[2].y, isMacroArr, half2D, 3);
  spread2DPass(base2D[3].x, base2D[3].y, isMacroArr, half2D, 6);

  const rowPitch2D = cfg.dieSize2D / 42;
  for (let i = 0; i < n; i++) {
    if (!isMacroArr[i]) {
      base2D[3].y[i] = Math.round(base2D[3].y[i] / rowPitch2D) * rowPitch2D;
    }
  }

  const dataset: DesignDataset = {
    id: cfg.id,
    name: cfg.label,
    sourceKind: 'synthetic',
    sourceNote: 'Physics-Informed Synthetic Benchmark (Rent-Rule Netlist)',
    dieSize2D: cfg.dieSize2D,
    dieSize3D: cfg.dieSize3D,
    instances: netlist.instances,
    nets: netlist.nets,
    criticalPathNetIds: netlist.criticalPathNetIds,
    profiles: [],
    instanceToNets: netlist.instanceToNets,
  };

  const rowPitch3D = cfg.dieSize3D / 32;

  for (let pIdx = 0; pIdx < PROFILE_SPECS.length; pIdx++) {
    const spec = PROFILE_SPECS[pIdx];
    const rng3D = new SeededRng(cfg.seed + 500 + pIdx * 37);
    const frames = Array.from({ length: 4 }, () => createEmptyFrame(n));

    for (let s = 0; s < 4; s++) {
      frames[s].x2d.set(base2D[s].x);
      frames[s].y2d.set(base2D[s].y);
    }

    // Even count of coplanar pairs keeps Die 0 / Die 1 area strictly balanced (~50/50)
    const rawPairs = Math.round(totalPairs * spec.coplanarPairFraction);
    const coplanarPairs = spec.coplanarPairFraction >= 0.99 ? totalPairs : rawPairs - (rawPairs % 2);

    for (let i = 0; i < n; i++) {
      const inst = netlist.instances[i];
      const pairIdx = Math.floor(inst.clusterId / 2);
      const useCoplanar = pairIdx < coplanarPairs;

      const c3 = useCoplanar
        ? netlist.clusterCenters3DCoplanar[inst.clusterId]
        : netlist.clusterCenters3DStacked[inst.clusterId];

      let finalTier = c3.tier;
      const targetX = c3.x;
      const targetY = c3.y;

      if (!useCoplanar && !inst.isMacro && spec.verticalFoldRate > 0 && rng3D.next() < spec.verticalFoldRate) {
        finalTier = 1 - finalTier;
      }

      const spreadR = inst.isMacro ? 8 : 30 * spec.xyScale;
      const jitterX = inst.isMacro ? 0 : rng3D.gaussian() * spreadR;
      const jitterY = inst.isMacro ? 0 : rng3D.gaussian() * spreadR;

      // Stage 0: Init (true 3D continuous relaxation near volume center)
      frames[0].x3d[i] = targetX * 0.14 + rng3D.gaussian() * (cfg.dieSize3D * 0.065);
      frames[0].y3d[i] = targetY * 0.14 + rng3D.gaussian() * (cfg.dieSize3D * 0.065);
      frames[0].z3d[i] = 0.5 + (finalTier === 1 ? 0.07 : -0.07) + rng3D.range(-0.13, 0.13);

      // Stage 1: Global Spread (continuous Z expansion)
      frames[1].x3d[i] = Math.max(-half3D * 0.84, Math.min(half3D * 0.84, targetX * 0.78 + jitterX * 0.72));
      frames[1].y3d[i] = Math.max(-half3D * 0.84, Math.min(half3D * 0.84, targetY * 0.78 + jitterY * 0.72));
      frames[1].z3d[i] = finalTier === 1 ? rng3D.range(0.58, 0.86) : rng3D.range(0.14, 0.42);

      // Stage 2: Tier Assign (discretizing onto Die 0 / Die 1)
      frames[2].x3d[i] = Math.max(-half3D * 0.86, Math.min(half3D * 0.86, targetX + jitterX * 0.94));
      frames[2].y3d[i] = Math.max(-half3D * 0.86, Math.min(half3D * 0.86, targetY + jitterY * 0.94));
      frames[2].z3d[i] = finalTier === 1 ? 0.96 : 0.04;

      // Stage 3: Converged
      frames[3].x3d[i] = frames[2].x3d[i];
      frames[3].y3d[i] = frames[2].y3d[i];
      frames[3].z3d[i] = finalTier;
    }

    spread2DPass(frames[2].x3d, frames[2].y3d, isMacroArr, half3D, 3, frames[2].z3d, 0);
    spread2DPass(frames[2].x3d, frames[2].y3d, isMacroArr, half3D, 3, frames[2].z3d, 1);
    spread2DPass(frames[3].x3d, frames[3].y3d, isMacroArr, half3D, 6, frames[3].z3d, 0);
    spread2DPass(frames[3].x3d, frames[3].y3d, isMacroArr, half3D, 6, frames[3].z3d, 1);

    for (let i = 0; i < n; i++) {
      if (!isMacroArr[i]) {
        frames[3].y3d[i] = Math.round(frames[3].y3d[i] / rowPitch3D) * rowPitch3D;
      }
    }

    const stageMetrics = frames.map((f) => computeFrameMetrics(dataset, f));
    const converged = stageMetrics[3];
    const profile: TradeoffProfile = {
      index: pIdx,
      id: spec.id,
      label: spec.label,
      shortLabel: spec.shortLabel,
      interDiePenalty: spec.interDiePenalty,
      frames,
      stageWirelengths3D: stageMetrics.map((m) => m.wirelength3D),
      convergedWirelength2D: converged.wirelength2D,
      convergedWirelength3D: converged.wirelength3D,
      convergedVias: converged.interDieVias,
      convergedPeakCongestion2D: converged.peakCongestion2D,
      convergedPeakCongestion3D: converged.peakCongestion3D,
    };
    dataset.profiles.push(profile);
  }

  return dataset;
}
