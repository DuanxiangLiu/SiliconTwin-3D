import type { WorkbenchStore } from '../store/workbenchStore';

function fmtLength(um: number): string {
  if (um >= 1_000_000) return `${(um / 1_000_000).toFixed(2)} m`;
  if (um >= 1000) return `${(um / 1000).toFixed(1)} mm`;
  return `${Math.round(um)} μm`;
}

export class KpiStripView {
  readonly el: HTMLElement;
  private wlVal!: HTMLElement;
  private wlBadge!: HTMLElement;
  private wlSub!: HTMLElement;

  private fpVal!: HTMLElement;
  private fpBadge!: HTMLElement;
  private fpSub!: HTMLElement;

  private viaVal!: HTMLElement;
  private viaBadge!: HTMLElement;
  private viaSub!: HTMLElement;

  private congVal!: HTMLElement;
  private congBadge!: HTMLElement;
  private congSub!: HTMLElement;

  constructor(private readonly store: WorkbenchStore) {
    this.el = document.createElement('section');
    this.el.className = 'kpi-strip';
    this.buildDom();
    this.sync();
    this.store.subscribe((_s, changed) => {
      if (changed.has('metrics') || changed.has('dataset')) this.sync();
    });
  }

  private createCard(label: string): { card: HTMLElement; val: HTMLElement; badge: HTMLElement; sub: HTMLElement } {
    const card = document.createElement('div');
    card.className = 'kpi-card';
    card.innerHTML = `
      <div class="kpi-header">
        <span class="kpi-label">${label}</span>
        <span class="kpi-badge"></span>
      </div>
      <div class="kpi-value-row">
        <span class="kpi-value"></span>
        <span class="kpi-sub"></span>
      </div>
    `;
    return {
      card,
      badge: card.querySelector('.kpi-badge') as HTMLElement,
      val: card.querySelector('.kpi-value') as HTMLElement,
      sub: card.querySelector('.kpi-sub') as HTMLElement,
    };
  }

  private buildDom(): void {
    const c1 = this.createCard('Est. Wirelength (3D)');
    this.wlVal = c1.val;
    this.wlBadge = c1.badge;
    this.wlSub = c1.sub;

    const c2 = this.createCard('Silicon Footprint');
    this.fpVal = c2.val;
    this.fpBadge = c2.badge;
    this.fpSub = c2.sub;

    const c3 = this.createCard('3D Interconnects');
    this.viaVal = c3.val;
    this.viaBadge = c3.badge;
    this.viaSub = c3.sub;

    const c4 = this.createCard('Est. Peak Congestion');
    this.congVal = c4.val;
    this.congBadge = c4.badge;
    this.congSub = c4.sub;

    this.el.append(c1.card, c2.card, c3.card, c4.card);
  }

  private sync(): void {
    const s = this.store.getState();
    const m = s.metrics;

    this.wlVal.textContent = fmtLength(m.wirelength3D);
    const wlSign = m.wirelengthDeltaPct > 0 ? '+' : '';
    this.wlBadge.textContent = `${wlSign}${m.wirelengthDeltaPct.toFixed(1)}% vs 2D`;
    this.wlBadge.className = `kpi-badge ${m.wirelengthDeltaPct <= 0 ? '' : 'warn'}`;
    this.wlSub.textContent = `2D: ${fmtLength(m.wirelength2D)}`;

    this.fpVal.textContent = `${(m.footprint3D / 1000).toFixed(1)}k μm²`;
    this.fpBadge.textContent = `${m.footprintDeltaPct.toFixed(0)}% area`;
    this.fpBadge.className = `kpi-badge ${m.footprintDeltaPct <= 0 ? '' : 'warn'}`;
    this.fpSub.textContent = `2D: ${(m.footprint2D / 1000).toFixed(1)}k μm²`;

    this.viaVal.textContent = m.interDieVias.toLocaleString();
    this.viaBadge.textContent = `Assigned ${Math.round(m.tierAssignmentPct)}%`;
    this.viaBadge.className = 'kpi-badge neutral';
    this.viaSub.textContent = `Die0 ${m.die0UtilPct.toFixed(0)}% · Die1 ${m.die1UtilPct.toFixed(0)}%`;

    this.congVal.textContent = `${m.peakCongestion3D.toFixed(1)}%`;
    const cSign = m.congestionDeltaPct > 0 ? '+' : '';
    this.congBadge.textContent = `${cSign}${m.congestionDeltaPct.toFixed(1)}% vs 2D`;
    this.congBadge.className = `kpi-badge ${m.congestionDeltaPct <= 0 ? '' : 'warn'}`;
    this.congSub.textContent = `2D Peak: ${m.peakCongestion2D.toFixed(1)}%`;
  }
}
