"""The shared folder: what gets on the list, under which name, and what's said about files that can't be.   python test/shared_test.py"""
import io, json, sys, tempfile, zipfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parents[1] / "tools"))
from build_catalog import add_shared
from extract_all import TRY
from shared import shared_files, unread

root = Path(tempfile.mkdtemp()); folder = root / "shared"; folder.mkdir(); (root / "versions").mkdir()
def world(name, package, note=""):
    with zipfile.ZipFile(folder / name, "w") as z: z.writestr(f"{package}/__init__.py", note or package)
world("Frog Game (1).apworld", "froggame", "new"); world("frog old.apworld", "froggame", "old"); world("byhand.apworld", "byhand"); world("nov-0.5.1-beta.apworld", "nov"); world("sheet.apworld", "sheetgame")
world("same version.apworld", "froggame", "also new"); world("fails.apworld", "fails"); world("unread.apworld", "unread")
(folder / "junk.apworld").write_bytes(b"not a zip"); (folder / "README.md").write_text("hi")
files = {f["name"]: f for f in shared_files(folder)}
assert "README.md" not in files and files["junk.apworld"]["package"] is None and files["Frog Game (1).apworld"]["package"] == "froggame"
ok = lambda game, wv: {"game": game, "opt": "a" * 16, "names": "b" * 16, "wv": wv}
manifest = {files["Frog Game (1).apworld"]["sha256"]: ok("Frog Game", "1.10.0"), files["frog old.apworld"]["sha256"]: ok("Frog Game", "1.9.0"), files["same version.apworld"]["sha256"]: ok("Frog Game", "1.10.0"),
            files["byhand.apworld"]["sha256"]: ok("By Hand!", "2.0"), files["sheet.apworld"]["sha256"]: ok("Sheet Game", "3.0"), files["nov-0.5.1-beta.apworld"]["sha256"]: ok("No Version", None), files["fails.apworld"]["sha256"]: {"error": "It broke", "ap": "0.6.8", "try": TRY}}
assert [f["name"] for f in unread(list(files.values()), manifest)] == ["junk.apworld", "unread.apworld"]
games = [{"n": "By Hand", "s": "Stable", "p": "", "l": [["Discord", "https://discord.com/x"]]}, {"n": "Sheet Game", "s": "Stable", "p": "", "id": "sheetgame", "game": "Sheet Game", "v": ["2.0"], "best": 0}]
problems = add_shared(folder, "https://github.com/me/repo/raw/abc/shared", games, manifest, root)
by = {g["n"]: g for g in games}
assert set(by) == {"No Version", "Frog Game", "Sheet Game (shared)", "By Hand", "Sheet Game"} and len(games) == 5, by.keys()
assert by["Frog Game"]["v"] == ["1.10.0", "1.10.0 (2)", "1.9.0"], by["Frog Game"]["v"]
assert by["No Version"]["v"] == ["0.5.1-beta"]
assert by["By Hand"]["id"] == "shared.byhand" and by["By Hand"]["s"] == "Stable" and by["By Hand"]["l"][-1][0] == "Discord"  # a sheet game that had no file gets one
assert by["Sheet Game"]["id"] == "sheetgame" and "sh" not in by["Sheet Game"]  # the sheet's own versions stay as they were
frog = json.loads((root / "versions/shared.froggame.json").read_text())
assert frog[0]["file"] == "froggame.apworld" and "/Frog%20Game%20%281%29.apworld" in frog[0]["url"] + frog[1]["url"]
assert sorted(p.split(":")[0] for p in problems) == ["fails.apworld", "junk.apworld", "unread.apworld"] and any("It broke" in p for p in problems)
print("shared ok")
