"""Packs each of Archipelago's own games into a zip of its own, so the page can generate with just the ones it needs.

    python tools/build_worlds.py --ap path/to/Archipelago --core data/core.json --out data/worlds

Writes one zip per game folder and index.json: { games: { game: folder }, needs: { folder: [folders it imports] } }.
Nothing here runs the games' code.
"""
import argparse
import json
import re
import zipfile
from pathlib import Path

IN_CORE = {"generic", "_bizhawk", "_sc2common"}  # already in ap-core.zip
SKIP_FOLDERS = {"docs", "test", "tests", "__pycache__"}
SKIP_TYPES = {".pyc", ".pyd", ".so", ".dll", ".exe", ".ogg", ".mp3", ".wav"}


def files_of(folder: Path) -> list[Path]:
    return sorted(f for f in folder.rglob("*") if f.is_file() and f.suffix.lower() not in SKIP_TYPES and not SKIP_FOLDERS & set(f.relative_to(folder).parts[:-1]))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--ap", required=True)
    p.add_argument("--core", required=True)
    p.add_argument("--out", required=True)
    a = p.parse_args()
    wanted, out = json.loads(Path(a.core).read_text("utf-8"))["games"], Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*"):
        old.unlink()
    folders = {d.name: d for d in sorted((Path(a.ap) / "worlds").iterdir()) if d.is_dir() and d.name not in IN_CORE and any(d.rglob("*.py"))}
    games, needs = {}, {}
    for name, folder in folders.items():
        text = "\n".join(f.read_text("utf-8", "ignore") for f in files_of(folder) if f.suffix == ".py")
        manifest = folder / "archipelago.json"
        said = {json.loads(manifest.read_text("utf-8-sig")).get("game")} if manifest.exists() else set()
        # "game = 'Name'", also when the name is kept in a constant somewhere else in the folder
        said |= {m[2] for m in re.finditer(r"""^\s*\w*(?:game|GAME|Game|NAME|name)\w*\s*(?::[^=\n]+)?=\s*(["'])(.+?)\1""", text, re.M)}
        for game in said & set(wanted):
            if game not in games or manifest.exists():
                games[game] = name
        needs[name] = sorted({m for m in re.findall(r"^\s*(?:from|import)\s+worlds\.(\w+)", text, re.M) if m in folders and m != name})
        with zipfile.ZipFile(out / f"{name}.zip", "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            for f in files_of(folder):
                info = zipfile.ZipInfo(f"{name}/{f.relative_to(folder).as_posix()}", (1980, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                z.writestr(info, f.read_bytes())
    (out / "index.json").write_text(json.dumps({"games": games, "needs": {k: v for k, v in needs.items() if v}}, ensure_ascii=False, separators=(",", ":")), "utf-8")
    size = sum(f.stat().st_size for f in out.glob("*.zip"))
    print(f"{len(games)} of {len(wanted)} games in {len(folders)} zips, {size >> 20} MB")
    if missing := sorted(set(wanted) - set(games)):
        print(f"::warning title=Games the page can't generate::{', '.join(missing)}")


main()
