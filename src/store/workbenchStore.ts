import { computeFrameMetrics, interpolateFrames } from '../core/metrics';
import { buildPresetDataset } from '../core/trajectoryGen';
import type {
  BoxCutMetrics,
  CameraPreset,
  DesignDataset,
  FieldMode,
  FrameMetrics,
  LayoutFrame,
  PresetId,
  RightTab,
  ThemeMode,
} from '../core/types';

export interface LayerVisibility {
  die0: boolean;
  die1: boolean;
  interDieVias: boolean;
  criticalPaths: boolean;
  nonCriticalNets: boolean;
  macroLabels: boolean;
}

export interface WorkbenchState {
  dataset: DesignDataset;
  presetId: PresetId;
  activeProfileIdx: number;
  /** Continuous progress in [0, 3]: 0=Init, 1=Global Spread, 2=Tier Assign, 3=Converged */
  timelineProgress: number;
  isPlaying: boolean;
  tierSeparation: number;
  topTierOpacity: number;
  cameraSynced: boolean;
  fieldMode: FieldMode;
  rightTab: RightTab;
  theme: ThemeMode;
  presentationMode: boolean;
  inspectorCollapsed: boolean;
  helpOpen: boolean;
  layers: LayerVisibility;
  selectedInstanceId: number | null;
  selectedCriticalRank: number | null;
  hoveredInstanceId: number | null;
  hoveredPane: '2d' | '3d' | null;
  boxCut: BoxCutMetrics | null;
  currentFrame: LayoutFrame;
  metrics: FrameMetrics;
}

export type StoreListener = (state: WorkbenchState, changed: Set<string>) => void;

function allocFrame(n: number): LayoutFrame {
  return {
    x2d: new Float32Array(n),
    y2d: new Float32Array(n),
    x3d: new Float32Array(n),
    y3d: new Float32Array(n),
    z3d: new Float32Array(n),
  };
}

export class WorkbenchStore {
  private state: WorkbenchState;
  private listeners = new Set<StoreListener>();

  // Preallocated scratch buffers for zero-GC 450ms Trade-off morphing
  private morphFromFrame: LayoutFrame | null = null;
  private morphDestFrame: LayoutFrame;
  private morphToProfileIdx: number | null = null;
  private morphProgress = 1;

  private cameraPresetHandler: ((preset: CameraPreset, pane?: '2d' | '3d' | 'both') => void) | null = null;
  private snapshotHandler: (() => void) | null = null;

  constructor(initialPreset: PresetId = 'soc-core-3k') {
    const dataset = buildPresetDataset(initialPreset);
    const defaultProfileIdx = Math.min(2, dataset.profiles.length - 1); // Balanced Strategy
    const n = dataset.instances.length;
    const currentFrame = allocFrame(n);
    this.morphDestFrame = allocFrame(n);

    const converged = dataset.profiles[defaultProfileIdx].frames[3];
    currentFrame.x2d.set(converged.x2d);
    currentFrame.y2d.set(converged.y2d);
    currentFrame.x3d.set(converged.x3d);
    currentFrame.y3d.set(converged.y3d);
    currentFrame.z3d.set(converged.z3d);

    const metrics = computeFrameMetrics(dataset, currentFrame);

    this.state = {
      dataset,
      presetId: initialPreset,
      activeProfileIdx: defaultProfileIdx,
      timelineProgress: 3.0,
      isPlaying: false,
      tierSeparation: 150,
      topTierOpacity: 0.78,
      cameraSynced: true,
      fieldMode: 'layout',
      rightTab: 'layers',
      theme: 'light',
      presentationMode: false,
      inspectorCollapsed: typeof window !== 'undefined' && window.innerWidth <= 1180,
      helpOpen: false,
      layers: {
        die0: true,
        die1: true,
        interDieVias: true,
        criticalPaths: true,
        nonCriticalNets: false,
        macroLabels: true,
      },
      selectedInstanceId: null,
      selectedCriticalRank: null,
      hoveredInstanceId: null,
      hoveredPane: null,
      boxCut: null,
      currentFrame,
      metrics,
    };
  }

  getState(): WorkbenchState {
    return this.state;
  }

  subscribe(fn: StoreListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  registerCameraPresetHandler(fn: (preset: CameraPreset, pane?: '2d' | '3d' | 'both') => void): void {
    this.cameraPresetHandler = fn;
  }

  registerSnapshotHandler(fn: () => void): void {
    this.snapshotHandler = fn;
  }

  triggerCameraPreset(preset: CameraPreset, pane: '2d' | '3d' | 'both' = 'both'): void {
    this.cameraPresetHandler?.(preset, pane);
  }

  triggerSnapshot(): void {
    this.snapshotHandler?.();
  }

  private emit(keys: string[]): void {
    const changed = new Set(keys);
    for (const fn of this.listeners) {
      fn(this.state, changed);
    }
  }

  private sampleProfileAtProgress(profileIdx: number, progress: number, target: LayoutFrame): void {
    const frames = this.state.dataset.profiles[profileIdx].frames;
    const clamped = Math.max(0, Math.min(3, progress));
    const idxA = Math.min(2, Math.floor(clamped));
    const idxB = Math.min(3, idxA + 1);
    const localT = clamped - idxA;
    interpolateFrames(frames[idxA], frames[idxB], localT, target);
  }

  private recomputeMetrics(): void {
    this.state.metrics = computeFrameMetrics(this.state.dataset, this.state.currentFrame);
  }

  loadPreset(presetId: PresetId): void {
    const dataset = buildPresetDataset(presetId);
    this.loadDataset(dataset, presetId, Math.min(2, dataset.profiles.length - 1));
  }

  loadDataset(dataset: DesignDataset, presetId?: PresetId, profileIdx = 0): void {
    const n = dataset.instances.length;
    const currentFrame = allocFrame(n);
    this.morphDestFrame = allocFrame(n);
    this.morphFromFrame = null;
    this.morphToProfileIdx = null;
    this.morphProgress = 1;

    this.state.dataset = dataset;
    if (presetId) this.state.presetId = presetId;
    this.state.activeProfileIdx = Math.max(0, Math.min(dataset.profiles.length - 1, profileIdx));
    this.state.timelineProgress = 3.0;
    this.state.isPlaying = false;
    this.state.selectedInstanceId = null;
    this.state.selectedCriticalRank = null;
    this.state.hoveredInstanceId = null;
    this.state.hoveredPane = null;
    this.state.boxCut = null;
    this.state.currentFrame = currentFrame;

    this.sampleProfileAtProgress(this.state.activeProfileIdx, 3.0, this.state.currentFrame);
    this.recomputeMetrics();
    this.emit(['dataset', 'frame', 'metrics', 'selection', 'profile', 'timeline', 'playback']);
  }

  setTimelineProgress(progress: number): void {
    const clamped = Math.max(0, Math.min(3, progress));
    this.morphFromFrame = null;
    this.morphToProfileIdx = null;
    this.morphProgress = 1;
    this.state.timelineProgress = clamped;
    this.sampleProfileAtProgress(this.state.activeProfileIdx, clamped, this.state.currentFrame);
    this.recomputeMetrics();
    this.emit(['timeline', 'frame', 'metrics']);
  }

  togglePlay(): void {
    if (!this.state.isPlaying && this.state.timelineProgress >= 2.98) {
      this.setTimelineProgress(0);
    }
    this.state.isPlaying = !this.state.isPlaying;
    this.emit(['playback']);
  }

  setPlaying(playing: boolean): void {
    if (this.state.isPlaying === playing) return;
    this.state.isPlaying = playing;
    this.emit(['playback']);
  }

  stepAnimation(dtSeconds: number): boolean {
    let changedFrame = false;

    if (this.state.isPlaying) {
      const next = this.state.timelineProgress + dtSeconds * 0.42;
      if (next >= 3.0) {
        this.state.timelineProgress = 3.0;
        this.state.isPlaying = false;
        this.sampleProfileAtProgress(this.state.activeProfileIdx, 3.0, this.state.currentFrame);
        this.recomputeMetrics();
        this.emit(['timeline', 'frame', 'metrics', 'playback']);
        return true;
      }
      this.state.timelineProgress = next;
      this.sampleProfileAtProgress(this.state.activeProfileIdx, next, this.state.currentFrame);
      changedFrame = true;
    }

    if (this.morphFromFrame && this.morphToProfileIdx !== null && this.morphProgress < 1) {
      this.morphProgress = Math.min(1, this.morphProgress + dtSeconds / 0.45);
      this.sampleProfileAtProgress(this.morphToProfileIdx, this.state.timelineProgress, this.morphDestFrame);
      interpolateFrames(this.morphFromFrame, this.morphDestFrame, this.morphProgress, this.state.currentFrame);
      if (this.morphProgress >= 1) {
        this.morphFromFrame = null;
        this.morphToProfileIdx = null;
      }
      changedFrame = true;
    }

    if (changedFrame) {
      this.recomputeMetrics();
      this.emit(['timeline', 'frame', 'metrics']);
    }
    return changedFrame;
  }

  selectProfile(profileIdx: number): void {
    if (profileIdx < 0 || profileIdx >= this.state.dataset.profiles.length) return;
    if (profileIdx === this.state.activeProfileIdx && this.morphProgress >= 1) return;

    const cur = this.state.currentFrame;
    this.morphFromFrame = {
      x2d: new Float32Array(cur.x2d),
      y2d: new Float32Array(cur.y2d),
      x3d: new Float32Array(cur.x3d),
      y3d: new Float32Array(cur.y3d),
      z3d: new Float32Array(cur.z3d),
    };
    this.morphToProfileIdx = profileIdx;
    this.morphProgress = 0;
    this.state.activeProfileIdx = profileIdx;
    this.state.isPlaying = false;
    this.emit(['profile', 'playback']);
  }

  setTierSeparation(val: number): void {
    const next = Math.max(45, Math.min(240, val));
    if (next === this.state.tierSeparation) return;
    this.state.tierSeparation = next;
    this.emit(['tierSeparation']);
  }

  setTopTierOpacity(val: number): void {
    const next = Math.max(0.15, Math.min(1.0, val));
    if (Math.abs(next - this.state.topTierOpacity) < 1e-4) return;
    this.state.topTierOpacity = next;
    this.emit(['topTierOpacity']);
  }

  setCameraSynced(synced: boolean): void {
    this.state.cameraSynced = synced;
    this.emit(['cameraSynced']);
  }

  setFieldMode(mode: FieldMode): void {
    if (this.state.fieldMode === mode) return;
    this.state.fieldMode = mode;
    this.emit(['fieldMode']);
  }

  setRightTab(tab: RightTab): void {
    if (this.state.rightTab === tab) return;
    this.state.rightTab = tab;
    this.emit(['rightTab']);
  }

  toggleLayer(key: keyof LayerVisibility, value?: boolean): void {
    this.state.layers[key] = value !== undefined ? value : !this.state.layers[key];
    this.emit(['layers']);
  }

  selectInstance(instanceId: number | null): void {
    this.state.selectedInstanceId = instanceId;
    this.state.selectedCriticalRank = null;
    this.state.boxCut = null;
    this.emit(['selection']);
  }

  selectCriticalPath(rank: number | null): void {
    if (rank === this.state.selectedCriticalRank) {
      this.state.selectedCriticalRank = null;
    } else {
      this.state.selectedCriticalRank = rank;
      this.state.selectedInstanceId = null;
      this.state.boxCut = null;
    }
    this.emit(['selection']);
  }

  cycleCriticalPath(): void {
    const total = this.state.metrics.criticalPathStats.length;
    if (total === 0) return;
    if (this.state.selectedCriticalRank === null) {
      this.selectCriticalPath(0);
    } else if (this.state.selectedCriticalRank + 1 < total) {
      this.selectCriticalPath(this.state.selectedCriticalRank + 1);
    } else {
      this.selectCriticalPath(null);
    }
  }

  setBoxCut(cut: BoxCutMetrics | null): void {
    this.state.boxCut = cut;
    if (cut) {
      this.state.selectedInstanceId = null;
      this.state.selectedCriticalRank = null;
    }
    this.emit(['selection']);
  }

  clearSelection(): void {
    if (this.state.selectedInstanceId === null && this.state.selectedCriticalRank === null && this.state.boxCut === null) {
      return;
    }
    this.state.selectedInstanceId = null;
    this.state.selectedCriticalRank = null;
    this.state.boxCut = null;
    this.emit(['selection']);
  }

  setHover(instanceId: number | null, pane: '2d' | '3d' | null): void {
    if (this.state.hoveredInstanceId === instanceId && this.state.hoveredPane === pane) return;
    this.state.hoveredInstanceId = instanceId;
    this.state.hoveredPane = pane;
    this.emit(['hover']);
  }

  toggleTheme(): void {
    this.state.theme = this.state.theme === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', this.state.theme);
    this.emit(['theme']);
  }

  togglePresentationMode(force?: boolean): void {
    this.state.presentationMode = force !== undefined ? force : !this.state.presentationMode;
    if (this.state.presentationMode) this.state.helpOpen = false;
    this.emit(['presentation', 'help']);
  }

  toggleInspectorCollapsed(force?: boolean): void {
    this.state.inspectorCollapsed = force !== undefined ? force : !this.state.inspectorCollapsed;
    this.emit(['inspector']);
  }

  toggleHelp(force?: boolean): void {
    this.state.helpOpen = force !== undefined ? force : !this.state.helpOpen;
    this.emit(['help']);
  }
}
