const nav = document.querySelector('#guides')
const search = document.querySelector('#search')
const menu = document.querySelector('#browse')
const links = [...nav.querySelectorAll('a')]
const statusLine = nav.querySelector('[role=status]')
const index = new URL('search.json', document.currentScript.src)
let content = links.map(a => a.textContent.toLowerCase())
function filter() {
  const query = search.value.trim().toLowerCase()
  let count = 0
  links.forEach((link, i) => {
    link.hidden = !query.split(/\s+/).every(term => content[i].includes(term))
    if (!link.hidden) count++
  })
  for (const h of nav.querySelectorAll('h3')) h.hidden = !!query
  statusLine.textContent = query ? count ? count + (count === 1 ? ' guide' : ' guides') : 'No guides found' : ''
}
search.addEventListener('focus', async () => {
  try {
    const res = await fetch(index)
    if (res.ok) content = await res.json()
    filter()
  } catch { /* Title search stays available offline. */ }
}, {once:true})
search.addEventListener('input', filter)
function openMenu(show) {
  menu.setAttribute('aria-expanded', String(show))
  nav.classList.toggle('open', show)
}
menu.addEventListener('click', () => openMenu(!nav.classList.contains('open')))
document.addEventListener('keydown', e => {
  if (e.key === '/' && e.target !== search && !e.ctrlKey && !e.metaKey) {
    e.preventDefault()
    openMenu(true)
    search.focus()
  }
  if (e.key === 'Enter' && e.target === search) links.find(a => !a.hidden)?.click()
  if (e.key === 'Escape') {
    search.value = ''
    filter()
    search.blur()
    openMenu(false)
  }
})
const active = nav.querySelector('[aria-current]')
if (active && active.offsetTop > nav.clientHeight - 50) nav.scrollTop = active.offsetTop - 150
