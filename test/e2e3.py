import io, math, zipfile
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
B='http://localhost:8123/?rooms=http://localhost:8123/yaml-rooms'; errs=[]
def art(n):  # a stand-in picture, so the layout can be judged without anybody's box art
    n=int(''.join(c for c in n if c.isdigit()) or 0); im=Image.new('RGB',(264,374)); d=ImageDraw.Draw(im); a=[(40+n*37%120,60+n*53%120,90+n*71%130),(150+n*29%90,110+n*17%110,80+n*41%120)]
    for y in range(374): d.line((0,y,264,y),fill=tuple(int(a[0][k]+(a[1][k]-a[0][k])*y/374) for k in range(3)))
    d.ellipse((60+n%60,70,200+n%60,210),fill=tuple(min(255,c+60) for c in a[1])); d.polygon([(0,374),(0,280),(90,220+n%50),(180,290),(264,240),(264,374)],fill=tuple(c//2 for c in a[0]))
    b=io.BytesIO(); im.save(b,'JPEG'); return b.getvalue()
def shot(p,n): p.wait_for_timeout(250); p.screenshot(path=f'/tmp/shots/{n}.png')
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    def person(name,w=1360,h=900):
        c=br.new_context(viewport=dict(width=w,height=h),accept_downloads=True); p=c.new_page(); p.route('https://images.igdb.com/**',lambda r:r.fulfill(body=art(r.request.url.split('/')[-1]),content_type='image/jpeg')); p.route('**/yaml-rooms/apworld/**',lambda r:r.abort())
        p.on('console',lambda m: errs.append((name,m.text[:200])) if m.type=='error' and 'ERR_FAILED' not in m.text else None); p.on('pageerror',lambda e: errs.append((name,'page',str(e)[:400]))); return p
    a=person('A'); a.goto(B); a.wait_for_selector('.games table'); a.wait_for_timeout(500); shot(a,'20-list'); a.locator('.row td').nth(1).click(); a.wait_for_selector('.gamepage'); a.keyboard.press('Escape'); a.locator('.row .add').first.is_visible()
    for q in ('stardew valley','hollow knight'): a.fill('[aria-label="Search games"]',q); a.locator('.row .add').first.click()
    # a game that can't download by itself
    a.fill('[aria-label="Search games"]','kabuto park'); a.locator('.row .plain').first.click(); a.wait_for_selector('.gamepage'); print('page:',a.locator('.gamepage').inner_text().replace('\n',' | ')); print('links',a.locator('.gamepage a').evaluate_all('e=>e.map(x=>x.href)')); shot(a,'22-byhand')
    a.click('text=Add it now, get the file later'); a.click('.toast .link'); a.wait_for_selector('.editor .byhand'); shot(a,'23-byhand-options'); print('slot',a.locator('.slot:has-text("Kabuto")').inner_text().replace('\n',' | '))
    # the wrong name on the sheet is replaced by the game's real one when the file arrives
    a.set_input_files('.editor .byhand input','/home/claude/work/idx/apworlds/aus-1.0.0-beta.apworld'); a.wait_for_selector('.opt',timeout=60000); print('after the file:',a.locator('.editor h1').inner_text(),a.locator('.opt').count(),'options')
    a.fill('[aria-label="Search options"]',''); a.click('nav >> text=Games'); a.fill('[aria-label="Search games"]','against the storm'); a.locator('.row .plain').first.click(); a.wait_for_selector('.gamepage'); shot(a,'24-page'); a.keyboard.press('Escape'); assert a.locator('.gamepage').count()==0
    # done marks and the zip
    a.click('nav >> text=Options'); a.click('text=Invite'); a.fill('.card2 .field input','Ben'); a.click('text=Start a room'); a.wait_for_selector('.code1'); code=a.locator('.code1').inner_text().split('#')[1]; a.keyboard.press('Escape')
    b=person('B'); b.goto(B+'#'+code); b.fill('.ask input','Zach'); b.click('.ask .main'); b.wait_for_selector('.slot')
    b.click('nav >> text=Export'); b.wait_for_selector('.missing'); print('held:',b.locator('.missing').inner_text().replace('\n',' | '),'| main buttons',b.locator('.box .main').count()); shot(b,'25-waiting')
    n=a.locator('.slot').count()
    for i in range(n): a.locator('.slot').nth(i).click(); a.click('text=Mark done'); a.wait_for_timeout(120)
    b.wait_for_selector('.toast:has-text("Everyone\'s done")'); print('B told:',b.locator('.toast').inner_text().replace('\n',' ')); 
    with b.expect_download() as d: b.click('.box .main')
    d.value.save_as('/tmp/shots/done.zip'); print('zip:',zipfile.ZipFile('/tmp/shots/done.zip').namelist()); shot(b,'26-done')
    a.click('.slot:has-text("Stardew")'); a.wait_for_selector('.opt'); a.locator('[data-a="opt:exclude_ginger_island"] .seg >> text="On"').click(); b.wait_for_selector('.missing >> text=Waiting'); print('an edit takes the mark off again')
    # somebody joining can edit what they add, with "own games only" on
    a.click('.second.on'); a.locator('.card2 .check').click(); a.keyboard.press('Escape'); b.click('nav >> text=Games'); b.fill('[aria-label="Search games"]','subnautica'); b.locator('.row .add').first.click(); b.click('.toast .link'); b.wait_for_selector('.opt'); print('B may edit own game:',b.locator('.note.warn').count()==0); b.locator('[data-a="opt:free_samples"] .seg >> text="On"').click(); a.click('.slot:has-text("Subnautica")'); a.wait_for_selector('[data-a="opt:free_samples"] .seg[aria-pressed=true]:has-text("On")')
    # dead reckoning: A sweeps at a steady speed over a line that delivers in uneven bursts; how smoothly does it move for B?
    b.click('.slot:has-text("Subnautica")'); a.wait_for_timeout(200)
    b.evaluate("""()=>{window.S=[];const f=()=>{const c=document.querySelector('.cursor');if(c&&c.style.visibility!=='hidden'){const m=c.style.transform.match(/([-\\d.]+)px,\\s*([-\\d.]+)px/);if(m)S.push([performance.now(),+m[1],+m[2]])}requestAnimationFrame(f)};f()}""")
    [p.locator('[data-a="opt:goal"]').scroll_into_view_if_needed() for p in (a,b)]; box=a.locator('[data-a="opt:goal"]').bounding_box(); import time
    a.mouse.move(box['x']+20,box['y']+30); a.wait_for_timeout(300); t=time.time()
    while (q:=time.time()-t)<1.2: a.mouse.move(box['x']+20+q*420,box['y']+30)
    end=box['x']+20+q*420; a.mouse.move(end,box['y']+30); a.wait_for_timeout(700); S=b.evaluate('S')
    m=[s for s in S if s[1]>box['x']+60 and s[1]<end-60]; st=[m[i+1][1]-m[i][1] for i in range(len(m)-1)]; still=sum(abs(x)<.2 for x in st)
    print(f'cursor: {len(m)} frames in motion, {still} standing still, {sum(x<-1 for x in st)} going backwards, ends {S[-1][1]-end:+.1f}px off')
    print('errors',errs[:10]); br.close()
