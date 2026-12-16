import * as THREE from 'three';
import { computeBoxCutMetrics } from '../core/metrics';
import type { CameraPreset } from '../core/types';
import type { WorkbenchStore } from '../store/workbenchStore';
import { DualLayoutScenes } from './LayoutScene';
import { OrbitCameraController } from './OrbitCamera';

export interface ProjectedBadge {
  text: string;
  x: number;
  y: number;
  kind: 'tier-top' | 'tier-mid' | 'tier-bot' | 'macro';
}

export interface OverlayProjection {
  tierBadges: ProjectedBadge[];
  macroLabels2D: ProjectedBadge[];
  macroLabels3D: ProjectedBadge[];
}

export class ViewportEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly pane2D: HTMLElement;
  private readonly pane3D: HTMLElement;
  private readonly store: WorkbenchStore;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scenes = new DualLayoutScenes();
  private readonly cam2D = new OrbitCameraController(38);
  private readonly cam3D = new OrbitCameraController(38);
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();

  private rafId = 0;
  private lastTime = performance.now();
  private overlaysDirty = true;
  private contextLost = false;

  private dragPane: '2d' | '3d' | null = null;
  private dragMode: 'orbit' | 'pan' | 'box' | null = null;
  private downX = 0;
  private downY = 0;
  private lastX = 0;
  private lastY = 0;
  private movedDist = 0;

  private boxEl: HTMLElement | null = null;
  private onProjectionUpdate: ((proj: OverlayProjection) => void) | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    pane2D: HTMLElement,
    pane3D: HTMLElement,
    store: WorkbenchStore,
    boxEl: HTMLElement | null,
    onWebglError?: (msg: string) => void
  ) {
    this.canvas = canvas;
    this.pane2D = pane2D;
    this.pane3D = pane3D;
    this.store = store;
    this.boxEl = boxEl;

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to initialize WebGL context.';
      onWebglError?.(msg);
      throw err;
    }

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setScissorTest(true);

    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      onWebglError?.('WebGL context lost. Waiting for GPU recovery...');
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.rebuildFromStore();
      this.overlaysDirty = true;
    });

    this.resetCamerasImmediate();
    this.rebuildFromStore();

    this.store.registerCameraPresetHandler((preset, pane = 'both') => {
      this.applyCameraPreset(preset, pane);
    });
    this.store.registerSnapshotHandler(() => {
      this.exportSnapshotPng();
    });

    this.store.subscribe((state, changed) => {
      if (changed.has('dataset')) {
        this.rebuildFromStore();
        this.resetCamerasImmediate();
        this.overlaysDirty = true;
      } else if (changed.has('theme')) {
        this.scenes.buildStaticArchitecture(state.dataset, state.theme, state.tierSeparation);
        this.syncCurrentVisuals();
      } else if (changed.has('tierSeparation')) {
        this.scenes.updateTierSeparation(state.dataset.dieSize3D, state.tierSeparation, state.theme);
        this.syncCurrentVisuals();
        this.overlaysDirty = true;
      } else if (changed.has('topTierOpacity')) {
        this.scenes.updateTopTierOpacity(state.topTierOpacity);
        this.syncCurrentVisuals();
      } else if (
        changed.has('frame') ||
        changed.has('layers') ||
        changed.has('fieldMode') ||
        changed.has('selection')
      ) {
        this.syncCurrentVisuals();
        this.overlaysDirty = true;
      }
    });

    this.bindEvents();
    this.handleResize();
    this.startLoop();
  }

  setProjectionCallback(cb: (proj: OverlayProjection) => void): void {
    this.onProjectionUpdate = cb;
    this.overlaysDirty = true;
  }

  private rebuildFromStore(): void {
    const s = this.store.getState();
    this.scenes.rebuildForDataset(s.dataset, s.theme, s.tierSeparation, s.topTierOpacity);
    this.syncCurrentVisuals();
  }

  private syncCurrentVisuals(): void {
    const s = this.store.getState();
    const boxCutIds = s.boxCut ? new Set(s.boxCut.instanceIds) : null;
    this.scenes.syncVisuals(s.dataset, s.currentFrame, s.metrics, {
      tierSeparation: s.tierSeparation,
      topTierOpacity: s.topTierOpacity,
      layers: s.layers,
      fieldMode: s.fieldMode,
      theme: s.theme,
      selectedInstanceId: s.selectedInstanceId,
      selectedCriticalRank: s.selectedCriticalRank,
      boxCutIds,
    });
  }

  private fitScale(pane: HTMLElement, factor: number): number {
    return factor * Math.max(1, pane.clientHeight / Math.max(1, pane.clientWidth));
  }

  private resetCamerasImmediate(): void {
    const s = this.store.getState();
    const r2D = s.dataset.dieSize2D * this.fitScale(this.pane2D, 1.84);
    const r3D = s.dataset.dieSize3D * this.fitScale(this.pane3D, 2.55);
    this.cam2D.setImmediate(-Math.PI * 0.5, 0.035, r2D, new THREE.Vector3(0, 0, 0));
    this.cam3D.setImmediate(-Math.PI * 0.24, 1.08, r3D, new THREE.Vector3(0, 0, s.tierSeparation * 0.5));
    this.overlaysDirty = true;
  }

  applyCameraPreset(preset: CameraPreset, pane: '2d' | '3d' | 'both' = 'both'): void {
    const s = this.store.getState();
    const r2D = s.dataset.dieSize2D * this.fitScale(this.pane2D, 1.84);
    const r3D = s.dataset.dieSize3D * this.fitScale(this.pane3D, 2.55);
    const midZ = s.tierSeparation * 0.5;

    const apply3D = pane === '3d' || pane === 'both';
    const apply2D = pane === '2d' || (pane === 'both' && s.cameraSynced);

    if (preset === 'iso') {
      if (apply3D) this.cam3D.animateTo(-Math.PI * 0.24, 1.08, r3D, new THREE.Vector3(0, 0, midZ));
      if (apply2D) this.cam2D.animateTo(-Math.PI * 0.5, 0.035, r2D, new THREE.Vector3(0, 0, 0));
    } else if (preset === 'top') {
      if (apply3D) this.cam3D.animateTo(-Math.PI * 0.5, 0.035, r3D * 1.02, new THREE.Vector3(0, 0, midZ));
      if (apply2D) this.cam2D.animateTo(-Math.PI * 0.5, 0.035, r2D, new THREE.Vector3(0, 0, 0));
    } else if (preset === 'side') {
      if (apply3D) this.cam3D.animateTo(-Math.PI * 0.5, 1.44, r3D * 0.92, new THREE.Vector3(0, 0, midZ));
      if (apply2D) this.cam2D.animateTo(-Math.PI * 0.5, 0.035, r2D, new THREE.Vector3(0, 0, 0));
    }
    this.overlaysDirty = true;
  }

  exportSnapshotPng(): void {
    if (this.contextLost) return;
    this.renderDualViewports();
    const dataUrl = this.canvas.toDataURL('image/png');
    const s = this.store.getState();
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${s.dataset.id}_silicontwin_snapshot.png`;
    a.click();
  }

  private getPaneAt(clientX: number, clientY: number): '2d' | '3d' | null {
    const r2 = this.pane2D.getBoundingClientRect();
    if (clientX >= r2.left && clientX <= r2.right && clientY >= r2.top && clientY <= r2.bottom) return '2d';
    const r3 = this.pane3D.getBoundingClientRect();
    if (clientX >= r3.left && clientX <= r3.right && clientY >= r3.top && clientY <= r3.bottom) return '3d';
    return null;
  }

  private bindEvents(): void {
    const onDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('button, input, select, .vp-controls, .floating-card, .field-legend')) return;
      const pane = this.getPaneAt(e.clientX, e.clientY);
      if (!pane) return;

      this.dragPane = pane;
      this.downX = this.lastX = e.clientX;
      this.downY = this.lastY = e.clientY;
      this.movedDist = 0;

      if (e.shiftKey && e.button === 0) {
        this.dragMode = 'box';
        this.updateBoxOverlay(e.clientX, e.clientY, e.clientX, e.clientY, true);
      } else if (e.button === 2 || e.button === 1 || e.ctrlKey || (pane === '2d' && !e.altKey)) {
        // Left-drag pans naturally in 2D planar CAD view (Alt+drag rotates 2D); left-drag orbits in 3D view
        this.dragMode = 'pan';
      } else {
        this.dragMode = 'orbit';
      }
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    };

    const onMove = (e: PointerEvent) => {
      if (!this.dragPane || !this.dragMode) {
        this.handleHover(e.clientX, e.clientY);
        return;
      }

      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.movedDist += Math.hypot(dx, dy);
      this.lastX = e.clientX;
      this.lastY = e.clientY;

      if (this.dragMode === 'box') {
        this.updateBoxOverlay(this.downX, this.downY, e.clientX, e.clientY, true);
        return;
      }

      const state = this.store.getState();
      const activeCam = this.dragPane === '2d' ? this.cam2D : this.cam3D;
      const otherCam = this.dragPane === '2d' ? this.cam3D : this.cam2D;

      if (this.dragMode === 'orbit') {
        activeCam.orbitDelta(dx, dy, false);
      } else if (this.dragMode === 'pan') {
        activeCam.panDelta(dx, dy);
      }

      if (state.cameraSynced) {
        const radiusRatio =
          this.dragPane === '2d'
            ? (state.dataset.dieSize3D * this.fitScale(this.pane3D, 2.55)) / (state.dataset.dieSize2D * this.fitScale(this.pane2D, 1.84))
            : (state.dataset.dieSize2D * this.fitScale(this.pane2D, 1.84)) / (state.dataset.dieSize3D * this.fitScale(this.pane3D, 2.55));
        const xyRatio =
          this.dragPane === '2d'
            ? state.dataset.dieSize3D / state.dataset.dieSize2D
            : state.dataset.dieSize2D / state.dataset.dieSize3D;
        // Preserve 2D's crisp top-down elevation when tilting 3D, and preserve 3D's elevation when panning 2D
        const syncAzimuth = this.dragMode === 'orbit';
        otherCam.syncFrom(
          activeCam,
          this.dragPane === '2d' ? state.tierSeparation * 0.5 : 0,
          radiusRatio,
          xyRatio,
          syncAzimuth,
          false
        );
      }
    };

    const onUp = (e: PointerEvent) => {
      if (!this.dragPane || !this.dragMode) return;
      const pane = this.dragPane;
      const mode = this.dragMode;
      this.dragPane = null;
      this.dragMode = null;

      if (mode === 'box') {
        this.updateBoxOverlay(0, 0, 0, 0, false);
        this.finishBoxCut(pane, this.downX, this.downY, e.clientX, e.clientY);
      } else if (this.movedDist < 5) {
        const hit = this.pickInstance(pane, e.clientX, e.clientY);
        this.store.selectInstance(hit);
      }
    };

    const onWheel = (e: WheelEvent) => {
      const pane = this.getPaneAt(e.clientX, e.clientY);
      if (!pane) return;
      e.preventDefault();
      const state = this.store.getState();
      const activeCam = pane === '2d' ? this.cam2D : this.cam3D;
      const otherCam = pane === '2d' ? this.cam3D : this.cam2D;
      activeCam.zoomDelta(e.deltaY);
      if (state.cameraSynced) {
        otherCam.zoomDelta(e.deltaY);
      }
    };

    for (const el of [this.pane2D, this.pane3D]) {
      el.addEventListener('pointerdown', onDown);
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('wheel', onWheel, { passive: false });
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    window.addEventListener('resize', () => this.handleResize());
  }

  private updateBoxOverlay(x0: number, y0: number, x1: number, y1: number, visible: boolean): void {
    if (!this.boxEl) return;
    if (!visible) {
      this.boxEl.style.display = 'none';
      return;
    }
    this.boxEl.style.display = 'block';
    this.boxEl.style.left = `${Math.min(x0, x1)}px`;
    this.boxEl.style.top = `${Math.min(y0, y1)}px`;
    this.boxEl.style.width = `${Math.abs(x1 - x0)}px`;
    this.boxEl.style.height = `${Math.abs(y1 - y0)}px`;
  }

  private finishBoxCut(pane: '2d' | '3d', x0: number, y0: number, x1: number, y1: number): void {
    if (Math.hypot(x1 - x0, y1 - y0) < 10) return;
    const rect = (pane === '2d' ? this.pane2D : this.pane3D).getBoundingClientRect();
    const minX = Math.min(x0, x1) - rect.left;
    const maxX = Math.max(x0, x1) - rect.left;
    const minY = Math.min(y0, y1) - rect.top;
    const maxY = Math.max(y0, y1) - rect.top;

    const s = this.store.getState();
    const cam = pane === '2d' ? this.cam2D.camera : this.cam3D.camera;
    const { x2d, y2d, x3d, y3d, z3d } = s.currentFrame;
    const sep = s.tierSeparation;
    const v = new THREE.Vector3();
    const selected: number[] = [];

    for (let i = 0; i < s.dataset.instances.length; i++) {
      if (pane === '2d') {
        v.set(x2d[i], y2d[i], 2);
      } else {
        v.set(x3d[i], y3d[i], z3d[i] * sep + 2);
      }
      v.project(cam);
      if (v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * rect.width;
      const sy = (-v.y * 0.5 + 0.5) * rect.height;
      if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
        selected.push(i);
      }
    }

    if (selected.length > 0) {
      const cut = computeBoxCutMetrics(s.dataset, s.currentFrame, selected, pane);
      this.store.setBoxCut(cut);
    }
  }

  private handleHover(clientX: number, clientY: number): void {
    const pane = this.getPaneAt(clientX, clientY);
    if (!pane) {
      this.store.setHover(null, null);
      return;
    }
    const hit = this.pickInstance(pane, clientX, clientY);
    this.store.setHover(hit, hit !== null ? pane : null);
  }

  private pickInstance(pane: '2d' | '3d', clientX: number, clientY: number): number | null {
    const rect = (pane === '2d' ? this.pane2D : this.pane3D).getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;

    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    const cam = pane === '2d' ? this.cam2D.camera : this.cam3D.camera;
    this.raycaster.setFromCamera(this.ndc, cam);

    const targets: THREE.InstancedMesh[] = [];
    if (pane === '2d') {
      if (this.scenes.mesh2D) targets.push(this.scenes.mesh2D);
    } else {
      if (this.scenes.mesh3DDie1) targets.push(this.scenes.mesh3DDie1);
      if (this.scenes.mesh3DDie0) targets.push(this.scenes.mesh3DDie0);
      if (this.scenes.mesh3DFloat) targets.push(this.scenes.mesh3DFloat);
    }

    let bestDist = Infinity;
    let bestId: number | null = null;
    for (const mesh of targets) {
      if (!mesh.visible) continue;
      const hits = this.raycaster.intersectObject(mesh, false);
      if (hits.length > 0 && hits[0].instanceId !== undefined && hits[0].distance < bestDist) {
        bestDist = hits[0].distance;
        bestId = hits[0].instanceId;
      }
    }
    return bestId;
  }

  handleResize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = Math.max(1, parent.clientWidth);
    const h = Math.max(1, parent.clientHeight);
    this.renderer.setSize(w, h, false);
    this.overlaysDirty = true;
  }

  private startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      if (this.contextLost) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
      this.lastTime = now;

      const frameChanged = this.store.stepAnimation(dt);
      const cam2Moved = this.cam2D.update(dt);
      const cam3Moved = this.cam3D.update(dt);
      this.scenes.updatePulseAnimation(dt);

      this.renderDualViewports();

      if (this.overlaysDirty || frameChanged || cam2Moved || cam3Moved) {
        this.overlaysDirty = false;
        this.emitProjectedOverlays();
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private renderDualViewports(): void {
    const canvasRect = this.canvas.getBoundingClientRect();
    if (canvasRect.width < 2 || canvasRect.height < 2) return;

    const drawPane = (paneEl: HTMLElement, scene: THREE.Scene, cam: THREE.PerspectiveCamera) => {
      const r = paneEl.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      const left = r.left - canvasRect.left;
      const bottom = canvasRect.bottom - r.bottom;
      cam.aspect = r.width / r.height;
      cam.updateProjectionMatrix();
      this.renderer.setViewport(left, bottom, r.width, r.height);
      this.renderer.setScissor(left, bottom, r.width, r.height);
      this.renderer.render(scene, cam);
    };

    drawPane(this.pane2D, this.scenes.scene2D, this.cam2D.camera);
    drawPane(this.pane3D, this.scenes.scene3D, this.cam3D.camera);
  }

  private emitProjectedOverlays(): void {
    if (!this.onProjectionUpdate) return;
    const s = this.store.getState();
    const r2 = this.pane2D.getBoundingClientRect();
    const r3 = this.pane3D.getBoundingClientRect();
    if (r2.width < 20 || r3.width < 20) return;

    const v = new THREE.Vector3();
    const projectTo = (world: THREE.Vector3, cam: THREE.PerspectiveCamera, rect: DOMRect) => {
      v.copy(world).project(cam);
      if (v.z > 1 || v.z < -1) return null;
      const x = (v.x * 0.5 + 0.5) * rect.width;
      const y = (-v.y * 0.5 + 0.5) * rect.height;
      if (x < 18 || x > rect.width - 18 || y < 38 || y > rect.height - 20) return null;
      return { x, y };
    };

    const half3 = s.dataset.dieSize3D * 0.54;
    const sep = s.tierSeparation;
    const tierBadges: ProjectedBadge[] = [];

    if (s.layers.die1) {
      const pTop = projectTo(new THREE.Vector3(half3, -half3, sep + 6), this.cam3D.camera, r3);
      if (pTop) tierBadges.push({ text: 'Die 1 · Top Tier', x: pTop.x, y: pTop.y, kind: 'tier-top' });
    }
    if (s.layers.interDieVias) {
      const pMid = projectTo(new THREE.Vector3(half3, -half3, sep * 0.5), this.cam3D.camera, r3);
      if (pMid) tierBadges.push({ text: 'Inter-Die Interface', x: pMid.x, y: pMid.y, kind: 'tier-mid' });
    }
    if (s.layers.die0) {
      const pBot = projectTo(new THREE.Vector3(half3, -half3, 2), this.cam3D.camera, r3);
      if (pBot) tierBadges.push({ text: 'Die 0 · Bottom Tier', x: pBot.x, y: pBot.y, kind: 'tier-bot' });
    }

    const macroLabels2D: ProjectedBadge[] = [];
    const macroLabels3D: ProjectedBadge[] = [];
    if (s.layers.macroLabels && s.selectedCriticalRank === null) {
      const placed2: Array<{ x: number; y: number }> = [];
      const placed3: Array<{ x: number; y: number }> = [];
      const hasRoom = (list: Array<{ x: number; y: number }>, x: number, y: number) =>
        list.every((p) => Math.abs(p.x - x) > 68 || Math.abs(p.y - y) > 18);

      const { x2d, y2d, x3d, y3d, z3d } = s.currentFrame;
      for (let i = 0; i < s.dataset.instances.length; i++) {
        const inst = s.dataset.instances[i];
        if (!inst.isMacro) continue;

        const p2 = projectTo(new THREE.Vector3(x2d[i], y2d[i], inst.depth + 2), this.cam2D.camera, r2);
        if (p2 && hasRoom(placed2, p2.x, p2.y)) {
          placed2.push(p2);
          macroLabels2D.push({ text: inst.name, x: p2.x, y: p2.y, kind: 'macro' });
        }

        const zNorm = z3d[i];
        if ((zNorm <= 0.12 && !s.layers.die0) || (zNorm >= 0.88 && !s.layers.die1)) continue;
        const p3 = projectTo(new THREE.Vector3(x3d[i], y3d[i], zNorm * sep + inst.depth + 3), this.cam3D.camera, r3);
        if (p3 && hasRoom(placed3, p3.x, p3.y)) {
          placed3.push(p3);
          macroLabels3D.push({ text: inst.name, x: p3.x, y: p3.y, kind: 'macro' });
        }
      }
    }

    this.onProjectionUpdate({ tierBadges, macroLabels2D, macroLabels3D });
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.renderer.dispose();
  }
}
