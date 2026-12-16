import type { FieldMode } from '../core/types';
import type { OverlayProjection, ProjectedBadge } from '../renderer/ViewportEngine';
import type { WorkbenchStore } from '../store/workbenchStore';
import { escapeHtml } from './escapeHtml';

const FIELD_LEGEND_META: Record<Exclude<FieldMode, 'layout'>, { title: string; gradient: string; ticks: [string, string, string] }> = {
  congestion: {
    title: 'Routing Congestion (Track Demand)',
    gradient: 'linear-gradient(90deg, rgb(56,158,173) 0%, rgb(240,214,51) 48%, rgb(224,41,31) 100%)',
    ticks: ['0%', '50%', '100%+'],
  },
  viaDensity: {
    title: 'Inter-Die Via Density (Relative)',
    gradient: 'linear-gradient(90deg, rgb(84,133,153) 0%, rgb(38,195,128) 55%, rgb(20,230,107) 100%)',
    ticks: ['Low', 'Moderate', 'Peak'],
  },
  areaDensity: {
    title: 'Silicon Area Utilization',
    gradient: 'linear-gradient(90deg, rgb(46,107,199) 0%, rgb(212,189,84) 50%, rgb(242,66,28) 100%)',
    ticks: ['0%', '50%', '100%+'],
  },
};

export class OverlaysView {
  private readonly proj2D: HTMLElement;
  private readonly proj3D: HTMLElement;
  private readonly diagCard: HTMLElement;
  private readonly hoverProbe: HTMLElement;
  private readonly fieldLegend: HTMLElement;
  private readonly presPill: HTMLElement;
  private readonly helpModal: HTMLElement;
  private presPlayBtn!: HTMLButtonElement;

  // Pooled DOM badge nodes to eliminate innerHTML churn during camera orbit
  private pool2D: HTMLDivElement[] = [];
  private pool3D: HTMLDivElement[] = [];

  constructor(
    pane2D: HTMLElement,
    pane3D: HTMLElement,
    rootEl: HTMLElement,
    private readonly store: WorkbenchStore
  ) {
    this.proj2D = document.createElement('div');
    this.proj2D.className = 'proj-layer';
    pane2D.appendChild(this.proj2D);

    this.proj3D = document.createElement('div');
    this.proj3D.className = 'proj-layer';
    pane3D.appendChild(this.proj3D);

    this.fieldLegend = document.createElement('div');
    this.fieldLegend.className = 'field-legend';
    pane2D.appendChild(this.fieldLegend);

    this.diagCard = document.createElement('div');
    this.diagCard.className = 'floating-card';
    this.diagCard.style.display = 'none';
    pane3D.appendChild(this.diagCard);

    this.hoverProbe = document.createElement('div');
    this.hoverProbe.className = 'hover-probe';
    pane3D.appendChild(this.hoverProbe);

    this.presPill = this.buildPresentationPill();
    this.helpModal = this.buildHelpModal();
    rootEl.append(this.presPill, this.helpModal);

    this.syncFieldLegend();

    this.store.subscribe((_s, changed) => {
      if (changed.has('selection') || changed.has('metrics')) this.syncDiagCard();
      if (changed.has('hover')) this.syncHoverProbe();
      if (changed.has('fieldMode')) this.syncFieldLegend();
      if (changed.has('help')) this.helpModal.classList.toggle('open', this.store.getState().helpOpen);
      if (changed.has('playback')) {
        this.presPlayBtn.textContent = this.store.getState().isPlaying ? 'Pause' : 'Play';
      }
    });
  }

  private buildPresentationPill(): HTMLElement {
    const pill = document.createElement('div');
    pill.className = 'pres-pill';

    this.presPlayBtn = document.createElement('button');
    this.presPlayBtn.className = 'btn btn-primary';
    this.presPlayBtn.textContent = 'Play';
    this.presPlayBtn.addEventListener('click', () => this.store.togglePlay());

    const isoBtn = document.createElement('button');
    isoBtn.className = 'btn';
    isoBtn.textContent = 'ISO';
    isoBtn.addEventListener('click', () => this.store.triggerCameraPreset('iso', '3d'));

    const sideBtn = document.createElement('button');
    sideBtn.className = 'btn';
    sideBtn.textContent = 'Side';
    sideBtn.addEventListener('click', () => this.store.triggerCameraPreset('side', '3d'));

    const pathBtn = document.createElement('button');
    pathBtn.className = 'btn';
    pathBtn.textContent = 'Path (C)';
    pathBtn.addEventListener('click', () => this.store.cycleCriticalPath());

    const snapBtn = document.createElement('button');
    snapBtn.className = 'btn';
    snapBtn.textContent = 'PNG';
    snapBtn.addEventListener('click', () => this.store.triggerSnapshot());

    const exitBtn = document.createElement('button');
    exitBtn.className = 'btn';
    exitBtn.textContent = 'Exit (P)';
    exitBtn.addEventListener('click', () => this.store.togglePresentationMode(false));

    pill.append(this.presPlayBtn, isoBtn, sideBtn, pathBtn, snapBtn, exitBtn);
    return pill;
  }

  private buildHelpModal(): HTMLElement {
    const backdrop = document.createElement('div');
    backdrop.className = 'help-backdrop';
    backdrop.innerHTML = `
      <div class="help-card">
        <div class="floating-card-head">
          <span>Controls & Keyboard Shortcuts</span>
          <button class="vp-btn" data-close-help>✕</button>
        </div>
        <div class="help-grid">
          <span class="kbd">Left Drag</span><span>Pan in 2D Baseline · Orbit in 3D Stacked</span>
          <span class="kbd">Right Drag</span><span>Pan camera in either viewport</span>
          <span class="kbd">Alt + Drag</span><span>Tilt 2D Baseline in 2.5D perspective</span>
          <span class="kbd">Shift + Drag</span><span>Region box-cut connectivity analysis</span>
          <span class="kbd">Space</span><span>Play / Pause 4-stage placement trajectory</span>
          <span class="kbd">1 – 4</span><span>Jump to Init / Spread / Tier Assign / Converged</span>
          <span class="kbd">C</span><span>Cycle Top-5 Critical Path Spotlight</span>
          <span class="kbd">I / T / S / R</span><span>Smooth camera preset: ISO / Top / Side / Reset</span>
          <span class="kbd">P / Esc</span><span>Toggle Presentation Mode / Clear selection</span>
        </div>
      </div>
    `;
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || (e.target as HTMLElement).closest('[data-close-help]')) {
        this.store.toggleHelp(false);
      }
    });
    return backdrop;
  }

  private renderPool(container: HTMLElement, pool: HTMLDivElement[], items: ProjectedBadge[]): void {
    while (pool.length < items.length) {
      const el = document.createElement('div');
      container.appendChild(el);
      pool.push(el);
    }
    for (let i = 0; i < pool.length; i++) {
      const el = pool[i];
      if (i >= items.length) {
        el.style.display = 'none';
        continue;
      }
      const b = items[i];
      el.style.display = 'block';
      el.className = b.kind === 'macro' ? 'macro-badge' : `tier-badge ${b.kind}`;
      if (el.textContent !== b.text) el.textContent = b.text;
      if (b.kind === 'macro') {
        el.style.transform = `translate3d(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      } else {
        el.style.transform = `translate3d(${(b.x + 6).toFixed(1)}px, ${b.y.toFixed(1)}px, 0) translateY(-50%)`;
      }
    }
  }

  updateProjections(proj: OverlayProjection): void {
    this.renderPool(this.proj2D, this.pool2D, proj.macroLabels2D);
    this.renderPool(this.proj3D, this.pool3D, [...proj.tierBadges, ...proj.macroLabels3D]);
  }

  private syncFieldLegend(): void {
    const mode = this.store.getState().fieldMode;
    if (mode === 'layout') {
      this.fieldLegend.style.display = 'none';
      return;
    }
    const meta = FIELD_LEGEND_META[mode];
    this.fieldLegend.innerHTML = `
      <div class="field-legend-title">${meta.title}</div>
      <div class="field-legend-bar" style="background:${meta.gradient}"></div>
      <div class="field-legend-ticks">
        <span>${meta.ticks[0]}</span>
        <span>${meta.ticks[1]}</span>
        <span>${meta.ticks[2]}</span>
      </div>
    `;
    this.fieldLegend.style.display = 'flex';
  }

  private syncHoverProbe(): void {
    const s = this.store.getState();
    if (s.hoveredInstanceId === null) {
      this.hoverProbe.style.display = 'none';
      return;
    }
    const inst = s.dataset.instances[s.hoveredInstanceId];
    const z = s.currentFrame.z3d[inst.id];
    const tierText = z <= 0.12 ? 'Die 0' : z >= 0.88 ? 'Die 1' : `z=${z.toFixed(2)}`;
    const netCount = s.dataset.instanceToNets[inst.id].length;
    this.hoverProbe.textContent = `${inst.name} · ${inst.isMacro ? 'Macro' : 'StdCell'} · ${tierText} · ${netCount} nets`;
    this.hoverProbe.style.display = 'block';
  }

  private syncDiagCard(): void {
    const s = this.store.getState();

    if (s.selectedCriticalRank !== null) {
      const stat = s.metrics.criticalPathStats.find((c) => c.rank === s.selectedCriticalRank);
      if (!stat) {
        this.diagCard.style.display = 'none';
        return;
      }
      const delta = -stat.reductionPct;
      const color = delta <= 0 ? 'var(--good)' : 'var(--warn)';
      this.diagCard.innerHTML = `
        <div class="floating-card-head">
          <span>Path #${stat.rank + 1}: ${escapeHtml(stat.name)}</span>
          <button class="vp-btn" data-close>✕</button>
        </div>
        <div class="floating-grid">
          <span>2D Detour</span><strong>${Math.round(stat.length2D)} μm</strong>
          <span>3D Stacked</span><strong style="color:${color}">${Math.round(stat.length3D)} μm (${delta > 0 ? '+' : ''}${delta.toFixed(1)}%)</strong>
          <span>Inter-Die Vias</span><strong>${stat.viaCount} vertical via${stat.viaCount === 1 ? '' : 's'}</strong>
          <span>Connected Pins</span><strong>${stat.pinCount} instances</strong>
        </div>
      `;
      this.diagCard.style.display = 'block';
    } else if (s.boxCut) {
      const cut = s.boxCut;
      const delta = -cut.reductionPct;
      const color = delta <= 0 ? 'var(--good)' : 'var(--warn)';
      this.diagCard.innerHTML = `
        <div class="floating-card-head">
          <span>Region Cut Analysis (${cut.pane.toUpperCase()})</span>
          <button class="vp-btn" data-close>✕</button>
        </div>
        <div class="floating-grid">
          <span>Selected Logic</span><strong>${cut.instanceIds.length} cells (${cut.macroCount} macros)</strong>
          <span>Intra-Tier Nets</span><strong>${cut.intraTierNets}</strong>
          <span>Inter-Die Cuts</span><strong style="color:var(--good)">${cut.interDieNets}</strong>
          <span>Region Wirelength</span><strong style="color:${color}">${delta > 0 ? '+' : ''}${delta.toFixed(1)}% vs 2D</strong>
        </div>
      `;
      this.diagCard.style.display = 'block';
    } else if (s.selectedInstanceId !== null) {
      const inst = s.dataset.instances[s.selectedInstanceId];
      const nets = s.dataset.instanceToNets[inst.id];
      const z = s.currentFrame.z3d[inst.id];
      const tier = z <= 0.12 ? 'Die 0 (Bottom)' : z >= 0.88 ? 'Die 1 (Top)' : `Continuous (z=${z.toFixed(2)})`;
      this.diagCard.innerHTML = `
        <div class="floating-card-head">
          <span>${escapeHtml(inst.name)}</span>
          <button class="vp-btn" data-close>✕</button>
        </div>
        <div class="floating-grid">
          <span>Type</span><strong>${inst.isMacro ? 'Macro Block' : 'Standard Cell'}</strong>
          <span>Tier Assignment</span><strong>${tier}</strong>
          <span>Dimensions</span><strong>${inst.width.toFixed(1)} × ${inst.height.toFixed(1)} μm</strong>
          <span>Connected Nets</span><strong>${nets.length} nets highlighted</strong>
        </div>
      `;
      this.diagCard.style.display = 'block';
    } else {
      this.diagCard.style.display = 'none';
      return;
    }

    this.diagCard.querySelector('[data-close]')?.addEventListener('click', () => {
      this.store.clearSelection();
    });
  }
}
