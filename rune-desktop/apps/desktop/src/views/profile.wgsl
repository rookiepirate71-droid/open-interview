// Dotted sound fronts are confined to the right of the identity card.
@fragment
fn fs_main(input: RuneShaderIn) -> @location(0) vec4f {
    let uv = input.uv;
    let tint = rune_linear_to_srgb(u_rune.params[0].rgb);
    let grid = uv*u_rune.size/3.;
    let p = (floor(grid)+.5)*3./u_rune.size;
    let d = length(fract(grid)-.5);
    let a = p.x*16.-p.y*1.2;
    let crest = .51+sin(a)*.21+.09*cos(1.9*a);
    let edge = p.y-crest;
    let wave = exp(-abs(edge)*4.)*(.68+.32*cos(17.*edge));
    let pulse = .22+.69*wave+.24*sin(p.x*21.+p.y);
    let point = 1.-smoothstep(.08,.32+pulse*.19,d);
    let ink = vec3f(.055,.055,.071)+mix(tint*.24,vec3f(.035),uv.y)*.5;
    let noise = fract(52.982*fract(dot(floor(input.pos.xy),vec2f(.06711,.005837))));
    let light = tint*(.28+wave*.75)+mix(tint,vec3f(1.),wave*wave)*point*pulse;
    let corner = abs(uv-.5)*u_rune.size - .5*u_rune.size + 24.;
    let mask = 1.-smoothstep(23.5,24.5,length(max(corner,vec2f(0.))));
    return rune_from_srgb(vec4f(ink+smoothstep(.24,.94,uv.x)*light+(noise-.5)*.052,mask));
}
