#!/usr/bin/env python3
"""
Convert standard Bookshelf EDA placement benchmarks (.nodes, .nets, .pl) into
the SiliconTwin 3D JSON schema (with AlgoBench-aligned summary metrics).

Zero third-party dependencies (Python 3.8+ standard library only).

Example:
    python3 scripts/bookshelf_to_json.py \
        --nodes adaptec1.nodes \
        --nets adaptec1.nets \
        --pl adaptec1.pl \
        --pl3d adaptec1_3d.pl \
        --max-instances 5000 \
        --output adaptec1_silicontwin.json

If --pl3d is omitted, the script constructs a balanced 2-tier folded 3D projection
from the 2D coordinates so any standard 2D Bookshelf benchmark can be immediately
explored in SiliconTwin 3D.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import pathlib
import re
from typing import Dict, List, Optional, Tuple


GRID_RES = 20
INTER_DIE_VIA_OVERHEAD_UM = 6.0


def parse_nodes(path: pathlib.Path) -> Dict[str, Tuple[float, float, bool]]:
    nodes: Dict[str, Tuple[float, float, bool]] = {}
    with path.open("r", encoding="utf-8", errors="ignore") as f:
        for line in f:
            s = line.strip()
            if not s or s.startswith("#") or s.startswith("UCLA") or s.startswith("Num"):
                continue
            parts = s.split()
            if len(parts) < 3:
                continue
            name = parts[0]
            try:
                w = float(parts[1])
                h = float(parts[2])
            except ValueError:
                continue
            is_terminal = len(parts) >= 4 and ("terminal" in parts[3].lower())
            nodes[name] = (w, h, is_terminal)
    return nodes


def parse_pl(path: pathlib.Path) -> Dict[str, Tuple[float, float, Optional[float]]]:
    coords: Dict[str, Tuple[float, float, Optional[float]]] = {}
    tier_re = re.compile(r"tier\s*=\s*([01](?:\.\d+)?)", re.IGNORECASE)
    with path.open("r", encoding="utf-8", errors="ignore") as f:
        for line in f:
            s = line.strip()
            if not s or s.startswith("#") or s.startswith("UCLA"):
                continue
            parts = s.split()
            if len(parts) < 3:
                continue
            name = parts[0]
            try:
                x = float(parts[1])
                y = float(parts[2])
            except ValueError:
                continue
            z_val: Optional[float] = None
            if len(parts) >= 4:
                try:
                    cand = float(parts[3])
                    if 0.0 <= cand <= 1.0:
                        z_val = cand
                except ValueError:
                    pass
            m = tier_re.search(s)
            if m:
                z_val = float(m.group(1))
            coords[name] = (x, y, z_val)
    return coords


def parse_nets(path: pathlib.Path, valid_names: set[str], max_nets: int) -> List[Tuple[str, List[str]]]:
    nets: List[Tuple[str, List[str]]] = []
    cur_name = ""
    cur_pins: List[str] = []
    expected = 0

    with path.open("r", encoding="utf-8", errors="ignore") as f:
        for line in f:
            s = line.strip()
            if not s or s.startswith("#") or s.startswith("UCLA") or s.startswith("Num"):
                continue
            if s.startswith("NetDegree"):
                if len(cur_pins) >= 2:
                    nets.append((cur_name or f"net_{len(nets)}", cur_pins))
                    if len(nets) >= max_nets:
                        break
                parts = s.split()
                try:
                    expected = int(parts[2])
                except (IndexError, ValueError):
                    expected = 0
                cur_name = parts[3] if len(parts) >= 4 else f"net_{len(nets)}"
                cur_pins = []
            elif expected > 0:
                pin_name = s.split()[0]
                if pin_name in valid_names and pin_name not in cur_pins:
                    cur_pins.append(pin_name)

    if len(cur_pins) >= 2 and len(nets) < max_nets:
        nets.append((cur_name or f"net_{len(nets)}", cur_pins))
    return nets


def convert_bookshelf(
    nodes_path: pathlib.Path,
    nets_path: pathlib.Path,
    pl_path: pathlib.Path,
    pl3d_path: Optional[pathlib.Path],
    max_instances: int,
    target_die_3d: float,
    benchmark_name: str,
) -> dict:
    raw_nodes = parse_nodes(nodes_path)
    raw_pl2d = parse_pl(pl_path)
    raw_pl3d = parse_pl(pl3d_path) if pl3d_path else {}

    common = [name for name in raw_nodes if name in raw_pl2d]
    if not common:
        raise ValueError("No overlapping instance names found between .nodes and .pl files.")

    areas = sorted((raw_nodes[name][0] * raw_nodes[name][1], name) for name in common)
    median_area = areas[len(areas) // 2][0]
    macro_threshold = max(median_area * 8.0, 1e-6)

    macros = [name for area, name in areas if area >= macro_threshold or raw_nodes[name][2]]
    macro_set = set(macros)
    std_cells = [name for _, name in areas if name not in macro_set]

    selected = list(macros[: min(len(macros), max(16, max_instances // 20))])
    remain = max(0, max_instances - len(selected))
    if len(std_cells) <= remain:
        selected.extend(std_cells)
    elif remain > 0:
        stride = len(std_cells) / remain
        selected.extend(std_cells[int(i * stride)] for i in range(remain))

    name_to_id = {name: idx for idx, name in enumerate(selected)}

    xs = [raw_pl2d[name][0] + raw_nodes[name][0] * 0.5 for name in selected]
    ys = [raw_pl2d[name][1] + raw_nodes[name][1] * 0.5 for name in selected]
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    span_2d = max(max_x - min_x, max_y - min_y, 1.0)
    cx = 0.5 * (min_x + max_x)
    cy = 0.5 * (min_y + max_y)

    die_size_3d = target_die_3d
    die_size_2d = die_size_3d * math.sqrt(2.0)
    scale_2d = (die_size_2d * 0.88) / span_2d

    instances_out = []
    for idx, name in enumerate(selected):
        w_raw, h_raw, _ = raw_nodes[name]
        x2_raw, y2_raw, z2_hint = raw_pl2d[name]
        x2 = (x2_raw + w_raw * 0.5 - cx) * scale_2d
        y2 = (y2_raw + h_raw * 0.5 - cy) * scale_2d

        if name in raw_pl3d:
            x3_raw, y3_raw, z3_raw = raw_pl3d[name]
            x3 = (x3_raw + w_raw * 0.5 - cx) * (scale_2d / math.sqrt(2.0))
            y3 = (y3_raw + h_raw * 0.5 - cy) * (scale_2d / math.sqrt(2.0))
            z3 = z3_raw if z3_raw is not None else (1.0 if idx % 2 else 0.0)
        else:
            x3 = x2 / math.sqrt(2.0)
            y3 = y2 / math.sqrt(2.0)
            z3 = z2_hint if z2_hint is not None else (1.0 if (x2 + y2) > 0 else 0.0)

        instances_out.append({
            "id": idx,
            "name": name,
            "isMacro": name in macro_set,
            "clusterId": idx % 8,
            "width": round(max(1.8, w_raw * scale_2d), 3),
            "height": round(max(1.8, h_raw * scale_2d), 3),
            "x2d": round(x2, 3),
            "y2d": round(y2, 3),
            "x3d": round(x3, 3),
            "y3d": round(y3, 3),
            "z3d": round(z3, 3),
        })

    raw_nets = parse_nets(nets_path, set(selected), max_nets=max(100, len(selected) * 2))
    nets_out = []
    wl2_total = 0.0
    wl3_total = 0.0
    vias_total = 0
    net_lengths = []

    half_2d = die_size_2d * 0.5
    half_3d = die_size_3d * 0.5
    cw2 = die_size_2d / GRID_RES
    cw3 = die_size_3d / GRID_RES
    cong2 = [0.0] * (GRID_RES * GRID_RES)
    cong3 = [0.0] * (GRID_RES * GRID_RES)

    for net_idx, (net_name, pin_names) in enumerate(raw_nets):
        pin_ids = [name_to_id[p] for p in pin_names]
        x2s = [instances_out[p]["x2d"] for p in pin_ids]
        y2s = [instances_out[p]["y2d"] for p in pin_ids]
        x3s = [instances_out[p]["x3d"] for p in pin_ids]
        y3s = [instances_out[p]["y3d"] for p in pin_ids]
        z3s = [instances_out[p]["z3d"] for p in pin_ids]

        min_x2, max_x2 = min(x2s), max(x2s)
        min_y2, max_y2 = min(y2s), max(y2s)
        min_x3, max_x3 = min(x3s), max(x3s)
        min_y3, max_y3 = min(y3s), max(y3s)

        l2 = (max_x2 - min_x2) + (max_y2 - min_y2)
        crosses = (min(z3s) < 0.5) and (max(z3s) >= 0.5) and (max(z3s) - min(z3s) > 0.35)
        span3 = (max_x3 - min_x3) + (max_y3 - min_y3)
        l3 = span3 + (INTER_DIE_VIA_OVERHEAD_UM if crosses else 0.0)
        wl2_total += l2
        wl3_total += l3
        if crosses:
            vias_total += 1
        net_lengths.append((l2, net_idx))

        # 20x20 rectangular routing demand matching src/core/metrics.ts
        gx0_2 = max(0, min(GRID_RES - 1, int((min_x2 + half_2d) / cw2)))
        gx1_2 = max(0, min(GRID_RES - 1, int((max_x2 + half_2d) / cw2)))
        gy0_2 = max(0, min(GRID_RES - 1, int((min_y2 + half_2d) / cw2)))
        gy1_2 = max(0, min(GRID_RES - 1, int((max_y2 + half_2d) / cw2)))
        d2 = (l2 / cw2) / max(1, (gx1_2 - gx0_2 + 1) * (gy1_2 - gy0_2 + 1))
        for gy in range(gy0_2, gy1_2 + 1):
            for gx in range(gx0_2, gx1_2 + 1):
                cong2[gy * GRID_RES + gx] += d2

        gx0_3 = max(0, min(GRID_RES - 1, int((min_x3 + half_3d) / cw3)))
        gx1_3 = max(0, min(GRID_RES - 1, int((max_x3 + half_3d) / cw3)))
        gy0_3 = max(0, min(GRID_RES - 1, int((min_y3 + half_3d) / cw3)))
        gy1_3 = max(0, min(GRID_RES - 1, int((max_y3 + half_3d) / cw3)))
        d3 = (span3 / cw3) / (max(1, (gx1_3 - gx0_3 + 1) * (gy1_3 - gy0_3 + 1)) * 2.0)
        for gy in range(gy0_3, gy1_3 + 1):
            for gx in range(gx0_3, gx1_3 + 1):
                cong3[gy * GRID_RES + gx] += d3

        nets_out.append({
            "id": net_idx,
            "name": net_name,
            "pins": pin_ids,
            "weight": 1.0,
            "isCritical": False,
        })

    net_lengths.sort(reverse=True)
    for _, n_idx in net_lengths[:5]:
        nets_out[n_idx]["isCritical"] = True
        nets_out[n_idx]["weight"] = 3.0

    track_cap = max(12.0, len(instances_out) / 110.0)
    peak_c2 = min(1.4, max(cong2) / track_cap) * 100.0 if cong2 else 0.0
    peak_c3 = min(1.4, max(cong3) / track_cap) * 100.0 if cong3 else 0.0

    reduction_pct = ((wl2_total - wl3_total) / wl2_total * 100.0) if wl2_total > 1e-6 else 0.0
    return {
        "schemaVersion": "silicontwin-3d/v1",
        "exportedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "benchmark": benchmark_name,
        "sourceKind": "imported",
        "dieSize2D": round(die_size_2d, 2),
        "dieSize3D": round(die_size_3d, 2),
        "algoBenchSummary": {
            "wirelength2D": round(wl2_total),
            "wirelength3D": round(wl3_total),
            "wirelengthReductionPct": round(reduction_pct, 2),
            "interDieVias": vias_total,
            "footprintReductionPct": 50.0,
            "peakCongestion2D": round(peak_c2, 2),
            "peakCongestion3D": round(peak_c3, 2),
        },
        "instances": instances_out,
        "nets": nets_out,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Convert Bookshelf benchmark to SiliconTwin 3D JSON")
    parser.add_argument("--nodes", required=True, type=pathlib.Path, help="Path to .nodes file")
    parser.add_argument("--nets", required=True, type=pathlib.Path, help="Path to .nets file")
    parser.add_argument("--pl", required=True, type=pathlib.Path, help="Path to 2D baseline .pl file")
    parser.add_argument("--pl3d", default=None, type=pathlib.Path, help="Optional 3D .pl file with tier z")
    parser.add_argument("--max-instances", default=4000, type=int, help="Max instances to export")
    parser.add_argument("--die-size", default=300.0, type=float, help="Normalized 3D die width/height (um)")
    parser.add_argument("--name", default="", type=str, help="Benchmark display name")
    parser.add_argument("--output", required=True, type=pathlib.Path, help="Output .json path")
    args = parser.parse_args()

    name = args.name or args.nodes.stem
    result = convert_bookshelf(
        nodes_path=args.nodes,
        nets_path=args.nets,
        pl_path=args.pl,
        pl3d_path=args.pl3d,
        max_instances=args.max_instances,
        target_die_3d=args.die_size,
        benchmark_name=name,
    )
    args.output.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(
        f"Exported {len(result['instances'])} instances, {len(result['nets'])} nets, "
        f"{result['algoBenchSummary']['interDieVias']} inter-die vias -> {args.output}"
    )


if __name__ == "__main__":
    main()
