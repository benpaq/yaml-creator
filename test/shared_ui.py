"""The shared list on the page. Needs dist/site/data built with --shared (see tools/shared.py) and node test/serve.cjs 8123.
    python test/shared_ui.py FOLDER_OF_SHARED_FILES"""
import hashlib, io, sys, zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright
files = {hashlib.sha256(f.read_bytes()).hexdigest(): f for f in Path(sys.argv[1]).glob('*.apworld')}
with sync_playwright() as p:
    b = p.chromium.launch(); errors = []; asked = []
    c = b.new_context(viewport={'width': 1360, 'height': 900}, accept_downloads=True); g = c.new_page(); g.on('pageerror', lambda e: errors.append(str(e)))
    def file(route):
        sha = route.request.url.rsplit('/', 1)[1]; asked.append(route.request.url.split('/apworld/')[1][:30]); route.fulfill(body=files[sha].read_bytes(), headers={'access-control-allow-origin': '*'}) if sha in files else route.fulfill(status=404)
    c.route('**/yaml-rooms/apworld/**', file)
    g.goto('http://localhost:8123/'); g.wait_for_selector('.games table')
    heads = lambda: g.locator('.games section h2').all_inner_texts(); at = lambda: next(i for i, h in enumerate(heads()) if 'Shared with everyone' in h)
    assert heads()[at() - 1].startswith('Stable') and heads()[at() + 1].startswith('Unstable'), heads(); print(g.locator('.games section').nth(at()).locator('.row').all_inner_texts()); g.screenshot(path='/tmp/shots/70-shared.png')
    for by in ('PR status', 'Both', 'Stability'):
        g.locator('[aria-label="Group by"] button', has_text=by).click(); before, after = heads()[at() - 1], heads()[at() + 1]; assert at() > 0 and before.startswith('Core' if by == 'PR status' else 'Stable') and after.startswith('In Review' if by == 'PR status' else 'Unstable'), (by, heads())
    g.locator('.chip', has_text='Unstable').click(); assert g.locator('h2:has-text("Shared with everyone")').count() == 0; g.locator('.chip', has_text='Unstable').click()  # filters still filter
    custom = g.locator('[aria-label="PR status"] .chip', has_text='Custom'); custom.click(); assert g.locator('.games section').count() == 1 and g.locator('.row').count() == int(custom.inner_text().split()[-1]) > 0, custom.inner_text()
    assert 'Custom' in g.locator('.row').first.inner_text(); g.screenshot(path='/tmp/shots/73-custom.png'); custom.click()
    g.locator('input[type=search]').fill('civil'); g.wait_for_timeout(200); names = g.locator('.row .plain').all_inner_texts(); assert 'Civilization VI (shared)' in names and 'Civilization VI' in names, names
    g.locator('.row .plain', has_text='Civilization VI (shared)').click(); g.wait_for_selector('.gamepage'); assert 'The shared file' in g.locator('.gamepage').inner_text(); g.screenshot(path='/tmp/shots/71-page.png'); g.click('.gamepage .main'); g.click('text=Edit options')
    g.wait_for_selector('[data-a^="opt:"]'); print('options', g.locator('[data-a^="opt:"]').count(), '|', g.locator('.titles').first.inner_text().replace('\n', ' ')[:90]); g.screenshot(path='/tmp/shots/72-options.png')
    pick = g.locator('.titles select').first; src = lambda: g.evaluate("(() => { for (const k of Object.keys(localStorage)) { const m = localStorage[k].match(/\"src\":\\{[^}]*\\}/); if (m) return m[0]; } })()")
    def choose(label): pick.select_option(label=label); g.wait_for_selector('[data-a^="opt:"]'); g.wait_for_timeout(900); return src()
    assert '"core"' in choose('Built in'); assert 'shared.civ6' in choose('Shared'), src()  # there and back again
    g.click('header >> text=Export'); g.wait_for_selector('.export'); tree = g.locator('.export').inner_text(); assert 'civ6.apworld' in tree and 'shared.civ6' not in tree
    with g.expect_download(timeout=60000) as d: g.click('text=Download everything')
    z = zipfile.ZipFile(d.value.path()); print(z.namelist()); assert 'custom_worlds/civ6.apworld' in z.namelist(); assert hashlib.sha256(z.read('custom_worlds/civ6.apworld')).hexdigest() in files
    y = next(n for n in z.namelist() if n.startswith('Players/')); assert 'Civilization VI:' in z.read(y).decode() and '(shared)' not in z.read(y).decode()
    # a game with two shared versions, and an ordinary one from the sheet
    for name, label, want in (('Manual_Cartoon', 'Shared (2)', 'Shared (2)'), ('Stardew', None, None), ('ActRaiser', 1, '"id":"actraiser"')):
        g.click('header >> text=Games'); g.locator('input[type=search]').fill(name); g.wait_for_timeout(200); g.locator('.row .add').first.click(); g.click('text=Edit options'); g.wait_for_selector('.titles select'); pick = g.locator('.titles select').first
        labels = pick.locator('option').all_inner_texts(); print(name, labels[:5]); assert len(labels) == len(set(labels))
        if label is not None: pick.select_option(**({'index': label} if isinstance(label, int) else {'label': label})); g.wait_for_timeout(900); assert g.evaluate('Object.values(localStorage).join()').find(want) > 0, want
    print('asked for', asked); assert not errors, errors; print('shared list ok')
