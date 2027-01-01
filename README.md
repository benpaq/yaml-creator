# YAML Creator

A better way to make [Archipelago](https://archipelago.gg) YAMLs: a website and a Windows app that share one page.

- **Games:** every game on the [Archipelago Games Sheet](https://docs.google.com/spreadsheets/d/1iuzDTOAvdoNe8Ne8i461qGNucg5OuEoF-Ikqs8aUQZw/edit?gid=58422002), by stability and PR status, with a version picker and your own .apworlds.
- **Options:** search, weighted and random values, presets, and old YAMLs open again without losing anything.
- **Together:** share a link and edit one multiworld live, with cursors and a list of changes.
- **Export:** checks everything, then makes a .zip, or saves straight into the Archipelago folder (app).

Fan-made. Not made or approved by the Archipelago team.

## How it fits together

| Folder | What it is |
|---|---|
| `site/` | The page. `js/doc.js` is the multiworld and every change to it, shared with the rooms server. `js/yamlio.js` reads and writes YAML. |
| `site/reader/` | Loads an .apworld with Archipelago's real code and lists its options. Runs in the browser with Pyodide, which keeps it away from the computer's files. |
| `site/js/generate-worker.js`, `site/reader/generator.py` | The Generate button: runs Archipelago's own generator in the browser. Needs `data/worlds/` from `tools/build_worlds.py`. |
| `server/` | Live rooms, as a module for armeniabot. Built to `dist/bot-module`. |
| `app/` | The Windows window around the page (C#, WebView2) and its installer. |
| `tools/` | Builds the site and the game data. |

`.github/workflows/site.yml` runs nightly: it reads new .apworld releases, rebuilds the game list and publishes the site. Every .apworld is somebody's Python code, so that step runs in a job with no secrets and no write access, and only checked JSON leaves it. Options are kept on the `data` branch. `app.yml` builds, tests and releases the Windows app on every push to `main`.

Covers come from [IGDB](https://www.igdb.com), which needs a free key: make an app at https://dev.twitch.tv/console, then add `IGDB_ID` and `IGDB_SECRET` under the repo's Settings > Secrets and variables > Actions. Without it, games get a plain name tile.

A game from the sheet that gets matched to the wrong .apworld, or to none, can be fixed by hand in `tools/aliases.json`. The same file fixes a wrong cover.

## Sharing an .apworld with everyone

Upload it to [`shared/`](shared). Everything about that is in [shared/README.md](shared/README.md). Only people who can write to this repository can do it.

## Working on it

```
npm install
npm run build
npm test
node test/serve.cjs 8123      # then open http://localhost:8123/?rooms=http://localhost:8123/yaml-rooms
```
The page needs `dist/site/data`; copy it from the `data` branch.

## The bot module

Put `dist/bot-module/modules/yaml-rooms` in the bot's `modules` folder, add `{ "name": "yaml-rooms", "enabled": true }` to `modules.json` and restart. It only answers addresses under `/yaml-rooms` on the web server the bot already runs. `YAML_SITE` in `.env` changes which site may use it (default `https://yaml.armeniabot.com`). Rooms are saved in `modules/yaml-rooms/data/rooms` and removed after 60 days without use.

Credits and licenses: [THIRD_PARTY.md](THIRD_PARTY.md).
