"""Generates a whole multiworld in the browser with Archipelago's own Generate.py and Main.py.

entry.py has already set Archipelago up in /ap. The YAMLs are in /players, the games it needs are in
/ap/worlds and /ap/custom_worlds, and the finished zip ends up in /output.
"""
from __future__ import annotations

import glob
import json
import logging
import os
import re
import sys
import traceback
import types
import zipfile

import entry

PLAYERS, OUTPUT = "/players", "/output"


class Trouble(Exception):
    """Something the person can understand and do something about."""
    def __init__(self, kind: str, text: str, game: str | None = None):
        super().__init__(text)
        self.kind, self.text, self.game = kind, text, game


def _jellyfish() -> types.ModuleType:
    """Archipelago uses it for "did you mean", and some options look names up with it."""
    module = types.ModuleType("jellyfish")

    def distance(a: str, b: str) -> int:
        before, row = [], list(range(len(b) + 1))
        for i, x in enumerate(a, 1):
            older, before, row = before, row, [i]
            for j, y in enumerate(b, 1):
                best = min(before[j] + 1, row[j - 1] + 1, before[j - 1] + (x != y))
                if i > 1 and j > 1 and x == b[j - 2] and a[i - 2] == y:
                    best = min(best, older[j - 2] + 1)
                row.append(best)
        return row[-1]
    module.damerau_levenshtein_distance = module.levenshtein_distance = distance
    return module


def _prepare() -> None:
    sys.modules.setdefault("jellyfish", _jellyfish())
    # The browser's Python has no lzma, so zips that ask for it are deflated instead. Any reader opens either kind.
    check, write = zipfile._check_compression, zipfile.ZipFile._open_to_write

    def open_to_write(self, zinfo, *args, **kwargs):
        if zinfo.compress_type == zipfile.ZIP_LZMA:
            zinfo.compress_type = zipfile.ZIP_DEFLATED
        return write(self, zinfo, *args, **kwargs)
    zipfile._check_compression = lambda kind: None if kind == zipfile.ZIP_LZMA else check(kind)
    zipfile.ZipFile._open_to_write = open_to_write


def _no_questions() -> None:
    """A game that misses its ROM opens a file picker for it. Nobody's there to answer."""
    import Utils
    Utils.open_filename = Utils.open_directory = Utils.save_filename = lambda *args, **kwargs: None
    Utils.messagebox = lambda *args, **kwargs: None


def _no_more_pretending() -> None:
    """Reading options gets by with stand-ins for native modules. A generated game must not: a stand-in
    that's really used would quietly give a broken game, so from here on it's an error."""
    def refuse(self, *args, **kwargs):
        raise Trouble("native", "It needs a part of Archipelago that can't run in a browser.")
    entry._Anything.__call__ = refuse
    entry._Anything.__getitem__ = refuse
    entry._Anything.__iter__ = refuse


class _Tell(logging.Handler):
    def __init__(self, say):
        super().__init__(logging.INFO)
        self.say = say

    def emit(self, record):
        try:
            self.say(record.getMessage().strip().splitlines()[0][:160])
        except Exception:
            pass


def _wanted_games() -> dict[str, str]:
    """Player name -> game, for plain YAMLs. One that rolls its game at random is left to Archipelago."""
    from Utils import parse_yamls
    found = {}
    for path in glob.glob(f"{PLAYERS}/*.yaml"):
        with open(path, encoding="utf-8-sig") as f:
            for doc in parse_yamls(f.read()):
                if isinstance(doc, dict) and isinstance(doc.get("game"), str):
                    found[f"{doc.get('name')} in {os.path.basename(path)}"] = doc["game"]
    return found


def _check_games(games: set[str]) -> None:
    import worlds
    from worlds.AutoWorld import AutoWorldRegister
    missing = sorted(games - set(AutoWorldRegister.world_types))
    if missing and any("ModuleNotFoundError" in r for r in worlds.failed_world_loads.values()):
        raise Trouble("native", "It needs a part of Archipelago that can't run in a browser.", ", ".join(missing))
    if missing:
        reasons = [entry._reason(r) for r in worlds.failed_world_loads.values()]
        raise Trouble("load", "It doesn't load in the browser." + (f" {' '.join(reasons)[:300]}" if reasons else ""), ", ".join(missing))
    for game in games:
        _name_the_game(game, AutoWorldRegister.world_types[game])


def _name_the_game(game: str, world) -> None:
    """Games check for their ROM before anything else. Say which game it was."""
    check = world.stage_assert_generate if hasattr(world, "stage_assert_generate") else None
    if check is None:
        return

    def checked(cls, *args):
        try:
            return check(*args)
        except Trouble:
            raise
        except Exception as ex:
            raise _explain(ex, game) from ex
    world.stage_assert_generate = classmethod(checked)


def _explain(ex: BaseException, game: str | None = None) -> Trouble:
    if isinstance(ex, Trouble):
        ex.game = ex.game or game
        return ex
    chain, seen = ex, []
    while chain is not None and chain not in seen:
        seen.append(chain)
        chain = chain.__cause__ or chain.__context__
    for one in seen:
        text = str(one)
        if isinstance(one, Trouble):
            one.game = one.game or game
            return one
        if "rom_file is required" in text or (isinstance(one, FileNotFoundError) and re.search(r"\.(sfc|smc|gba|gbc?|nes|z64|n64|iso|bin|a26|md)\b", text, re.I)):
            return Trouble("rom", "It needs its ROM to generate.", game)
    text = str(ex).strip() or type(ex).__name__
    if type(ex).__name__ == "FillError":
        return Trouble("fill", text.splitlines()[0][:400], game)
    return Trouble("error", text[:600], game)


def _player_of(ex: BaseException, games: dict[int, str]) -> str | None:
    while ex is not None:
        for note in getattr(ex, "__notes__", []):
            if m := re.search(r"for player (\d+), named", note):
                return games.get(int(m[1]))
        ex = ex.__cause__ or ex.__context__
    return None


def generate(say, playthrough: bool = True) -> str:
    _prepare()
    logging.disable(logging.NOTSET)
    root = logging.getLogger()
    root.handlers[:] = [_Tell(say)]
    root.setLevel(logging.INFO)
    os.makedirs(OUTPUT, exist_ok=True)
    games: dict[int, str] = {}
    try:
        say("Loading the games")
        _no_questions()
        import worlds  # noqa: F401
        import Generate
        import Main
        _check_games(set(_wanted_games().values()))
        _no_more_pretending()
        sys.argv = ["Generate.py", "--player_files_path", PLAYERS, "--outputpath", OUTPUT] + ([] if playthrough else ["--spoiler", "1"])
        args, seed = Generate.main()
        games.update(args.game)
        Main.main(args, seed)
        [path] = glob.glob(f"{OUTPUT}/*.zip")
        with zipfile.ZipFile(path) as z:
            files = z.namelist()
        if not any(n.endswith(".archipelago") for n in files):
            raise Trouble("error", "Archipelago didn't write the multiworld file.")
        return json.dumps({"path": path, "name": os.path.basename(path), "files": files, "players": len(games)})
    except BaseException as ex:  # worlds also raise SystemExit and the like
        trouble = _explain(ex, _player_of(ex, games))
        return json.dumps({"error": {"kind": trouble.kind, "text": trouble.text, "game": trouble.game, "trace": traceback.format_exc()[-6000:]}}, ensure_ascii=False)
