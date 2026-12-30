"""The update pop-up, with a stand-in for the Windows app. Needs: bash test/dist.sh && node test/serve.cjs 8123"""
from playwright.sync_api import sync_playwright
FAKE = """(o) => { const on = [], calls = window.calls = []; let tries = 0;
  Object.defineProperty(window, 'chrome', { value: { webview: { addEventListener: (_, f) => on.push(f), postMessage: ({ id, cmd }) => { calls.push(cmd);
    const say = (m) => setTimeout(() => on.forEach((f) => f({ data: { id, ...m } })), 60);
    if (cmd === 'checkUpdate') return say(o.error ? { error: o.error } : { result: { build: o.build, current: 9 } });
    if (cmd === 'installUpdate') { if (o.fail && !tries++) return say({ error: 'The download failed. Check your internet connection.' }); return; }
    say({ result: cmd === 'info' ? { version: '1.0.9', archipelago: null } : null }); } } }, configurable: true }); }"""
with sync_playwright() as p:
    b = p.chromium.launch(); errors = []
    def app(**o):
        g = b.new_context(viewport={'width': 1360, 'height': 860}).new_page(); g.on('pageerror', lambda e: errors.append(str(e)))
        g.route('https://yaml.armeniabot.com/**', lambda r: r.fulfill(response=r.fetch(url=r.request.url.replace('https://yaml.armeniabot.com', 'http://localhost:8123')), headers={'access-control-allow-origin': '*'}))
        g.add_init_script(f'({FAKE})({__import__("json").dumps(o)})'); g.goto('http://localhost:8123/'); g.wait_for_selector('.games table'); g.wait_for_timeout(300); return g
    button = 'header button:has-text("Check for updates")'
    g = app(build=12, fail=True); g.wait_for_selector('.update'); text = g.locator('.update').inner_text()
    assert 'An update is available' in text and 'Build 12' in text and 'build 9' in text, text
    assert g.evaluate('document.activeElement.textContent') == 'Update now'; g.screenshot(path='/tmp/shots/40-update.png')
    g.click('text=Later'); assert g.locator('.update').count() == 0; assert g.locator('header >> text=Update ready').count() == 1; g.screenshot(path='/tmp/shots/41-later.png')
    g.click('header >> text=Update ready'); g.click('text=Update now'); g.wait_for_selector("text=The update didn't work"); assert 'The download failed' in g.locator('.update').inner_text(); g.screenshot(path='/tmp/shots/42-failed.png')
    g.click('text=Try again'); g.wait_for_selector('text=Downloading build 12'); g.keyboard.press('Escape'); assert g.locator('.update').count() == 1; g.screenshot(path='/tmp/shots/43-going.png'); assert g.evaluate('calls.filter((c) => c === "installUpdate").length') == 2
    g = app(build=9); assert g.locator('.update').count() == 0 and g.locator('.toast').count() == 0 and g.evaluate('calls.includes("checkUpdate")')
    g.click(button); g.wait_for_selector("text=You're on the newest version, build 9."); g.screenshot(path='/tmp/shots/44-newest.png')
    g = app(error="Couldn't check for updates. Are you online?"); assert g.locator('.toast').count() == 0
    g.click(button); g.wait_for_selector('.toast:has-text("Are you online?")')
    g = b.new_page(); g.goto('http://localhost:8123/'); g.wait_for_selector('.games table'); assert g.locator('header >> text=updates').count() == 0 and g.locator('a.get').count() == 1
    assert not errors, errors; print('update pop-up ok')
