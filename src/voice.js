import * as THREE from './vendor/three.js'

// Each stroke turns with the projected tangent of a moving ring.
const vertexShader = `
uniform float phase, level, side, lean;
varying vec2 heading;
varying vec3 ink;
varying float weight;
vec3 surface(float u, float v) {
  float flow = sin(3.*u+phase)*.055 + sin(5.*u-2.*phase)*.033;
  float r = 1.+.13*sin(3.*u+.4);
  float tube = .48+.14*cos(5.*u+.6)+.08*sin(3.*u)+flow+level*.16*sin(u*8.-phase*10.);
  vec3 p = vec3((r+tube*cos(v))*vec2(cos(u),sin(u)),.48*sin(3.*u)+tube*sin(v));
  float a = .69+.08*sin(phase)+lean;
  p.yz = mat2(cos(a),sin(a),-sin(a),cos(a))*p.yz;
  float b = -.45+.08*cos(phase);
  p.xy = mat2(cos(b),sin(b),-sin(b),cos(b))*p.xy;
  return p;
}
void main(){
  float u = position.x;
  float v = position.y+.035*sin(phase*3.+u*4.);
  vec3 p = surface(u,v);
  vec2 delta = surface(u,v+.03927).xy-p.xy;
  heading = normalize(delta);
  weight = clamp(.58+.46*p.z+.22*cos(v),0.,1.);
  ink = mix(vec3(.24,.036,.015),vec3(1.,.235,.065),weight);
  gl_Position = vec4((p.xy-vec2(.115,-.16))*vec2(.54,-.54),-p.z*.45,1.);
  gl_PointSize = max(2.,side*.007);
}`
const fragmentShader = `
varying vec2 heading;
varying vec3 ink;
varying float weight;
void main(){
  vec2 coord = gl_PointCoord-.5;
  vec2 p = vec2(dot(coord,heading),dot(coord,vec2(-heading.y,heading.x)));
  float d = length(vec2(max(0.,abs(p.x)-.21),p.y));
  float aa = fwidth(d)*.58;
  float width = .21-.065*weight;
  gl_FragColor = vec4(ink,1.-smoothstep(width-aa,width+aa,d));
}`
export function start(mesh, amplitude, reduced) {
  const canvas = mesh.querySelector('canvas')
  const gl = canvas.getContext('webgl2', {alpha:true})
  if (!gl) return
  const renderer = new THREE.WebGLRenderer({canvas, context:gl, alpha:true})
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera()
  const uniforms = {phase:{value:0},level:{value:0},side:{value:0},lean:{value:0}}
  const vertices = []
  for (let i=0; i<240; i++) {
    for (let j=0; j<160; j++) vertices.push(i*Math.PI/120,j*Math.PI/80,0)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3))
  const material = new THREE.ShaderMaterial({uniforms, vertexShader, fragmentShader,
    transparent:true, depthTest:false, depthWrite:false})
  const points = new THREE.Points(geometry, material)
  points.frustumCulled = false
  scene.add(points)
  const control = document.querySelector('#motion')
  let visible=false, paused=false, frame, lastTime=0, target=0
  function draw(now) {
    uniforms.phase.value += Math.min(50,now-lastTime)*Math.PI/10000
    lastTime=now
    uniforms.level.value += (amplitude()-uniforms.level.value)*.22
    uniforms.lean.value += (target-uniforms.lean.value)*.065
    renderer.render(scene,camera)
    mesh.classList.add('live')
    frame = requestAnimationFrame(draw)
  }
  function sync() {
    cancelAnimationFrame(frame)
    control.hidden = reduced.matches
    if (reduced.matches || gl.isContextLost()) mesh.classList.remove('live')
    else if (visible && !paused && !document.hidden) frame=requestAnimationFrame(draw)
  }
  control.onclick = () => {
    paused = !paused
    control.textContent = paused ? '▷  Resume motion' : 'Ⅱ  Pause motion'
    sync()
  }
  mesh.onpointermove = e => {target=(e.offsetX/mesh.clientWidth-.5)*.22}
  mesh.onpointerleave = () => {target=0}
  new ResizeObserver(() => {
    const side = Math.round(mesh.clientWidth*Math.min(2, Math.max(1.5,devicePixelRatio)))
    uniforms.side.value = side
    renderer.setSize(side,side,false)
    if (paused) renderer.render(scene,camera)
  }).observe(mesh)
  new IntersectionObserver(([entry]) => {
    visible=entry.isIntersecting
    sync()
  }).observe(mesh)
  reduced.addEventListener('change', sync)
  document.addEventListener('visibilitychange', sync)
  canvas.addEventListener('webglcontextlost', sync)
  canvas.addEventListener('webglcontextrestored', sync)
}