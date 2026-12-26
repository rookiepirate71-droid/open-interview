// A bounded, fixed-step swarm around the same 3D ring as crystals.py. No allocator or runtime.
extern "C" __attribute__((import_module("math"), import_name("sin"))) float sine(float);
static float cosine(float a) { return sine(a + 1.57079633f); }

constexpr int count = 1440;
constexpr float tau = 6.283185307f;
struct Bead {
    float x, y, z, radius, pigment;
};
struct Particle {
    float x, y, z, vx, vy, vz, phase, weight;
};
static Particle p[count];
static Bead points[count];
static unsigned seed;
static float clock_s, carry, pulse;
static float random_unit() {
    seed = seed * 1664525u + 1013904223u;
    return float(seed >> 8) / 16777216.f;
}

extern "C" __attribute__((export_name("reset"))) int reset() {
    seed = 27182;
    clock_s = carry = pulse = 0;
    for (int i = 0; i < count; ++i) {
        float t = tau * float(i) / count;
        float d = random_unit(), spread = .23f + .91f * d;
        float r = 1.75f + .44f * cosine(3*t+.35f) + spread * (random_unit()*2-1);
        float x = r*cosine(t), y = 1.15f*sine(3*t+.35f) + spread*(random_unit()*2-1);
        float z = r*sine(t) + spread*(random_unit()*2-1);
        // Blender's initial XYZ Euler rotation, then camera at (0,-11,1.1).
        float ay = .971338f*y - .237703f*z, az = .237703f*y + .971338f*z;
        float bx = .963771f*x - .266731f*az, bz = .266731f*x + .963771f*az;
        float cx = .998201f*bx + .059964f*ay, cy = -.059964f*bx + .998201f*ay;
        float up = .099504f*cy + .995037f*bz, near = .099504f*bz - .995037f*cy;
        float s = 2.777778f/(11.05486f - near);
        p[i] = {cx*s,up*s,near*.22f,0,0,0,tau*random_unit(),.62f+d*.55f};
        float size = random_unit();
        points[i] = {cx*s,up*s,near*.22f,1.2f+size*size*size*size*5.8f,random_unit()};
    }
    return count;
}

extern "C" __attribute__((export_name("step")))
const Bead* step(float seconds, float level, float pointer_x, float pointer_y) {
    const float h = 1.f/120;
    if (!(seconds>=0 && seconds<.05f)) seconds=.05f;
    if (!(level>=0 && level<=1)) level=0;
    carry += seconds;
    while (carry >= h) {
        carry -= h;
        clock_s += h;
        pulse += (level-pulse) * (level>pulse ? .28f : .045f);
        float spin = clock_s*1.17f;
        for (int i=0; i<count; ++i) {
            auto &a = p[i];
            auto &v = points[i];
            float wave = sine(spin*1.8f-3*tau*float(i)/count);
            float curl = sine(a.phase + spin*a.weight);
            float size = (1+.034f*wave+.18f*pulse) * (1+.018f*curl);
            float dx = v.x-pointer_x, dy = v.y-pointer_y;
            float force = .030f/(.004f+dx*dx+dy*dy);
            float k = 26.f*a.weight;
            a.vx += h*(k*(size*a.x-v.x-.064f*curl*a.y) + dx*force - 5.3f*a.vx);
            a.vy += h*(k*(size*a.y-v.y+.064f*curl*a.x) + dy*force - 5.3f*a.vy);
            a.vz += h*(k*(a.z+.16f*wave+.1f*curl-v.z) - 6.f*a.vz);
            v.x += h*a.vx;
            v.y += h*a.vy;
            v.z += h*a.vz;
        }
    }
    return points;
}
