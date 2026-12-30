"""Finds each game's box art on IGDB and notes it in catalog.json. The pictures themselves are never copied.

    IGDB_ID=... IGDB_SECRET=... python tools/find_covers.py --data data

IGDB is free for non-commercial use with a Twitch developer key (https://api-docs.igdb.com). Without the key this
does nothing, and the page shows plain name tiles. Answers are kept in covers.json, so only new games are looked up.
A wrong or missing cover can be fixed in tools/aliases.json under "covers": the sheet's name and the IGDB game's
number (on its IGDB page), or 0 for no cover.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_catalog import ALIASES, norm  # noqa: E402

API, AGAIN = "https://api.igdb.com/v4/games", 30 * 86400
FIELDS = "fields name,alternative_names.name,cover.image_id,version_parent,total_rating_count;"


def post(url: str, body: bytes, headers: dict) -> object:
    for wait in (2, 5, 15, None):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=body, headers=headers, method="POST"), timeout=30) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            if wait is None or error.code not in (429, 500, 502, 503, 504):
                raise RuntimeError(f"IGDB answered {error.code}") from None  # never print the address: it can hold the key
            time.sleep(wait)


def plain(name: str) -> str:
    """The sheet adds things IGDB doesn't have, like "(PS1)" or "w/ Bob's Mods"."""
    return re.sub(r"\s+", " ", re.sub(r"\([^)]*\)|\[[^\]]*\]|\bw/.*$", " ", name)).strip(" -:")


ROMAN = {"ii": "2", "iii": "3", "iv": "4", "vi": "6", "vii": "7", "viii": "8", "ix": "9", "xi": "11", "xii": "12", "xiii": "13"}


def key(name: str) -> str:
    """Same game, written differently: Roman numerals, "&", a leading "The"."""
    name = re.sub(r"\b(" + "|".join(ROMAN) + r")\b", lambda m: ROMAN[m[0].lower()], name, flags=re.I)
    return norm(re.sub(r"^(the|a)\s+", "", name.strip(), flags=re.I))


def best(name: str, found: list[dict]) -> dict | None:
    """Only a real match counts. No picture is better than the wrong one."""
    wanted, ranked = key(plain(name)), []
    for game in found:
        if not (game.get("cover") or {}).get("image_id"):
            continue
        titles = [game.get("name", "")]
        others = [a.get("name", "") for a in game.get("alternative_names") or [] if isinstance(a, dict)]
        score = 3 if key(titles[0]) == wanted else 2 if any(key(t) == wanted for t in others) else 0
        if score:
            ranked.append((score, not game.get("version_parent"), game.get("total_rating_count") or 0, -game["id"], game))
    return max(ranked, key=lambda r: r[:4])[4] if ranked else None


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--data", required=True)
    a = p.parse_args()
    data = Path(a.data)
    catalog = json.loads((data / "catalog.json").read_text("utf-8"))
    kept_path = data / "covers.json"
    kept = json.loads(kept_path.read_text("utf-8")) if kept_path.exists() else {}
    fixed, now = ALIASES.get("covers", {}), int(time.time())
    client, secret = os.environ.get("IGDB_ID", "").strip(), os.environ.get("IGDB_SECRET", "").strip()
    names = [g["n"] for g in catalog["games"]]
    todo = [n for n in names if fixed.get(n) != 0 and (
        n not in kept or (n in fixed and kept[n].get("id") != fixed[n]) or (not kept[n].get("c") and now - kept[n].get("at", 0) > AGAIN))]
    if client and secret and todo:
        try:
            query = urllib.parse.urlencode({"client_id": client, "client_secret": secret, "grant_type": "client_credentials"}).encode()
            token = post("https://id.twitch.tv/oauth2/token", query, {"Content-Type": "application/x-www-form-urlencoded"})["access_token"]
            headers = {"Client-ID": client, "Authorization": f"Bearer {token}", "Accept": "application/json"}
            for i, name in enumerate(todo):
                if name in fixed:
                    body, pick = f"{FIELDS} where id = {int(fixed[name])}; limit 1;", lambda found: found[0] if found else None
                else:
                    text = plain(name).replace("\\", " ").replace('"', " ")
                    body, pick = f'search "{text}"; {FIELDS} limit 30;', lambda found, n=name: best(n, found)
                game = pick(post(API, body.encode(), headers))
                kept[name] = {"c": game["cover"]["image_id"], "id": game["id"]} if game and re.fullmatch(r"\w{4,40}", (game.get("cover") or {}).get("image_id", "")) else {"at": now}
                time.sleep(0.27)  # IGDB allows 4 a second
                if i % 100 == 99:
                    kept_path.write_text(json.dumps(kept, ensure_ascii=False, separators=(",", ":"), sort_keys=True), "utf-8")
        except Exception as error:
            print(f"::warning::Covers weren't updated: {error}")
    elif todo:
        print("No IGDB key, so", len(todo), "games have no cover yet.")
    kept = {n: v for n, v in kept.items() if n in set(names)}
    for game in catalog["games"]:
        game.pop("c", None)
        if fixed.get(game["n"]) != 0 and (cover := kept.get(game["n"], {}).get("c")):
            game["c"] = cover
    kept_path.write_text(json.dumps(kept, ensure_ascii=False, separators=(",", ":"), sort_keys=True), "utf-8")
    (data / "catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), "utf-8")
    print(sum("c" in g for g in catalog["games"]), "of", len(names), "games have a cover")


if __name__ == "__main__":
    main()
