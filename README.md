# SiliconTwin 3D

An interactive, browser-native **2D vs. True 3D IC Global Placement Comparative Workbench** built with TypeScript, Vite, and Three.js.

Explore the same netlist in one plane and on two stacked dies. Press Space to play the placement stages, then C to inspect a path. Switch trade-off profiles to compare estimated wirelength and inter-die connections.

> **Demo scope** · Built-in examples use seeded synthetic nets and generated placement snapshots. Playback interpolates stages. Paths and congestion are illustrative estimates, not signoff timing, routed data or a production solver trace. The smaller footprint is a design assumption. Imported JSON stays in your browser.

- **Live Demo:** https://duanxiangliu.github.io/SiliconTwin-3D/
- **Companion Benchmarking Tool:** [AlgoBench](https://github.com/DuanxiangLiu/AlgoBench) (Statistical & Pareto Evaluation Platform)

---

![SiliconTwin 3D showing a synthetic netlist in paired planar and stacked views](preview.png)

## Key Capabilities

1. **Synchronized 2D Baseline vs. True 3D Stacked Viewports**
   - Renders the exact same logical netlist side-by-side in a single-tier planar die (left) and a two-tier stacked die with 50% reduced silicon footprint (right).
   - Driven by a single `THREE.WebGLRenderer` with exact DOM scissor rectangles (`setViewport` / `setScissor`), smart 2D/3D camera sync (pan, zoom, and azimuth stay linked while preserving crisp top-down 2D readability), and smooth 350ms cubic ease-out presets (`ISO`, `Top`, `Side`, `Reset`).
2. **Continuous-Z Relaxation to Tier Assignment Trajectory**
   - Scrub or animate across four physical global placement milestones: **`Init → Global Spread → Tier Assign → Converged`**, paired with a live data-driven wirelength convergence sparkline.
   - Illustrates continuous-Z relaxation (`z ∈ (0, 1)`) before cells discretize onto `Die 0` and `Die 1` while vertical inter-die vias emerge at exact geometric crossing midpoints.
   - Translucent top-tier substrate and an interactive **Top Tier Opacity (X-Ray)** slider keep both tiers legible throughout playback.
3. **Top-5 Critical Path Spotlight with Via-Aligned Routing & Live Signal Flow**
   - Select any critical path (or press `C`) to dim unrelated logic and inspect 2D arched planar detours directly against 3D orthogonal Manhattan routing passing dead-center through the net's shared vertical 3D via, accompanied by constant-velocity signal pulses.
4. **Monotonic Optimization Trade-off Frontier**
   - Switch between 5 balanced operating points along the **Est. Wirelength vs. 3D Interconnects** frontier (`Min Wirelength` to `Min 3D Interconnects`, maintaining ~50/50 Die 0 / Die 1 area utilization) with smooth 450ms layout morphing.
5. **Real-Time Derived Spatial Fields, Colorbar Legends & Region Cut Diagnostics**
   - Toggle **Routing Congestion**, **Inter-Die Density**, and **Area Density** with dynamic calibrated colorbar legends—all computed live from active `Float32Array` coordinate buffers.
   - Click any instance for bidirectional cross-viewport highlighting, **`Shift + Drag`** for region cut statistics, or click **`PNG`** to export a clean dual-viewport comparison snapshot.
6. **Open Data Pipeline (`Bookshelf → JSON`)**
   - Includes a zero-dependency Python converter (`scripts/bookshelf_to_json.py`) to load standard Bookshelf benchmarks (`.nodes`, `.nets`, `.pl`) directly into the browser, and exports JSON snapshots aligned with **AlgoBench** summary metrics.

---

## Data Transparency & Modeling Assumptions

To keep the web workbench zero-install and deterministic while avoiding misleading random visuals:

- **Built-in Benchmarks (`SoC-Core 3K`, `AI-Tile 6K`)** are clearly labeled as **Physics-Informed Synthetic Benchmarks**. They are generated deterministically (Mulberry32 PRNG) using a Rent's-Rule hierarchical SoC topology (macros, clustered standard cells, ~76% intra-cluster nets, ~24% inter-cluster/inter-tier buses, and 5 multi-hop critical paths) followed by deterministic grid density spreading.
- **Live metrics:** Every displayed metric—Estimated Wirelength, 3D Interconnect count, Peak Routing Congestion, Silicon Tier Utilization, and via coordinates—is evaluated live from the rendered coordinate arrays and netlist graph.
- **External Benchmarks:** A compatible Bookshelf placement can be converted locally via `scripts/bookshelf_to_json.py` and loaded via **Import JSON**.

---

## Architecture

Clean three-layer decoupling (`core` / `renderer` / `ui`) with zero framework overhead in the WebGL frame loop:

```text
SiliconTwin-3D/
├── src/
│   ├── core/                # Pure TypeScript (zero DOM / Three.js dependency)
│   │   ├── types.ts         # SoA Float32Array buffers, Netlist & Export Schema
│   │   ├── prng.ts          # Deterministic Mulberry32 PRNG
│   │   ├── netlistGen.ts    # Rent's-Rule hierarchical SoC netlist generator
│   │   ├── trajectoryGen.ts # 4-stage 2D/3D relaxation & 5-point monotonic Trade-off builder
│   │   ├── metrics.ts       # Live Wirelength, 3D Via & 20x20 spatial field evaluator
│   │   └── ioSchema.ts      # JSON validation, import & AlgoBench-aligned export
│   ├── renderer/            # Three.js dual-viewport engine
│   │   ├── OrbitCamera.ts   # Z-up spherical controller (gimbal-lock-free pan + 350ms presets)
│   │   ├── LayoutScene.ts   # Independent Die 0/Die 1 InstancedMeshes, via-aligned routes & pulses
│   │   └── ViewportEngine.ts # Single-renderer scissor loop, raycasting, Shift+Drag cut & PNG export
│   ├── store/
│   │   └── workbenchStore.ts # Typed reactive state store & zero-GC 450ms profile morphing
│   └── ui/                  # Modular industrial CAD interface (Light & Dark themes)
│       ├── escapeHtml.ts    # Safe escaping for EDA/Verilog bus & instance names
│       ├── TopBar.ts
│       ├── KpiStrip.ts
│       ├── SidePanel.ts     # In-place DOM patching (zero slider rebuild stutter)
│       ├── TimelineBar.ts   # Real stage wirelength convergence sparkline
│       └── Overlays.ts      # Pooled 3D badges, Field Colorbar Legend & Shortcut Modal
├── scripts/
│   └── bookshelf_to_json.py # Zero-dependency Bookshelf (.nodes/.nets/.pl) converter
└── .github/workflows/
    └── deploy.yml           # Automated GitHub Pages CI/CD
```

---

## Quick Start

### Local Development

```bash
npm install
npm run dev
```

### Production Build & Typecheck

```bash
npm run build
npm run preview
```

### Converting a Bookshelf Benchmark

```bash
python3 scripts/bookshelf_to_json.py \
  --nodes design.nodes \
  --nets design.nets \
  --pl design_2d.pl \
  --pl3d design_3d.pl \
  --max-instances 4000 \
  --output design_silicontwin.json
```

*(If `--pl3d` is omitted, the script generates a balanced two-tier folded counterpart from the 2D placement so standard 2D Bookshelf benchmarks can be explored immediately.)*

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause 4-stage placement trajectory |
| `1` – `4` | Jump to `Init`, `Global Spread`, `Tier Assign`, or `Converged` |
| `C` | Cycle Top-5 Critical Path Spotlight |
| `I` / `T` / `S` / `R` | Smooth camera preset: `ISO` / `Top` / `Side` / `Reset` |
| `P` | Toggle full-screen Presentation Mode |
| `?` | Open Controls & Keyboard Shortcuts overlay |
| `Shift + Drag` | Region box-cut analysis in either viewport |
| `Esc` | Close modal, exit Presentation Mode, or clear active selection |

---
