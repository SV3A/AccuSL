# /// script
# requires-python = ">=3.10"
# dependencies = ["pyroomacoustics>=0.7", "numpy", "matplotlib"]
# ///
"""Cross-check the planner's reflectogram with pyroomacoustics (image-source method).

Reads either
  * a planner project (.json saved with "Save"), or
  * a simulation export (.json from "Export paths" in the analysis window),
builds the same room in pyroomacoustics (polygon floor plan extruded to the ceiling height,
octave-band wall/floor/ceiling materials as set on the room in the planner, unless --walls,
--wall, --floor or --ceiling override them; air absorption), puts a source at each speaker's
acoustic centre and a microphone at the listener's ear, and lists the image sources that
reach the ear: delay after the direct sound and level per octave band.

Only the room shell is modelled. Furniture, absorbers and reference shapes are ignored, and
the sources are omnidirectional, so the levels are purely geometric (spreading, surface
absorption, air absorption).

Given a simulation export, it also matches every path against the planner's result and
reports the differences. Export with "Empty room" ticked for a like-for-like comparison;
the planner's speaker directivity is taken out using the exported dir_rel_db.

Usage (uv installs the dependencies on first run):
  uv run tools/pra_check.py listening-room.json
  uv run tools/pra_check.py listening-room-sim-paths-empty.json      # compare
  uv run tools/pra_check.py room.json --order 4 --tmax 40 --walls plaster --wall "Left wall=glass"
  uv run tools/pra_check.py room.json --plot etc.png --csv paths.csv
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import sys
from dataclasses import dataclass, field

import numpy as np
import pyroomacoustics as pra

C = 343.0  # m/s, as in the planner (34300 cm/s)
BANDS = [125, 250, 500, 1000, 2000, 4000, 8000]
BAND_LABELS = ["125", "250", "500", "1k", "2k", "4k", "8k"]

# Same table as SIM.MATERIALS in js/sim.js (energy absorption per octave band).
MATERIALS = {
    "drywall": [0.29, 0.10, 0.05, 0.04, 0.07, 0.09, 0.09],
    "plaster": [0.01, 0.01, 0.02, 0.02, 0.02, 0.03, 0.03],
    "brick": [0.03, 0.03, 0.03, 0.04, 0.05, 0.07, 0.07],
    "woodpanel": [0.28, 0.22, 0.17, 0.09, 0.10, 0.11, 0.11],
    "glass": [0.35, 0.25, 0.18, 0.12, 0.07, 0.04, 0.04],
    "curtain": [0.14, 0.35, 0.55, 0.72, 0.70, 0.65, 0.65],
    "woodfloor": [0.15, 0.11, 0.10, 0.07, 0.06, 0.07, 0.07],
    "tiles": [0.01, 0.01, 0.015, 0.02, 0.02, 0.02, 0.02],
    "carpet": [0.02, 0.06, 0.14, 0.37, 0.60, 0.65, 0.65],
    "acoustictile": [0.50, 0.70, 0.60, 0.70, 0.70, 0.50, 0.50],
}
AIR_PLANNER = [0.0004, 0.0013, 0.0027, 0.0047, 0.0099, 0.0297, 0.105]  # dB/m, SIM.AIR in js/sim.js
DEFAULT_MATS = {"wallDefault": "drywall", "floor": "woodfloor", "ceiling": "drywall", "wall": {}}


# ---------------------------------------------------------------------------- project model
@dataclass
class Speaker:
    id: str
    name: str
    pos: np.ndarray  # metres


@dataclass
class Scene:
    name: str
    vertices: list[tuple[float, float]]  # cm, as in the project
    wall_names: list[str]
    height: float  # cm
    speakers: list[Speaker]
    ear: np.ndarray  # metres
    listener_name: str
    mats: dict = field(default_factory=lambda: json.loads(json.dumps(DEFAULT_MATS)))


def wall_name(names: list, i: int) -> str:
    return (names[i] if i < len(names) and names[i] else f"Wall {i + 1}")


def speaker_source(o: dict) -> np.ndarray:
    """Acoustic centre: front face centre at tweeter height (same as M.source in model.js)."""
    yaw = math.radians(o.get("yaw", 0))
    half = o.get("d", 25) / 2
    x = o["x"] + math.cos(yaw) * half
    y = o["y"] + math.sin(yaw) * half
    z = o.get("z", 85) + o.get("tweeter", 25)
    return np.array([x, y, z]) / 100.0


def load_scene(project: dict, listener_id: str | None) -> Scene:
    room = project["room"]
    objs = [o for o in project.get("objects", []) if o.get("visible", True) is not False]
    spk = [Speaker(o["id"], o.get("name", o["id"]), speaker_source(o)) for o in objs if o.get("type") == "speaker"]
    lis = [o for o in objs if o.get("type") == "listener"]
    if not spk:
        sys.exit("No visible speaker in the project.")
    if not lis:
        sys.exit("No visible listener in the project.")
    pair_l = (project.get("settings", {}).get("pair", {}) or {}).get("l")
    L = next((o for o in lis if o["id"] == listener_id), None) or next((o for o in lis if o["id"] == pair_l), None) or lis[0]
    return Scene(
        name=project.get("name", "Room"),
        vertices=[(v["x"], v["y"]) for v in room["vertices"]],
        wall_names=room.get("wallNames", []) or [],
        height=room.get("height", 250),
        speakers=spk,
        ear=np.array([L["x"], L["y"], L.get("z", 115)]) / 100.0,
        listener_name=L.get("name", "Listener"),
        mats=room_mats(room),
    )


def room_mats(room: dict) -> dict:
    """Surface materials stored on the project's room (wallMats per wall, floorMat, ceilingMat), as SIM.roomMats does."""
    return {
        "wallDefault": "drywall",
        "floor": room.get("floorMat") or "woodfloor",
        "ceiling": room.get("ceilingMat") or "drywall",
        "wall": {str(i): k for i, k in enumerate(room.get("wallMats") or []) if k},
    }


def material_for(scene: Scene, kind: str, i: int | None = None) -> tuple[str, list[float]]:
    m = scene.mats
    if kind == "wall":
        key = (m.get("wall") or {}).get(str(i)) or m.get("wallDefault") or "drywall"
    else:
        key = m.get(kind) or DEFAULT_MATS[kind]
    if key not in MATERIALS:
        sys.exit(f"Unknown material '{key}'. Known: {', '.join(MATERIALS)}")
    return key, MATERIALS[key]


def pra_material(key: str, coeffs: list[float]) -> pra.Material:
    return pra.Material(energy_absorption={"description": key, "coeffs": coeffs, "center_freqs": BANDS})


def seg_dist(p, a, b) -> float:
    p, a, b = map(np.asarray, (p, a, b))
    ab = b - a
    t = np.clip(np.dot(p - a, ab) / max(np.dot(ab, ab), 1e-12), 0, 1)
    return float(np.linalg.norm(p - (a + t * ab)))


# ---------------------------------------------------------------------------- pyroomacoustics
@dataclass
class Path:
    speaker: str
    order: int
    last: str  # surface of the last bounce ("" for the direct sound)
    delay_ms: float
    length_m: float
    db: list[float]  # geometric level re direct, per band
    extra_m: float = 0.0  # path length minus direct distance


def build_room(scene: Scene, order: int) -> tuple[pra.Room, list[str]]:
    V = np.array(scene.vertices, dtype=float) / 100.0  # (N, 2)
    n = len(V)
    area = 0.5 * sum(V[i, 0] * V[(i + 1) % n, 1] - V[(i + 1) % n, 0] * V[i, 1] for i in range(n))
    idx = list(range(n)) if area > 0 else list(range(n))[::-1]  # pyroomacoustics wants counter-clockwise
    corners = V[idx].T
    # Material per pyroomacoustics wall i (between corners i and i+1) = planner wall with the same segment.
    mats = []
    for k in range(n):
        a, b = corners[:, k], corners[:, (k + 1) % n]
        mid = (a + b) / 2
        j = min(range(n), key=lambda w: seg_dist(mid, V[w], V[(w + 1) % n]))
        mats.append(pra_material(*material_for(scene, "wall", j)))
    room = pra.Room.from_corners(
        corners, fs=48000, max_order=order, materials=mats, air_absorption=True, temperature=20, humidity=50
    )
    room.extrude(scene.height / 100.0, materials={
        "floor": pra_material(*material_for(scene, "floor")),
        "ceiling": pra_material(*material_for(scene, "ceiling")),
    })
    # Name each pyroomacoustics wall after the planner surface it corresponds to.
    names = []
    for w in room.walls:
        if w.name in ("floor", "ceiling"):
            names.append(w.name.capitalize())
            continue
        cxy = np.asarray(w.corners).mean(axis=1)[:2]
        j = min(range(n), key=lambda q: seg_dist(cxy, V[q], V[(q + 1) % n]))
        names.append(wall_name(scene.wall_names, j))
    for s in scene.speakers:
        room.add_source(s.pos.tolist())
    room.add_microphone(scene.ear.tolist())
    room.image_source_model()
    return room, names


PRA_AIR_DB = [0.0] * len(BANDS)  # filled in by pra_paths: pyroomacoustics' air absorption in dB/m


def pra_paths(scene: Scene, order: int, tmax_ms: float) -> list[Path]:
    room, names = build_room(scene, order)
    air = np.asarray(room.air_absorption)[: len(BANDS)]  # energy attenuation per metre
    PRA_AIR_DB[:] = [float(10 * math.log10(math.e) * a) for a in air]
    out: list[Path] = []
    for si, (spk, src) in enumerate(zip(scene.speakers, room.sources)):
        vis = np.asarray(room.visibility[si])[0].astype(bool)
        direct = float(np.linalg.norm(spk.pos - scene.ear))
        for k in np.flatnonzero(vis):
            pos = src.images[:, k]
            d = float(np.linalg.norm(pos - scene.ear))
            delay = (d - direct) / C * 1000
            if delay > tmax_ms + 1e-6:
                continue
            damp = np.asarray(src.damping)[: len(BANDS), k]  # amplitude reflection factor per band
            db = [
                float(20 * math.log10(max(damp[b], 1e-12)) - 20 * math.log10(d / direct) - 10 * math.log10(math.e) * air[b] * (d - direct))
                for b in range(len(BANDS))
            ]
            o = int(src.orders[k])
            last = names[int(src.walls[k])] if o > 0 and int(src.walls[k]) >= 0 else ""
            out.append(Path(spk.name, o, last, delay, d, db, d - direct))
    out.sort(key=lambda p: (p.delay_ms, p.speaker))
    return out


# ---------------------------------------------------------------------------- comparison
def compare(paths: list[Path], export: dict, tmax_ms: float) -> int:
    sim = [p for p in export["paths"] if p["delay_ms"] <= tmax_ms + 1e-6]
    diffracted = [p for p in sim if p.get("diffracted")]
    sim = [p for p in sim if not p.get("diffracted")]
    if diffracted:
        print(f"\nLeaving out {len(diffracted)} planner paths bent round an edge (diffraction); pyroomacoustics has no diffraction.")
    if not export["settings"].get("empty"):
        print("\nNote: the export was made without 'Empty room', so the planner's paths include desks and absorbers;"
              "\n      paths changed or blocked by them will show up as differences.\n")
    planner_air = export.get("air_db_per_m") or AIR_PLANNER
    used = set()
    rows, missing_in_pra = [], []
    for s in sim:
        geo = [d - r for d, r in zip(s["db"], s["dir_rel_db"])]
        last = s["route"][-1] if s["route"] else ""
        best, bd = None, 0.02  # ms
        for i, p in enumerate(paths):
            if i in used or p.speaker != s["speaker"] or p.order != s["order"] or p.last != last:
                continue
            dd = abs(p.delay_ms - s["delay_ms"])
            if dd <= bd:
                best, bd = i, dd
        if best is None:
            missing_in_pra.append(s)
            continue
        used.add(best)
        p = paths[best]
        # The two programs use different air-absorption tables; take that part out so the
        # remaining difference is about geometry and surfaces only.
        air_fix = [(planner_air[b] - PRA_AIR_DB[b]) * p.extra_m for b in range(len(BANDS))]
        rows.append((s, p, geo, [a - b + f for a, b, f in zip(geo, p.db, air_fix)], [a - b for a, b in zip(geo, p.db)]))
    extra_in_pra = [p for i, p in enumerate(paths) if i not in used]

    print(f"\nMatched {len(rows)} of {len(sim)} planner paths (same speaker, order, last surface, delay within 0.02 ms).")
    if rows:
        dts = [abs(r[0]["delay_ms"] - r[1].delay_ms) for r in rows]
        dl = np.array([r[3] for r in rows])
        raw = np.array([r[4] for r in rows])
        print(f"Delay difference: max {max(dts) * 1000:.1f} µs")
        print("Level difference planner − pyroomacoustics (geometric, dB):")
        print("                        " + "".join(f"{b:>7}" for b in BAND_LABELS))
        print("  max|·| as computed    " + "".join(f"{v:7.2f}" for v in np.abs(raw).max(axis=0)))
        print("  air absorption, dB/m  planner " + " ".join(f"{v:.4f}" for v in planner_air))
        print("                        pyroom  " + " ".join(f"{v:.4f}" for v in PRA_AIR_DB))
        print("  mean, same air        " + "".join(f"{v:7.2f}" for v in dl.mean(axis=0)))
        print("  max|·|, same air      " + "".join(f"{v:7.2f}" for v in np.abs(dl).max(axis=0)))
        worst = sorted(rows, key=lambda r: -max(abs(x) for x in r[3]))[:5]
        if max(abs(x) for x in worst[0][3]) > 0.05:
            print("  largest differences (same air):")
            for s, p, g, d, _ in worst:
                print(f"    {s['speaker']:<12} {s['delay_ms']:7.2f} ms  {' → '.join(s['route']) or 'Direct':<40} "
                      + " ".join(f"{x:+.2f}" for x in d))
    if missing_in_pra:
        print(f"\n{len(missing_in_pra)} planner paths not found in pyroomacoustics:")
        for s in missing_in_pra[:15]:
            print(f"  {s['speaker']:<12} {s['delay_ms']:7.2f} ms  order {s['order']}  {' → '.join(s['route'])}")
    if extra_in_pra:
        print(f"\n{len(extra_in_pra)} pyroomacoustics paths not in the planner:")
        for p in extra_in_pra[:15]:
            print(f"  {p.speaker:<12} {p.delay_ms:7.2f} ms  order {p.order}  last bounce {p.last}")
    ok = not missing_in_pra and not extra_in_pra and (not rows or float(np.abs(np.array([r[3] for r in rows])).max()) < 0.1)
    print("\nResult: " + ("MATCH" if ok else "DIFFERENCES (see above)"))
    return 0 if ok else 1


# ---------------------------------------------------------------------------- output
def print_paths(paths: list[Path], top: int, band: int | None) -> None:
    refl = [p for p in paths if p.order > 0]
    key = (lambda p: p.db[band]) if band is not None else (lambda p: 10 * math.log10(sum(10 ** (x / 10) for x in p.db) / len(p.db)))
    refl.sort(key=key, reverse=True)
    what = f"at {BAND_LABELS[band]} Hz" if band is not None else "averaged over all bands"
    print(f"\nStrongest {min(top, len(refl))} of {len(refl)} reflections {what} (geometric level, dB re direct; omni sources):")
    print(f"  {'speaker':<12}{'delay ms':>9}{'order':>6}  {'last bounce':<16}" + "".join(f"{b:>7}" for b in BAND_LABELS))
    for p in refl[:top]:
        print(f"  {p.speaker:<12}{p.delay_ms:9.2f}{p.order:6d}  {p.last:<16}" + "".join(f"{x:7.1f}" for x in p.db))


def write_csv(paths: list[Path], fn: str) -> None:
    with open(fn, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["speaker", "order", "last_bounce", "delay_ms", "length_m"] + [f"db_{b}" for b in BANDS])
        for p in paths:
            w.writerow([p.speaker, p.order, p.last, f"{p.delay_ms:.4f}", f"{p.length_m:.4f}"] + [f"{x:.3f}" for x in p.db])
    print(f"Wrote {fn}")


def plot(paths: list[Path], export: dict | None, fn: str, band: int, tmax: float, title: str) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig, ax = plt.subplots(figsize=(10, 4.2))
    for p in paths:
        ax.vlines(p.delay_ms, -60, p.db[band], color="#1971c2", lw=1.4, alpha=0.8)
    ax.plot([], [], color="#1971c2", lw=1.4, label="pyroomacoustics (geometric)")
    if export:
        for s in export["paths"]:
            if s["delay_ms"] <= tmax:
                g = s["db"][band] - s["dir_rel_db"][band]
                ax.plot(s["delay_ms"], g, "o", mfc="none", mec="#d9480f", ms=5)
        ax.plot([], [], "o", mfc="none", mec="#d9480f", label="planner (directivity removed)")
    ax.set_xlim(-0.5, tmax)
    ax.set_ylim(-40, 2)
    ax.set_xlabel("ms after the direct sound")
    ax.set_ylabel("dB re direct")
    ax.set_title(f"{title} · {BAND_LABELS[band]} Hz band")
    ax.grid(alpha=0.3)
    ax.legend(loc="upper right")
    fig.tight_layout()
    fig.savefig(fn, dpi=130)
    print(f"Wrote {fn}")


# ---------------------------------------------------------------------------- main
def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__.split("Usage")[1] if "Usage" in __doc__ else None)
    ap.add_argument("input", help="planner project .json or simulation export .json")
    ap.add_argument("--order", type=int, help="highest reflection order (default: from the export, else 3)")
    ap.add_argument("--tmax", type=float, help="ignore paths arriving later than this many ms after the direct sound (default: from the export, else 100)")
    ap.add_argument("--listener", help="listener id (default: the export's, the analysis pair's, or the first one)")
    ap.add_argument("--walls", help=f"material for all walls ({', '.join(MATERIALS)})")
    ap.add_argument("--wall", action="append", default=[], metavar="NAME=MATERIAL", help="material for one wall, by name or number (1-based); repeatable")
    ap.add_argument("--floor", help="floor material")
    ap.add_argument("--ceiling", help="ceiling material")
    ap.add_argument("--band", default="2k", help="band for sorting and plotting: 125 … 8k, or 'all' (default 2k)")
    ap.add_argument("--top", type=int, default=20, help="how many reflections to list (default 20)")
    ap.add_argument("--csv", help="write all paths to this CSV file")
    ap.add_argument("--plot", help="write a reflectogram PNG (with the planner's paths when given an export)")
    ap.add_argument("--no-compare", action="store_true", help="with an export: only list pyroomacoustics' paths")
    args = ap.parse_args()

    with open(args.input) as f:
        data = json.load(f)
    export = data if data.get("format") == "roomplanner.sim-paths.v1" else None
    project = export["project"] if export else data
    settings = export["settings"] if export else {}

    scene = load_scene(project, args.listener or settings.get("listener"))
    if export and settings.get("mats"):
        scene.mats = json.loads(json.dumps(settings["mats"]))
        scene.mats.setdefault("wall", {})
    if args.walls:
        scene.mats["wallDefault"] = args.walls
        scene.mats["wall"] = {}
    for spec in args.wall:
        name, _, mat = spec.partition("=")
        n = len(scene.vertices)
        idx = next((i for i in range(n) if wall_name(scene.wall_names, i).lower() == name.strip().lower()), None)
        if idx is None and name.strip().isdigit() and 1 <= int(name) <= n:
            idx = int(name) - 1
        if idx is None:
            sys.exit(f"No wall called '{name}'. Walls: {', '.join(wall_name(scene.wall_names, i) for i in range(n))}")
        scene.mats["wall"][str(idx)] = mat.strip()
    if args.floor:
        scene.mats["floor"] = args.floor
    if args.ceiling:
        scene.mats["ceiling"] = args.ceiling
    order = args.order if args.order is not None else settings.get("order", 3)
    tmax = args.tmax if args.tmax is not None else settings.get("tmax", 100)
    band = None if args.band == "all" else BAND_LABELS.index(args.band)

    n = len(scene.vertices)
    print(f"{scene.name}: {n} walls, ceiling {scene.height:g} cm, order {order}, paths up to {tmax:g} ms; pyroomacoustics {pra.__version__}")
    print("Materials: " + ", ".join(f"{wall_name(scene.wall_names, i)} {material_for(scene, 'wall', i)[0]}" for i in range(n))
          + f", Floor {material_for(scene, 'floor')[0]}, Ceiling {material_for(scene, 'ceiling')[0]}")
    for s in scene.speakers:
        print(f"Source {s.name}: ({s.pos[0] * 100:.1f}, {s.pos[1] * 100:.1f}, {s.pos[2] * 100:.1f}) cm   "
              f"→ {scene.listener_name} ({scene.ear[0] * 100:.1f}, {scene.ear[1] * 100:.1f}, {scene.ear[2] * 100:.1f}) cm, "
              f"direct {np.linalg.norm(s.pos - scene.ear) * 100:.1f} cm")

    paths = pra_paths(scene, order, tmax)
    print_paths(paths, args.top, band)
    if args.csv:
        write_csv(paths, args.csv)
    if args.plot:
        plot(paths, export if not args.no_compare else None, args.plot, band if band is not None else 4, tmax, scene.name)
    if export and not args.no_compare:
        return compare(paths, export, tmax)
    return 0


if __name__ == "__main__":
    sys.exit(main())
