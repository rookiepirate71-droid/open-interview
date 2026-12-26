import { createAuthClient } from '@neon/auth'
import { modes, readSummary } from './summary.js'

const $ = selector => document.querySelector(selector)
const auth = createAuthClient(AUTH_URL)
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const amount = n => n.toLocaleString()
const duration = s => s >= 3600
  ? Math.floor(s / 3600) + 'h ' + Math.floor(s % 3600 / 60) + 'm'
  : Math.floor(s / 60) + 'm ' + s % 60 + 's'

let account
let busy = false
let recheck = false
const incoming = location.hash.startsWith('#ended=')
let pending = readSummary(incoming ? location.hash : history.state?.summary || '')
if (incoming) history.replaceState(pending ? { summary: location.hash } : null, '', location.pathname)

function clearPending() {
  pending = null
  history.replaceState(null, '', location.pathname)
  $('#review').hidden = true
  $('#summary').textContent = ''
}

function message(text = '', error = false) {
  $('#status').textContent = text
  $('#status').classList.toggle('error', error)
}

function hideHistory() {
  $('#review').hidden = true
  $('#summary').textContent = ''
  $('#history').hidden = $('#logout').hidden = $('#results').hidden = true
  $('#account').textContent = ''
  $('tbody').replaceChildren()
  for (const el of document.querySelectorAll('dd')) el.textContent = ''
}

function signInScreen() {
  account = null
  hideHistory()
  $('#login').hidden = $('#docs').hidden = $('#email-form').hidden = false
  $('#code-form').hidden = true
  $('#code').value = ''
  $('#explain').textContent = pending
    ? 'Sign in to review your session before saving it.'
    : 'Sign in to see the sessions you’ve saved from Rune.'
}

async function run(task) {
  if (busy) return
  busy = true
  message()
  $('#retry').hidden = true
  const controls = document.querySelectorAll('button, input')
  controls.forEach(el => { el.disabled = true })
  try {
    await task()
  } catch (error) {
    if (error.status === 429) {
      message('Too many attempts. Wait a moment before trying again.', true)
    } else if (!$('#login').hidden && !$('#code-form').hidden && error.status >= 400 && error.status < 500) {
      $('#code').value = ''
      message('That code did not work. Check it or request a new one.', true)
    } else if (error.status === 401) {
      signInScreen()
      message('Sign in again to continue.', true)
    } else {
      message('Could not reach the service. Check your connection and try again.', true)
      $('#retry').hidden = !$('#login').hidden
    }
  } finally {
    busy = false
    controls.forEach(el => { el.disabled = false })
    if (recheck) {
      recheck = false
      await run(loadAccount)
    }
  }
}

async function request(session) {
  const { data, error } = await auth.token()
  if (error || !data?.token) {
    signInScreen()
    message('Sign in again to continue.', true)
    return
  }
  const res = await fetch(STATS_URL, {
    method: session ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + data.token,
      'X-Account': account.id,
      ...(session && { 'Content-Type': 'application/json' })
    },
    body: session ? JSON.stringify(session) : undefined,
    cache: 'no-store', redirect: 'error'
  })
  if ([401, 403, 409].includes(res.status)) {
    signInScreen()
    message('Your account changed or expired. Please sign in again.', true)
    return
  }
  if (!res.ok) throw Error('Statistics unavailable')
  return res.json()
}

function showStats(stats) {
  for (const key of ['sessions', 'answers', 'words']) $('#' + key).textContent = amount(stats[key])
  $('#seconds').textContent = duration(stats.seconds)
  const rows = $('tbody')
  rows.replaceChildren()
  const longest = Math.max(...stats.recent.map(r => r.seconds))
  for (const item of stats.recent) {
    const tr = rows.insertRow()
    const practice = tr.insertCell()
    const when = document.createElement('time')
    when.dateTime = new Date(item.ended).toISOString()
    when.textContent = date.format(item.ended)
    practice.append(modes[item.mode], when)
    const meter = document.createElement('meter')
    meter.max = longest
    meter.value = item.seconds
    meter.setAttribute('aria-hidden', 'true')
    const elapsed = document.createElement('span')
    elapsed.textContent = duration(item.seconds)
    tr.insertCell().append(meter, elapsed)
    tr.insertCell().textContent = amount(item.answers)
    tr.insertCell().textContent = amount(item.words)
  }
  $('table').hidden = !stats.sessions
  $('#empty').hidden = Boolean(stats.sessions)
  $('#results').hidden = false
}

async function loadAccount() {
  hideHistory()
  // Neon Auth caches getSession across calls. Revalidate the cookie before showing private data.
  const { data, error } = await auth.getSession({ fetchOptions: { headers: { 'X-Force-Fetch': '1' } } })
  if (recheck) return
  if (error) throw error
  if (!data?.user) {
    signInScreen()
    return
  }
  account = data.user
  $('#email').value = ''
  $('#login').hidden = $('#docs').hidden = $('#results').hidden = true
  $('#logout').hidden = $('#history').hidden = false
  $('#account').textContent = account.email
  if (pending && history.state?.reviewer && history.state.reviewer !== account.id) {
    clearPending()
    message('Account changed. Reopen the session from Rune to review it again.')
  }
  $('#review').hidden = !pending
  if (pending) {
    if (!history.state?.reviewer) {
      history.replaceState({ ...history.state, reviewer: account.id }, '', location.pathname)
    }
    const p = pending
    $('#summary').textContent = [modes[p.mode], date.format(p.ended), duration(p.seconds),
      amount(p.answers) + ' answers', amount(p.words) + ' words'].join(' · ')
  }
  const stats = await request()
  if (stats) showStats(stats)
}

$('#email-form').onsubmit = event => {
  event.preventDefault()
  run(async () => {
    const email = $('#email').value.trim()
    const { error } = await auth.emailOtp.sendVerificationOtp({ email, type: 'sign-in' })
    if (error) return message('Could not send a code. Check your email address and try again shortly.', true)
    $('#explain').textContent = 'Enter the code sent to ' + email + '.'
    $('#email-form').hidden = true
    $('#code-form').hidden = false
  }).then(() => $('#code').focus())
}

$('#change-email').onclick = () => {
  message()
  signInScreen()
  $('#email').focus()
}

$('#code-form').onsubmit = event => {
  event.preventDefault()
  run(async () => {
    const { error } = await auth.signIn.emailOtp({
      email: $('#email').value.trim(), otp: $('#code').value.trim()
    })
    $('#code').value = ''
    if (error) return message('That code did not work. Check it or request a new one.', true)
    await loadAccount()
    if (!account) message('Sign-in could not be restored. Check your browser’s cookie settings.', true)
  }).then(() => $(account ? '#history h1' : '#code').focus())
}

$('#save').onclick = () => run(async () => {
  if (!pending) return
  const result = await request(pending)
  if (!result) return
  clearPending()
  const confirmation = result.saved ? 'Session saved.' : 'This session is already in your history.'
  message(confirmation)
  let stats
  try {
    stats = await request()
  } catch {
    message(confirmation + ' Could not refresh your history. Try again.', true)
    $('#retry').hidden = false
    return
  }
  if (stats) showStats(stats)
  else message(confirmation + ' ' + $('#status').textContent, true)
})
$('#dismiss').onclick = () => {
  clearPending()
  message('Session discarded. Your history is unchanged.')
}
$('#logout').onclick = () => run(async () => {
  const { error } = await auth.signOut()
  if (error) return message('Could not sign out. Try again before leaving this device.', true)
  clearPending()
  $('#email').value = ''
  signInScreen()
  message('Signed out.')
})

$('#refresh').onclick = $('#retry').onclick = () => run(loadAccount)
function recheckAccount() {
  if (busy) {
    hideHistory()
    recheck = true
  } else run(loadAccount)
}
window.addEventListener('pageshow', event => {
  if (event.persisted) recheckAccount()
})
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#ended=')) location.reload()
})
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && account) recheckAccount()
})
run(async () => {
  await loadAccount()
  if (incoming && !pending) message('Could not read this summary. Reopen it from Session review in Rune.', true)
})
