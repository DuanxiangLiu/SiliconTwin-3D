import { computeFrameMetrics } from './metrics';
import type {
  DesignDataset,
  ExportSchemaV1,
  FrameMetrics,
  InstanceMeta,
  LayoutFrame,
  NetRecord,
} from './types';

export function exportDatasetToJson(
  dataset: DesignDataset,
  frame: LayoutFrame,
  metrics: FrameMetrics
): string {
  const payload: ExportSchemaV1 = {
    schemaVersion: 'silicontwin-3d/v1',
    exportedAt: new Date().toISOString(),
    benchmark: dataset.name,
    sourceKind: dataset.sourceKind,
    dieSize2D: Number(dataset.dieSize2D.toFixed(2)),
    dieSize3D: Number(dataset.dieSize3D.toFixed(2)),
    algoBenchSummary: {
      wirelength2D: Math.round(metrics.wirelength2D),
      wirelength3D: Math.round(metrics.wirelength3D),
      wirelengthReductionPct: Number((-metrics.wirelengthDeltaPct).toFixed(2)),
      interDieVias: metrics.interDieVias,
      footprintReductionPct: Number((-metrics.footprintDeltaPct).toFixed(2)),
      peakCongestion2D: Number(metrics.peakCongestion2D.toFixed(2)),
      peakCongestion3D: Number(metrics.peakCongestion3D.toFixed(2)),
    },
    instances: dataset.instances.map((inst, i) => ({
      id: inst.id,
      name: inst.name,
      isMacro: inst.isMacro,
      clusterId: inst.clusterId,
      width: Number(inst.width.toFixed(3)),
      height: Number(inst.height.toFixed(3)),
      x2d: Number(frame.x2d[i].toFixed(3)),
      y2d: Number(frame.y2d[i].toFixed(3)),
      x3d: Number(frame.x3d[i].toFixed(3)),
      y3d: Number(frame.y3d[i].toFixed(3)),
      z3d: Number(frame.z3d[i].toFixed(3)),
    })),
    nets: dataset.nets.map((net) => ({
      id: net.id,
      name: net.name,
      pins: net.pins,
      weight: net.weight,
      isCritical: net.isCritical,
    })),
  };

  return JSON.stringify(payload, null, 2);
}

export function parseImportedDataset(rawJson: string): DesignDataset {
  const parsed = JSON.parse(rawJson) as Partial<ExportSchemaV1>;
  if (!parsed || !Array.isArray(parsed.instances) || !Array.isArray(parsed.nets)) {
    throw new Error('Invalid schema: expected "instances" and "nets" arrays.');
  }
  if (parsed.instances.length < 2) {
    throw new Error('Dataset must contain at least 2 instances.');
  }

  const n = parsed.instances.length;
  const dieSize3D = typeof parsed.dieSize3D === 'number' && parsed.dieSize3D > 10 ? parsed.dieSize3D : 300;
  const dieSize2D = typeof parsed.dieSize2D === 'number' && parsed.dieSize2D > 10 ? parsed.dieSize2D : dieSize3D * Math.SQRT2;

  const instances: InstanceMeta[] = parsed.instances.map((item, idx) => ({
    id: idx,
    name: String(item.name || `inst_${idx}`),
    isMacro: Boolean(item.isMacro),
    clusterId: typeof item.clusterId === 'number' ? item.clusterId : 0,
    width: Math.max(1.2, Number(item.width) || 3.5),
    height: Math.max(1.2, Number(item.height) || 3.5),
    depth: item.isMacro ? 6.2 : 2.2,
  }));

  const instanceToNets: number[][] = Array.from({ length: n }, () => []);
  const nets: NetRecord[] = [];
  const criticalPathNetIds: number[] = [];

  for (let i = 0; i < parsed.nets.length; i++) {
    const rawNet = parsed.nets[i];
    if (!Array.isArray(rawNet.pins)) continue;
    const pins = Array.from(new Set(rawNet.pins.filter((p) => Number.isInteger(p) && p >= 0 && p < n)));
    if (pins.length < 2) continue;
    const isCritical = Boolean(rawNet.isCritical) && criticalPathNetIds.length < 5;
    const rank = isCritical ? criticalPathNetIds.length : -1;
    const netId = nets.length;
    nets.push({
      id: netId,
      name: String(rawNet.name || `net_${netId}`),
      pins,
      weight: Number(rawNet.weight) || 1.0,
      isCritical,
      criticalRank: rank,
    });
    if (isCritical) criticalPathNetIds.push(netId);
    for (const p of pins) instanceToNets[p].push(netId);
  }

  const finalFrame: LayoutFrame = {
    x2d: new Float32Array(n),
    y2d: new Float32Array(n),
    x3d: new Float32Array(n),
    y3d: new Float32Array(n),
    z3d: new Float32Array(n),
  };

  for (let i = 0; i < n; i++) {
    const item = parsed.instances[i];
    finalFrame.x2d[i] = Number(item.x2d) || 0;
    finalFrame.y2d[i] = Number(item.y2d) || 0;
    finalFrame.x3d[i] = Number(item.x3d) || 0;
    finalFrame.y3d[i] = Number(item.y3d) || 0;
    finalFrame.z3d[i] = Math.max(0, Math.min(1, Number(item.z3d) || 0));
  }

  if (criticalPathNetIds.length === 0 && nets.length > 0) {
    const scored = nets.map((net) => {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of net.pins) {
        const x = finalFrame.x2d[p];
        const y = finalFrame.y2d[p];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      return { id: net.id, len: maxX - minX + (maxY - minY) };
    });
    scored.sort((a, b) => b.len - a.len);
    for (let r = 0; r < Math.min(5, scored.length); r++) {
      const targetNet = nets[scored[r].id];
      targetNet.isCritical = true;
      targetNet.criticalRank = r;
      criticalPathNetIds.push(targetNet.id);
    }
  }

  const buildStage = (xyScale: number, zLerpToMid: number): LayoutFrame => {
    const f: LayoutFrame = {
      x2d: new Float32Array(n),
      y2d: new Float32Array(n),
      x3d: new Float32Array(n),
      y3d: new Float32Array(n),
      z3d: new Float32Array(n),
    };
    for (let i = 0; i < n; i++) {
      f.x2d[i] = finalFrame.x2d[i] * xyScale;
      f.y2d[i] = finalFrame.y2d[i] * xyScale;
      f.x3d[i] = finalFrame.x3d[i] * xyScale;
      f.y3d[i] = finalFrame.y3d[i] * xyScale;
      f.z3d[i] = finalFrame.z3d[i] * (1 - zLerpToMid) + 0.5 * zLerpToMid;
    }
    return f;
  };

  const frames: LayoutFrame[] = [
    buildStage(0.18, 0.82),
    buildStage(0.76, 0.42),
    buildStage(0.96, 0.08),
    finalFrame,
  ];

  const dataset: DesignDataset = {
    id: 'imported-custom',
    name: String(parsed.benchmark || 'Imported Design'),
    sourceKind: 'imported',
    sourceNote: 'External Imported Placement Snapshot',
    dieSize2D,
    dieSize3D,
    instances,
    nets,
    criticalPathNetIds,
    profiles: [],
    instanceToNets,
  };

  const stageMetrics = frames.map((f) => computeFrameMetrics(dataset, f));
  const metrics = stageMetrics[3];
  dataset.profiles.push({
    index: 0,
    id: 'imported-main',
    label: 'Imported Placement',
    shortLabel: 'Imported',
    interDiePenalty: 1.0,
    frames,
    stageWirelengths3D: stageMetrics.map((m) => m.wirelength3D),
    convergedWirelength2D: metrics.wirelength2D,
    convergedWirelength3D: metrics.wirelength3D,
    convergedVias: metrics.interDieVias,
    convergedPeakCongestion2D: metrics.peakCongestion2D,
    convergedPeakCongestion3D: metrics.peakCongestion3D,
  });

  return dataset;
}
