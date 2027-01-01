import * as THREE from 'three'
import { pairs } from '../lib/geo.js'

export function buildWater(data) {
    const shapes = []
    for (const w of data.water) {
        const outer = pairs(w.o)
        if (outer.length < 4) continue
        const s = new THREE.Shape(outer.map(([x, z]) => new THREE.Vector2(x, -z)))
        for (const h of w.hl || []) s.holes.push(new THREE.Path(pairs(h).map(([x, z]) => new THREE.Vector2(x, -z))))
        shapes.push(s)
    }
    const geo = new THREE.ShapeGeometry(shapes)
    geo.rotateX(-Math.PI / 2)
    geo.translate(0, 0.04, 0)

    const uniforms = THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
            uTime: { value: 0 },
            uSunDir: { value: new THREE.Vector3(0, 1, 0) },
            uSunColor: { value: new THREE.Color(1, 0.95, 0.85) },
            uHorizon: { value: new THREE.Color('#bcd3e6') },
            uZenith: { value: new THREE.Color('#5d8fc2') },
            uDeep: { value: new THREE.Color('#1d3a4a') },
            uNight: { value: 0 },
        },
    ])

    const mat = new THREE.ShaderMaterial({
        uniforms,
        fog: true,
        transparent: false,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
        vertexShader: /* glsl */`
            #include <common>
            #include <fog_pars_vertex>
            #include <logdepthbuf_pars_vertex>
            varying vec3 vWorld;
            void main() {
                vec4 wp = modelMatrix * vec4(position, 1.0);
                vWorld = wp.xyz;
                vec4 mvPosition = viewMatrix * wp;
                gl_Position = projectionMatrix * mvPosition;
                #include <logdepthbuf_vertex>
                #include <fog_vertex>
            }`,
        fragmentShader: /* glsl */`
            #include <common>
            #include <fog_pars_fragment>
            #include <logdepthbuf_pars_fragment>
            uniform float uTime;
            uniform vec3 uSunDir;
            uniform vec3 uSunColor;
            uniform vec3 uHorizon;
            uniform vec3 uZenith;
            uniform vec3 uDeep;
            uniform float uNight;
            varying vec3 vWorld;

            vec2 hash22(vec2 p) {
                p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
                return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
            }
            float noise(vec2 p) {
                vec2 i = floor(p), f = fract(p);
                vec2 u = f * f * (3.0 - 2.0 * f);
                return mix(mix(dot(hash22(i), f), dot(hash22(i + vec2(1, 0)), f - vec2(1, 0)), u.x),
                           mix(dot(hash22(i + vec2(0, 1)), f - vec2(0, 1)), dot(hash22(i + vec2(1, 1)), f - vec2(1, 1)), u.x), u.y);
            }
            float height(vec2 p) {
                float t = uTime;
                float h = 0.0;
                h += noise(p * 0.08 + vec2(t * 0.05, t * 0.03)) * 0.6;
                h += noise(p * 0.21 - vec2(t * 0.09, -t * 0.04)) * 0.3;
                h += noise(p * 0.55 + vec2(-t * 0.16, t * 0.12)) * 0.12;
                h += noise(p * 1.4 + vec2(t * 0.3, t * 0.22)) * 0.05;
                return h;
            }
            void main() {
                #include <logdepthbuf_fragment>
                vec2 p = vWorld.xz;
                float e = 0.35;
                float hx = height(p + vec2(e, 0.0)) - height(p - vec2(e, 0.0));
                float hz = height(p + vec2(0.0, e)) - height(p - vec2(0.0, e));
                vec3 N = normalize(vec3(-hx * 1.6, 1.0, -hz * 1.6));
                vec3 V = normalize(cameraPosition - vWorld);
                float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
                vec3 R = reflect(-V, N);
                vec3 sky = mix(uHorizon, uZenith, clamp(R.y, 0.0, 1.0));
                vec3 base = uDeep * (1.0 - 0.8 * uNight);
                vec3 col = mix(base, sky, clamp(fres, 0.0, 1.0));
                float spec = pow(max(dot(R, normalize(uSunDir)), 0.0), 350.0) * 6.0 * step(0.0, uSunDir.y);
                col += uSunColor * spec;
                // faint city light shimmer at night
                col += uNight * vec3(1.0, 0.7, 0.4) * 0.04 * smoothstep(0.55, 0.9, noise(p * 0.6 + uTime * 0.2) + 0.5);
                gl_FragColor = vec4(col, 1.0);
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
                #include <fog_fragment>
            }`,
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.name = 'water'
    return { mesh, uniforms }
}
