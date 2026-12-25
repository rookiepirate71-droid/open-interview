export const modes = {
  interview: 'Interview',
  language: 'Language',
  social_skills: 'Social skills',
  study: 'Study',
  speech_practice: 'Speech practice',
  free_conversation: 'Free conversation'
}

export function validSummary(value) {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 5) return false
  const { ended, mode, seconds, answers, words } = value
  return typeof mode === 'string' && Object.hasOwn(modes, mode)
    && Number.isSafeInteger(ended) && ended > 0 && ended <= Date.now() + 300_000
    && Number.isInteger(seconds) && seconds >= 1 && seconds <= 86400
    && Number.isInteger(answers) && answers >= 1 && answers <= 1000
    && Number.isInteger(words) && words >= answers && words <= 100000
}

export function readSummary(fragment) {
  if (fragment.length > 256) return null
  const params = new URLSearchParams(fragment.replace(/^#/, ''))
  if (params.size !== 5) return null
  const value = { mode: params.get('mode') }
  for (const key of ['ended', 'seconds', 'answers', 'words']) {
    const raw = params.get(key)
    if (!/^\d+$/.test(raw)) return null
    value[key] = Number(raw)
  }
  return validSummary(value) ? value : null
}
