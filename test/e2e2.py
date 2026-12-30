from playwright.sync_api import sync_playwright
B='http://localhost:8123/?rooms=http://localhost:8123/yaml-rooms'; errs=[]
def shot(p,n): p.screenshot(path=f'/tmp/shots/{n}.png')
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    def person(name,w=1360,h=900):
        c=br.new_context(viewport=dict(width=w,height=h),accept_downloads=True); p=c.new_page(); p.route('**/yaml-rooms/apworld/**',lambda r:r.abort())
        p.on('console',lambda m: errs.append((name,m.text[:200])) if m.type=='error' and 'ERR_FAILED' not in m.text and 'DISCONNECTED' not in m.text else None); p.on('pageerror',lambda e: errs.append((name,'page',str(e)[:400]))); return p
    a=person('A'); a.goto(B); a.wait_for_selector('.games table'); a.click('nav >> text=Options'); a.wait_for_selector('text=No games yet'); a.click('nav >> text=Games')
    a.evaluate("document.querySelector('.games')"); 
    a.click('nav >> text=Options'); 
    # drop files on the page
    txt=open('/tmp/old.yaml').read()
    a.evaluate("""t=>{const d=new DataTransfer();d.items.add(new File([t],'old.yaml'));dispatchEvent(new DragEvent('drop',{dataTransfer:d,cancelable:true}))}""",txt)
    a.wait_for_selector('.slot:has-text("Hollow")'); a.wait_for_timeout(400); print('notice:',a.locator('.toast').inner_text().replace('\n',' '))
    a.click('.slot:has-text("Stardew")'); a.wait_for_selector('.opt'); a.click('text=Only what\'s changed'); a.wait_for_timeout(200)
    print('changed:',a.locator('.opt h3').all_inner_texts()); print('note:',a.locator('.note.warn').all_inner_texts()); a.click('text=Show all'); y=a.locator('.side .yaml').inner_text(); a.click('text=Show changes only')
    print('kept triggers',('triggers' in y),'plando',('items, bosses' in y),'desc',('from last month' in y),'unknown',('old_removed_option' in y)); shot(a,'8-opened')
    a.click("text=Only what's changed")
    # a slider drag is one undo
    a.fill('[aria-label="Search options"]','profit'); s=a.locator('[data-a="opt:profit_margin"] input[type=range]')
    for v in range(100,300,20): s.evaluate('(e,v)=>{e.value=v;e.dispatchEvent(new Event("input",{bubbles:true}))}',v)
    a.wait_for_timeout(100); v1=s.input_value(); a.click('.feed .link'); a.wait_for_timeout(100); print('undo',v1,'->',s.input_value()); 
    a.fill('[aria-label="Search options"]','start inventory'); a.wait_for_timeout(200); a.locator('[data-a="opt:start_inventory"] .picker input').fill('stardrop'); a.wait_for_selector('.menu button'); print('names:',a.locator('.menu button').all_inner_texts()[:4]); shot(a,'9-names'); a.keyboard.press('Enter'); a.wait_for_timeout(100); print('inventory',a.locator('[data-a="opt:start_inventory"] .count').all_inner_texts()); a.fill('[aria-label="Search options"]','')
    # room, reload, drop the line mid-edit
    a.click('text=Invite'); a.click('text=Start a room'); a.wait_for_selector('.code1'); code=a.locator('.code1').inner_text().split('#')[1]; a.keyboard.press('Escape')
    b=person('B'); b.goto(B+'#'+code); b.fill('.ask input','Zach'); b.click('.ask .main'); b.wait_for_selector('.slot'); b.click('.slot:has-text("Hollow")'); b.wait_for_selector('.opt')
    a.click('.slot:has-text("Hollow")'); a.wait_for_selector('[data-a="opt:RandomizeNail"]')
    a.reload(); a.wait_for_selector('.second.on',timeout=15000); print('rejoined after reload:',a.locator('.second.on').inner_text(), len(a.locator('.person').all()))
    a.click('.slot:has-text("Hollow")'); a.wait_for_selector('[data-a="opt:RandomizeNail"]')
    b.evaluate("()=>{const W=WebSocket.prototype.close}")
    b.context.set_offline(True); b.evaluate("window.dispatchEvent(new Event('offline'))"); 
    b.locator('[data-a="opt:RandomizeNail"] .seg >> text="On"').click(); a.locator('[data-a="opt:RandomizeMaps"] .seg >> text="On"').click(); b.wait_for_timeout(600); b.context.set_offline(False); b.wait_for_timeout(2500)
    f=lambda p,o:p.locator(f'[data-a="opt:{o}"] .seg[aria-pressed=true]').inner_text()
    print('both agree:',f(a,'RandomizeNail'),f(b,'RandomizeNail'),f(a,'RandomizeMaps'),f(b,'RandomizeMaps'))
    # follow
    b.click('.person'); a.click('nav >> text=Games'); b.wait_for_selector('.games table',timeout=5000); print('follow works'); 
    a.click('text=Both'); a.wait_for_timeout(150); a.fill('[aria-label="Search games"]','zelda'); a.wait_for_timeout(150); print(a.locator('.games section h2').all_inner_texts()); a.locator('tbody th .plain').first.click(); shot(a,'10-both')
    a.fill('[aria-label="Search games"]','alabaster'); a.locator('.add').first.click(); a.click('.toast .link'); a.wait_for_selector('.note a',timeout=40000); print('unread version:',a.locator('.note').inner_text().replace('\n',' ')); 
    c=person('C',390,844); c.goto(B); c.wait_for_selector('.games table'); print('phone overflow',c.evaluate('document.documentElement.scrollWidth-innerWidth')); shot(c,'11-phone')
    c.fill('[aria-label="Search games"]','stardew'); c.locator('.add').first.click(); c.click('.toast .link'); c.wait_for_selector('.opt'); print('phone overflow options',c.evaluate('document.documentElement.scrollWidth-innerWidth')); shot(c,'12-phone')
    print('errors',errs[:10]); br.close()
