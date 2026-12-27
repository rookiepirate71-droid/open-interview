"""Smoke test against a local preview. Requires Playwright and Edge."""
from playwright.sync_api import sync_playwright
from sys import argv

base=argv[1] if len(argv)>1 else "http://127.0.0.1:8711/"

with sync_playwright() as p:
    browser=p.chromium.launch(channel="msedge",args=["--enable-unsafe-swiftshader"])
    for width,height,motion in [(1440,900,True),(390,844,True),(320,650,False),(1024,768,False),(844,390,True)]:
        print(width,height,motion,flush=True)
        page=browser.new_page(viewport=dict(width=width,height=height),
            reduced_motion="no-preference" if motion else "reduce")
        page.set_default_timeout(5000)
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.on("response",lambda r:errors.append(r.url) if r.status>=400 else None)
        page.goto(base+"desktop.html")
        page.evaluate("document.fonts.ready")
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        if motion:
            page.wait_for_selector('.mesh.live')
            page.click('#motion')
            assert 'Resume' in page.text_content('#motion')
            page.click('#motion')
        else:
            assert page.is_hidden('#motion')
        page.click('.hero .play')
        page.wait_for_function("document.querySelector('audio').currentTime>0.1")
        page.click('.hero .play')
        assert page.evaluate("document.querySelector('audio').paused")
        if width<761:
            page.click('.menu')
        page.click('nav a[href="#features"]')
        assert page.locator('.part').count()==6
        for button in page.locator('.part').all():
            button.focus()
            page.keyboard.press('Enter')
            assert page.is_visible('dialog.info')
            page.keyboard.press('Escape')
        if motion:
            for progress in (.2,.5,.7,.99,.1):
                page.evaluate("""p=>{let s=document.querySelector('.stage')
                    scrollTo(0,s.offsetTop+(s.offsetHeight-innerHeight)*p)}""",progress)
                page.wait_for_function("""p=>Math.abs(parseFloat(
                    document.querySelector('.stage').style.getPropertyValue('--progress'))-p)<.005""",arg=progress)
                page.locator('.capture').wait_for(state='visible' if progress>.9 else 'hidden')
            page.click('#theme')
            assert 'obsidian' in page.get_attribute('.capture img','src')
        page.click('.stageHead a')
        page.click('.capture')
        assert 'rune-ui' in page.get_attribute('dialog img','src')
        page.keyboard.press('Escape')
        for j in (0,1):
            page.locator('.switch button').nth(j).click()
            assert ('4 / 4' if j else '1 / 4') in page.inner_text('#answer')
        for link in page.locator('.print').all():
            link.click()
            page.wait_for_function("document.querySelector('dialog img').naturalWidth===2400")
            assert page.locator('dialog a').get_attribute('href').endswith('.jpg')
            page.keyboard.press('Escape')
        page.click('summary')
        assert page.is_visible('table')
        page.locator('footer').scroll_into_view_if_needed()
        page.eval_on_selector('footer .mic', 'img => img.decode()')
        assert page.evaluate("""[...document.querySelectorAll('footer a')].every(a => {
            const r = a.getBoundingClientRect()
            return r.left >= 0 && r.right <= innerWidth && r.height >= 44
        })""")
        page.click('.closingLinks a[href="#top"]')
        page.wait_for_function('scrollY === 0')
        assert not errors,errors
        page.goto(base+'demo.html')
        page.wait_for_url('**/desktop.html#demo')
        page.close()
    browser.close()