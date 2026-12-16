import { SeededRng } from './prng';
import type { InstanceMeta, NetRecord, PresetConfig, PresetId } from './types';

export const PRESET_CONFIGS: Record<PresetId, PresetConfig> = {
  'soc-core-3k': {
    id: 'soc-core-3k',
    label: 'SoC-Core (3K)',
    subtitle: '2-Tier Compute + L2 Cache',
    cellCount: 3000,
    macroCount: 12,
    dieSize2D: 424.26, // Area = 180,000 um^2
    dieSize3D: 300.0,  // Area = 90,000 um^2 (-50.0% footprint)
    seed: 202603,
  },
  'ai-tile-6k': {
    id: 'ai-tile-6k',
    label: 'AI-Tile (6K)',
    subtitle: '2-Tier Tensor Array + SRAM',
    cellCount: 6000,
    macroCount: 16,
    dieSize2D: 509.12, // Area = 259,200 um^2
    dieSize3D: 360.0,  // Area = 129,600 um^2 (-50.0% footprint)
    seed: 202609,
  },
};

const MACRO_NAMES = [
  'L2_CACHE_0', 'L2_CACHE_1', 'DSP_CORE_0', 'DSP_CORE_1',
  'SRAM_BANK_0', 'SRAM_BANK_1', 'NPU_CTRL', 'DMA_ENGINE',
  'VEC_UNIT_0', 'VEC_UNIT_1', 'IO_BRIDGE_0', 'IO_BRIDGE_1',
  'TENSOR_M0', 'TENSOR_M1', 'MEM_CTRL_0', 'MEM_CTRL_1',
];

const CRITICAL_PATH_NAMES = [
  'clk_core_l2_read_path',
  'bus_npu_sram_burst',
  'ctrl_dsp_mac_bypass',
  'dma_coherent_ring_0',
  'vec_fpu_pipeline_st3',
];

export interface GeneratedNetlist {
  instances: InstanceMeta[];
  nets: NetRecord[];
  criticalPathNetIds: number[];
  instanceToNets: number[][];
  clusterCount: number;
  clusterCenters2D: Array<{ x: number; y: number }>;
  clusterCenters3DStacked: Array<{ x: number; y: number; tier: number }>;
  clusterCenters3DCoplanar: Array<{ x: number; y: number; tier: number }>;
}

/**
 * Generates a Rent's-Rule hierarchical SoC netlist with macros, clustered standard cells,
 * local nets (~76%), inter-cluster / inter-tier buses (~24%), and 5 multi-hop critical paths.
 */
export function generateHierarchicalNetlist(config: PresetConfig): GeneratedNetlist {
  const rng = new SeededRng(config.seed);
  const totalCount = config.cellCount;
  const macroCount = config.macroCount;
  const clusterCount = macroCount;

  const instances: InstanceMeta[] = [];
  const half2D = config.dieSize2D * 0.5;
  const half3D = config.dieSize3D * 0.5;

  const cols2D = Math.ceil(Math.sqrt(clusterCount));
  const rows2D = Math.ceil(clusterCount / cols2D);
  const clusterCenters2D: Array<{ x: number; y: number }> = [];
  const clusterCenters3DStacked: Array<{ x: number; y: number; tier: number }> = [];
  const clusterCenters3DCoplanar: Array<{ x: number; y: number; tier: number }> = [];

  const pairCount = Math.max(1, Math.floor(clusterCount / 2));
  const cols3D = Math.ceil(Math.sqrt(pairCount));
  const rows3D = Math.ceil(pairCount / cols3D);
  const pairsPerTier = Math.max(1, Math.ceil(pairCount / 2));

  for (let c = 0; c < clusterCount; c++) {
    const col2 = c % cols2D;
    const row2 = Math.floor(c / cols2D);
    const x2 = ((col2 + 0.5) / cols2D - 0.5) * config.dieSize2D * 0.76 + rng.range(-10, 10);
    const y2 = ((row2 + 0.5) / rows2D - 0.5) * config.dieSize2D * 0.76 + rng.range(-10, 10);
    clusterCenters2D.push({
      x: Math.max(-half2D * 0.78, Math.min(half2D * 0.78, x2)),
      y: Math.max(-half2D * 0.78, Math.min(half2D * 0.78, y2)),
    });

    // Stacked arrangement: paired clusters (2k, 2k+1) sit directly above one another across Die 0 / Die 1
    const pairIdx = Math.floor(c / 2);
    const tierStacked = c % 2;
    const col3 = pairIdx % cols3D;
    const row3 = Math.floor(pairIdx / cols3D);
    const x3 = ((col3 + 0.5) / cols3D - 0.5) * config.dieSize3D * 0.72 + rng.range(-8, 8);
    const y3 = ((row3 + 0.5) / rows3D - 0.5) * config.dieSize3D * 0.72 + rng.range(-8, 8);
    clusterCenters3DStacked.push({
      x: Math.max(-half3D * 0.75, Math.min(half3D * 0.75, x3)),
      y: Math.max(-half3D * 0.75, Math.min(half3D * 0.75, y3)),
      tier: tierStacked,
    });

    // Coplanar arrangement: coupled cluster pair sits side-by-side on the SAME tier to minimize 3D vias
    const tierCoplanar = pairIdx % 2;
    const slotOnTier = Math.floor(pairIdx / 2);
    const cyCopl = ((slotOnTier + 0.5) / pairsPerTier - 0.5) * config.dieSize3D * 0.74;
    const cxCopl = (c % 2 === 0 ? -0.23 : 0.23) * config.dieSize3D;
    clusterCenters3DCoplanar.push({
      x: cxCopl,
      y: cyCopl,
      tier: tierCoplanar,
    });
  }

  // Create Macros (IDs 0 .. macroCount - 1)
  const macroScale = config.dieSize3D / 300;
  for (let i = 0; i < macroCount; i++) {
    const w = rng.range(28, 42) * macroScale;
    const h = rng.range(20, 32) * macroScale;
    instances.push({
      id: i,
      name: MACRO_NAMES[i % MACRO_NAMES.length],
      isMacro: true,
      clusterId: i,
      width: w,
      height: h,
      depth: 6.2,
    });
  }

  // Create Standard Cells sized for ~68% silicon utilization across dual dies
  const stdCount = totalCount - macroCount;
  let macroArea = 0;
  for (let i = 0; i < macroCount; i++) {
    macroArea += instances[i].width * instances[i].height;
  }
  const totalSiliconArea = config.dieSize3D * config.dieSize3D * 2;
  const targetStdArea = Math.max(totalSiliconArea * 0.68 - macroArea, totalSiliconArea * 0.35);
  const avgStdArea = targetStdArea / stdCount;
  const baseSide = Math.sqrt(avgStdArea);

  const clusterMembers: number[][] = Array.from({ length: clusterCount }, () => []);
  for (let i = 0; i < macroCount; i++) {
    clusterMembers[i].push(i);
  }

  for (let i = macroCount; i < totalCount; i++) {
    const clusterId = (i - macroCount) % clusterCount;
    const aspect = rng.range(0.75, 1.55);
    const scaleVar = rng.range(0.72, 1.28);
    const w = baseSide * Math.sqrt(aspect) * scaleVar;
    const h = (baseSide / Math.sqrt(aspect)) * scaleVar;
    instances.push({
      id: i,
      name: `u_c${clusterId}_cell_${i}`,
      isMacro: false,
      clusterId,
      width: w,
      height: h,
      depth: 2.2,
    });
    clusterMembers[clusterId].push(i);
  }

  // Generate Rent's-Rule Netlist
  const nets: NetRecord[] = [];
  const instanceToNets: number[][] = Array.from({ length: totalCount }, () => []);
  const netCount = Math.floor(totalCount * 1.15);

  const addNet = (name: string, pins: number[], weight: number, isCritical: boolean, criticalRank: number) => {
    const unique = Array.from(new Set(pins));
    if (unique.length < 2) return;
    const id = nets.length;
    nets.push({ id, name, pins: unique, weight, isCritical, criticalRank });
    for (const p of unique) {
      instanceToNets[p].push(id);
    }
  };

  // 1) Top-5 Multi-Hop Critical Paths connecting paired clusters
  const criticalPathNetIds: number[] = [];
  for (let rank = 0; rank < 5; rank++) {
    const pairA = (rank * 2) % clusterCount;
    const pairB = (pairA + 1) % clusterCount;
    const farC = (pairA + Math.floor(clusterCount / 2)) % clusterCount;
    const farD = (farC + 1) % clusterCount;

    const pickFrom = (cid: number, preferMacro: boolean): number => {
      const members = clusterMembers[cid];
      if (preferMacro) return members[0];
      return members[rng.int(1, members.length - 1)];
    };

    const pins = [
      pickFrom(pairA, true),
      pickFrom(pairA, false),
      pickFrom(pairB, false),
      pickFrom(pairB, true),
      pickFrom(farC, false),
      pickFrom(farD, true),
    ];
    const netId = nets.length;
    addNet(CRITICAL_PATH_NAMES[rank], pins, 3.2, true, rank);
    criticalPathNetIds.push(netId);
  }

  // 2) Intra-cluster local nets (~76%) and inter-cluster / inter-tier buses (~24%)
  for (let n = 5; n < netCount; n++) {
    const r = rng.next();
    const degree = r < 0.58 ? 2 : r < 0.84 ? 3 : r < 0.95 ? 4 : 5;
    const pins: number[] = [];

    if (rng.next() < 0.76) {
      const cid = rng.int(0, clusterCount - 1);
      const members = clusterMembers[cid];
      for (let k = 0; k < degree; k++) {
        pins.push(members[rng.int(0, members.length - 1)]);
      }
      addNet(`n_loc_${n}`, pins, 1.0, false, -1);
    } else if (rng.next() < 0.72) {
      const pairIdx = rng.int(0, pairCount - 1);
      const c0 = pairIdx * 2;
      const c1 = Math.min(clusterCount - 1, c0 + 1);
      for (let k = 0; k < degree; k++) {
        const members = clusterMembers[k % 2 === 0 ? c0 : c1];
        pins.push(members[rng.int(0, members.length - 1)]);
      }
      addNet(`n_stack_${n}`, pins, 1.35, false, -1);
    } else {
      const cA = rng.int(0, clusterCount - 1);
      const cB = (cA + rng.int(2, clusterCount - 1)) % clusterCount;
      for (let k = 0; k < degree; k++) {
        const members = clusterMembers[k % 2 === 0 ? cA : cB];
        pins.push(members[rng.int(0, members.length - 1)]);
      }
      addNet(`n_bus_${n}`, pins, 1.15, false, -1);
    }
  }

  return {
    instances,
    nets,
    criticalPathNetIds,
    instanceToNets,
    clusterCount,
    clusterCenters2D,
    clusterCenters3DStacked,
    clusterCenters3DCoplanar,
  };
}
