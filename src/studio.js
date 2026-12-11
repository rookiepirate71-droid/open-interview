const $ = selector => document.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const narrow = matchMedia('(max-width:760px)')
const board = $('.board')
const parts = all('.part')
const capture = $('.capture')
const dialog = $('dialog')
const menu = $('.menu')
function toggleMenu(open) {
  menu.setAttribute('aria-expanded', open)
  $('nav').classList.toggle('open', open)
}
menu.onclick = () => toggleMenu(!$('nav').classList.contains('open'))
$('nav').onclick = () => toggleMenu(false)
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') toggleMenu(false)
})

const large = $('dialog img')
large.onclick = () => {
  if (large.src.includes('rune-ui')) large.classList.toggle('zoomed')
}
function preview(item) {
  large.classList.remove('zoomed')
  dialog.setAttribute('aria-label',item.querySelector('img').alt)
  const image = item.querySelector('img')
  $('dialog img').src = item.href
  $('dialog img').alt = image.alt
  $('dialog div').replaceChildren()
  const link = document.createElement('a')
  link.href = item.href
  link.download = ''
  link.textContent = 'Download ↓'
  $('dialog div').append(image.alt, link)
  dialog.className = ''
  dialog.showModal()
}
for (const item of [...all('.print'), capture]) {
  item.onclick = event => {
    if (event.metaKey || event.ctrlKey) return
    event.preventDefault()
    preview(item)
  }
}
dialog.onclick = e => {
  if (e.target === dialog) dialog.close()
}
for (const part of parts) {
  part.onclick = () => {
    const copy = part.querySelector('.detail').cloneNode(true)
    copy.hidden = false
    $('dialog div').replaceChildren(copy)
    dialog.className = 'info'
    dialog.setAttribute('aria-label', part.querySelector('.name').textContent)
    dialog.showModal()
  }
}
$('#theme').onclick = () => {
  const dark = capture.href.endsWith('parchment.png')
  capture.href = 'public/rune-ui-windows-' + (dark ? 'obsidian' : 'parchment') + '.png'
  capture.querySelector('img').src = capture.href
  board.style.setProperty('--capture', 'url("' + capture.href + '")')
  $('#theme').textContent = dark ? 'Light preview ◑' : 'Dark preview ◐'
}

const stage = $('.stage')
const pin = $('.pin')
const wires = $('.wires')
const progress = $('#progress')
const ease = x => {
  x = Math.min(1, Math.max(0, x))
  return x*x*(3 - 2*x)
}
const jump = $('.pin .under')
let travel, last, cells
function layout() {
  const width = board.clientWidth
  const height = board.clientHeight
  const columns = narrow.matches ? 2 : 3
  const rows = 6 / columns
  const gap = narrow.matches ? 10 : 18
  const cw = (width - gap * (columns-1)) / columns
  const ch = (height - gap * (rows-1)) / rows
  const ratio = 1450 / 950
  const w = reduced.matches ? width : Math.min(width, height*ratio)
  const h = w / ratio
  const left = (width-w)/2
  const top = reduced.matches ? height+22 : (height-h)/2
  Object.assign(capture.style, {width:w+'px', height:h+'px', left:left+'px', top:top+'px'})
  travel = stage.offsetHeight - pin.offsetHeight
  cells = parts.map((part, i) => {
    const x = i % columns
    const y = Math.floor(i/columns)
    part.style.width = cw+'px'
    part.style.height = ch+'px'
    const slice = part.querySelector('.slice')
    slice.style.backgroundSize = columns*100+'% '+rows*100+'%'
    const face = part.querySelector('.face')
    slice.style.backgroundPosition = x*100/(columns-1)+'% '+y*100/(rows-1)+'%'
    return {part, slice, face, x:x*(cw+gap), y:y*(ch+gap), tx:left+x*w/columns,
      ty:top+y*h/rows, sx:w/columns/cw, sy:h/rows/ch}
  })
  // A continuous waveform passes through the gaps and branches to the six tiles.
  wires.setAttribute('viewBox', '0 0 '+width+' '+height)
  const mid = columns===3 ? height/2 : width/2
  const point = (u,v) => columns===3 ? u+' '+v : v+' '+u
  let path='M'+point(0,mid)
  for(let j=0; j<3; j++) {
    const center=(j+.5)*(columns===3 ? cw+gap : ch+gap)-gap/2
    const size=Math.min(48,(columns===3 ? cw : ch)*.25)
    path+=' L'+point(center-size,mid)
    for (let k=-30; k<=30; k++) {
      const wave=Math.cos(k*Math.PI/30)
      path+=' L'+point(center+size*k/30,mid+size*1.38*Math.sin(k*.52)*(.5+.5*wave)**2)
    }
  }
  path+=' L'+point(columns===3 ? width : height,mid)
  wires.firstElementChild.setAttribute('d',path)
  last = -1
  assemble()
}
function assemble() {
  const p = reduced.matches ? 0 : Math.min(1,Math.max(0,-stage.getBoundingClientRect().top/travel))
  if (last===p) return
  last=p
  stage.style.setProperty('--progress', p)
  wires.style.opacity = ease(p*8)*(1-ease((p-.33)*9))
  wires.firstElementChild.style.strokeDashoffset = 1-ease(p/.34)
  const complete = p >= .9
  const t = ease((p-.48)/.42)
  if (complete !== (jump.hash==='#features')) {
    jump.href = complete ? '#features' : '#desktop'
    jump.textContent = complete ? 'Back to features ↑' : 'See the desktop ↓'
  }
  for (const [i,c] of cells.entries()) {

    c.part.drawInk?.(ease((p-.025*i)/.34))
    const cut = ease((p-.31-i*.021)/.18)
    const x = c.x+(c.tx-c.x)*t
    const y = c.y+(c.ty-c.y)*t
    const sx = 1+(c.sx-1)*t, sy = 1+(c.sy-1)*t
    c.part.style.transform = `translate3d(${x}px,${y}px,0) scale(${sx},${sy})`
    // Cancel the tile distortion and crop the overflow until the edges meet.
    const zoom = Math.max(sx/c.sx,sy/c.sy)
    c.slice.style.transform = `scale(${zoom*c.sx/sx},${zoom*c.sy/sy})`
    c.face.style.opacity=1-cut
    c.face.style.transform=`scale(${1-.12*cut})`
    c.part.style.borderRadius = 10*(1-t)+'px'
    c.slice.style.clipPath = `circle(${cut*73}% at 50% 50%)`
    c.part.style.visibility = complete ? 'hidden' : 'visible'
    c.part.inert = cut > .5
  }
  capture.style.display = complete || reduced.matches ? 'block' : 'none'
  const label = p < .26 ? '01  /  Features' : complete ? '03  /  Rune desktop' : '02  /  Assembly'
  if (progress.textContent !== label) progress.textContent = label
}
new ResizeObserver(layout).observe(board)
reduced.addEventListener('change', layout)
narrow.addEventListener('change', layout)
layout()
let queued = false
addEventListener('scroll', () => {
  if (queued) return
  queued = true
  requestAnimationFrame(() => {queued=false; assemble()})
}, {passive:true})

const answer = $('#answer')
const answers = [`<blockquote>Reporting was taking too long, so I helped the team <mark>make it faster.</mark></blockquote>
<div class="result"><strong>Impact &nbsp; 1 / 4</strong><p>“Faster” suggests a change, but gives no sense of its size.</p></div>
<small>Follow-up</small><p>What did you change, and how much time did it save each week?</p>`, answer.innerHTML]
const variants = all('.switch button')
variants.forEach((button,i) => button.onclick = () => {
  variants.forEach(b => b.setAttribute('aria-pressed', b===button))
  answer.innerHTML = answers[i]
  if (!reduced.matches) answer.animate([{opacity:.4},{opacity:1}],{duration:210})
})

const audio = $('audio')
const players = all('.play')
let context, analyser, samples
function updatePlayer() {
  const active = !audio.paused
  for (const button of players) {
    button.classList.toggle('playing', active)
    button.children[1].textContent = active ? 'Pause question' : 'Hear a question'
    button.lastElementChild.textContent = '0:0'+(active ? Math.floor(audio.currentTime) : 7)
  }
  $('.subtitles').textContent = active ? $('#prompt').textContent : ''
}
for (const event of ['play','pause','timeupdate']) audio.addEventListener(event, updatePlayer)
players.forEach(button => button.onclick = async () => {
  if (!audio.paused) return audio.pause()
  try {
    if (!context && window.AudioContext) {
      context = new AudioContext()
      analyser = context.createAnalyser()
      analyser.fftSize = 256
      samples = new Uint8Array(analyser.frequencyBinCount)
      context.createMediaElementSource(audio).connect(analyser).connect(context.destination)
    }
    await context?.resume()
    await audio.play()
  } catch {
    $('.subtitles').textContent = $('#prompt').textContent
    button.children[1].textContent = 'Audio unavailable'
  }
})
function amplitude() {
  if (!analyser || audio.paused) return 0
  analyser.getByteFrequencyData(samples)
  return samples.slice(0,20).reduce((a,b)=>a+b,0)/5100
}
if (location.hash === '#metrics') $('#metrics').open = true
if (!reduced.matches) {
  import('./curves.js').then(({animateInk}) => animateInk(parts, reduced)).catch(()=>{})
  import('./voice.js').then(({start}) => start($('.mesh'), amplitude, reduced))
    .catch(() => $('.mesh').classList.remove('live'))
}