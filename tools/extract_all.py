"""Reads the options out of .apworld files, newest releases first, and keeps what it learned.

    python tools/extract_all.py --ap Archipelago --data site/data [--index FILE] [--minutes 240] [--local DIR]

Results are stored by content, because most releases of a game don't change its options:
  options/<hash>.json   option groups and presets
  names/<hash>.json     item and location names
  manifest.json         sha256 of an .apworld -> {opt, names, game} or {error}
  core.json             the games that come with Archipelago itself

Every .apworld is somebody else's Python code. The nightly job runs this step with no access to any
token, in its own process, with a time and memory limit.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import hashlib
import json
import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
READER = HERE.parent / "site" / "reader"
sys.path.insert(0, str(HERE))
LIMIT_SECONDS, LIMIT_BYTES, MAX_FILE = 90, 4 << 30, 80 << 20
PER_PROCESS = 100  # worlds one process reads before a new one takes over, since memory it used never comes back
TRY = 2  # raise this to have every remembered failure looked at again

WORKER = r"""
import json, os, resource, sys
resource.setrlimit(resource.RLIMIT_AS, (int(sys.argv[1]),) * 2)
out = os.fdopen(os.dup(1), "w", encoding="utf-8"); os.dup2(2, 1)
sys.path.insert(0, sys.argv[2])
import entry
entry.setup()
print("ready", file=out, flush=True)
for line in sys.stdin:
    try:
        result = entry.extract(line.strip())
    except BaseException as ex:
        result = json.dumps({"games": [], "errors": {"file": f"{type(ex).__name__}: {ex}"}})
    print(result, file=out, flush=True)
"""

CORE = r"""
import json, os, sys
sys.path[:0] = [sys.argv[2], sys.argv[1]]
os.chdir(sys.argv[1])
out = os.fdopen(os.dup(1), "w", encoding="utf-8"); os.dup2(2, 1)
import logging; logging.disable(logging.CRITICAL)
import ModuleUpdate; ModuleUpdate.update_ran = True
import entry; sys.meta_path.append(entry._StubFinder())
import Options, Utils, worlds
from worlds.AutoWorld import AutoWorldRegister
from ap_extract import describe_world
games, errors = [], {k: entry._reason(v) for k, v in worlds.failed_world_loads.items()}
for game, world in AutoWorldRegister.world_types.items():
    if world.hidden: continue
    try: games.append(describe_world(Options, game, world))
    except Exception as ex: errors[game] = f"{type(ex).__name__}: {ex}"
json.dump({"ap": Utils.__version__, "games": games, "errors": errors}, out)
"""


def clean_env(**extra) -> dict[str, str]:
    """Nothing from the job's own environment, so no token can leak into a world's code."""
    return {"PATH": os.environ.get("PATH", ""), "HOME": tempfile.gettempdir(), "LANG": "C.UTF-8",
            "PYTHONHASHSEED": "0", **extra}


class Reader:
    """A process that reads one .apworld after another. Replaced when one hangs or crashes it."""

    def __init__(self, core: Path):
        self.core, self.process, self.used = core, None, 0

    def start(self):
        self.stop()
        self.custom = tempfile.mkdtemp(prefix="custom_")
        self.process = subprocess.Popen(
            [sys.executable, "-c", WORKER, str(LIMIT_BYTES), str(READER)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True, encoding="utf-8", env=clean_env(AP_DIR=str(self.core), AP_CUSTOM=self.custom))
        self.lines = queue.Queue()
        threading.Thread(target=self._pump, args=(self.process, self.lines), daemon=True).start()
        if self.lines.get(timeout=LIMIT_SECONDS) != "ready":
            raise RuntimeError("The reader didn't start")
        self.used = 0

    @staticmethod
    def _pump(process, lines):
        for line in process.stdout:
            lines.put(line.rstrip("\n"))
        lines.put(None)

    def stop(self):
        if self.process:
            self.process.kill()
            self.process.wait()
            shutil.rmtree(self.custom, ignore_errors=True)
            self.process, self.used = None, 0

    def read(self, path: str) -> dict:
        """Worlds share a process, so one can fail because of another before it. A failure only counts in a fresh one."""
        if self.used >= PER_PROCESS:
            self.stop()
        result = self.read_once(path)
        if not result["games"] and self.used != 1:
            self.stop()
            result = self.read_once(path)
        return result

    def read_once(self, path: str) -> dict:
        if self.process is None or self.process.poll() is not None:
            self.start()
        self.used += 1
        shutil.copy(path, path + ".copy")  # reading a file moves it
        path += ".copy"
        try:
            self.process.stdin.write(path + "\n")
            self.process.stdin.flush()
            line = self.lines.get(timeout=LIMIT_SECONDS)
        except queue.Empty:
            self.stop()
            return {"games": [], "errors": {"file": "It took too long to load"}}
        except OSError:
            line = None
        if line is None:
            self.stop()
            return {"games": [], "errors": {"file": "It crashed while loading"}}
        return json.loads(line)


class Store:
    def __init__(self, folder: Path):
        self.folder = folder
        for name in ("options", "names"):
            (folder / name).mkdir(parents=True, exist_ok=True)
        self.manifest_path = folder / "manifest.json"
        self.manifest = json.loads(self.manifest_path.read_text("utf-8")) if self.manifest_path.exists() else {}

    def put(self, kind: str, data: dict) -> str:
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        name = hashlib.sha256(text.encode()).hexdigest()[:16]
        path = self.folder / kind / f"{name}.json"
        if not path.exists():
            path.write_text(text, "utf-8")
        return name

    def add_world(self, world: dict) -> dict:
        names = {k: world[k] for k in ("items", "item_groups", "locations", "location_groups")}
        entry = {"game": world["game"], "opt": self.put("options", {"groups": world["groups"], "presets": world["presets"]}),
                 "names": self.put("names", names)}
        if world["version"]:
            entry["wv"] = world["version"]
        return entry

    def save(self):
        self.manifest_path.write_text(json.dumps(self.manifest, separators=(",", ":"), sort_keys=True), "utf-8")


def read_core(ap: Path, store: Store) -> str:
    run = subprocess.run([sys.executable, "-c", CORE, str(ap), str(READER)], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                         text=True, encoding="utf-8", env=clean_env(), timeout=900)
    if run.returncode:
        raise SystemExit("Archipelago itself didn't load:\n" + run.stderr[-3000:])
    data = json.loads(run.stdout)
    games = {}
    for world in data["games"]:
        entry = store.add_world(world)
        games[world["game"]] = {"opt": entry["opt"], "names": entry["names"], **({"version": world["version"]} if world["version"] else {})}
    (store.folder / "core.json").write_text(json.dumps({"ap": data["ap"], "games": games}, ensure_ascii=False, separators=(",", ":")), "utf-8")
    print(f"Archipelago {data['ap']}: {len(games)} games, failed: {data['errors']}")
    return data["ap"]


def fetch(release: dict, folder: str, local: dict[str, Path]) -> str:
    path = os.path.join(folder, release["sha256"] + ".apworld")
    if release["sha256"] in local:
        shutil.copy(local[release["sha256"]], path)
        return path
    request = urllib.request.Request(release["url"], headers={"User-Agent": "yaml-creator"})
    digest, size = hashlib.sha256(), 0
    with urllib.request.urlopen(request, timeout=60) as response, open(path, "wb") as f:
        while chunk := response.read(1 << 16):
            size += len(chunk)
            if size > MAX_FILE:
                raise ValueError("The file is too large")
            digest.update(chunk)
            f.write(chunk)
    if digest.hexdigest() != release["sha256"]:
        os.remove(path)
        raise ValueError("The file doesn't match its checksum")
    return path


def main() -> None:
    from build_catalog import INDEX, KEEP, get, read_index
    from shared import shared_files, unread
    p = argparse.ArgumentParser()
    p.add_argument("--ap", required=True)
    p.add_argument("--data", required=True)
    p.add_argument("--index")
    p.add_argument("--minutes", type=float, default=240)
    p.add_argument("--jobs", type=int, default=4)
    p.add_argument("--local", help="use .apworld files from this folder instead of downloading")
    p.add_argument("--shared", help="folder of .apworld files picked for everyone, read before anything else")
    p.add_argument("--only-shared", action="store_true", help="read those and stop")
    a = p.parse_args()
    started, store = time.time(), Store(Path(a.data).resolve())
    ap = read_core(Path(a.ap).resolve(), store)

    core = Path(tempfile.mkdtemp(prefix="apcore_"))
    zipfile.ZipFile(store.folder / "ap-core.zip").extractall(core)
    worlds = {} if a.only_shared else read_index(json.loads(Path(a.index).read_bytes() if a.index else get(INDEX)))
    local = {}
    if a.local:
        local = {hashlib.sha256(f.read_bytes()).hexdigest(): f for f in Path(a.local).glob("*.apworld")}

    todo, seen = [], set()
    for file in unread(shared_files(a.shared), store.manifest) if a.shared else []:
        local[file["sha256"]] = file["path"]
        if file["sha256"] not in seen:
            seen.add(file["sha256"])
            todo.append({"sha256": file["sha256"], "url": f"shared/{file['name']}"})
    for rank in range(KEEP):  # everybody's newest release first, then everybody's second newest...
        for world in worlds.values():
            if rank < len(world["releases"]):
                release = world["releases"][rank]
                sha, known = release["sha256"], store.manifest.get(release["sha256"] or "")
                if not sha or sha in seen or (a.local and sha not in local):
                    continue
                if known and ("opt" in known or (known.get("ap") == ap and known.get("try") == TRY)):
                    continue
                seen.add(sha)
                todo.append(release)
    print(f"{len(todo)} releases to read, {len(store.manifest)} already known")

    readers, lock, count = queue.Queue(), threading.Lock(), {"ok": 0, "failed": 0, "later": 0}
    for _ in range(a.jobs):
        readers.put(Reader(core))

    def work(release: dict) -> None:
        if time.time() - started > a.minutes * 60:
            with lock:
                count["later"] += 1
            return
        with tempfile.TemporaryDirectory() as folder:
            try:
                path = fetch(release, folder, local)
            except Exception as ex:  # not remembered: tried again next time
                with lock:
                    count["later"] += 1
                print("couldn't download", release["url"], ex)
                return
            reader = readers.get()
            try:
                result = reader.read(path)
            except Exception as ex:
                reader.stop()
                result = {"games": [], "errors": {"file": str(ex)}}
            finally:
                readers.put(reader)
        with lock:
            if result["games"]:
                store.manifest[release["sha256"]] = store.add_world(result["games"][0])
                count["ok"] += 1
            else:
                reason = "; ".join(str(v) for v in result["errors"].values())[:300] or "There's no game inside"
                store.manifest[release["sha256"]] = {"error": reason, "ap": ap, "try": TRY}
                count["failed"] += 1
            if (count["ok"] + count["failed"]) % 200 == 0:
                store.save()
                print(count, round((time.time() - started) / 60), "min", flush=True)

    with cf.ThreadPoolExecutor(a.jobs * 2) as pool:
        for _ in pool.map(work, todo):
            pass
    while not readers.empty():
        readers.get().stop()
    store.save()
    shutil.rmtree(core, ignore_errors=True)
    print("done", count)


if __name__ == "__main__":
    main()
