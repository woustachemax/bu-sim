import { pairs } from '../lib/geo.js'

const BUSY = new Set(['primary', 'secondary', 'trunk', 'motorway', 'trunk_link', 'motorway_link', 'primary_link', 'tertiary'])
const CELL = 60

function noiseBuffer(ctx, seconds, brown) {
    const n = ctx.sampleRate * seconds, buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0)
    let last = 0
    for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1
        if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5 } else d[i] = w
    }
    return buf
}

export class Ambience {
    constructor({ roads, volume = 0.5 }) {
        this.volume = volume
        this.on = true
        this.ctx = null
        this.grid = new Map()
        for (const r of roads) {
            if (!BUSY.has(r.t)) continue
            const pts = pairs(r.p)
            for (let i = 0; i < pts.length - 1; i++) {
                const [ax, az] = pts[i], [bx, bz] = pts[i + 1]
                const seg = [ax, az, bx, bz, r.t.startsWith('motorway') || r.t.startsWith('trunk') ? 1.4 : 1]
                const x0 = Math.floor(Math.min(ax, bx) / CELL), x1 = Math.floor(Math.max(ax, bx) / CELL), z0 = Math.floor(Math.min(az, bz) / CELL), z1 = Math.floor(Math.max(az, bz) / CELL)
                for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const k = x * 100000 + z; if (!this.grid.has(k)) this.grid.set(k, []); this.grid.get(k).push(seg) }
            }
        }
        this.age = 1
        this.nextBird = 2
        const start = () => { this._start(); removeEventListener('pointerdown', start); removeEventListener('keydown', start) }
        addEventListener('pointerdown', start)
        addEventListener('keydown', start)
        addEventListener('keydown', (e) => { if (e.code === 'KeyU' && e.target.tagName !== 'INPUT') this.toggle() })
        document.addEventListener('visibilitychange', () => { if (!this.ctx) return; document.hidden ? this.ctx.suspend() : this.on && this.ctx.resume() })
    }

    _start() {
        if (this.ctx) return
        const AC = window.AudioContext || window.webkitAudioContext
        if (!AC) return
        const ctx = this.ctx = new AC()
        this.master = ctx.createGain()
        this.master.gain.value = this.on ? this.volume : 0
        this.master.connect(ctx.destination)
        const loop = (buf) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s }
        const bed = loop(noiseBuffer(ctx, 6, true))
        const bedF = ctx.createBiquadFilter(); bedF.type = 'lowpass'; bedF.frequency.value = 320
        this.bedG = ctx.createGain(); this.bedG.gain.value = 0.07
        bed.connect(bedF).connect(this.bedG).connect(this.master)
        const tr = loop(noiseBuffer(ctx, 5, false))
        const trF = ctx.createBiquadFilter(); trF.type = 'bandpass'; trF.frequency.value = 650; trF.Q.value = 0.45
        const trL = ctx.createBiquadFilter(); trL.type = 'lowpass'; trL.frequency.value = 1800
        this.trafficG = ctx.createGain(); this.trafficG.gain.value = 0
        tr.connect(trF).connect(trL).connect(this.trafficG).connect(this.master)
        this.birdBus = ctx.createGain(); this.birdBus.gain.value = 0.05
        this.birdBus.connect(this.master)
    }

    toggle() {
        this.on = !this.on
        if (!this.ctx) return
        if (this.on) this.ctx.resume()
        this.master.gain.setTargetAtTime(this.on ? this.volume : 0, this.ctx.currentTime, 0.2)
    }

    _roadDistance(x, z) {
        let best = Infinity
        const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL)
        for (let i = cx - 2; i <= cx + 2; i++) for (let j = cz - 2; j <= cz + 2; j++) {
            const a = this.grid.get(i * 100000 + j)
            if (!a) continue
            for (const [ax, az, bx, bz, w] of a) {
                const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1
                const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2))
                const d = Math.hypot(ax + dx * t - x, az + dz * t - z) / w
                if (d < best) best = d
            }
        }
        return best
    }

    _chirp(when, pan) {
        const ctx = this.ctx
        const n = 2 + Math.floor(Math.random() * 4), base = 2600 + Math.random() * 1800
        const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null
        if (p) { p.pan.value = pan; p.connect(this.birdBus) }
        for (let i = 0; i < n; i++) {
            const t = when + i * (0.09 + Math.random() * 0.05)
            const o = ctx.createOscillator(), g = ctx.createGain()
            o.type = 'sine'
            o.frequency.setValueAtTime(base * (1 + Math.random() * 0.1), t)
            o.frequency.exponentialRampToValueAtTime(base * (1.25 + Math.random() * 0.3), t + 0.06)
            g.gain.setValueAtTime(0.0001, t)
            g.gain.exponentialRampToValueAtTime(0.35, t + 0.012)
            g.gain.exponentialRampToValueAtTime(0.0001, t + 0.075)
            o.connect(g).connect(p || this.birdBus)
            o.start(t); o.stop(t + 0.09)
        }
    }

    update(dt, listener, night = 0) {
        if (!this.ctx || !this.on) return
        const now = this.ctx.currentTime
        if ((this.age += dt) > 0.4) {
            this.age = 0
            const d = this._roadDistance(listener.x, listener.z)
            const near = Math.max(0, 1 - d / 140)
            this.trafficG.gain.setTargetAtTime(0.012 + 0.11 * near * near * (1 - 0.6 * night), now, 0.6)
            this.bedG.gain.setTargetAtTime(0.05 + 0.03 * (1 - night), now, 1)
            this.birdBus.gain.setTargetAtTime(0.05 * (1 - night) * (1 - 0.7 * near), now, 1)
        }
        if ((this.nextBird -= dt) <= 0) {
            this.nextBird = 2.5 + Math.random() * 6
            if (night < 0.5 && listener.y < 60) this._chirp(now + 0.05, Math.random() * 1.6 - 0.8)
        }
    }
}
