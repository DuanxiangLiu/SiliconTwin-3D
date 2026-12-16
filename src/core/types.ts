export type PresetId = 'soc-core-3k' | 'ai-tile-6k';
export type FieldMode = 'layout' | 'congestion' | 'viaDensity' | 'areaDensity';
export type RightTab = 'layers' | 'paths' | 'tradeoffs';
export type CameraPreset = 'iso' | 'top' | 'side';
export type ThemeMode = 'light' | 'dark';

export interface PresetConfig {
  id: PresetId;
  label: string;
  subtitle: string;
  cellCount: number;
  macroCount: number;
  dieSize2D: number;
  dieSize3D: number;
  seed: number;
}

export interface InstanceMeta {
  id: number;
  name: string;
  isMacro: boolean;
  clusterId: number;
  width: number;
  height: number;
  depth: number;
}

export interface NetRecord {
  id: number;
  name: string;
  pins: number[];
  weight: number;
  isCritical: boolean;
  criticalRank: number; // -1 if non-critical, 0..4 for top 5
}

export interface LayoutFrame {
  // Structure-of-Arrays (SoA) for zero-allocation interpolation and rendering
  x2d: Float32Array;
  y2d: Float32Array;
  x3d: Float32Array;
  y3d: Float32Array;
  z3d: Float32Array; // Normalized [0, 1]: 0 = Die 0, 1 = Die 1, (0.12..0.88) = continuous relaxation
}

export interface TradeoffProfile {
  index: number;
  id: string;
  label: string;
  shortLabel: string;
  interDiePenalty: number;
  frames: LayoutFrame[]; // 4 keyframe stages: Init, Global Spread, Tier Assign, Converged
  stageWirelengths3D: number[];
  convergedWirelength2D: number;
  convergedWirelength3D: number;
  convergedVias: number;
  convergedPeakCongestion2D: number;
  convergedPeakCongestion3D: number;
}

export interface DesignDataset {
  id: string;
  name: string;
  sourceKind: 'synthetic' | 'imported';
  sourceNote: string;
  dieSize2D: number;
  dieSize3D: number;
  instances: InstanceMeta[];
  nets: NetRecord[];
  criticalPathNetIds: number[];
  profiles: TradeoffProfile[];
  /** Per-instance net adjacency list for fast picking and box-cut analytics */
  instanceToNets: number[][];
}

export interface ViaPoint {
  netId: number;
  x: number;
  y: number;
  zStart: number;
  zEnd: number;
  isCritical: boolean;
}

export interface CriticalPathStat {
  rank: number;
  netId: number;
  name: string;
  pinCount: number;
  length2D: number;
  length3D: number;
  reductionPct: number;
  viaCount: number;
}

export interface FrameMetrics {
  wirelength2D: number;
  wirelength3D: number;
  wirelengthDeltaPct: number;
  footprint2D: number;
  footprint3D: number;
  footprintDeltaPct: number;
  interDieVias: number;
  peakCongestion2D: number;
  peakCongestion3D: number;
  congestionDeltaPct: number;
  tierAssignmentPct: number;
  die0UtilPct: number;
  die1UtilPct: number;
  vias: ViaPoint[];
  viaByNetId: Map<number, ViaPoint>;
  gridRes: number;
  congestionGrid2D: Float32Array;
  congestionGrid3D: Float32Array;
  areaGrid2D: Float32Array;
  areaGrid3D: Float32Array;
  viaGrid3D: Float32Array;
  criticalPathStats: CriticalPathStat[];
}

export interface BoxCutMetrics {
  pane: '2d' | '3d';
  instanceIds: number[];
  macroCount: number;
  intraTierNets: number;
  interDieNets: number;
  wirelength2D: number;
  wirelength3D: number;
  reductionPct: number;
}

export interface ExportSchemaV1 {
  schemaVersion: 'silicontwin-3d/v1';
  exportedAt: string;
  benchmark: string;
  sourceKind: 'synthetic' | 'imported';
  dieSize2D: number;
  dieSize3D: number;
  algoBenchSummary: {
    wirelength2D: number;
    wirelength3D: number;
    wirelengthReductionPct: number;
    interDieVias: number;
    footprintReductionPct: number;
    peakCongestion2D: number;
    peakCongestion3D: number;
  };
  instances: Array<{
    id: number;
    name: string;
    isMacro: boolean;
    clusterId: number;
    width: number;
    height: number;
    x2d: number;
    y2d: number;
    x3d: number;
    y3d: number;
    z3d: number;
  }>;
  nets: Array<{
    id: number;
    name: string;
    pins: number[];
    weight: number;
    isCritical: boolean;
  }>;
}
