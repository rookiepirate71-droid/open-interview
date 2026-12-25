import { attachDatabasePool } from '@neon/functions'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { Pool } from 'pg'
import { validSummary } from './summary.js'

const origin = 'https://voice-voice.online'
const issuer = new URL(process.env.NEON_AUTH_BASE_URL).origin
const keys = createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL))
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 8000 })
attachDatabasePool(pool)

const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Account',
  'Cache-Control': 'no-store',
  'Vary': 'Origin'
}

function reply(status, result) {
  return Response.json(result, { headers, status })
}

async function summaryFrom(request) {
  if (!request.body || Number(request.headers.get('content-length')) > 1024) return null
  const chunks = []
  let size = 0
  for await (const chunk of request.body) {
    size += chunk.length
    if (size > 1024) return null
    chunks.push(chunk)
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return validSummary(value) ? value : null
}

export default async function stats(request) {
  if (request.headers.get('origin') !== origin) return new Response(null, { status: 403 })
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (!['GET', 'POST'].includes(request.method)) return reply(405, { error: 'Method not allowed' })
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) return reply(401, { error: 'Sign in first' })

  let user
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer, audience: issuer, algorithms: ['EdDSA'], requiredClaims: ['sub', 'exp']
    })
    if (payload.role !== 'authenticated' || payload.emailVerified !== true || payload.banned
      || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(payload.sub)) {
      return reply(403, { error: 'A verified account is required' })
    }
    user = payload.sub
  } catch {
    return reply(401, { error: 'Sign in again' })
  }

  // A different tab may have changed the active account since the user reviewed this session.
  if (request.headers.get('x-account') !== user) return reply(409, { error: 'Account changed' })

  try {
    if (request.method === 'POST') {
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
        return reply(415, { error: 'Expected JSON' })
      }
      const session = await summaryFrom(request).catch(() => null)
      if (!session) return reply(400, { error: 'Invalid session summary' })
      const { ended, mode, seconds, answers, words } = session
      const result = await pool.query(
        `INSERT INTO open_interview.practice (owner_id, ended, mode, seconds, answers, words)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (owner_id, ended) DO NOTHING`,
        [user, ended, mode, seconds, answers, words]
      )
      return reply(result.rowCount ? 201 : 200, { saved: result.rowCount === 1 })
    }

    const { rows } = await pool.query(
      `SELECT count(*)::int AS sessions, coalesce(sum(seconds), 0)::float8 AS seconds,
         coalesce(sum(answers), 0)::float8 AS answers, coalesce(sum(words), 0)::float8 AS words,
         ARRAY(SELECT row_to_json(r) FROM (
           SELECT ended::float8, mode, seconds, answers, words FROM open_interview.practice
           WHERE owner_id = $1 ORDER BY ended DESC LIMIT 10
         ) r) AS recent
       FROM open_interview.practice WHERE owner_id = $1`, [user]
    )
    return reply(200, rows[0])
  } catch {
    return reply(503, { error: 'Statistics temporarily unavailable' })
  }
}
