"""Copies the option data from the job that ran strangers' code, keeping only what it's supposed to contain.

    python tools/check_data.py incoming data
"""
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

source, target = Path(sys.argv[1]), Path(sys.argv[2])
shutil.rmtree(target, ignore_errors=True)
kept = {"options": set(), "names": set()}
for kind, found in kept.items():
    (target / kind).mkdir(parents=True)
    for path in (source / kind).iterdir():
        data = path.read_bytes() if path.is_file() and not path.is_symlink() and path.stat().st_size < 40 << 20 else None
        # Files are named after their own content, so a changed one gives itself away.
        if data is None or not re.fullmatch(r"[0-9a-f]{16}\.json", path.name) or hashlib.sha256(data).hexdigest()[:16] != path.stem:
            print("left out", path.name)
            continue
        json.loads(data)
        (target / kind / path.name).write_bytes(data)
        found.add(path.stem)


def entry(value):
    good = {}
    for key, limit in (("game", 200), ("wv", 40), ("version", 40), ("error", 300), ("ap", 20)):
        if isinstance(value.get(key), str):
            good[key] = value[key][:limit]
    if type(value.get("try")) is int and 0 <= value["try"] < 1000:
        good["try"] = value["try"]
    if value.get("opt") in kept["options"] and value.get("names") in kept["names"]:
        good |= {"opt": value["opt"], "names": value["names"]}
    return good if "opt" in good or "error" in good else None


manifest = json.loads((source / "manifest.json").read_bytes())
manifest = {sha: e for sha, v in manifest.items() if re.fullmatch(r"[0-9a-f]{64}", sha) and isinstance(v, dict) and (e := entry(v))}
core = json.loads((source / "core.json").read_bytes())
core = {"ap": re.fullmatch(r"\d+\.\d+\.\d+", core["ap"])[0], "games": {str(n)[:200]: e for n, v in core["games"].items() if (e := entry(v))}}
if len(core["games"]) < 40:
    raise SystemExit(f"Only {len(core['games'])} of Archipelago's own games came through, so nothing was published.")
used = {k: {v.get(f) for v in [*manifest.values(), *core["games"].values()]} for k, f in (("options", "opt"), ("names", "names"))}
for kind in kept:  # nothing points at these any more
    for stem in kept[kind] - used[kind]:
        (target / kind / f"{stem}.json").unlink()
(target / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":"), sort_keys=True), "utf-8")
(target / "core.json").write_text(json.dumps(core, ensure_ascii=False, separators=(",", ":")), "utf-8")
print(len(manifest), "releases,", len(core["games"]), "core games,", len(used["options"]), "option lists")
