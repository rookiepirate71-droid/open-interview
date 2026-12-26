const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec2 detail;
uniform float scale;
out float hue;
out float depth;
void main() {
  gl_Position = vec4(position.xy,0.,1.);
  depth = clamp(.55 + position.z * .83, 0., 1.);
  hue = detail.y;
  gl_PointSize = max(1.2,detail.x * (.72 + .6*depth) * scale);
}`;
const fragment = `#version 300 es
precision highp float;
in float hue;
in float depth;
out vec4 pixel;
void main() {
  vec2 p = 2. * gl_PointCoord - 1.;
  float r = dot(p,p);
  if (r > 1.) discard;
  vec3 n = vec3(p,sqrt(1.-r));
  vec3 light = normalize(vec3(-.44,-.65,.78));
  float diffuse = .36 + .72 * max(dot(n,light),0.);
  float spec = pow(max(dot(n,normalize(light+vec3(0.,0.,1.))),0.),18.);
  vec3 base = hue > .964 ? vec3(.81,.99,.06) : mix(vec3(.05,.09,.71),vec3(.54,.74,1.),hue);
  float alpha = (1.-smoothstep(.5,1.,r)) * mix(.2,.88,depth);
  pixel = vec4(base*diffuse + vec3(spec),alpha);
}`;

function program(gl) {
  const pipeline = gl.createProgram();
  for (const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error("Shader unavailable");
    gl.attachShader(pipeline,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(pipeline);
  if (!gl.getProgramParameter(pipeline,gl.LINK_STATUS)) throw Error("WebGL unavailable");
  gl.useProgram(pipeline);
  return gl.getUniformLocation(pipeline,"scale");
}

export async function particles(canvas, level) {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  if (motion.matches) return;
  const gl = canvas.getContext("webgl2",{alpha:true,antialias:false,powerPreference:"low-power"});
  if (!gl) return;
  const response = await fetch(new URL("../../public/voice/particles.wasm",import.meta.url));
  if (!response.ok) return;
  const wasm = await WebAssembly.instantiate(await response.arrayBuffer(),{math:{sin:Math.sin}});
  const {reset,step,memory} = wasm.instance.exports;
  const count=reset(), data=new Float32Array(memory.buffer,step(0,0,5,5),5*count);
  const scale=program(gl);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,data.byteLength,gl.DYNAMIC_DRAW);
  gl.vertexAttribPointer(0,3,gl.FLOAT,false,20,0);
  gl.vertexAttribPointer(1,2,gl.FLOAT,false,20,12);
  gl.enableVertexAttribArray(0);
  gl.enableVertexAttribArray(1);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  let x=5,y=5,visible=false,timer=0,last=0;
  const resize = new ResizeObserver(()=>{
    const size = Math.min(1500,Math.round(canvas.clientWidth*Math.min(devicePixelRatio,2)));
    if (!size) return;
    canvas.width=canvas.height=size;
    gl.viewport(0,0,size,size);
    gl.uniform1f(scale,size/690);
  });
  resize.observe(canvas);
  canvas.addEventListener("pointermove",e=>{
    x=e.offsetX*2/canvas.clientWidth-1;
    y=1-e.offsetY*2/canvas.clientHeight;
  });
  canvas.addEventListener("pointerleave",()=>{x=y=5;});
  function draw(time) {
    timer=requestAnimationFrame(draw);
    if (time-last<1000/32) return;
    step((time-last)/1000,level(),x,y);
    last=time;
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,data);
    gl.drawArrays(gl.POINTS,0,count);
  }
  function refresh() {
    cancelAnimationFrame(timer);
    const play = visible && !document.hidden && !motion.matches && !gl.isContextLost();
    canvas.dataset.motion = play ? "active" : "still";
    if (play) timer=requestAnimationFrame(draw);
    else gl.clear(gl.COLOR_BUFFER_BIT);
  }
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;refresh();}).observe(canvas);
  document.addEventListener("visibilitychange",refresh);
  motion.addEventListener("change",refresh);
  canvas.addEventListener("webglcontextlost",refresh);
}
