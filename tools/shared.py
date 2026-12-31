"""The .apworld files in shared/, which the repository's owner picked for everyone.

    python tools/shared.py shared store/manifest.json     says how many of them haven't been read yet

Only looks at the files from the outside. Reading the options runs their code, and that's extract_all.py's job.
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path


def package_of(path: Path) -> str | None:
    """The folder inside an .apworld. Archipelago only loads the file if it has the same name."""
    try:
        with zipfile.ZipFile(path) as archive:
            found = {n.split("/")[0] for n in archive.namelist() if n.count("/") == 1 and re.search(r"/__init__\.pyc?$", n)}
    except (zipfile.BadZipFile, OSError):
        return None
    found = [n for n in found if re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.+-]{0,79}", n)]
    return found[0] if len(found) == 1 else None


def shared_files(folder: str | Path) -> list[dict]:
    folder, found = Path(folder), []
    for path in sorted(folder.glob("*")) if folder.is_dir() else []:
        if path.suffix.lower() == ".apworld" and path.is_file() and not path.is_symlink():
            data = path.read_bytes()
            found.append({"path": path, "name": path.name, "sha256": hashlib.sha256(data).hexdigest(), "size": len(data), "package": package_of(path)})
    return found


def unread(files: list[dict], manifest: dict) -> list[dict]:
    from extract_all import TRY
    return [f for f in files if "opt" not in (known := manifest.get(f["sha256"], {})) and known.get("try") != TRY]


if __name__ == "__main__":
    store = Path(sys.argv[2])
    print(len(unread(shared_files(sys.argv[1]), json.loads(store.read_text("utf-8")) if store.exists() else {})))
