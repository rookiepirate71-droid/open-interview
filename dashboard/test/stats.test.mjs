import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { Client } from 'pg'
import { modes, readSummary, validSummary } from '../summary.js'

const summary = { ended: Date.now() - 1000, mode: 'interview', seconds: 85, answers: 2, words: 41 }
const fragment = '#' + new URLSearchParams(summary)

test('only bounded counts and known modes can cross the desktop handoff', () => {
  assert.deepEqual(readSummary(fragment), summary)
  for (const mode of Object.keys(modes)) assert.ok(validSummary({ ...summary, mode }))
  for (const extra of [
    { owner_id: randomUUID() }, { transcript: 'private' }, { mode: '__proto__' },
    { words: 1 }, { words: 1.5 }, { answers: 0 }, { seconds: 86401 },
    { seconds: '12' }, { ended: Date.now() + 600_000 }
  ]) assert.equal(validSummary({ ...summary, ...extra }), false)
  for (const invalid of [
    fragment + '&mode=study', fragment + '&token=private', fragment.replace('85&', '8e1&'),
    fragment.replace('interview', '"><b>'), '', '#' + 'a'.repeat(300)
  ]) assert.equal(readSummary(invalid), null)
})

const connectionString = process.env.OI_TEST_DATABASE_URL
test('verified accounts can only read their own sessions and retries count once', {
  skip: !connectionString && 'Set OI_TEST_DATABASE_URL to a disposable local PostgreSQL database'
}, async t => {
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(connectionString).hostname))
  const db = new Client({ connectionString })
  await db.connect()
  const a = randomUUID()
  const b = randomUUID()
  t.after(async () => {
    await db.query('DELETE FROM open_interview.practice WHERE owner_id IN ($1, $2)', [a, b])
    await db.end()
  })
  const schema = await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8')
  await db.query(schema)
  await db.query(schema)
  const { privateKey, publicKey } = await generateKeyPair('EdDSA')
  const keys = { keys: [{ ...await exportJWK(publicKey), kid: 'test', alg: 'EdDSA' }] }
  const jwks = createServer((_, res) => res.end(JSON.stringify(keys)))
  jwks.listen(0, '127.0.0.1')
  await once(jwks, 'listening')
  t.after(() => jwks.close())
  const issuer = 'https://auth.example.test'
  process.env.DATABASE_URL = connectionString
  process.env.NEON_AUTH_BASE_URL = issuer + '/neondb/auth'
  process.env.NEON_AUTH_JWKS_URL = 'http://127.0.0.1:' + jwks.address().port + '/keys'
  const { default: stats } = await import('../stats.mjs')
  const sign = (sub, overrides = {}) => new SignJWT({
    sub, iss: issuer, aud: issuer, exp: Math.floor(Date.now() / 1000) + 60,
    role: 'authenticated', emailVerified: true, ...overrides
  }).setProtectedHeader({ alg: 'EdDSA', kid: 'test' }).sign(privateKey)
  const tokens = { [a]: await sign(a), [b]: await sign(b) }
  const call = (id, body, extra = {}, method = body === undefined ? 'GET' : 'POST', handler = stats) =>
    handler(new Request('https://stats.example.test/', {
      method, headers: {
        origin: 'https://voice-voice.online', 'content-type': 'application/json',
        'x-account': id, authorization: 'Bearer ' + tokens[id], ...extra
      }, body: typeof body === 'string' ? body : JSON.stringify(body)
    }))

  const preflight = await call(a, undefined, { authorization: '' }, 'OPTIONS')
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://voice-voice.online')
  const other = await call(a, undefined, { origin: 'https://voice-voice.online.other.test' })
  assert.equal(other.status, 403)
  assert.equal(other.headers.has('access-control-allow-origin'), false)
  assert.equal((await call(a, undefined, { authorization: '' })).status, 401)
  assert.equal((await call(a, undefined, {}, 'DELETE')).status, 405)
  for (const invalid of [{ iss: 'https://wrong.test' }, { aud: 'wrong' }, { exp: 1 }]) {
    assert.equal((await call(a, undefined, { authorization: 'Bearer ' + await sign(a, invalid) })).status, 401)
  }
  for (const invalid of [{ role: 'anonymous' }, { banned: true }, { emailVerified: false }]) {
    assert.equal((await call(a, summary, { authorization: 'Bearer ' + await sign(a, invalid) })).status, 403)
  }
  assert.equal((await call(a, summary, { 'x-account': b })).status, 409)
  assert.equal((await call(a, summary, { 'content-type': 'text/plain' })).status, 415)
  for (const data of [{ ...summary, user_id: b }, { ...summary, transcript: 'secret' }, '{', ' '.repeat(2048) + JSON.stringify(summary)]) {
    assert.equal((await call(a, data)).status, 400)
  }
  assert.equal((await (await call(a)).json()).sessions, 0)
  const requests = await Promise.all([call(a, summary), call(a, summary)])
  assert.deepEqual(requests.map(r => r.status).sort(), [200, 201])
  assert.deepEqual(await (await call(a, { ...summary, words: 99 })).json(), { saved: false })
  assert.deepEqual(await (await call(b)).json(), { sessions: 0, seconds: 0, answers: 0, words: 0, recent: [] })
  assert.equal((await call(b, { ...summary, words: 64 })).status, 201)
  const restarted = (await import('../stats.mjs?restarted')).default
  const history = await call(a, undefined, {}, 'GET', restarted)
  assert.equal(history.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await history.json(), { sessions: 1, seconds: 85, answers: 2, words: 41, recent: [summary] })
  for (let i = 1; i <= 11; i++) assert.equal((await call(a, { ...summary, ended: summary.ended - i })).status, 201)
  const all = await (await call(a)).json()
  assert.equal(all.sessions, 12)
  assert.equal(all.recent.length, 10)
  assert.equal(all.recent[0].ended, summary.ended)
  assert.equal((await (await call(b)).json()).words, 64)
})
