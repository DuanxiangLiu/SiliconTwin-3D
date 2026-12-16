import type { RightTab } from '../core/types';
import type { LayerVisibility, WorkbenchStore } from '../store/workbenchStore';
import { escapeHtml } from './escapeHtml';

interface LayersDomRefs {
  sepInput: HTMLInputElement;
  sepVal: HTMLElement;
  xrayInput: HTMLInputElement;
  xrayVal: HTMLElement;
  checkboxes: Map<keyof LayerVisibility, HTMLInputElement>;
  die0Val: HTMLElement;
  die0Bar: HTMLElement;
  die1Val: HTMLElement;
  die1Bar: HTMLElement;
}

interface PathRowRefs {
  rank: number;
  card: HTMLElement;
  badge: HTMLElement;
  metaLeft: HTMLElement;
  metaRight: HTMLElement;
}

export class SidePanelView {
  readonly el: HTMLElement;
  private tabBtns = new Map<RightTab, HTMLButtonElement>();
  private contentEl!: HTMLElement;
  private mountedTab: RightTab | null = null;
  private mountedDatasetId: string | null = null;

  private layersRefs: LayersDomRefs | null = null;
  private pathRows: PathRowRefs[] = [];
  private clearSelectionBtn: HTMLButtonElement | null = null;
  private tradeoffBtns: HTMLButtonElement[] = [];
  private tradeoffCircles: SVGCircleElement[] = [];

  constructor(private readonly store: WorkbenchStore) {
    this.el = document.createElement('aside');
    this.el.className = 'side-panel';
    this.buildShell();
    this.ensureTabMounted();
    this.patchActiveTabInPlace();

    this.store.subscribe((s, changed) => {
      this.el.classList.toggle('collapsed', s.inspectorCollapsed);
      if (changed.has('rightTab') || changed.has('dataset')) {
        this.syncTabHighlight();
        this.ensureTabMounted();
        this.patchActiveTabInPlace();
        return;
      }
      if (
        changed.has('layers') ||
        changed.has('selection') ||
        changed.has('profile') ||
        changed.has('metrics') ||
        changed.has('tierSeparation') ||
        changed.has('topTierOpacity')
      ) {
        this.patchActiveTabInPlace();
      }
    });
  }

  private buildShell(): void {
    const tabs = document.createElement('div');
    tabs.className = 'side-tabs';

    const specs: Array<{ id: RightTab; label: string }> = [
      { id: 'layers', label: 'Layers & Fields' },
      { id: 'paths', label: 'Critical Paths' },
      { id: 'tradeoffs', label: 'Trade-offs' },
    ];
    for (const sp of specs) {
      const btn = document.createElement('button');
      btn.textContent = sp.label;
      btn.addEventListener('click', () => this.store.setRightTab(sp.id));
      this.tabBtns.set(sp.id, btn);
      tabs.appendChild(btn);
    }

    this.contentEl = document.createElement('div');
    this.contentEl.className = 'side-content';
    this.el.append(tabs, this.contentEl);
    this.syncTabHighlight();
  }

  private syncTabHighlight(): void {
    const active = this.store.getState().rightTab;
    for (const [id, btn] of this.tabBtns) {
      btn.classList.toggle('active', id === active);
    }
  }

  private ensureTabMounted(): void {
    const s = this.store.getState();
    this.el.classList.toggle('collapsed', s.inspectorCollapsed);
    if (this.mountedTab === s.rightTab && this.mountedDatasetId === s.dataset.id) return;

    this.mountedTab = s.rightTab;
    this.mountedDatasetId = s.dataset.id;
    this.layersRefs = null;
    this.pathRows = [];
    this.clearSelectionBtn = null;
    this.tradeoffBtns = [];
    this.tradeoffCircles = [];
    this.contentEl.innerHTML = '';

    if (s.rightTab === 'layers') {
      this.mountLayersTab();
    } else if (s.rightTab === 'paths') {
      this.mountPathsTab();
    } else {
      this.mountTradeoffsTab();
    }
  }

  private mountLayersTab(): void {
    const s = this.store.getState();

    const stackSec = document.createElement('div');
    stackSec.className = 'panel-section';
    stackSec.innerHTML = `<div class="section-title">3D Stack Visibility</div>`;

    const sepRow = document.createElement('div');
    sepRow.className = 'slider-row';
    sepRow.innerHTML = `
      <div class="slider-label">
        <span>Tier Separation (ΔZ)</span>
        <strong data-sep-val></strong>
      </div>
      <input data-sep-input type="range" min="45" max="240" step="5" value="${s.tierSeparation}" />
    `;
    const sepInput = sepRow.querySelector('[data-sep-input]') as HTMLInputElement;
    const sepVal = sepRow.querySelector('[data-sep-val]') as HTMLElement;
    sepInput.addEventListener('input', () => this.store.setTierSeparation(Number(sepInput.value)));

    const xrayRow = document.createElement('div');
    xrayRow.className = 'slider-row';
    xrayRow.innerHTML = `
      <div class="slider-label">
        <span>Top Tier Opacity (X-Ray)</span>
        <strong data-xray-val></strong>
      </div>
      <input data-xray-input type="range" min="15" max="100" step="1" value="${Math.round(s.topTierOpacity * 100)}" />
    `;
    const xrayInput = xrayRow.querySelector('[data-xray-input]') as HTMLInputElement;
    const xrayVal = xrayRow.querySelector('[data-xray-val]') as HTMLElement;
    xrayInput.addEventListener('input', () => this.store.setTopTierOpacity(Number(xrayInput.value) / 100));

    stackSec.append(sepRow, xrayRow);

    const layerSec = document.createElement('div');
    layerSec.className = 'panel-section';
    layerSec.innerHTML = `<div class="section-title">Physical Layers</div>`;

    const toggles: Array<{ key: keyof LayerVisibility; label: string; color: string }> = [
      { key: 'die0', label: 'Die 0 · Bottom Tier', color: '#3b82f6' },
      { key: 'die1', label: 'Die 1 · Top Tier', color: '#d97706' },
      { key: 'interDieVias', label: 'Inter-Die Interface & Vias', color: '#10b981' },
      { key: 'criticalPaths', label: 'Top-5 Critical Paths', color: '#dc2626' },
      { key: 'nonCriticalNets', label: 'Sampled Signal Nets', color: '#64748b' },
      { key: 'macroLabels', label: 'Macro Silkscreen Labels', color: '#475569' },
    ];

    const checkboxes = new Map<keyof LayerVisibility, HTMLInputElement>();
    for (const item of toggles) {
      const row = document.createElement('label');
      row.className = 'check-row';
      row.innerHTML = `
        <span class="check-left">
          <span class="swatch" style="background:${item.color}"></span>
          <span>${item.label}</span>
        </span>
        <input type="checkbox" />
      `;
      const box = row.querySelector('input') as HTMLInputElement;
      box.addEventListener('change', () => this.store.toggleLayer(item.key, box.checked));
      checkboxes.set(item.key, box);
      layerSec.appendChild(row);
    }

    const utilSec = document.createElement('div');
    utilSec.className = 'panel-section';
    utilSec.innerHTML = `
      <div class="section-title">Silicon Tier Balance</div>
      <div class="bar-meter">
        <div class="slider-label"><span>Die 0 Utilization</span><strong data-d0-val></strong></div>
        <div class="bar-track"><div class="bar-fill" data-d0-bar style="background:var(--die0)"></div></div>
      </div>
      <div class="bar-meter">
        <div class="slider-label"><span>Die 1 Utilization</span><strong data-d1-val></strong></div>
        <div class="bar-track"><div class="bar-fill" data-d1-bar style="background:var(--die1)"></div></div>
      </div>
    `;

    const hint = document.createElement('div');
    hint.className = 'hint-note';
    hint.textContent =
      'Click any cell or macro to highlight cross-tier connectivity. Hold Shift + Drag in either viewport for region cut analysis.';

    this.contentEl.append(stackSec, layerSec, utilSec, hint);

    this.layersRefs = {
      sepInput,
      sepVal,
      xrayInput,
      xrayVal,
      checkboxes,
      die0Val: utilSec.querySelector('[data-d0-val]') as HTMLElement,
      die0Bar: utilSec.querySelector('[data-d0-bar]') as HTMLElement,
      die1Val: utilSec.querySelector('[data-d1-val]') as HTMLElement,
      die1Bar: utilSec.querySelector('[data-d1-bar]') as HTMLElement,
    };
  }

  private mountPathsTab(): void {
    const s = this.store.getState();
    const sec = document.createElement('div');
    sec.className = 'panel-section';
    sec.innerHTML = `
      <div class="section-title">Top-5 Critical Paths Spotlight</div>
      <div class="hint-note">Select a path (or press C) to dim background logic and compare 2D planar detour vs. 3D vertical routing with live signal flow.</div>
    `;

    for (const stat of s.metrics.criticalPathStats) {
      const card = document.createElement('div');
      card.className = 'path-item';
      card.innerHTML = `
        <div class="path-item-top">
          <span class="path-name">#${stat.rank + 1} ${escapeHtml(stat.name)}</span>
          <span class="kpi-badge" data-badge></span>
        </div>
        <div class="path-meta">
          <span data-meta-left></span>
          <span data-meta-right></span>
        </div>
      `;
      card.addEventListener('click', () => this.store.selectCriticalPath(stat.rank));
      sec.appendChild(card);
      this.pathRows.push({
        rank: stat.rank,
        card,
        badge: card.querySelector('[data-badge]') as HTMLElement,
        metaLeft: card.querySelector('[data-meta-left]') as HTMLElement,
        metaRight: card.querySelector('[data-meta-right]') as HTMLElement,
      });
    }

    this.clearSelectionBtn = document.createElement('button');
    this.clearSelectionBtn.className = 'btn';
    this.clearSelectionBtn.textContent = 'Clear Spotlight / Selection (Esc)';
    this.clearSelectionBtn.addEventListener('click', () => this.store.clearSelection());
    sec.appendChild(this.clearSelectionBtn);

    this.contentEl.appendChild(sec);
  }

  private mountTradeoffsTab(): void {
    const s = this.store.getState();
    const profiles = s.dataset.profiles;

    const sec = document.createElement('div');
    sec.className = 'panel-section';
    sec.innerHTML = `<div class="section-title">Optimization Trade-off Frontier</div>`;

    const svgWrap = document.createElement('div');
    svgWrap.className = 'tradeoff-svg-wrap';
    const w = 236;
    const h = 152;
    const padL = 34;
    const padR = 14;
    const padT = 14;
    const padB = 26;

    const wls = profiles.map((p) => p.convergedWirelength3D);
    const vias = profiles.map((p) => p.convergedVias);
    const minW = Math.min(...wls) * 0.96;
    const maxW = Math.max(...wls) * 1.04 + 1;
    const minV = Math.min(...vias) * 0.88;
    const maxV = Math.max(...vias) * 1.08 + 1;

    const mapX = (wl: number) => padL + ((wl - minW) / (maxW - minW)) * (w - padL - padR);
    const mapY = (v: number) => h - padB - ((v - minV) / (maxV - minV)) * (h - padT - padB);

    const ptsStr = profiles
      .map((p) => `${mapX(p.convergedWirelength3D).toFixed(1)},${mapY(p.convergedVias).toFixed(1)}`)
      .join(' ');

    const circles = profiles
      .map((p) => {
        const cx = mapX(p.convergedWirelength3D).toFixed(1);
        const cy = mapY(p.convergedVias).toFixed(1);
        return `
          <g data-profile-idx="${p.index}" style="cursor:pointer">
            <title>${escapeHtml(p.label)}: ${Math.round(p.convergedWirelength3D / 1000)} mm WL, ${p.convergedVias} vias</title>
            <circle cx="${cx}" cy="${cy}" r="5.5" fill="var(--good)" stroke="var(--bg-surface)" stroke-width="2" />
          </g>
        `;
      })
      .join('');

    svgWrap.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}">
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${h - padB}" stroke="var(--border-strong)" stroke-width="1" />
        <line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="var(--border-strong)" stroke-width="1" />
        <polyline points="${ptsStr}" fill="none" stroke="var(--accent)" stroke-width="1.8" stroke-dasharray="3 2" opacity="0.7" />
        ${circles}
        <text x="${w * 0.54}" y="${h - 6}" text-anchor="middle" fill="var(--text-muted)" font-size="9.5" font-family="var(--font-mono)">Est. Wirelength →</text>
        <text x="10" y="${h * 0.5}" text-anchor="middle" fill="var(--text-muted)" font-size="9.5" font-family="var(--font-mono)" transform="rotate(-90 10 ${h * 0.5})">3D Vias →</text>
      </svg>
    `;

    svgWrap.querySelectorAll('[data-profile-idx]').forEach((node) => {
      const idx = Number((node as HTMLElement).dataset.profileIdx);
      const circle = node.querySelector('circle') as SVGCircleElement;
      this.tradeoffCircles.push(circle);
      node.addEventListener('click', () => this.store.selectProfile(idx));
    });

    const list = document.createElement('div');
    list.className = 'tradeoff-list';
    for (const p of profiles) {
      const btn = document.createElement('button');
      btn.className = 'tradeoff-btn';
      const delta = ((p.convergedWirelength3D - p.convergedWirelength2D) / Math.max(1, p.convergedWirelength2D)) * 100;
      const sign = delta > 0 ? '+' : '';
      btn.innerHTML = `
        <span>${escapeHtml(p.label)}</span>
        <span>${sign}${delta.toFixed(1)}% WL · ${p.convergedVias} vias</span>
      `;
      btn.addEventListener('click', () => this.store.selectProfile(p.index));
      this.tradeoffBtns.push(btn);
      list.appendChild(btn);
    }

    const note = document.createElement('div');
    note.className = 'hint-note';
    note.textContent =
      'Click any operating point along the frontier to morph the 3D layout between aggressive vertical folding (shorter wirelength) and coplanar via-constrained placement.';

    sec.append(svgWrap, list, note);
    this.contentEl.appendChild(sec);
  }

  private patchActiveTabInPlace(): void {
    const s = this.store.getState();

    if (s.rightTab === 'layers' && this.layersRefs) {
      const r = this.layersRefs;
      if (document.activeElement !== r.sepInput) {
        r.sepInput.value = String(Math.round(s.tierSeparation));
      }
      r.sepVal.textContent = `${Math.round(s.tierSeparation)} μm`;

      const pct = Math.round(s.topTierOpacity * 100);
      if (document.activeElement !== r.xrayInput) {
        r.xrayInput.value = String(pct);
      }
      r.xrayVal.textContent = `${pct}%`;

      for (const [key, box] of r.checkboxes) {
        box.checked = s.layers[key];
      }

      r.die0Val.textContent = `${s.metrics.die0UtilPct.toFixed(1)}%`;
      r.die0Bar.style.width = `${Math.min(100, s.metrics.die0UtilPct).toFixed(1)}%`;
      r.die1Val.textContent = `${s.metrics.die1UtilPct.toFixed(1)}%`;
      r.die1Bar.style.width = `${Math.min(100, s.metrics.die1UtilPct).toFixed(1)}%`;
    } else if (s.rightTab === 'paths') {
      const byRank = new Map(s.metrics.criticalPathStats.map((st) => [st.rank, st]));
      for (const row of this.pathRows) {
        const stat = byRank.get(row.rank);
        if (!stat) continue;
        row.card.classList.toggle('active', s.selectedCriticalRank === row.rank);
        const signed = -stat.reductionPct; // negative = shorter (good)
        row.badge.textContent = `${signed > 0 ? '+' : ''}${signed.toFixed(1)}%`;
        row.badge.className = `kpi-badge ${signed <= 0 ? '' : 'warn'}`;
        row.metaLeft.textContent = `2D ${Math.round(stat.length2D)} μm → 3D ${Math.round(stat.length3D)} μm`;
        row.metaRight.textContent = `${stat.viaCount} Via${stat.viaCount === 1 ? '' : 's'}`;
      }
      if (this.clearSelectionBtn) {
        const anySel = s.selectedCriticalRank !== null || s.selectedInstanceId !== null || s.boxCut !== null;
        this.clearSelectionBtn.style.display = anySel ? 'inline-flex' : 'none';
      }
    } else if (s.rightTab === 'tradeoffs') {
      this.tradeoffBtns.forEach((btn, idx) => {
        btn.classList.toggle('active', idx === s.activeProfileIdx);
      });
      this.tradeoffCircles.forEach((circle, idx) => {
        const isAct = idx === s.activeProfileIdx;
        circle.setAttribute('r', isAct ? '7.2' : '5');
        circle.setAttribute('fill', isAct ? 'var(--accent)' : 'var(--good)');
      });
    }
  }
}
