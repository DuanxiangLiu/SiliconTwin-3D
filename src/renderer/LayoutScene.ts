import * as THREE from 'three';
import type {
  DesignDataset,
  FieldMode,
  FrameMetrics,
  LayoutFrame,
  ThemeMode,
  ViaPoint,
} from '../core/types';
import type { LayerVisibility } from '../store/workbenchStore';

export interface Palette {
  bg: number;
  gridMajor: number;
  gridMinor: number;
  die0Plate: number;
  die0Border: number;
  die1Plate: number;
  die1Border: number;
  std2D: number;
  macro2D: number;
  stdDie0: number;
  macroDie0: number;
  stdDie1: number;
  macroDie1: number;
  stdFloat: number;
  viaCore: number;
  viaCrit: number;
  path2DCrit: number;
  path3DCrit: number;
  netGeneral: number;
  dimColor: number;
}

export const PALETTES: Record<ThemeMode, Palette> = {
  light: {
    bg: 0xf4f6f9,
    gridMajor: 0xd5dce6,
    gridMinor: 0xe6ebf2,
    die0Plate: 0xe7edf5,
    die0Border: 0x3b6ea5,
    die1Plate: 0xf5ebd8,
    die1Border: 0xc27a2c,
    std2D: 0x4b6a8c,
    macro2D: 0x2a4563,
    stdDie0: 0x3f6fa5,
    macroDie0: 0x1e4471,
    stdDie1: 0xc98438,
    macroDie1: 0x99581a,
    stdFloat: 0x628b9c,
    viaCore: 0x10b981,
    viaCrit: 0x059669,
    path2DCrit: 0xdc2626,
    path3DCrit: 0x0d9488,
    netGeneral: 0x64748b,
    dimColor: 0xcbd5e1,
  },
  dark: {
    bg: 0x0d131f,
    gridMajor: 0x223047,
    gridMinor: 0x162032,
    die0Plate: 0x142033,
    die0Border: 0x4e8fd8,
    die1Plate: 0x2e2315,
    die1Border: 0xe59c48,
    std2D: 0x5882b0,
    macro2D: 0x325782,
    stdDie0: 0x4c87cc,
    macroDie0: 0x285a94,
    stdDie1: 0xdf9847,
    macroDie1: 0xb56d22,
    stdFloat: 0x7fb4c4,
    viaCore: 0x34d399,
    viaCrit: 0x10b981,
    path2DCrit: 0xf87171,
    path3DCrit: 0x2dd4bf,
    netGeneral: 0x94a3b8,
    dimColor: 0x293548,
  },
};

interface PulseTrack {
  points: THREE.Vector3[];
  cumLen: number[];
  totalLen: number;
}

function disposeGroup(group: THREE.Group): void {
  const disposedMats = new Set<THREE.Material>();
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      const renderObj = obj as THREE.Mesh;
      if (renderObj.geometry) {
        renderObj.geometry.dispose();
      }
      const mat = renderObj.material;
      if (Array.isArray(mat)) {
        for (const m of mat) {
          if (!disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      } else if (mat && !disposedMats.has(mat)) {
        disposedMats.add(mat);
        mat.dispose();
      }
    });
  }
}

function setGenerousBounds(mesh: THREE.InstancedMesh): void {
  mesh.frustumCulled = false;
  mesh.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 80), 1200);
}

function sampleHeatColor(val: number, mode: FieldMode, out: THREE.Color): void {
  const v = Math.max(0, Math.min(1, val));
  if (mode === 'viaDensity') {
    out.setRGB(0.08 + (1 - v) * 0.25, 0.52 + v * 0.38, 0.42 + (1 - v) * 0.18);
  } else if (mode === 'areaDensity') {
    if (v < 0.5) {
      const k = v * 2;
      out.setRGB(0.18 + k * 0.65, 0.42 + k * 0.32, 0.78 - k * 0.45);
    } else {
      const k = (v - 0.5) * 2;
      out.setRGB(0.83 + k * 0.12, 0.74 - k * 0.48, 0.33 - k * 0.22);
    }
  } else {
    if (v < 0.45) {
      const k = v / 0.45;
      out.setRGB(0.22 + k * 0.72, 0.62 + k * 0.22, 0.68 - k * 0.48);
    } else {
      const k = (v - 0.45) / 0.55;
      out.setRGB(0.94 - k * 0.06, 0.84 - k * 0.68, 0.2 - k * 0.08);
    }
  }
}

export class DualLayoutScenes {
  readonly scene2D = new THREE.Scene();
  readonly scene3D = new THREE.Scene();

  private static2D = new THREE.Group();
  private static3D = new THREE.Group();
  private topTierFrameGroup = new THREE.Group();
  private interfaceGroup = new THREE.Group();
  private pillarsGroup = new THREE.Group();

  private field2DGroup = new THREE.Group();
  private field3DGroup = new THREE.Group();
  private routes2DGroup = new THREE.Group();
  private routes3DGroup = new THREE.Group();
  private macroOutline2DGroup = new THREE.Group();
  private macroOutline3DGroup = new THREE.Group();

  mesh2D: THREE.InstancedMesh | null = null;
  mesh3DDie0: THREE.InstancedMesh | null = null;
  mesh3DDie1: THREE.InstancedMesh | null = null;
  mesh3DFloat: THREE.InstancedMesh | null = null;
  viaMesh3D: THREE.InstancedMesh | null = null;

  private pulsePoints2D: THREE.Points | null = null;
  private pulsePoints3D: THREE.Points | null = null;
  private pulseTracks2D: PulseTrack[] = [];
  private pulseTracks3D: PulseTrack[] = [];
  private pulseClock = 0;

  private die1PlateMat: THREE.MeshStandardMaterial | null = null;
  private mat3DDie1: THREE.MeshStandardMaterial | null = null;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor() {
    this.setupLighting(this.scene2D);
    this.setupLighting(this.scene3D);

    this.scene2D.add(this.static2D, this.macroOutline2DGroup, this.field2DGroup, this.routes2DGroup);
    this.scene3D.add(
      this.static3D,
      this.pillarsGroup,
      this.interfaceGroup,
      this.topTierFrameGroup,
      this.macroOutline3DGroup,
      this.field3DGroup,
      this.routes3DGroup
    );
  }

  private setupLighting(scene: THREE.Scene): void {
    const hemi = new THREE.HemisphereLight(0xffffff, 0x94a3b8, 0.72);
    hemi.position.set(0, 0, 500);
    const key = new THREE.DirectionalLight(0xffffff, 0.85);
    key.position.set(220, -280, 420);
    const fill = new THREE.DirectionalLight(0xdbeafe, 0.35);
    fill.position.set(-240, 220, 200);
    scene.add(hemi, key, fill);
  }

  rebuildForDataset(dataset: DesignDataset, theme: ThemeMode, tierSeparation: number, topTierOpacity: number): void {
    const pal = PALETTES[theme];
    this.scene2D.background = new THREE.Color(pal.bg);
    this.scene3D.background = new THREE.Color(pal.bg);

    const disposeMesh = (m: THREE.InstancedMesh | null, scene: THREE.Scene) => {
      if (!m) return;
      scene.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    };
    disposeMesh(this.mesh2D, this.scene2D);
    disposeMesh(this.mesh3DDie0, this.scene3D);
    disposeMesh(this.mesh3DDie1, this.scene3D);
    disposeMesh(this.mesh3DFloat, this.scene3D);
    disposeMesh(this.viaMesh3D, this.scene3D);

    const n = dataset.instances.length;
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);

    const mat2D = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0.08 });
    this.mesh2D = new THREE.InstancedMesh(boxGeo.clone(), mat2D, n);
    setGenerousBounds(this.mesh2D);
    this.scene2D.add(this.mesh2D);

    const matD0 = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.58, metalness: 0.1 });
    this.mesh3DDie0 = new THREE.InstancedMesh(boxGeo.clone(), matD0, n);
    setGenerousBounds(this.mesh3DDie0);
    this.scene3D.add(this.mesh3DDie0);

    this.mat3DDie1 = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.52,
      metalness: 0.12,
      transparent: topTierOpacity < 0.99,
      opacity: topTierOpacity,
    });
    this.mesh3DDie1 = new THREE.InstancedMesh(boxGeo.clone(), this.mat3DDie1, n);
    setGenerousBounds(this.mesh3DDie1);
    this.scene3D.add(this.mesh3DDie1);

    const matFloat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.45,
      metalness: 0.12,
      transparent: true,
      opacity: 0.88,
    });
    this.mesh3DFloat = new THREE.InstancedMesh(boxGeo.clone(), matFloat, n);
    setGenerousBounds(this.mesh3DFloat);
    this.scene3D.add(this.mesh3DFloat);
    boxGeo.dispose();

    const maxVias = Math.max(1, dataset.nets.length);
    const cylGeo = new THREE.CylinderGeometry(1.15, 1.15, 1, 8);
    cylGeo.rotateX(Math.PI / 2);
    const viaMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.3,
      metalness: 0.25,
      transparent: true,
      opacity: 0.85,
    });
    this.viaMesh3D = new THREE.InstancedMesh(cylGeo, viaMat, maxVias);
    setGenerousBounds(this.viaMesh3D);
    this.viaMesh3D.count = 0;
    this.scene3D.add(this.viaMesh3D);

    this.buildStaticArchitecture(dataset, theme, tierSeparation);
  }

  buildStaticArchitecture(dataset: DesignDataset, theme: ThemeMode, tierSeparation: number): void {
    const pal = PALETTES[theme];
    this.scene2D.background = new THREE.Color(pal.bg);
    this.scene3D.background = new THREE.Color(pal.bg);

    disposeGroup(this.static2D);
    disposeGroup(this.static3D);
    disposeGroup(this.topTierFrameGroup);
    disposeGroup(this.interfaceGroup);
    disposeGroup(this.pillarsGroup);

    this.addSiliconTier(this.static2D, dataset.dieSize2D, -2.0, pal.die0Plate, pal.die0Border, 0.94, false, pal);
    this.addSiliconTier(this.static3D, dataset.dieSize3D, -2.0, pal.die0Plate, pal.die0Border, 0.94, false, pal);

    this.die1PlateMat = this.addSiliconTier(
      this.topTierFrameGroup,
      dataset.dieSize3D,
      0,
      pal.die1Plate,
      pal.die1Border,
      0.16,
      true,
      pal
    );
    this.topTierFrameGroup.position.z = tierSeparation + 2.0;

    const half3 = dataset.dieSize3D * 0.5;
    const ifaceRect = [
      new THREE.Vector3(-half3, -half3, 0),
      new THREE.Vector3(half3, -half3, 0),
      new THREE.Vector3(half3, half3, 0),
      new THREE.Vector3(-half3, half3, 0),
      new THREE.Vector3(-half3, -half3, 0),
    ];
    const ifaceLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(ifaceRect),
      new THREE.LineDashedMaterial({
        color: pal.viaCore,
        dashSize: 8,
        gapSize: 5,
        transparent: true,
        opacity: 0.72,
      })
    );
    ifaceLine.computeLineDistances();
    this.interfaceGroup.add(ifaceLine);

    const ifacePlane = new THREE.Mesh(
      new THREE.PlaneGeometry(dataset.dieSize3D, dataset.dieSize3D),
      new THREE.MeshBasicMaterial({
        color: pal.viaCore,
        transparent: true,
        opacity: theme === 'dark' ? 0.045 : 0.035,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.interfaceGroup.add(ifacePlane);
    this.interfaceGroup.position.z = tierSeparation * 0.5;

    this.rebuildPillars(dataset.dieSize3D, tierSeparation, pal.gridMajor);
  }

  private addSiliconTier(
    parent: THREE.Group,
    dieSize: number,
    zOffset: number,
    plateColor: number,
    borderColor: number,
    plateOpacity: number,
    isTranslucent: boolean,
    pal: Palette
  ): THREE.MeshStandardMaterial {
    const outer = dieSize * 1.07;
    const plateGeo = new THREE.BoxGeometry(outer, outer, 2.2);
    const plateMat = new THREE.MeshStandardMaterial({
      color: plateColor,
      roughness: 0.85,
      metalness: 0.05,
      transparent: isTranslucent,
      opacity: plateOpacity,
      depthWrite: !isTranslucent,
    });
    const plate = new THREE.Mesh(plateGeo, plateMat);
    plate.position.z = zOffset;
    parent.add(plate);

    const borderLine = new THREE.LineSegments(
      new THREE.EdgesGeometry(plateGeo),
      new THREE.LineBasicMaterial({ color: borderColor, transparent: true, opacity: isTranslucent ? 0.82 : 0.72 })
    );
    borderLine.position.z = zOffset;
    parent.add(borderLine);

    const halfCore = dieSize * 0.465;
    const corePts = [
      new THREE.Vector3(-halfCore, -halfCore, zOffset + 1.3),
      new THREE.Vector3(halfCore, -halfCore, zOffset + 1.3),
      new THREE.Vector3(halfCore, halfCore, zOffset + 1.3),
      new THREE.Vector3(-halfCore, halfCore, zOffset + 1.3),
      new THREE.Vector3(-halfCore, -halfCore, zOffset + 1.3),
    ];
    const coreLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(corePts),
      new THREE.LineDashedMaterial({ color: borderColor, dashSize: 5, gapSize: 4, transparent: true, opacity: 0.5 })
    );
    coreLine.computeLineDistances();
    parent.add(coreLine);

    const padCountPerSide = 14;
    const padGeo = new THREE.BoxGeometry(4.5, 2.2, 1.0);
    const padMat = new THREE.MeshStandardMaterial({
      color: borderColor,
      roughness: 0.4,
      metalness: 0.3,
      transparent: isTranslucent,
      opacity: isTranslucent ? 0.45 : 0.6,
    });
    const pads = new THREE.InstancedMesh(padGeo, padMat, padCountPerSide * 4);
    const d = new THREE.Object3D();
    const rim = dieSize * 0.502;
    let idx = 0;
    for (let s = 0; s < padCountPerSide; s++) {
      const u = ((s + 0.5) / padCountPerSide - 0.5) * dieSize * 0.88;
      d.rotation.set(0, 0, 0);
      d.position.set(u, -rim, zOffset + 1.4);
      d.updateMatrix();
      pads.setMatrixAt(idx++, d.matrix);

      d.position.set(u, rim, zOffset + 1.4);
      d.updateMatrix();
      pads.setMatrixAt(idx++, d.matrix);

      d.rotation.set(0, 0, Math.PI / 2);
      d.position.set(-rim, u, zOffset + 1.4);
      d.updateMatrix();
      pads.setMatrixAt(idx++, d.matrix);

      d.position.set(rim, u, zOffset + 1.4);
      d.updateMatrix();
      pads.setMatrixAt(idx++, d.matrix);
    }
    pads.instanceMatrix.needsUpdate = true;
    parent.add(pads);

    if (!isTranslucent) {
      const gridPts: number[] = [];
      const steps = 16;
      const stepSize = (halfCore * 2) / steps;
      for (let i = 1; i < steps; i++) {
        const y = -halfCore + i * stepSize;
        gridPts.push(-halfCore, y, zOffset + 1.25, halfCore, y, zOffset + 1.25);
      }
      const rowGeo = new THREE.BufferGeometry();
      rowGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPts, 3));
      parent.add(
        new THREE.LineSegments(
          rowGeo,
          new THREE.LineBasicMaterial({ color: pal.gridMinor, transparent: true, opacity: 0.65 })
        )
      );
    }

    return plateMat;
  }

  private rebuildPillars(dieSize3D: number, tierSeparation: number, color: number): void {
    disposeGroup(this.pillarsGroup);
    const half = dieSize3D * 0.535;
    const corners = [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
    ];
    for (const [cx, cy] of corners) {
      const pts = [new THREE.Vector3(cx, cy, -1), new THREE.Vector3(cx, cy, tierSeparation + 1)];
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineDashedMaterial({ color, dashSize: 6, gapSize: 5, transparent: true, opacity: 0.65 })
      );
      line.computeLineDistances();
      this.pillarsGroup.add(line);
    }
  }

  updateTierSeparation(dieSize3D: number, tierSeparation: number, theme: ThemeMode): void {
    this.topTierFrameGroup.position.z = tierSeparation + 2.0;
    this.interfaceGroup.position.z = tierSeparation * 0.5;
    this.rebuildPillars(dieSize3D, tierSeparation, PALETTES[theme].gridMajor);
  }

  updateTopTierOpacity(opacity: number): void {
    if (this.mat3DDie1) {
      this.mat3DDie1.opacity = opacity;
      this.mat3DDie1.transparent = opacity < 0.99;
      this.mat3DDie1.needsUpdate = true;
    }
    if (this.die1PlateMat) {
      this.die1PlateMat.opacity = Math.max(0.08, opacity * 0.2);
      this.die1PlateMat.needsUpdate = true;
    }
  }

  syncVisuals(
    dataset: DesignDataset,
    frame: LayoutFrame,
    metrics: FrameMetrics,
    opts: {
      tierSeparation: number;
      topTierOpacity: number;
      layers: LayerVisibility;
      fieldMode: FieldMode;
      theme: ThemeMode;
      selectedInstanceId: number | null;
      selectedCriticalRank: number | null;
      boxCutIds: Set<number> | null;
    }
  ): void {
    if (!this.mesh2D || !this.mesh3DDie0 || !this.mesh3DDie1 || !this.mesh3DFloat || !this.viaMesh3D) return;

    const pal = PALETTES[opts.theme];
    const n = dataset.instances.length;
    const { x2d, y2d, x3d, y3d, z3d } = frame;
    const sep = opts.tierSeparation;

    const focusedIds = new Set<number>();
    let hasFocus = false;
    let activeCritNetId: number | null = null;

    if (opts.selectedCriticalRank !== null) {
      const stat = metrics.criticalPathStats.find((s) => s.rank === opts.selectedCriticalRank);
      if (stat) {
        activeCritNetId = stat.netId;
        hasFocus = true;
        for (const p of dataset.nets[stat.netId].pins) focusedIds.add(p);
      }
    } else if (opts.selectedInstanceId !== null) {
      hasFocus = true;
      focusedIds.add(opts.selectedInstanceId);
      for (const netId of dataset.instanceToNets[opts.selectedInstanceId]) {
        for (const p of dataset.nets[netId].pins) focusedIds.add(p);
      }
    } else if (opts.boxCutIds && opts.boxCutIds.size > 0) {
      hasFocus = true;
      for (const id of opts.boxCutIds) focusedIds.add(id);
    }

    const mat2D = this.mesh2D.material as THREE.MeshStandardMaterial;
    const matD0 = this.mesh3DDie0.material as THREE.MeshStandardMaterial;
    const matFloat = this.mesh3DFloat.material as THREE.MeshStandardMaterial;
    mat2D.transparent = hasFocus;
    mat2D.opacity = hasFocus ? 0.32 : 1.0;
    matD0.transparent = hasFocus;
    matD0.opacity = hasFocus ? 0.32 : 1.0;
    matFloat.opacity = hasFocus ? 0.3 : 0.88;
    if (this.mat3DDie1) {
      this.mat3DDie1.opacity = hasFocus ? Math.min(opts.topTierOpacity, 0.3) : opts.topTierOpacity;
      this.mat3DDie1.transparent = this.mat3DDie1.opacity < 0.99;
    }

    const macroEdges2D: number[] = [];
    const macroEdges3D: number[] = [];

    for (let i = 0; i < n; i++) {
      const inst = dataset.instances[i];
      const isFocused = !hasFocus || focusedIds.has(i);
      const isDirect = i === opts.selectedInstanceId;

      this.dummy.position.set(x2d[i], y2d[i], inst.depth * 0.5);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(inst.width, inst.height, inst.depth);
      this.dummy.updateMatrix();
      this.mesh2D.setMatrixAt(i, this.dummy.matrix);

      if (isDirect) this.tmpColor.setHex(0xf59e0b);
      else if (hasFocus && !isFocused) this.tmpColor.setHex(pal.dimColor);
      else this.tmpColor.setHex(inst.isMacro ? pal.macro2D : pal.std2D);
      this.mesh2D.setColorAt(i, this.tmpColor);

      const zNorm = z3d[i];
      const zWorld = zNorm * sep + inst.depth * 0.5;
      const isDie0 = zNorm <= 0.12;
      const isDie1 = zNorm >= 0.88;

      this.dummy.position.set(x3d[i], y3d[i], zWorld);
      this.dummy.scale.set(inst.width, inst.height, inst.depth);
      this.dummy.updateMatrix();

      if (isDie0) {
        this.mesh3DDie0.setMatrixAt(i, opts.layers.die0 ? this.dummy.matrix : this.zeroMatrix);
        this.mesh3DDie1.setMatrixAt(i, this.zeroMatrix);
        this.mesh3DFloat.setMatrixAt(i, this.zeroMatrix);
        if (isDirect) this.tmpColor.setHex(0xf59e0b);
        else if (hasFocus && !isFocused) this.tmpColor.setHex(pal.dimColor);
        else this.tmpColor.setHex(inst.isMacro ? pal.macroDie0 : pal.stdDie0);
        this.mesh3DDie0.setColorAt(i, this.tmpColor);
      } else if (isDie1) {
        this.mesh3DDie0.setMatrixAt(i, this.zeroMatrix);
        this.mesh3DDie1.setMatrixAt(i, opts.layers.die1 ? this.dummy.matrix : this.zeroMatrix);
        this.mesh3DFloat.setMatrixAt(i, this.zeroMatrix);
        if (isDirect) this.tmpColor.setHex(0xf59e0b);
        else if (hasFocus && !isFocused) this.tmpColor.setHex(pal.dimColor);
        else this.tmpColor.setHex(inst.isMacro ? pal.macroDie1 : pal.stdDie1);
        this.mesh3DDie1.setColorAt(i, this.tmpColor);
      } else {
        this.mesh3DDie0.setMatrixAt(i, this.zeroMatrix);
        this.mesh3DDie1.setMatrixAt(i, this.zeroMatrix);
        this.mesh3DFloat.setMatrixAt(i, this.dummy.matrix);
        if (isDirect) this.tmpColor.setHex(0xf59e0b);
        else if (hasFocus && !isFocused) this.tmpColor.setHex(pal.dimColor);
        else this.tmpColor.setHex(pal.stdFloat);
        this.mesh3DFloat.setColorAt(i, this.tmpColor);
      }

      if (inst.isMacro) {
        this.appendBoxTopEdges(macroEdges2D, x2d[i], y2d[i], inst.depth + 0.15, inst.width, inst.height);
        if ((isDie0 && opts.layers.die0) || (isDie1 && opts.layers.die1) || (!isDie0 && !isDie1)) {
          this.appendBoxTopEdges(macroEdges3D, x3d[i], y3d[i], zWorld + inst.depth * 0.5 + 0.15, inst.width, inst.height);
        }
      }
    }

    this.mesh2D.instanceMatrix.needsUpdate = true;
    if (this.mesh2D.instanceColor) this.mesh2D.instanceColor.needsUpdate = true;
    this.mesh3DDie0.instanceMatrix.needsUpdate = true;
    if (this.mesh3DDie0.instanceColor) this.mesh3DDie0.instanceColor.needsUpdate = true;
    this.mesh3DDie1.instanceMatrix.needsUpdate = true;
    if (this.mesh3DDie1.instanceColor) this.mesh3DDie1.instanceColor.needsUpdate = true;
    this.mesh3DFloat.instanceMatrix.needsUpdate = true;
    if (this.mesh3DFloat.instanceColor) this.mesh3DFloat.instanceColor.needsUpdate = true;

    this.topTierFrameGroup.visible = opts.layers.die1;
    this.interfaceGroup.visible = opts.layers.interDieVias;

    disposeGroup(this.macroOutline2DGroup);
    disposeGroup(this.macroOutline3DGroup);
    if (macroEdges2D.length > 0) {
      const g2 = new THREE.BufferGeometry();
      g2.setAttribute('position', new THREE.Float32BufferAttribute(macroEdges2D, 3));
      this.macroOutline2DGroup.add(
        new THREE.LineSegments(g2, new THREE.LineBasicMaterial({ color: pal.die0Border, transparent: true, opacity: hasFocus ? 0.25 : 0.85 }))
      );
    }
    if (macroEdges3D.length > 0) {
      const g3 = new THREE.BufferGeometry();
      g3.setAttribute('position', new THREE.Float32BufferAttribute(macroEdges3D, 3));
      this.macroOutline3DGroup.add(
        new THREE.LineSegments(g3, new THREE.LineBasicMaterial({ color: opts.theme === 'dark' ? 0xf8fafc : 0x1e293b, transparent: true, opacity: hasFocus ? 0.25 : 0.65 }))
      );
    }

    // 3D Inter-Die Via pillars aligned 1:1 with metrics.vias
    this.viaMesh3D.visible = opts.layers.interDieVias;
    if (opts.layers.interDieVias) {
      let viaCount = 0;
      const cap = Math.min(metrics.vias.length, this.viaMesh3D.instanceMatrix.count);
      for (let v = 0; v < cap; v++) {
        const via = metrics.vias[v];
        if (activeCritNetId !== null && via.netId !== activeCritNetId) continue;
        const z0 = via.zStart * sep + 1.5;
        const z1 = via.zEnd * sep + 1.5;
        const len = Math.max(2, z1 - z0);
        const radiusScale = via.isCritical || activeCritNetId === via.netId ? 1.9 : 0.85;
        this.dummy.position.set(via.x, via.y, 0.5 * (z0 + z1));
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(radiusScale, radiusScale, len);
        this.dummy.updateMatrix();
        this.viaMesh3D.setMatrixAt(viaCount, this.dummy.matrix);
        this.tmpColor.setHex(via.isCritical ? pal.viaCrit : pal.viaCore);
        this.viaMesh3D.setColorAt(viaCount, this.tmpColor);
        viaCount++;
      }
      this.viaMesh3D.count = viaCount;
      this.viaMesh3D.instanceMatrix.needsUpdate = true;
      if (this.viaMesh3D.instanceColor) this.viaMesh3D.instanceColor.needsUpdate = true;
    }

    this.rebuildFields(dataset, metrics, opts.fieldMode, sep);
    this.rebuildRoutesAndPulses(dataset, frame, metrics, opts, activeCritNetId, pal);
  }

  private appendBoxTopEdges(out: number[], x: number, y: number, z: number, w: number, h: number): void {
    const hw = w * 0.5;
    const hh = h * 0.5;
    out.push(
      x - hw, y - hh, z, x + hw, y - hh, z,
      x + hw, y - hh, z, x + hw, y + hh, z,
      x + hw, y + hh, z, x - hw, y + hh, z,
      x - hw, y + hh, z, x - hw, y - hh, z
    );
  }

  private rebuildFields(
    dataset: DesignDataset,
    metrics: FrameMetrics,
    mode: FieldMode,
    sep: number
  ): void {
    disposeGroup(this.field2DGroup);
    disposeGroup(this.field3DGroup);
    if (mode === 'layout') return;

    const buildHeatPlane = (
      grid: Float32Array,
      res: number,
      size: number,
      zPos: number,
      opacity: number
    ): THREE.Mesh => {
      const geo = new THREE.PlaneGeometry(size, size, res, res);
      const pos = geo.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      const half = size * 0.5;
      const c = new THREE.Color();

      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i);
        const py = pos.getY(i);
        const gx = Math.max(0, Math.min(res - 1, Math.floor(((px + half) / size) * res)));
        const gy = Math.max(0, Math.min(res - 1, Math.floor(((py + half) / size) * res)));
        sampleHeatColor(grid[gy * res + gx], mode, c);
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const mat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.z = zPos;
      return mesh;
    };

    if (mode === 'congestion') {
      this.field2DGroup.add(buildHeatPlane(metrics.congestionGrid2D, metrics.gridRes, dataset.dieSize2D, 0.4, 0.48));
      this.field3DGroup.add(buildHeatPlane(metrics.congestionGrid3D, metrics.gridRes, dataset.dieSize3D, 0.4, 0.42));
      this.field3DGroup.add(buildHeatPlane(metrics.congestionGrid3D, metrics.gridRes, dataset.dieSize3D, sep + 0.4, 0.25));
    } else if (mode === 'areaDensity') {
      this.field2DGroup.add(buildHeatPlane(metrics.areaGrid2D, metrics.gridRes, dataset.dieSize2D, 0.4, 0.46));
      this.field3DGroup.add(buildHeatPlane(metrics.areaGrid3D, metrics.gridRes, dataset.dieSize3D, 0.4, 0.42));
    } else if (mode === 'viaDensity') {
      this.field2DGroup.add(buildHeatPlane(metrics.congestionGrid2D, metrics.gridRes, dataset.dieSize2D, 0.4, 0.22));
      this.field3DGroup.add(buildHeatPlane(metrics.viaGrid3D, metrics.gridRes, dataset.dieSize3D, sep * 0.5 + 0.4, 0.52));
    }
  }

  private rebuildRoutesAndPulses(
    dataset: DesignDataset,
    frame: LayoutFrame,
    metrics: FrameMetrics,
    opts: {
      tierSeparation: number;
      layers: LayerVisibility;
      selectedInstanceId: number | null;
      selectedCriticalRank: number | null;
      boxCutIds: Set<number> | null;
    },
    activeCritNetId: number | null,
    pal: Palette
  ): void {
    disposeGroup(this.routes2DGroup);
    disposeGroup(this.routes3DGroup);
    this.pulsePoints2D = null;
    this.pulsePoints3D = null;
    this.pulseTracks2D = [];
    this.pulseTracks3D = [];

    const { x2d, y2d, x3d, y3d, z3d } = frame;
    const sep = opts.tierSeparation;

    // 1) Optional sampled non-critical nets
    if (opts.layers.nonCriticalNets && activeCritNetId === null && opts.selectedInstanceId === null) {
      const seg2D: number[] = [];
      const seg3D: number[] = [];
      const step = Math.max(1, Math.floor(dataset.nets.length / 260));
      for (let i = 5; i < dataset.nets.length; i += step) {
        const pins = dataset.nets[i].pins;
        const p0 = pins[0];
        for (let k = 1; k < pins.length; k++) {
          const p1 = pins[k];
          seg2D.push(x2d[p0], y2d[p0], 3.5, x2d[p1], y2d[p1], 3.5);
          seg3D.push(x3d[p0], y3d[p0], z3d[p0] * sep + 3, x3d[p1], y3d[p1], z3d[p1] * sep + 3);
        }
      }
      if (seg2D.length > 0) {
        const g2 = new THREE.BufferGeometry();
        g2.setAttribute('position', new THREE.Float32BufferAttribute(seg2D, 3));
        this.routes2DGroup.add(new THREE.LineSegments(g2, new THREE.LineBasicMaterial({ color: pal.netGeneral, transparent: true, opacity: 0.2 })));
        const g3 = new THREE.BufferGeometry();
        g3.setAttribute('position', new THREE.Float32BufferAttribute(seg3D, 3));
        this.routes3DGroup.add(new THREE.LineSegments(g3, new THREE.LineBasicMaterial({ color: pal.netGeneral, transparent: true, opacity: 0.22 })));
      }
    }

    // Batched route buffers for minimal WebGL draw calls
    const segs2D: number[] = [];
    const segs3DPlanar: number[] = [];
    const segs3DVia: number[] = [];
    let routeOpacity = 0.82;

    if (opts.selectedInstanceId !== null) {
      routeOpacity = 0.96;
      const src = opts.selectedInstanceId;
      for (const netId of dataset.instanceToNets[src]) {
        this.appendViaAlignedNetRoute(
          dataset.nets[netId].pins,
          metrics.viaByNetId.get(netId),
          frame,
          sep,
          segs2D,
          segs3DPlanar,
          segs3DVia,
          false
        );
      }
      this.addSelectionRing(src, frame, dataset.instances[src], sep);
    } else if (opts.boxCutIds && opts.boxCutIds.size > 0) {
      routeOpacity = 0.68;
      const drawn = new Set<number>();
      for (const id of opts.boxCutIds) {
        for (const netId of dataset.instanceToNets[id]) {
          if (drawn.has(netId) || drawn.size > 160) continue;
          drawn.add(netId);
          this.appendViaAlignedNetRoute(
            dataset.nets[netId].pins,
            metrics.viaByNetId.get(netId),
            frame,
            sep,
            segs2D,
            segs3DPlanar,
            segs3DVia,
            false
          );
        }
      }
    }

    if (opts.layers.criticalPaths || activeCritNetId !== null) {
      const targetNetIds =
        activeCritNetId !== null ? [activeCritNetId] : dataset.criticalPathNetIds;
      if (activeCritNetId !== null) routeOpacity = 1.0;
      const animatePulses = activeCritNetId !== null;
      for (const netId of targetNetIds) {
        this.appendViaAlignedNetRoute(
          dataset.nets[netId].pins,
          metrics.viaByNetId.get(netId),
          frame,
          sep,
          segs2D,
          segs3DPlanar,
          segs3DVia,
          animatePulses
        );
      }
    }

    if (segs2D.length > 0) {
      const g2 = new THREE.BufferGeometry();
      g2.setAttribute('position', new THREE.Float32BufferAttribute(segs2D, 3));
      this.routes2DGroup.add(
        new THREE.LineSegments(g2, new THREE.LineBasicMaterial({ color: pal.path2DCrit, transparent: true, opacity: routeOpacity }))
      );
    }
    if (segs3DPlanar.length > 0) {
      const g3 = new THREE.BufferGeometry();
      g3.setAttribute('position', new THREE.Float32BufferAttribute(segs3DPlanar, 3));
      this.routes3DGroup.add(
        new THREE.LineSegments(g3, new THREE.LineBasicMaterial({ color: pal.path3DCrit, transparent: true, opacity: routeOpacity }))
      );
    }
    if (segs3DVia.length > 0) {
      const gv = new THREE.BufferGeometry();
      gv.setAttribute('position', new THREE.Float32BufferAttribute(segs3DVia, 3));
      this.routes3DGroup.add(
        new THREE.LineSegments(gv, new THREE.LineBasicMaterial({ color: pal.viaCore, transparent: true, opacity: Math.min(1, routeOpacity + 0.1) }))
      );
    }

    if (this.pulseTracks2D.length > 0 && this.pulseTracks3D.length > 0) {
      this.pulsePoints2D = this.createPulsePoints(this.pulseTracks2D.length, 0xffedd5);
      this.pulsePoints3D = this.createPulsePoints(this.pulseTracks3D.length, 0xecfeff);
      this.routes2DGroup.add(this.pulsePoints2D);
      this.routes3DGroup.add(this.pulsePoints3D);
      this.updatePulseAnimation(0);
    }
  }

  /**
   * Routes 2D pins as arched planar detours and 3D pins orthogonally through the EXACT
   * shared inter-die via coordinate (`viaPoint`), guaranteeing 1:1 alignment with the emerald
   * via pillar and the reported via count.
   */
  private appendViaAlignedNetRoute(
    pins: number[],
    viaPoint: ViaPoint | undefined,
    frame: LayoutFrame,
    sep: number,
    segs2D: number[],
    segs3DPlanar: number[],
    segs3DVia: number[],
    recordPulse: boolean
  ): void {
    const { x2d, y2d, x3d, y3d, z3d } = frame;

    // 2D arched chain across pins
    const chain2D: THREE.Vector3[] = [];
    for (let k = 0; k < pins.length - 1; k++) {
      const a = pins[k];
      const b = pins[k + 1];
      const p2A = new THREE.Vector3(x2d[a], y2d[a], 6.5);
      const p2B = new THREE.Vector3(x2d[b], y2d[b], 6.5);
      const dist2 = p2A.distanceTo(p2B);
      const mid2 = new THREE.Vector3().addVectors(p2A, p2B).multiplyScalar(0.5);
      mid2.z += Math.min(44, dist2 * 0.16 + 8);
      const pts2 = new THREE.QuadraticBezierCurve3(p2A, mid2, p2B).getPoints(14);
      for (let m = 0; m < pts2.length - 1; m++) {
        segs2D.push(pts2[m].x, pts2[m].y, pts2[m].z, pts2[m + 1].x, pts2[m + 1].y, pts2[m + 1].z);
      }
      if (recordPulse) {
        for (let m = k === 0 ? 0 : 1; m < pts2.length; m++) chain2D.push(pts2[m]);
      }
    }

    // 3D orthogonal Manhattan routing aligned dead-center with shared 3D via
    const chain3D: THREE.Vector3[] = [];
    const pushOrtho = (a: THREE.Vector3, b: THREE.Vector3, record: boolean) => {
      const elbow = new THREE.Vector3(b.x, a.y, a.z);
      segs3DPlanar.push(a.x, a.y, a.z, elbow.x, elbow.y, elbow.z);
      segs3DPlanar.push(elbow.x, elbow.y, elbow.z, b.x, b.y, b.z);
      if (record) {
        if (chain3D.length === 0) chain3D.push(a.clone());
        chain3D.push(elbow, b.clone());
      }
    };

    if (viaPoint) {
      const die0Pins = pins.filter((p) => z3d[p] < 0.5);
      const die1Pins = pins.filter((p) => z3d[p] >= 0.5);
      const z0 = viaPoint.zStart * sep + 6.5;
      const z1 = viaPoint.zEnd * sep + 6.5;
      const viaBot = new THREE.Vector3(viaPoint.x, viaPoint.y, z0);
      const viaTop = new THREE.Vector3(viaPoint.x, viaPoint.y, z1);

      // Connect Die 0 pins in sequence ending at viaBot
      for (let i = 0; i < die0Pins.length; i++) {
        const p = die0Pins[i];
        const cur = new THREE.Vector3(x3d[p], y3d[p], z3d[p] * sep + 6.5);
        const nxt =
          i + 1 < die0Pins.length
            ? new THREE.Vector3(x3d[die0Pins[i + 1]], y3d[die0Pins[i + 1]], z3d[die0Pins[i + 1]] * sep + 6.5)
            : viaBot;
        pushOrtho(cur, nxt, recordPulse);
      }

      // Single crisp vertical trunk right through the emerald via pillar
      segs3DVia.push(viaBot.x, viaBot.y, viaBot.z, viaTop.x, viaTop.y, viaTop.z);
      if (recordPulse) chain3D.push(viaTop.clone());

      // Connect viaTop out through Die 1 pins
      let prev = viaTop;
      for (let i = 0; i < die1Pins.length; i++) {
        const p = die1Pins[i];
        const cur = new THREE.Vector3(x3d[p], y3d[p], z3d[p] * sep + 6.5);
        pushOrtho(prev, cur, recordPulse);
        prev = cur;
      }
    } else {
      for (let k = 0; k < pins.length - 1; k++) {
        const a = pins[k];
        const b = pins[k + 1];
        const pA = new THREE.Vector3(x3d[a], y3d[a], z3d[a] * sep + 6.5);
        const pB = new THREE.Vector3(x3d[b], y3d[b], z3d[b] * sep + 6.5);
        pushOrtho(pA, pB, recordPulse);
      }
    }

    if (recordPulse && chain2D.length >= 2 && chain3D.length >= 2) {
      this.pulseTracks2D.push(this.buildPulseTrack(chain2D));
      this.pulseTracks3D.push(this.buildPulseTrack(chain3D));
    }
  }

  private buildPulseTrack(points: THREE.Vector3[]): PulseTrack {
    const cumLen = [0];
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      total += points[i - 1].distanceTo(points[i]);
      cumLen.push(total);
    }
    return { points, cumLen, totalLen: Math.max(1e-3, total) };
  }

  private createPulsePoints(trackCount: number, colorHex: number): THREE.Points {
    const beadsPerTrack = 3;
    const pos = new Float32Array(trackCount * beadsPerTrack * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: colorHex,
      size: 11,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.95,
    });
    return new THREE.Points(geo, mat);
  }

  updatePulseAnimation(dt: number): void {
    if (!this.pulsePoints2D || !this.pulsePoints3D) return;
    this.pulseClock += dt;
    const speedUmPerSec = 175;
    this.samplePulsesInto(this.pulseTracks2D, this.pulsePoints2D, speedUmPerSec);
    this.samplePulsesInto(this.pulseTracks3D, this.pulsePoints3D, speedUmPerSec);
  }

  private samplePulsesInto(tracks: PulseTrack[], pts: THREE.Points, speed: number): void {
    const attr = pts.geometry.attributes.position as THREE.BufferAttribute;
    const beadsPerTrack = 3;
    let outIdx = 0;

    for (const tr of tracks) {
      for (let b = 0; b < beadsPerTrack; b++) {
        const dist = (this.pulseClock * speed + (b / beadsPerTrack) * tr.totalLen) % tr.totalLen;
        let seg = 0;
        while (seg < tr.cumLen.length - 2 && tr.cumLen[seg + 1] < dist) seg++;
        const segLen = Math.max(1e-4, tr.cumLen[seg + 1] - tr.cumLen[seg]);
        const t = (dist - tr.cumLen[seg]) / segLen;
        const p0 = tr.points[seg];
        const p1 = tr.points[seg + 1];
        attr.setXYZ(
          outIdx++,
          p0.x + (p1.x - p0.x) * t,
          p0.y + (p1.y - p0.y) * t,
          p0.z + (p1.z - p0.z) * t + 1.2
        );
      }
    }
    attr.needsUpdate = true;
  }

  private addSelectionRing(id: number, frame: LayoutFrame, inst: { width: number; height: number; depth: number }, sep: number): void {
    const buildBox = (x: number, y: number, z: number) => {
      const tmpBox = new THREE.BoxGeometry(inst.width + 4, inst.height + 4, inst.depth + 4);
      const geo = new THREE.EdgesGeometry(tmpBox);
      tmpBox.dispose();
      const line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xf59e0b }));
      line.position.set(x, y, z);
      return line;
    };
    this.routes2DGroup.add(buildBox(frame.x2d[id], frame.y2d[id], inst.depth * 0.5));
    this.routes3DGroup.add(buildBox(frame.x3d[id], frame.y3d[id], frame.z3d[id] * sep + inst.depth * 0.5));
  }
}
