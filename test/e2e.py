import sys, time, re, json
from playwright.sync_api import sync_playwright
B='http://localhost:8123/?rooms=http://localhost:8123/yaml-rooms'
def shot(p,n): p.screenshot(path=f'/tmp/shots/{n}.png')
errs=[]
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    def person(name,w=1360,h=900):
        c=br.new_context(viewport=dict(width=w,height=h),accept_downloads=True,permissions=['clipboard-read','clipboard-write']); p=c.new_page()
        p.on('console',lambda m: errs.append((name,m.type,m.text)) if m.type=='error' and 'ERR_TUNNEL' not in m.text else None); p.on('pageerror',lambda e: errs.append((name,'page',str(e)[:400])))
        return p
    a=person('A'); a.goto(B); a.wait_for_selector('.games .grid'); shot(a,'1-games')
    print('sections',a.locator('.games section h2').all_inner_texts())
    a.fill('[aria-label="Search games"]','stardew'); a.locator('.game:has-text("Stardew Valley") .add').first.click()
    a.fill('[aria-label="Search games"]','hollow knight'); a.locator('.game:has-text("Hollow Knight") .add').first.click()
    a.fill('[aria-label="Search games"]','subnautica'); a.locator('.game:has-text("Subnautica") .add').first.click()
    a.fill('[aria-label="Search games"]',''); a.click('nav >> text=Options'); a.wait_for_selector('.opt'); a.click('.slot:has-text("Stardew")'); a.wait_for_selector('.opt')
    a.click('.tabs >> text=Major Unlocks'); a.locator('[data-a="opt:season_randomization"] .modes >> text=Weighted').click(); a.wait_for_timeout(200)
    for i,v in enumerate((0,50,20,30)): a.locator('[data-a="opt:season_randomization"] .weight input').nth(i).evaluate('(e,v)=>{e.value=v;e.dispatchEvent(new Event("input",{bubbles:true}))}',v)
    a.locator('[data-a="opt:cropsanity"] >> text=Disabled').click(); a.wait_for_timeout(200); shot(a,'2-options')
    print('yaml',a.locator('.side .yaml').inner_text()[:600].replace('\n','|'))
    # room
    a.click('text=Invite'); a.fill('.card2 .field input','Ben'); a.click('text=Start a room'); a.wait_for_selector('.code1'); link=a.locator('.code1').inner_text(); code=link.split('#')[1]; print('room',link); shot(a,'3-invite'); a.keyboard.press('Escape')
    b=person('B',1200,800); b.goto(B+'#'+code); b.wait_for_selector('.ask'); b.fill('.ask input','Zach'); b.click('.ask .main'); b.wait_for_selector('.slot'); 
    b.click('.slot:has-text("Stardew")'); b.click('.tabs >> text=Major Unlocks'); b.wait_for_selector('[data-a="opt:backpack_progression"]')
    print('B sees weights', b.locator('[data-a="opt:season_randomization"] .weight b').all_inner_texts())
    b.locator('[data-a="opt:cropsanity"] >> text=Enabled').click(); b.locator('[data-a="opt:cropsanity"] .top').hover(); b.wait_for_timeout(500)
    a.wait_for_selector('.tag'); print('A sees',a.locator('.tag').all_inner_texts(),a.locator('.cursor span').all_inner_texts(),a.locator('.person small').all_inner_texts(),a.locator('.feed li').first.inner_text()); shot(a,'4-live-A'); shot(b,'4-live-B')
    # own games only
    a.click('.second.on'); a.locator('.card2 .check').click(); a.keyboard.press('Escape'); b.wait_for_selector('.note.warn'); print('B locked:',b.locator('.note.warn').inner_text())
    # B adds own, custom apworld by drop
    b.click('text=Add a game'); b.wait_for_selector('.games .grid')
    b.set_input_files('[aria-label="Add custom .apworld"]','/home/claude/work/idx/apworlds/cccharles-0.0.3.apworld'); t=time.time(); b.wait_for_selector('.toast .link',timeout=60000); print('custom read in',round(time.time()-t,1),'s:',b.locator('.toast').inner_text()); b.click('.toast .link'); b.wait_for_selector('.opt'); shot(b,'5-custom')
    a.wait_for_selector('.slot:has-text("Choo-Choo")'); a.click('.slot:has-text("Choo-Choo")'); a.wait_for_selector('.opt'); print('A sees custom options',a.locator('.opt').count())
    # disconnect and come back
    b.context.set_offline(True); b.wait_for_timeout(300); 
    a.click('nav >> text=Export'); a.wait_for_selector('.card'); shot(a,'6-export'); print(a.locator('.card').all_inner_texts())
    a.click('text=Download it now anyway')
    with a.expect_download(timeout=60000) as d: a.click('.box .main')
    d.value.save_as('/tmp/shots/out.zip'); a.wait_for_selector('.box .good'); print(a.locator('.box .good').inner_text(),a.locator('.missing').inner_text() if a.locator('.missing').count() else ''); shot(a,'7-exported')
    print('errors',errs[:12]); br.close()
