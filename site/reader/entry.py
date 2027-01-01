"""Loads one .apworld with the real Archipelago code and returns its options as JSON.

In the browser this runs inside Pyodide: Archipelago's own source (without any games) is unpacked in
/ap, the .apworld is copied into custom_worlds, and Archipelago loads it the way it always would.
That sandbox also means a stranger's .apworld can't touch the computer's files.

Adapted from Archi_Yaml_Manager by zBrozen (MIT License, Copyright (c) 2026 zBrozen).
"""
from __future__ import annotations

import importlib
import importlib.abc
import importlib.machinery
import json
import logging
import os
import re
import sys
import types
import zipfile
import zipimport

AP_DIR = os.environ.get("AP_DIR", "/ap")
CUSTOM_DIR = os.environ.get("AP_CUSTOM", f"{AP_DIR}/custom_worlds")

# Client-only or native modules. Worlds import them for their game client, never for their options,
# so an inert stand-in is enough. Real copies win when they are installed.
STUBBED = {
    "kivy", "kivymd", "kvui", "websockets", "bsdiff4", "cx_Freeze", "tkinter", "jellyfish", "Pymem", "pymem",
    "PyMemoryEditor", "dolphin_memory_engine", "pyshortcuts", "psutil", "win32api", "win32con", "win32gui", "winreg",
    "pywintypes", "requests", "aiohttp", "nest_asyncio", "portpicker", "pyautogui", "pygame", "certifi", "_ssl", "ssl",
    "cryptography", "Crypto", "PIL", "numpy", "pynput", "keyboard", "watchdog", "win32process", "win32clipboard",
    "pyperclip", "factorio_rcon", "maseya", "tracker", "httpx", "pythonosc", "zeroconf", "obsws_python",
}
used_stubs: set[str] = set()
_clean_state: dict = {}


class _Anything:
    """Accepts any call, attribute, base class or decorator."""
    def __init__(self, *args, **kwargs): pass
    def __call__(self, *args, **kwargs): return _Anything()
    def __getattr__(self, name):
        if name.startswith("__") and name.endswith("__"):
            raise AttributeError(name)
        return _Anything()
    def __getitem__(self, key): return _Anything()
    def __or__(self, other): return self
    __ror__ = __or__
    def __iter__(self): return iter(())
    def __bool__(self): return False
    def __mro_entries__(self, bases): return (object,)


class _StubModule(types.ModuleType):
    def __getattr__(self, name):
        if name.startswith("__") and name.endswith("__"):
            raise AttributeError(name)
        return _Anything()


class _StubFinder(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    def find_spec(self, fullname, path=None, target=None):
        if fullname.split(".")[0] in STUBBED:
            return importlib.machinery.ModuleSpec(fullname, self, is_package=True)
        return None

    def create_module(self, spec):
        used_stubs.add(spec.name.split(".")[0])
        module = _StubModule(spec.name)
        module.__path__ = []
        return module

    def exec_module(self, module):
        pass


def _orjson_module() -> types.ModuleType:
    """orjson is native. Same interface, on top of the standard json module."""
    module = types.ModuleType("orjson")
    module.dumps = lambda obj, default=None, option=None: json.dumps(
        obj, default=default, separators=(",", ":")).encode("utf-8")
    module.loads = json.loads
    module.JSONDecodeError = json.JSONDecodeError
    module.JSONEncodeError = TypeError

    def missing(name):
        if name.startswith("OPT_"):
            return 0
        raise AttributeError(name)
    module.__getattr__ = missing
    return module


def _patch_threads() -> None:
    """Browsers can't start threads. Pool work runs straight away; background client threads don't start."""
    import concurrent.futures
    import concurrent.futures.thread
    import threading

    class ImmediateExecutor(concurrent.futures.Executor):
        def __init__(self, *args, **kwargs):
            pass

        def submit(self, fn, /, *args, **kwargs):
            future = concurrent.futures.Future()
            try:
                future.set_result(fn(*args, **kwargs))
            except BaseException as ex:
                future.set_exception(ex)
            return future

        def shutdown(self, wait=True, *, cancel_futures=False):
            pass

    concurrent.futures.ThreadPoolExecutor = ImmediateExecutor
    concurrent.futures.ProcessPoolExecutor = ImmediateExecutor
    concurrent.futures.thread.ThreadPoolExecutor = ImmediateExecutor
    threading.Thread.start = lambda self: None


def setup() -> None:
    sys.path[:0] = [AP_DIR, f"{AP_DIR}/site-packages"]
    sys.meta_path.append(_StubFinder())
    if sys.platform == "emscripten":
        _patch_threads()
    try:
        import orjson  # noqa: F401
    except ImportError:
        sys.modules["orjson"] = _orjson_module()
    os.makedirs(CUSTOM_DIR, exist_ok=True)
    os.chdir(AP_DIR)
    logging.disable(logging.CRITICAL)
    import ModuleUpdate
    ModuleUpdate.update_ran = True  # never install anything from here
    if CUSTOM_DIR != f"{AP_DIR}/custom_worlds":
        import Utils
        original = Utils.user_path
        Utils.user_path = lambda *parts: CUSTOM_DIR if parts == ("custom_worlds",) else original(*parts)
    import Options  # noqa: F401  (fails here if the core itself is broken)
    import BaseClasses
    state = BaseClasses.CollectionState
    _clean_state.update({k: list(v) if isinstance(v, list) else v for k, v in vars(state).items()})


def _forget_last_world() -> None:
    """Worlds add their own methods to CollectionState. Take them off, or a second version of the same
    game would be refused for clashing with the first."""
    import BaseClasses
    state = BaseClasses.CollectionState
    for name in [n for n in vars(state) if n not in _clean_state]:
        delattr(state, name)
    for name, value in _clean_state.items():
        if isinstance(value, list):
            setattr(state, name, list(value))
    for name in [n for n in sys.modules if n == "worlds" or n.startswith("worlds.")]:
        del sys.modules[name]
    zipimport._zip_directory_cache.clear()
    importlib.invalidate_caches()
    used_stubs.clear()


def _package_name(path: str) -> str:
    """Archipelago takes the module name from the file name, which must match the folder inside.
    Read it from the archive, so a renamed download such as 'game (1).apworld' still works."""
    with zipfile.ZipFile(path) as archive:
        roots = {n.split("/")[0] for n in archive.namelist()
                 if n.count("/") == 1 and re.search(r"/__init__\.pyc?$", n)}
    if len(roots) != 1:
        raise ValueError("This isn't a valid .apworld: there's no game folder inside it.")
    return roots.pop()


def _reason(text: str) -> str:
    lines = [line for line in text.strip().splitlines() if line.strip()]
    return lines[-1].strip() if lines else "It failed to load."


def extract(upload: str) -> str:
    package = _package_name(upload)
    for old in os.listdir(CUSTOM_DIR):
        os.remove(os.path.join(CUSTOM_DIR, old))
    target = os.path.join(CUSTOM_DIR, f"{package}.apworld")
    os.replace(upload, target)

    _forget_last_world()

    import Options
    worlds = importlib.import_module("worlds")
    from worlds.AutoWorld import AutoWorldRegister
    from ap_extract import describe_world, is_custom

    games, errors = [], {}
    for game, world in list(AutoWorldRegister.world_types.items()):
        if not is_custom(worlds, world):
            continue
        try:
            games.append(describe_world(Options, game, world))
        except Exception as ex:
            errors[game] = f"{type(ex).__name__}: {ex}"
    for name, reason in worlds.failed_world_loads.items():
        errors[name] = _reason(reason)
    return json.dumps({"games": games, "errors": errors, "package": package}, ensure_ascii=False)
