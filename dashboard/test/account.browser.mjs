// From dashboard/, with the root Playwright dependency and Chromium installed:
// node --test test/account.browser.mjs
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { build } from 'esbuild'

const origin = 'https://dashboard.test'
const session = { user: { id: 'a', email: 'a@example.test', emailVerified: true }, session: { id: 'test' } }
const summary = { ended: 1700000000000, mode: 'interview', seconds: 60, answers: 2, words: 72 }
const stats = { ...summary, sessions: 1, recent: [summary] }
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../browser.js', import.meta.url))],
  write: false, bundle: true, format: 'esm',
  define: { AUTH_URL: JSON.stringify(origin + '/auth'), STATS_URL: JSON.stringify(origin + '/stats') }
})

async function open(t, hash = '') {
  const browser = await chromium.launch({ executablePath: process.env.PW_TEST_BINARY })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8')
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    switch (url.pathname) {
      case '/': return route.fulfill({ contentType: 'text/html', body: html.replace('PUBLIC_ORIGINS', origin) })
      case '/dashboard.js': return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text })
      case '/auth/get-session': return route.fulfill({ json: session })
      case '/auth/token': return route.fulfill({ json: { token: 'test' } })
      case '/stats': return route.fulfill({ json: stats })
      default: return route.fulfill({ status: 204 })
    }
  })
  await page.goto(origin + '/' + hash)
  await page.locator('tbody tr').waitFor()
  return page
}

const recheck = page => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

test('a failed session recheck hides previous account details', async t => {
  const page = await open(t)
  await page.route('**/auth/get-session*', route => route.fulfill({ status: 503, json: { message: 'offline' } }))
  await recheck(page)
  await page.locator('#status.error').waitFor()
  assert.equal(await page.locator('#history').isVisible(), false)
  assert.equal(await page.locator('#account').textContent(), '')
  assert.equal(await page.locator('tbody tr').count(), 0)
  await page.unroute('**/auth/get-session*')
  await page.click('#retry')
  await page.locator('tbody tr').waitFor()
})

test('a session recheck during refresh supersedes the old response', { timeout: 15000 }, async t => {
  const page = await open(t)
  const held = Promise.withResolvers()
  await page.route('**/stats', route => held.resolve(route))
  await page.click('#refresh')
  const old = await held.promise
  await page.route('**/auth/get-session*', route => route.fulfill({ body: 'null', contentType: 'application/json' }))
  await recheck(page)
  assert.equal(await page.locator('#history').isVisible(), false)
  await old.fulfill({ json: stats })
  await page.locator('#email').waitFor()
  assert.equal(await page.locator('tbody tr').count(), 0)
})

test('an unsaved review survives its owner reloading but never follows an account change', async t => {
  const page = await open(t, '#' + new URLSearchParams(summary))
  await page.locator('#review').waitFor()
  await page.reload()
  await page.locator('#review').waitFor()
  await page.route('**/auth/get-session*', route => route.fulfill({
    json: { ...session, user: { ...session.user, id: 'b', email: 'b@example.test' } }
  }))
  await recheck(page)
  await page.getByText('b@example.test').waitFor()
  assert.equal(await page.locator('#review').isVisible(), false)
  assert.equal(await page.locator('#summary').textContent(), '')
  assert.equal(await page.evaluate(() => history.state?.summary), undefined)
  await page.reload()
  await page.getByText('b@example.test').waitFor()
  assert.equal(await page.locator('#review').isVisible(), false)
})

test('a committed save is acknowledged even when refreshing history fails', async t => {
  const page = await open(t, '#' + new URLSearchParams(summary))
  let posts = 0
  await page.route('**/stats', route => {
    if (route.request().method() === 'POST') {
      posts++
      return route.fulfill({ status: 201, json: { saved: true } })
    }
    return route.fulfill({ status: 503, json: { error: 'Unavailable' } })
  })
  await page.click('#save')
  await page.locator('#retry').waitFor()
  assert.match(await page.locator('#status').textContent(), /Session saved/)
  assert.equal(await page.locator('#review').isVisible(), false)
  await page.unroute('**/stats')
  await page.click('#retry')
  await page.locator('tbody tr').waitFor()
  assert.equal(posts, 1)
})
