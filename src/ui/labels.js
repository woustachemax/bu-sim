import * as THREE from 'three'

const tmp = new THREE.Vector3()
const dir = new THREE.Vector3()

export class LabelLayer {
    constructor({ host, caption, camera, collision }) {
        Object.assign(this, { host, caption, camera, collision })
        this.items = []
        this.hud = []
        this.hudAge = 1
        this.cursor = 0
        this.visible = true
        this.cap = { shown: '', pending: '', pendingT: 0, fading: false }
    }

    add({ name, pos, landmark = false, onClick, ring = null, base = 0, h = 0 }) {
        const el = document.createElement('div')
        el.className = 'label' + (landmark ? ' landmark' : '')
        const tag = document.createElement('span')
        tag.className = 'tag'
        tag.textContent = name
        el.appendChild(tag)
        if (onClick) tag.onclick = onClick
        this.host.appendChild(el)
        const item = { el, tag, name, pos, ring, base, h, walkPos: new THREE.Vector3(), landmark, on: false, occluded: false, checked: -1, w: 0, h: 0, x: -1e4, y: -1e4, s: 1, a: -1 }
        this.items.push(item)
        return item
    }

    measure() {
        for (const it of this.items) {
            it.el.classList.add('measure')
            it.w = it.tag.offsetWidth
            it.h = it.tag.offsetHeight
            it.el.classList.remove('measure')
        }
    }

    _refreshHud() {
        this.hud = []
        document.querySelectorAll('.hud').forEach((el) => {
            if (el.hidden || !el.getClientRects().length || getComputedStyle(el).visibility === "hidden") return
            const r = el.getBoundingClientRect()
            if (r.width && r.height) this.hud.push({ x: r.left - 6, y: r.top - 6, w: r.width + 12, h: r.height + 12 })
        })
    }

    hideAll() {
        for (const it of this.items) if (it.on) { it.on = false; it.el.classList.remove('on') }
    }

    update(dt, { enabled, frame, walking = false }) {
        if (!enabled) { this.hideAll(); return }
        if (!this.w || (this.hudAge += dt) > 0.5) { this.hudAge = 0; this._refreshHud() }
        const W = window.innerWidth, H = window.innerHeight
        this.w = W
        const cam = this.camera
        const cand = []
        for (const it of this.items) {
            it.at = walking && it.ring ? this._facade(it, cam.position) : it.pos
            const d = cam.position.distanceTo(it.at)
            const far = walking ? (it.landmark ? 320 : 220) : (it.landmark ? 1900 : 750)
            let ok = d < far
            if (ok) {
                const front = -tmp.copy(it.at).applyMatrix4(cam.matrixWorldInverse).z
                tmp.copy(it.at).project(cam)
                ok = front > (walking ? 8 : 0.5) && Math.abs(tmp.x) < (walking ? 0.8 : 1.02) && Math.abs(tmp.y) < 1.02
            }
            if (!ok) { this._hide(it); continue }
            it.d = d
            it.fade = THREE.MathUtils.clamp((far - d) / (far * 0.45), 0, 1)
            it.sx = (tmp.x * 0.5 + 0.5) * W
            it.sy = (-tmp.y * 0.5 + 0.5) * H
            it.center = Math.hypot(tmp.x, tmp.y)
            cand.push(it)
        }
        const budget = Math.min(cand.length, walking ? 6 : 10)
        for (let k = 0; k < budget; k++) {
            const it = cand[(this.cursor + k) % cand.length]
            it.checked = frame
            dir.copy(it.at).sub(cam.position)
            const d = dir.length()
            dir.divideScalar(d)
            const hit = this.collision?.raycast(cam.position, dir, d - (it.at === it.pos ? 3 : 0.3))
            it.occludedRaw = !!hit
            it.occludedN = (it.occludedN || 0) + (it.occludedRaw === it.occluded ? -1 : 1)
            if (it.occludedN >= 2) { it.occluded = it.occludedRaw; it.occludedN = 0 }
            if (it.occludedN < 0) it.occludedN = 0
        }
        this.cursor = cand.length ? (this.cursor + budget) % cand.length : 0
        const score = (it) => (it.landmark ? 0 : 1) * (walking ? 0.6 : 1) + (walking ? it.center * 0.8 + it.d / 300 : it.d / 2000) - (it.on ? 0.15 : 0)
        cand.sort((a, b) => score(a) - score(b))
        const placed = this.hud.slice()
        const cap = walking ? 3 : 18
        let shown = 0
        for (const it of cand) {
            const s = walking ? 1 : THREE.MathUtils.clamp(1.08 - it.d / 2600, 0.82, 1)
            const w = it.w * s, h = it.h * s, lift = 18 * s
            const r = { x: it.sx - w / 2 - 6, y: it.sy - lift - h - 4, w: w + 12, h: h + lift + 8 }
            const inside = r.x > 4 && r.y > 4 && r.x + r.w < W - 4 && r.y + r.h < H - 4
            const hits = placed.some(p => r.x < p.x + p.w && r.x + r.w > p.x && r.y < p.y + p.h && r.y + r.h > p.y)
            const show = inside && !hits && !it.occluded && shown < cap && it.fade > 0.02
            if (show) {
                placed.push(r)
                shown++
                if (Math.abs(it.x - it.sx) > 0.3 || Math.abs(it.y - it.sy) > 0.3 || it.s !== s) {
                    it.x = it.sx; it.y = it.sy; it.s = s
                    it.el.style.transform = `translate(${it.sx.toFixed(1)}px, ${it.sy.toFixed(1)}px) scale(${s.toFixed(3)})`
                }
                const a = +it.fade.toFixed(2)
                if (a !== it.a) { it.a = a; it.el.style.setProperty('--fade', a) }
                if (!it.on) { it.on = true; it.el.classList.add('on') }
            } else this._hide(it)
        }
    }

    _facade(it, c) {
        const r = it.ring
        let bx = 0, bz = 0, bd = Infinity
        for (let i = 0; i < r.length; i++) {
            const a = r[i], b = r[(i + 1) % r.length]
            const ex = b[0] - a[0], ez = b[1] - a[1], l2 = ex * ex + ez * ez || 1
            const t = Math.max(0, Math.min(1, ((c.x - a[0]) * ex + (c.z - a[1]) * ez) / l2))
            const x = a[0] + ex * t, z = a[1] + ez * t, d = (x - c.x) ** 2 + (z - c.z) ** 2
            if (d < bd) { bd = d; bx = x; bz = z }
        }
        const ox = bx - it.pos.x, oz = bz - it.pos.z, ol = Math.hypot(ox, oz) || 1
        return it.walkPos.set(bx + ox / ol * 0.6, it.base + Math.min(it.h * 0.55, 9), bz + oz / ol * 0.6)
    }

    _hide(it) { if (it.on) { it.on = false; it.el.classList.remove('on') } }

    setCaption(name, dt) {
        const c = this.cap
        const el = this.caption
        if (name === c.shown) { c.pending = name; c.pendingT = 0; return }
        if (name !== c.pending) { c.pending = name; c.pendingT = 0; return }
        c.pendingT += dt
        if (c.pendingT < (c.shown ? 0.6 : 0.25) || c.fading) return
        c.fading = true
        el.classList.remove('on')
        setTimeout(() => {
            c.shown = c.pending
            c.fading = false
            el.textContent = c.shown
            if (c.shown) el.classList.add('on')
        }, c.shown ? 260 : 0)
    }

    clearCaption() {
        this.cap.pending = ''
        this.cap.shown = ''
        this.caption.classList.remove('on')
    }
}
