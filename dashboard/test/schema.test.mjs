import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Client } from 'pg'

const connectionString = process.env.OI_TEST_DATABASE_URL
test('setup requires the non-deferrable key used by repeat saves', {
  skip: !connectionString && 'Set OI_TEST_DATABASE_URL to a disposable local PostgreSQL database'
}, async t => {
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(connectionString).hostname))
  const db = new Client({ connectionString })
  await db.connect()
  const schema = 'test_' + randomUUID().replaceAll('-', '')
  const sql = (await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8'))
    .replaceAll('open_interview', schema)
  t.after(async () => {
    await db.query('ROLLBACK')
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    await db.end()
  })
  await db.query(sql)
  await db.query(sql)
  await db.query(`ALTER TABLE ${schema}.practice DROP CONSTRAINT practice_pkey`)
  for (const key of ['(ended)', '(owner_id, ended) DEFERRABLE']) {
    await db.query(`ALTER TABLE ${schema}.practice ADD CONSTRAINT wrong_key UNIQUE ${key}`)
    await assert.rejects(db.query(sql), /unique key/)
    await db.query('ROLLBACK')
    await db.query(`ALTER TABLE ${schema}.practice DROP CONSTRAINT wrong_key`)
  }
  await assert.rejects(db.query(sql), /unique key/)
  await db.query('ROLLBACK')
  await db.query(`CREATE UNIQUE INDEX ON ${schema}.practice (ended, owner_id)`)
  await db.query(sql)
})
