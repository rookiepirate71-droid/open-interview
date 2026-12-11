// Reuse the contours from the print renderer. Only redraw on input.
export async function animateInk(parts, reduced) {
  const response = await fetch(new URL('../public/art/curves.bin', import.meta.url))
  if (!response.ok) return
  const data = new Uint16Array(await response.arrayBuffer())
  const lines = 45, samples = 121
  if (data.length !== parts.length * lines * samples * 2) return
  parts.forEach((part,index) => {
    const image = part.querySelector('img')
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    canvas.width = canvas.height = 480
    canvas.setAttribute('aria-hidden','true')
    image.after(canvas)
    ctx.scale(480,480)
    ctx.lineWidth=.004
    ctx.lineJoin='round'
    let force=0, target=0, frame=0, last=-1
    function paint() {
      frame=0
      force += (target-force)*.14
      if (Math.abs(force-target)<.002) force=target
      else frame=requestAnimationFrame(paint)
      const step=Math.max(last,0)
      const power=reduced.matches ? 0 : Math.max(force,Math.sin(step*Math.PI))
      if (power<.001) {
        canvas.hidden=true
        image.style.visibility=''
        return
      }
      image.style.visibility='hidden'
      canvas.hidden=false
      ctx.clearRect(0,0,1,1)
      for (let row=0; row<lines; row++) {
        const tone = row-13-8*power
        ctx.strokeStyle=tone>=0 && tone<8 ? '#f23c1a' : '#1c1b19'
        const theta = (row/44-.5)*power*.65
        ctx.save()
        ctx.translate(.5,.5)
        ctx.rotate(theta)
        ctx.scale(1-power*.1,1-power*.1)
        ctx.beginPath()
        let k=((index*lines+row)*samples)*2
        for(let j=0;j<samples;j++) {
          const x=data[k++]/65535-.5, y=data[k++]/65535-.5
          const ripple = power*.035*Math.sin(9*x+5*y+row*.11-step*5)
          ctx.lineTo(x+ripple,y+ripple)
        }
        ctx.stroke()
        ctx.restore()
      }
    }
    function request() {
      if (!frame) frame=requestAnimationFrame(paint)
    }
    part.onpointerenter=e=>{if(e.pointerType==='mouse'){target=1;request()}}
    part.onpointerleave=()=>{target=0;request()}
    part.onfocus=()=>{if(part.matches(':focus-visible')){target=1;request()}}
    part.onblur=part.onpointerleave
    part.drawInk = step => {
      if (step===last) return
      last=step
      request()
    }
    reduced.addEventListener('change',request)
  })
}