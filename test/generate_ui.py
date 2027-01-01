"""The Generate button, start to finish. Needs dist/site/data with worlds/ (tools/build_worlds.py), the shared files on its list, and node test/serve.cjs 8123."""
from playwright.sync_api import sync_playwright
import zipfile
with sync_playwright() as p:
    b=p.chromium.launch(); g=b.new_page(viewport={'width':1360,'height':1000},accept_downloads=True); g.set_default_timeout(20000); er=[]; g.on('pageerror',lambda e:er.append(str(e)))
    g.goto('http://localhost:8123/?rooms=http://localhost:8123/yaml-rooms'); g.wait_for_selector('.row')
    def add(n):
        g.click('header >> text=Games'); g.locator('input[type=search]').fill(n); g.wait_for_timeout(300); g.locator('.row .add').first.click()
    def go():
        g.click('header >> text=Export'); g.wait_for_selector('.make'); g.click('text=Generate the multiworld')
    for n in ('OSRS Offline','Pokemon Infinite Fusion','Hollow Knight'): add(n)
    g.click('header >> text=Export'); g.wait_for_selector('.make'); g.screenshot(path='/tmp/shots/g0.png')
    with g.expect_download(timeout=60000) as d:
        g.click('text=Generate the multiworld'); g.wait_for_timeout(1500); print('status:',g.locator('.make [role=status]').inner_text()); g.screenshot(path='/tmp/shots/g1.png')
    print(d.value.suggested_filename,zipfile.ZipFile(d.value.path()).namelist())
    g.wait_for_selector('.made'); print(g.locator('.made').inner_text()); g.screenshot(path='/tmp/shots/g2.png',full_page=True)
    go(); g.wait_for_timeout(300); g.click('.make >> text=Stop'); g.wait_for_selector('text=Generate the multiworld'); print('stopped ok')
    add('Super Mario World'); go(); g.wait_for_selector('.make [role=alert]'); print(g.locator('.make [role=alert]').inner_text()); g.screenshot(path='/tmp/shots/g3.png',full_page=True); assert not er, er; print('generate ok')
