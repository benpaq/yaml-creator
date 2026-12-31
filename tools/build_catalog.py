"""Builds the game list the site and the app show.

    python tools/build_catalog.py --out site/data [--sheet-html FILE] [--index FILE] [--options DIR]

It joins two community sources:
  * the Archipelago Games Sheet (which games exist, stability, PR status, links, notes)
  * silasary's APWorld index (every release of every .apworld, with checksums), https://github.com/silasary/apworlds

and writes
  catalog.json        one entry per game on the sheet
  versions/<id>.json  every known release of one .apworld, newest first, with the file its options are in
"""
from __future__ import annotations

import argparse
import collections
import datetime
import io
import json
import re
import shutil
import unicodedata
import urllib.request
import zipfile
from html.parser import HTMLParser
from pathlib import Path

from shared import shared_files

SHEET = "https://docs.google.com/spreadsheets/d/1iuzDTOAvdoNe8Ne8i461qGNucg5OuEoF-Ikqs8aUQZw/export?format=zip"
INDEX = "https://raw.githubusercontent.com/silasary/apworlds/main/index.json"
SHEET_PAGE = "https://docs.google.com/spreadsheets/d/1iuzDTOAvdoNe8Ne8i461qGNucg5OuEoF-Ikqs8aUQZw/htmlview/sheet?headers=true&gid=58422002"
TAB = "Playable Worlds.html"
KEEP = 20  # releases offered per game

# Sheet names that nothing automatic can match to the name Archipelago uses.
ALIASES = json.loads((Path(__file__).parent / "aliases.json").read_text("utf-8"))


def get(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "yaml-creator catalog builder"})
    with urllib.request.urlopen(request, timeout=120) as response:
        return response.read()


class SheetParser(HTMLParser):
    """Reads Google's HTML export, the only one that keeps every link in a cell."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows, self.cell, self.link = [], None, None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "tr":
            self.rows.append([])
        elif tag == "td" and "freezebar-cell" not in (a.get("class") or ""):
            self.cell = {"text": "", "links": [], "checked": None}
            self.rows[-1].append(self.cell)
        elif self.cell is not None:
            if tag == "a" and a.get("href"):
                self.link = ["", clean_url(a["href"])]
                self.cell["links"].append(self.link)
            elif tag == "use":
                self.cell["checked"] = "unchecked" not in (a.get("href") or a.get("xlink:href") or "")
            elif tag == "br":
                self.cell["text"] += "\n"

    def handle_endtag(self, tag):
        if tag == "td":
            self.cell = None
        elif tag == "a":
            self.link = None

    def handle_data(self, data):
        if self.cell is not None:
            self.cell["text"] += data
            if self.link is not None:
                self.link[0] += data


def clean_url(url: str) -> str:
    match = re.match(r"https://www\.google\.com/url\?(?:.*&)?q=([^&]+)", url)
    return urllib.request.unquote(match[1]) if match else url


def read_sheet(data: bytes) -> list[dict]:
    if data[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            data = archive.read(TAB)
    parser = SheetParser()
    parser.feed(data.decode("utf-8"))
    header, games = None, []
    for row in parser.rows:
        texts = [c["text"].strip() for c in row]
        if header is None:
            if "Game" in texts and "Stability" in texts:
                header = {name: i for i, name in enumerate(texts) if name}
            continue
        if not texts or not texts[header["Game"]]:
            continue

        def cell(name):
            i = header.get(name)
            return row[i] if i is not None and i < len(row) else {"text": "", "links": [], "checked": None}

        def good(links):
            return [[" ".join(t.split()) or "Link", u] for t, u in links if re.match(r"https?://", u)]

        games.append({
            "name": " ".join(texts[header["Game"]].split()),
            "stability": cell("Stability")["text"].strip(),
            "pr": cell("PR Status")["text"].strip(),
            "adult": bool(cell("18+ / Unrated")["checked"]),
            "links": good(cell("Links & Downloads")["links"]),
            "guides": good(cell("Setup Guides")["links"]),
            "support": good(cell("Support")["links"]),
            "ai": cell("Disclosures")["text"].strip(),
            "note": cell("Notes")["text"].strip(),
        })
    return games


def norm(text: str) -> str:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower().replace("&", " and ")
    return re.sub(r"[^a-z0-9]+", "", text)


STOP = {"the", "a", "of", "and", "in", "to", "for", "archipelago", "randomizer", "apworld", "manual", "edition", "legend"}


def words(text: str) -> set[str]:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower().replace("'", "")
    return {w for w in re.findall(r"[a-z]+|\d+", text) if w not in STOP}


def likeness(a: str, b: str) -> float:
    x, y = words(a), words(b)
    if not x or not y:
        return 0.0
    return len(x & y) / min(len(x), len(y)) * 0.7 + len(x & y) / max(len(x), len(y)) * 0.3


def repo_of(url: str) -> str | None:
    match = re.match(r"https?://(?:www\.)?github\.com/([^/]+)/([^/?#]+)", url or "", re.I)
    return f"{match[1]}/{match[2]}".lower().removesuffix(".git") if match else None


def match_games(sheet: list[dict], worlds: dict[str, dict]) -> dict[int, str]:
    """Sheet row number -> .apworld id. Exact names first, then the repository both sources link to."""
    by_name, by_repo = collections.defaultdict(list), collections.defaultdict(set)
    for wid, world in worlds.items():
        by_name[norm(world["game"])].append(wid)
        by_repo[world["repo"]].add(wid)
    rows_in_repo = collections.defaultdict(set)
    for i, game in enumerate(sheet):
        for _, url in game["links"]:
            if repo := repo_of(url):
                rows_in_repo[repo].add(i)

    found: dict[int, str] = {}
    for i, game in enumerate(sheet):
        repos = [r for r in (repo_of(u) for _, u in game["links"]) if r]
        alias = ALIASES["apworlds"].get(game["name"])
        if alias == "":  # known to have no match
            continue
        if alias in worlds:
            found[i] = alias
        elif game["name"] and (same := by_name.get(norm(game["name"]))):
            found[i] = next((w for w in same if worlds[w]["repo"] in repos), same[0])
    taken = set(found.values())
    for i, game in enumerate(sheet):
        if i in found or ALIASES["apworlds"].get(game["name"]) == "":
            continue
        candidates = []
        for _, url in game["links"]:
            repo = repo_of(url)
            left = [w for w in by_repo.get(repo, ()) if w not in taken]
            rows = [r for r in rows_in_repo[repo] if r not in found]
            for w in left:
                score = max(likeness(game["name"], worlds[w]["game"]), likeness(game["name"], w.replace("_", " ")))
                if len(left) == 1 and len(rows) == 1:
                    score = max(score, 0.6)  # one game left on both sides of the same repository
                candidates.append((score, w))
        if candidates and max(candidates)[0] >= 0.55:
            found[i] = max(candidates)[1]
            taken.add(found[i])
    return found


def version_key(version: str):
    """Sorts 1.10 after 1.9 and pre-releases before the release they lead up to."""
    match = re.match(r"v?(\d+(?:\.\d+)*)(.*)", version or "")
    if not match:
        return ((-1,), 0, ())
    rest = match[2]
    number = tuple(int(x) for x in match[1].split("."))
    return (number + (0,) * (6 - len(number)), 1 if not rest else 2 if rest.startswith((".post", "+")) else 0,
            tuple(int(x) for x in re.findall(r"\d+", rest)))


def read_index(data: dict) -> dict[str, dict]:
    worlds = {wid: {"game": m.get("game") or wid, "repo": repo_of(m.get("github", "")), "flags": m.get("flags") or [],
                    "tracker": m.get("tracker"), "about": m.get("description") or "", "releases": []}
              for wid, m in data["meta"].items()}
    for release in data["worlds"]:
        meta = release["metadata"]
        world = worlds.get(meta.get("id"))
        if world is None or not str(release.get("world", "")).startswith("https://"):
            continue
        world["repo"] = world["repo"] or repo_of(release["world"])
        if meta.get("game") and world["game"] == meta["id"]:
            world["game"] = meta["game"]
        world["releases"].append({
            "v": str(meta.get("tag_version") or meta.get("world_version") or "?"), "url": release["world"],
            "size": release.get("size"), "sha256": release.get("hash_sha256"), "date": (meta.get("created_at") or "")[:10],
            "ap": meta.get("minimum_ap_version"), "pre": "prerelease" in (meta.get("flags") or [])})
    for world in worlds.values():
        best = {}
        for release in sorted(world["releases"], key=lambda r: (version_key(r["v"]), r["date"]), reverse=True):
            best.setdefault(release["v"], release)
        world["releases"] = list(best.values())
    return {wid: w for wid, w in worlds.items() if w["releases"]}


def add_shared(folder: str, address: str, games: list[dict], manifest: dict, out: Path) -> list[str]:
    """Puts the files the owner picked for everyone on the list. Returns what's wrong with the ones that can't be."""
    worlds, problems = {}, []
    for file in shared_files(folder):
        known = manifest.get(file["sha256"], {})
        if file["package"] is None:
            problems.append(f"{file['name']}: it isn't an .apworld with one game folder inside.")
        elif not known.get("opt"):
            problems.append(f"{file['name']}: {known.get('error') or 'it has not been read yet.'}")
        else:
            named = re.search(r"\d+(?:\.\d+)+[\w.+-]*", file["path"].stem)
            release = {"v": known.get("wv") or (named[0][:40] if named else "Shared"), "url": f"{address}/{urllib.request.quote(file['name'])}", "size": file["size"],
                       "sha256": file["sha256"], "date": "", "ap": None, "pre": False, "file": f"{file['package']}.apworld",
                       **{k: known[k] for k in ("opt", "names", "game", "wv") if known.get(k)}}
            worlds.setdefault((known["game"], file["package"]), []).append(release)
    new = []
    for (game, package), releases in worlds.items():
        releases.sort(key=lambda r: version_key(r["v"]), reverse=True)
        for n, release in enumerate(releases):  # versions are picked by name, so no two can be called the same
            if same := sum(r["v"] == release["v"] for r in releases[:n]):
                release["label"] = f"{release['v']} ({same + 1})"
        for release in releases:
            release["v"] = release.pop("label", release["v"])
        wid = f"shared.{package}"
        links = {"l": [[r["v"] if len(releases) > 1 else "The shared file", r["url"]] for r in releases]}
        same = [g for g in games if norm(game) in (norm(g["n"]), norm(g.get("game", "")), norm(g.get("core", {}).get("game", "")))]
        by_hand = next((g for g in same if "id" not in g and "core" not in g), None)
        if by_hand is not None:  # on the sheet, but only with a link to fetch it yourself: now it has its file
            entry = by_hand
            entry["l"] = links["l"] + entry.get("l", [])
        else:
            taken = {g["n"] for g in [*games, *new]}
            title = next(t for t in (game, f"{game} (shared)", f"{game} (shared, {package})") if t not in taken and (t != game or not same))
            entry = {"n": title, "s": "Shared", "p": "", **links}
            new.append(entry)
        entry |= {"id": wid, "game": game, "v": [r["v"] for r in releases], "best": 0, "sh": 1}
        (out / "versions" / f"{wid}.json").write_text(json.dumps(releases, separators=(",", ":")), "utf-8")
    games[:0] = new  # first, so that the sheet's own entry wins when a YAML only gives a name
    return problems


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    p.add_argument("--sheet-html")
    p.add_argument("--index")
    p.add_argument("--options", help="folder written by extract_all.py (manifest.json, core.json)")
    p.add_argument("--shared", help="folder of .apworld files picked for everyone")
    p.add_argument("--shared-url", default="https://github.com/benpaq/yaml-creator/raw/main/shared", help="where that folder can be downloaded from")
    p.add_argument("--problems", help="write what's wrong with shared files here")
    a = p.parse_args()
    out = Path(a.out)

    sheet = []
    for source in [a.sheet_html] if a.sheet_html else [SHEET, SHEET_PAGE]:  # two ways to get the same table
        try:
            sheet = read_sheet(Path(source).read_bytes() if a.sheet_html else get(source))
        except Exception as error:
            print("couldn't read the sheet from", source, error)
        if len(sheet) >= 300:
            break
    if len(sheet) < 300:
        raise SystemExit(f"Only {len(sheet)} games read from the sheet. Its layout may have changed, so nothing was written.")
    worlds = read_index(json.loads(Path(a.index).read_bytes() if a.index else get(INDEX)))
    if len(worlds) < 300:
        raise SystemExit(f"Only {len(worlds)} worlds read from the index, so nothing was written.")

    options = Path(a.options) if a.options else out
    manifest = json.loads((options / "manifest.json").read_text("utf-8")) if (options / "manifest.json").exists() else {}
    core = json.loads((options / "core.json").read_text("utf-8")) if (options / "core.json").exists() else {"games": {}, "ap": None}
    core_by_name = {norm(name): name for name in core["games"]}

    found = match_games(sheet, worlds)
    games, unmatched_core, no_version = [], [], []
    shutil.rmtree(out / "versions", ignore_errors=True)
    (out / "versions").mkdir(parents=True)
    for i, row in enumerate(sheet):
        entry = {"n": row["name"], "s": row["stability"] or "Unknown", "p": row["pr"] if row["pr"] not in ("", "--", "-") else ""}
        for key, value in (("a", row["adult"]), ("l", row["links"]), ("g", row["guides"]), ("d", row["support"]),
                           ("ai", row["ai"] if row["ai"] != "Unknown" else ""), ("t", row["note"][:600])):
            if value:
                entry[key] = value if key != "a" else 1
        if row["pr"] == "Core":
            name = ALIASES["core"].get(row["name"]) or core_by_name.get(norm(row["name"]))
            if name is None:
                ranked = sorted(((likeness(row["name"], n), n) for n in core["games"]), reverse=True)
                name = ranked[0][1] if ranked and ranked[0][0] >= 0.99 and (len(ranked) < 2 or ranked[1][0] < ranked[0][0]) else None
            if name in core["games"]:
                entry["core"] = {"game": name, **core["games"][name]}
            else:
                unmatched_core.append(row["name"])
        if (wid := found.get(i)) is not None:
            world = worlds[wid]
            entry["id"], entry["game"] = wid, world["game"]
            if not entry.get("a") and "after_dark" in world["flags"]:
                entry["a"] = 1
            releases = world["releases"][:KEEP]
            for release in releases:
                known = manifest.get(release["sha256"] or "", {})
                for key in ("opt", "names", "game", "wv", "error"):
                    if known.get(key):
                        release[key] = known[key]
            entry["v"] = [r["v"] for r in releases]
            entry["best"] = next((k for k, r in enumerate(releases) if not r["pre"]), 0)
            (out / "versions" / f"{wid}.json").write_text(json.dumps(releases, separators=(",", ":")), "utf-8")
        elif row["pr"] != "Core":
            no_version.append(row["name"])
        games.append(entry)
    problems = add_shared(a.shared, a.shared_url, games, manifest, out) if a.shared else []
    for problem in problems:
        print(f"::warning title=A shared .apworld was left out::{' '.join(problem.split())}")
    if a.problems:
        Path(a.problems).write_text("\n".join(problems), "utf-8")
    (out / "catalog.json").write_text(json.dumps({
        "generated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), "ap": core["ap"], "games": games},
        ensure_ascii=False, separators=(",", ":")), "utf-8")
    print(f"{len(games)} games, {sum('v' in g for g in games)} with downloadable versions, {sum('core' in g for g in games)} core")
    print("core games without options:", unmatched_core)
    print(len(no_version), "without versions:", no_version[:400])


if __name__ == "__main__":
    main()
