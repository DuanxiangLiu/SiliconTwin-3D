import type { WorkbenchStore } from '../store/workbenchStore';

const STAGES = [
  { progress: 0, label: '1 · Init' },
  { progress: 1, label: '2 · Global Spread' },
  { progress: 2, label: '3 · Tier Assign' },
  { progress: 3, label: '4 · Converged' },
];

export class TimelineBarView {
  readonly el: HTMLElement;
  private playBtn!: HTMLButtonElement;
  private scrubber!: HTMLInputElement;
  private stageBtns: HTMLButtonElement[] = [];
  private sparkPath!: SVGPathElement;
  private sparkDot!: SVGCircleElement;
  private sparkText!: HTMLElement;

  constructor(private readonly store: WorkbenchStore) {
    this.el = document.createElement('footer');
    this.el.className = 'timeline-bar';
    this.buildDom();
    this.sync();

    this.store.subscribe((_s, changed) => {
      if (
        changed.has('timeline') ||
        changed.has('playback') ||
        changed.has('profile') ||
        changed.has('dataset')
      ) {
        this.sync();
      }
    });
  }

  private buildDom(): void {
    const controls = document.createElement('div');
    controls.className = 'timeline-controls';

    this.playBtn = document.createElement('button');
    this.playBtn.className = 'btn btn-primary';
    this.playBtn.title = 'Play / Pause 4-Stage Trajectory (Space)';
    this.playBtn.addEventListener('click', () => this.store.togglePlay());

    const stepBtn = document.createElement('button');
    stepBtn.className = 'btn';
    stepBtn.textContent = 'Step ›';
    stepBtn.title = 'Advance to next physical placement stage';
    stepBtn.addEventListener('click', () => {
      const cur = this.store.getState().timelineProgress;
      const next = cur >= 2.95 ? 0 : Math.min(3, Math.floor(cur + 0.05) + 1);
      this.store.setPlaying(false);
      this.store.setTimelineProgress(next);
    });

    controls.append(this.playBtn, stepBtn);

    const trackWrap = document.createElement('div');
    trackWrap.className = 'timeline-track-wrap';

    this.scrubber = document.createElement('input');
    this.scrubber.type = 'range';
    this.scrubber.className = 'timeline-scrubber';
    this.scrubber.min = '0';
    this.scrubber.max = '300';
    this.scrubber.step = '1';
    this.scrubber.addEventListener('input', () => {
      this.store.setPlaying(false);
      this.store.setTimelineProgress(Number(this.scrubber.value) / 100);
    });

    const markers = document.createElement('div');
    markers.className = 'stage-markers';
    for (const st of STAGES) {
      const btn = document.createElement('button');
      btn.className = 'stage-btn';
      btn.textContent = st.label;
      btn.addEventListener('click', () => {
        this.store.setPlaying(false);
        this.store.setTimelineProgress(st.progress);
      });
      this.stageBtns.push(btn);
      markers.appendChild(btn);
    }

    trackWrap.append(this.scrubber, markers);

    const right = document.createElement('div');
    right.className = 'timeline-right';
    const spark = document.createElement('div');
    spark.className = 'sparkline-box';
    spark.title = 'Real-time 3D Estimated Wirelength trajectory across placement stages';
    spark.innerHTML = `
      <svg width="64" height="22" viewBox="0 0 64 22">
        <path data-spark-path fill="none" stroke="var(--accent)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        <circle data-spark-dot r="2.8" fill="var(--good)" stroke="var(--bg-surface)" stroke-width="1" />
      </svg>
    `;
    this.sparkPath = spark.querySelector('[data-spark-path]') as SVGPathElement;
    this.sparkDot = spark.querySelector('[data-spark-dot]') as SVGCircleElement;
    this.sparkText = document.createElement('span');
    spark.appendChild(this.sparkText);
    right.appendChild(spark);

    this.el.append(controls, trackWrap, right);
  }

  private sync(): void {
    const s = this.store.getState();
    this.playBtn.textContent = s.isPlaying ? 'Pause' : 'Play';
    if (document.activeElement !== this.scrubber) {
      this.scrubber.value = String(Math.round(s.timelineProgress * 100));
    }

    const nearest = Math.round(s.timelineProgress);
    this.stageBtns.forEach((btn, idx) => {
      btn.classList.toggle('active', idx === nearest);
    });

    const iter = Math.round((s.timelineProgress / 3) * 650);
    this.sparkText.textContent = `Iter ${iter} / 650`;

    // Plot real stageWirelengths3D for active profile
    const wls = s.dataset.profiles[s.activeProfileIdx]?.stageWirelengths3D ?? [1, 2, 2, 2];
    const minW = Math.min(...wls);
    const maxW = Math.max(...wls);
    const span = Math.max(1, maxW - minW);
    const mapX = (stage: number) => 4 + (stage / 3) * 56;
    const mapY = (val: number) => 18 - ((val - minW) / span) * 14;

    const d = wls.map((v, i) => `${i === 0 ? 'M' : 'L'}${mapX(i).toFixed(1)},${mapY(v).toFixed(1)}`).join(' ');
    this.sparkPath.setAttribute('d', d);

    const p = Math.max(0, Math.min(3, s.timelineProgress));
    const iA = Math.min(2, Math.floor(p));
    const iB = Math.min(3, iA + 1);
    const frac = p - iA;
    const curVal = wls[iA] * (1 - frac) + wls[iB] * frac;
    this.sparkDot.setAttribute('cx', mapX(p).toFixed(1));
    this.sparkDot.setAttribute('cy', mapY(curVal).toFixed(1));
  }
}
