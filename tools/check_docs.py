"""Run against an HTTP preview or the published project root."""
from playwright.sync_api import sync_playwright
from sys import argv
from urllib.parse import urljoin, urlsplit
base=argv[1] if len(argv)>1 else "http://127.0.0.1:8711/"
with sync_playwright() as p:
    browser=p.chromium.launch(channel="msedge")
    page=browser.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('response',lambda r:errors.append(r.url) if r.status>=400 else None)
    assert page.goto(base).ok
    assert page.locator('header a[href$="/docs/"]').count()==1
    page.wait_for_selector('#modes button')
    assert page.locator('#modes button').count()==8
    assert page.goto(urljoin(base,"desktop.html")).ok
    assert page.locator('#install a[href$="windows.3-x64.zip"]').count()==1
    root=urljoin(base,"docs/")
    assert page.goto(root).ok
    routes=page.locator('nav a').evaluate_all('links=>links.map(a=>a.href)')
    assert len(set(routes))==14
    for url in routes:
        assert page.goto(url).ok
        assert page.locator("nav [aria-current]").evaluate("a=>a.href")==url
        assert page.locator('h1').count()==1
        for link in page.locator('a[href]').evaluate_all('links=>links.map(a=>a.href)'):
            if urlsplit(link).netloc==urlsplit(base).netloc:
                assert link.startswith(base),link
                if link.startswith(url+"#"):
                    assert page.locator("#"+urlsplit(link).fragment).count()==1,link
        for w in (1280,390,320):
            page.set_viewport_size(dict(width=w,height=850))
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),(url,w)
    page.click("#browse")
    page.fill("#search","ML-KEM")
    page.wait_for_selector('nav a[href$="security/"]:visible')
    page.keyboard.press("Enter")
    page.wait_for_url("**/docs/security/")
    assert not errors,errors
    print(len(routes),"guides, mobile search and layout passed",base)
    browser.close()
