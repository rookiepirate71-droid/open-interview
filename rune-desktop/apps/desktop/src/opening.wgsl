// The conversation, wave and six strokes are all part of the same Blender shot.
// Only the grade, screen-space print texture and final reveal happen here.
fn bayer(p: vec2u) -> f32 {
    let xy = (p.x ^ p.y) & 3u;
    return f32(((xy & 1u)<<3u) | ((p.y & 1u)<<2u) | (xy & 2u) | ((p.y & 2u)>>1u)) / 16.0;
}

@fragment
fn fs_main(input: RuneShaderIn) -> @location(0) vec4f {
    let t = rune_param(0u);
    let size = u_rune.pixel_size;
    let px = floor(input.uv*size);
    let p = (px-0.5*size)/min(size.x, 1.6*size.y);
    let grain = fract(52.982*fract(dot(px, vec2f(.06711056,.00583715))));
    let dots = mix(bayer(vec2u(px*.5)), bayer(vec2u(px)), smoothstep(.15,1.74,t));
    let d = (dots-.46875)*.8 + (grain-.5)*.4;
    let scene = rune_sample_srgb(input.uv).rgb;
    let focus = smoothstep(.65,1.65,t);
    let q = p + vec2f(0.,.051);
    let halo = exp(-8.*length(q*vec2f(.8,1.35)));
    let tint = mix(vec3f(1.,.24,.095), vec3f(.27,.51,1.), smoothstep(-.12,.23,q.x+.9*q.y));
    let light = tint*halo*(.08+.24*focus);
    // Keep detail in the original particles. Dither just the light around them.
    let steps = mix(14.,34.,smoothstep(.28,1.84,t));
    let grade = floor(light*steps + .5 + d)/steps;
    let color = scene + grade*(1.-scene)*smoothstep(.25,1.,t);
    let center = vec2f(.615,.338);
    let r = length((input.uv-center)*size)/length(size*max(center,1.-center));
    let reveal = smoothstep(2.38,3.02,t);
    let alpha = smoothstep(-.32,.015,r-reveal*1.37 + .037*d);
    return rune_from_srgb(vec4f(clamp(color,vec3f(0.),vec3f(1.)),alpha));
}
