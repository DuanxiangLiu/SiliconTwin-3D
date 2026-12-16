import { exportDatasetToJson, parseImportedDataset } from '../core/ioSchema';
import { PRESET_CONFIGS } from '../core/netlistGen';
import type { FieldMode, PresetId } from '../core/types';
import type { WorkbenchStore } from '../store/workbenchStore';

const FIELD_MODES: Array<{ id: FieldMode; label: string }> = [
  { id: 'layout', label: 'Layout' },
  { id: 'congestion', label: 'Routing Congestion' },
  { id: 'viaDensity', label: 'Inter-Die Density' },
  { id: 'areaDensity', label: 'Area Density' },
];

export class TopBarView {
  readonly el: HTMLElement;
  private presetSelect!: HTMLSelectElement;
  private importedOption: HTMLOptionElement | null = null;
  private sourcePill!: HTMLElement;
  private fieldBtns = new Map<FieldMode, HTMLButtonElement>();
  private themeBtn!: HTMLButtonElement;
  private drawerBtn!: HTMLButtonElement;
  private fileInput!: HTMLInputElement;

  constructor(private readonly store: WorkbenchStore) {
    this.el = document.createElement('header');
    this.el.className = 'topbar';
    this.buildDom();
    this.sync();
    this.store.subscribe((_s, changed) => {
      if (
        changed.has('dataset') ||
        changed.has('fieldMode') ||
        changed.has('theme') ||
        changed.has('inspector')
      ) {
        this.sync();
      }
    });
  }

  private buildDom(): void {
    const left = document.createElement('div');
    left.className = 'topbar-left';

    const brand = document.createElement('div');
    brand.className = 'brand';
    brand.innerHTML = `<span class="brand-mark">3D</span><span>SiliconTwin 3D</span><span class="brand-badge">v3.2</span>`;

    this.presetSelect = document.createElement('select');
    this.presetSelect.className = 'select-ctrl';
    this.presetSelect.title = 'Select benchmark circuit';
    for (const cfg of Object.values(PRESET_CONFIGS)) {
      const opt = document.createElement('option');
      opt.value = cfg.id;
      opt.textContent = cfg.label;
      this.presetSelect.appendChild(opt);
    }
    this.presetSelect.addEventListener('change', () => {
      const val = this.presetSelect.value as PresetId;
      if (val in PRESET_CONFIGS) {
        this.store.loadPreset(val);
      }
    });

    this.sourcePill = document.createElement('span');
    this.sourcePill.className = 'source-pill';

    left.append(brand, this.presetSelect, this.sourcePill);

    const center = document.createElement('div');
    center.className = 'topbar-center';
    const seg = document.createElement('div');
    seg.className = 'segmented';
    for (const m of FIELD_MODES) {
      const btn = document.createElement('button');
      btn.textContent = m.label;
      btn.addEventListener('click', () => this.store.setFieldMode(m.id));
      this.fieldBtns.set(m.id, btn);
      seg.appendChild(btn);
    }
    center.appendChild(seg);

    const right = document.createElement('div');
    right.className = 'topbar-right';

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = '.json';
    this.fileInput.style.display = 'none';
    this.fileInput.addEventListener('change', () => this.handleImport());

    const importBtn = document.createElement('button');
    importBtn.className = 'btn';
    importBtn.innerHTML = `<span>Import</span><span class="btn-text-optional"> JSON</span>`;
    importBtn.title = 'Import SiliconTwin JSON or Bookshelf converted layout';
    importBtn.addEventListener('click', () => this.fileInput.click());

    const exportBtn = document.createElement('button');
    exportBtn.className = 'btn';
    exportBtn.textContent = 'Export';
    exportBtn.title = 'Export current 2D/3D layout snapshot & AlgoBench summary JSON';
    exportBtn.addEventListener('click', () => this.handleExport());

    const snapBtn = document.createElement('button');
    snapBtn.className = 'btn';
    snapBtn.textContent = 'PNG';
    snapBtn.title = 'Download dual-viewport comparison snapshot (PNG)';
    snapBtn.addEventListener('click', () => this.store.triggerSnapshot());

    this.themeBtn = document.createElement('button');
    this.themeBtn.className = 'btn btn-icon';
    this.themeBtn.title = 'Toggle Light / Dark theme';
    this.themeBtn.addEventListener('click', () => this.store.toggleTheme());

    const presBtn = document.createElement('button');
    presBtn.className = 'btn';
    presBtn.textContent = 'Present';
    presBtn.title = 'Full-screen Presentation Mode (P)';
    presBtn.addEventListener('click', () => this.store.togglePresentationMode());

    const helpBtn = document.createElement('button');
    helpBtn.className = 'btn btn-icon';
    helpBtn.textContent = '?';
    helpBtn.title = 'Controls & Keyboard Shortcuts (?)';
    helpBtn.addEventListener('click', () => this.store.toggleHelp());

    this.drawerBtn = document.createElement('button');
    this.drawerBtn.className = 'btn btn-icon';
    this.drawerBtn.title = 'Toggle Right Inspector Panel';
    this.drawerBtn.addEventListener('click', () => this.store.toggleInspectorCollapsed());

    right.append(this.fileInput, importBtn, exportBtn, snapBtn, this.themeBtn, presBtn, helpBtn, this.drawerBtn);
    this.el.append(left, center, right);
  }

  private handleImport(): void {
    const file = this.fileInput.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const dataset = parseImportedDataset(String(reader.result || ''));
        this.store.loadDataset(dataset);
      } catch (err) {
        alert(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        this.fileInput.value = '';
      }
    };
    reader.readAsText(file);
  }

  private handleExport(): void {
    const s = this.store.getState();
    const json = exportDatasetToJson(s.dataset, s.currentFrame, s.metrics);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${s.dataset.id}_silicontwin.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  private sync(): void {
    const s = this.store.getState();
    if (s.dataset.sourceKind === 'imported') {
      if (!this.importedOption) {
        this.importedOption = document.createElement('option');
        this.importedOption.value = '__imported__';
        this.importedOption.disabled = true;
        this.presetSelect.appendChild(this.importedOption);
      }
      this.importedOption.textContent = `Imported: ${s.dataset.name}`;
      this.presetSelect.value = '__imported__';
    } else {
      if (this.importedOption) {
        this.importedOption.remove();
        this.importedOption = null;
      }
      this.presetSelect.value = s.presetId;
    }

    this.sourcePill.textContent =
      s.dataset.sourceKind === 'synthetic' ? 'Synthetic demo' : `Imported: ${s.dataset.name}`;

    for (const [id, btn] of this.fieldBtns) {
      btn.classList.toggle('active', s.fieldMode === id);
    }

    this.themeBtn.textContent = s.theme === 'light' ? 'Dark' : 'Light';
    this.drawerBtn.textContent = s.inspectorCollapsed ? '◧' : '◨';
  }
}
