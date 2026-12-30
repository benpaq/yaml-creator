import json, os, sys, tempfile, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "tools"))
import find_covers as f
G = lambda i, n, c="co1abc", **k: {"id": i, "name": n, "cover": {"image_id": c} if c else None, **k}
B = lambda n, g: (f.best(n, g) or {}).get("id")
assert B("Hollow Knight", [G(1, "Hollow Knight: Silksong"), G(2, "Hollow Knight")]) == 2
assert B("Toy Story 2 (PS1)", [G(1, "Toy Story 2")]) == 1
assert B("Slay the Spire 2", [G(1, "Slay the Spire"), G(2, "Slay the Spire II")]) == 2
assert B("The Legend of Zelda", [G(1, "The Legend of Zelda: Ocarina of Time"), G(2, "Legend of Zelda", total_rating_count=5)]) == 2
assert B("Mega Man 1", [G(1, "Mega Man", alternative_names=[{"id": 1, "name": "Mega Man 1"}]), G(2, "Mega Man 11")]) == 1
assert B("Pokémon Emerald", [G(1, "Pokemon Emerald Version"), G(2, "Pokémon Emerald", None)]) is None
assert B("Celeste", [G(1, "Celeste", version_parent=9, total_rating_count=900), G(2, "Celeste", total_rating_count=5)]) == 2
assert B("Clique", []) is None
# A whole run with a pretend IGDB: new games are asked for once, found ones are kept, the key is never printed.
d = pathlib.Path(tempfile.mkdtemp()); asked = []
def fake(url, body, headers):
    if "twitch" in url: return {"access_token": "t"}
    asked.append(body.decode()); return [G(7, "Celeste")] if "Celeste" in body.decode() else []
f.post, f.time.sleep = fake, lambda s: None
os.environ.update(IGDB_ID="id", IGDB_SECRET="very-secret")
for _ in range(2):
    (d / "catalog.json").write_text(json.dumps({"games": [{"n": "Celeste"}, {"n": 'Odd "Name"'}]}))
    sys.argv = ["x", "--data", str(d)]; f.main()
assert len(asked) == 2 and '\\"' not in asked[1], asked
assert json.loads((d / "catalog.json").read_text())["games"] == [{"n": "Celeste", "c": "co1abc"}, {"n": 'Odd "Name"'}]
print("covers ok")
