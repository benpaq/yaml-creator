"""Packs Archipelago's own source (no games) and its pure Python dependencies into ap-core.zip.

    python tools/build_ap_core.py --ap path/to/Archipelago --out site/data/ap-core.zip

The site and the Windows app load this archive to read .apworld files. Based on the same idea in
Archi_Yaml_Manager by zBrozen (MIT License, Copyright (c) 2026 zBrozen).
"""
import argparse
import importlib.util
import zipfile
from pathlib import Path

FOLDERS = ["rule_builder", "apmw", "worlds/generic", "worlds/_bizhawk", "worlds/_sc2common"]
DEPENDENCIES = ["yaml", "jinja2", "markupsafe", "schema", "typing_extensions", "colorama", "platformdirs", "pathspec", "pkg_resources", "packaging", "attr", "attrs", "google.protobuf"]
SKIP = {".pyc", ".pyd", ".so", ".c", ".pyx", ".png", ".jpg"}


def package_files(name):
    spec = importlib.util.find_spec(name)
    if spec is None or spec.origin is None:
        raise SystemExit(f"Missing dependency: {name}")
    origin = Path(spec.origin)
    if origin.name != "__init__.py":
        return [(origin, f"site-packages/{origin.name}")]
    root = origin.parent
    return [(f, f"site-packages/{name.replace('.', '/')}/{f.relative_to(root).as_posix()}") for f in root.rglob("*")
            if f.is_file() and "__pycache__" not in f.parts and "tests" not in f.parts]


def vendored():
    """pkg_resources leans on a few small packages that setuptools carries along."""
    root = Path(importlib.util.find_spec("setuptools").origin).parent / "_vendor"
    return [(f, f"site-packages/{f.relative_to(root).as_posix()}") for d in ("jaraco", "more_itertools", "backports") for f in (root / d).rglob("*") if f.is_file() and "__pycache__" not in f.parts]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--ap", required=True)
    p.add_argument("--out", required=True)
    a = p.parse_args()
    ap = Path(a.ap)
    files = [(f, f.relative_to(ap).as_posix()) for f in
             [*ap.glob("*.py"), *(ap / "worlds").glob("*.py"), ap / "LICENSE",
              *(f for d in FOLDERS for f in (ap / d).rglob("*"))]
             if f.is_file() and "__pycache__" not in f.parts and "test" not in f.parts and "docs" not in f.parts]
    for d in DEPENDENCIES:
        files += package_files(d)
    files += vendored()
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    # Sorted and with a fixed date, so the same Archipelago always gives the same bytes.
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for f, name in sorted(files, key=lambda x: x[1]):
            if f.suffix in SKIP:
                continue
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, f.read_bytes())
    print(out, out.stat().st_size, "bytes")


main()
