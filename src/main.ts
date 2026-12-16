import './styles/main.css';
import { ViewportEngine } from './renderer/ViewportEngine';
import { WorkbenchStore } from './store/workbenchStore';
import { KpiStripView } from './ui/KpiStrip';
import { OverlaysView } from './ui/Overlays';
import { SidePanelView } from './ui/SidePanel';
import { TimelineBarView } from './ui/TimelineBar';
import { TopBarView } from './ui/TopBar';

function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) return;

  const store = new WorkbenchStore('soc-core-3k');

  const workbench = document.createElement('div');
  workbench.className = 'workbench';

  const topBar = new TopBarView(store);
  const kpiStrip = new KpiStripView(store);
  const sidePanel = new SidePanelView(store);
  const timelineBar = new TimelineBarView(store);

  const workspaceBody = document.createElement('main');
  workspaceBody.className = 'workspace-body';

  const stage = document.createElement('div');
  stage.className = 'viewport-stage';

  const canvas = document.createElement('canvas');
  canvas.id = 'gl-canvas';

  const pane2D = document.createElement('div');
  pane2D.className = 'viewport-pane';
  pane2D.innerHTML = `
    <div class="vp-header">
      <div class="vp-title-group">
        <span class="vp-title">2D Baseline</span>
        <span class="vp-sub">Single-Tier Planar Die</span>
      </div>
      <div class="vp-controls">
        <button class="vp-btn active" id="btn-sync-cam" title="Synchronize 2D & 3D Pan / Zoom / Azimuth">Sync</button>
        <button class="vp-btn" id="btn-2d-top" title="Reset 2D Top View">Top</button>
      </div>
    </div>
  `;

  const pane3D = document.createElement('div');
  pane3D.className = 'viewport-pane';
  pane3D.innerHTML = `
    <div class="vp-header">
      <div class="vp-title-group">
        <span class="vp-title">True 3D Stacked</span>
        <span class="vp-sub">2-Tier Exploded View</span>
      </div>
      <div class="vp-controls">
        <button class="vp-btn" id="btn-3d-iso" title="Isometric View (I)">ISO</button>
        <button class="vp-btn" id="btn-3d-top" title="Top View (T)">Top</button>
        <button class="vp-btn" id="btn-3d-side" title="Side Cross-Section (S)">Side</button>
        <button class="vp-btn" id="btn-3d-reset" title="Reset Both Viewports (R)">Reset</button>
      </div>
    </div>
  `;

  stage.append(canvas, pane2D, pane3D);
  workspaceBody.append(stage, sidePanel.el);

  const boxRect = document.createElement('div');
  boxRect.className = 'box-select-rect';

  workbench.append(topBar.el, kpiStrip.el, workspaceBody, timelineBar.el, boxRect);
  root.appendChild(workbench);

  const overlays = new OverlaysView(pane2D, pane3D, workbench, store);

  let engine: ViewportEngine;
  try {
    engine = new ViewportEngine(canvas, pane2D, pane3D, store, boxRect, (msg) => {
      const errBanner = document.createElement('div');
      errBanner.className = 'webgl-error';
      errBanner.textContent = `WebGL Error: ${msg}`;
      stage.appendChild(errBanner);
    });
  } catch {
    return;
  }

  engine.setProjectionCallback((proj) => overlays.updateProjections(proj));

  const syncBtn = pane2D.querySelector('#btn-sync-cam') as HTMLButtonElement;
  syncBtn.addEventListener('click', () => store.setCameraSynced(!store.getState().cameraSynced));

  pane2D.querySelector('#btn-2d-top')?.addEventListener('click', () => store.triggerCameraPreset('top', '2d'));
  pane3D.querySelector('#btn-3d-iso')?.addEventListener('click', () => store.triggerCameraPreset('iso', '3d'));
  pane3D.querySelector('#btn-3d-top')?.addEventListener('click', () => store.triggerCameraPreset('top', '3d'));
  pane3D.querySelector('#btn-3d-side')?.addEventListener('click', () => store.triggerCameraPreset('side', '3d'));
  pane3D.querySelector('#btn-3d-reset')?.addEventListener('click', () => store.triggerCameraPreset('iso', 'both'));

  store.subscribe((s, changed) => {
    if (changed.has('cameraSynced')) {
      syncBtn.classList.toggle('active', s.cameraSynced);
    }
    if (changed.has('presentation') || changed.has('inspector')) {
      workbench.classList.toggle('presentation', s.presentationMode);
      requestAnimationFrame(() => engine.handleResize());
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    const key = e.key.toLowerCase();
    if (e.code === 'Space') {
      e.preventDefault();
      store.togglePlay();
    } else if (key === '1' || key === '2' || key === '3' || key === '4') {
      store.setPlaying(false);
      store.setTimelineProgress(Number(key) - 1);
    } else if (key === 'c') {
      store.cycleCriticalPath();
    } else if (key === 'p') {
      store.togglePresentationMode();
    } else if (key === '?') {
      store.toggleHelp();
    } else if (key === 'i') {
      store.triggerCameraPreset('iso', '3d');
    } else if (key === 't') {
      store.triggerCameraPreset('top', 'both');
    } else if (key === 's') {
      store.triggerCameraPreset('side', '3d');
    } else if (key === 'r') {
      store.triggerCameraPreset('iso', 'both');
    } else if (key === 'escape') {
      const s = store.getState();
      if (s.helpOpen) store.toggleHelp(false);
      else if (s.presentationMode) store.togglePresentationMode(false);
      else store.clearSelection();
    }
  });
}

bootstrap();
