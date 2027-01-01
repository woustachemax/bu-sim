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

    add({ name, pos, landmark = false, onClick }) {
        const el = document.createElement('div')
        el.className = 'label' + (landmark ? ' landmark' : '')
        el.textContent = name
        if (onClick) el.onclick = onClick
        this.host.appendChild(el)
        const item = { el, name, pos, landmark, on: false, occluded: false, checked: -1, w: 0, h: 0, x: -1e4, y: -1e4, s: 1 }
        this.items.push(item)
        return item
    }

    measure() {
        for (const it of this.items) {
            it.el.classList.add('measure')
            it.w = it.el.offsetWidth
            it.h = it.el.offsetHeight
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

    update(dt, { enabled, frame }) {
        if (!enabled) { this.hideAll(); return }
        if (!this.w || (this.hudAge += dt) > 0.5) { this.hudAge = 0; this._refreshHud() }
        const W = window.innerWidth, H = window.innerHeight
        this.w = W
        const cam = this.camera
        const cand = []
        for (const it of this.items) {
            const d = cam.position.distanceTo(it.pos)
            let ok = d < (it.landmark ? 1900 : 700)
            if (ok) {
                tmp.copy(it.pos).project(cam)
                ok = tmp.z < 1 && Math.abs(tmp.x) < 1.02 && Math.abs(tmp.y) < 1.02
            }
            if (!ok) { if (it.on) { it.on = false; it.el.classList.remove('on') } continue }
            it.d = d
            it.sx = (tmp.x * 0.5 + 0.5) * W
            it.sy = (-tmp.y * 0.5 + 0.5) * H
            cand.push(it)
        }
        const budget = Math.min(cand.length, 10)
        for (let k = 0; k < budget; k++) {
            const it = cand[(this.cursor + k) % cand.length]
            it.checked = frame
            dir.copy(it.pos).sub(cam.position)
            const d = dir.length()
            dir.divideScalar(d)
            const hit = this.collision?.raycast(cam.position, dir, d - 3)
            it.occludedRaw = !!hit
            it.occludedN = (it.occludedN || 0) + (it.occludedRaw === it.occluded ? -1 : 1)
            if (it.occludedN >= 2) { it.occluded = it.occludedRaw; it.occludedN = 0 }
            if (it.occludedN < 0) it.occludedN = 0
        }
        this.cursor = cand.length ? (this.cursor + budget) % cand.length : 0
        cand.sort((a, b) => (b.landmark - a.landmark) || (b.on - a.on) || a.d - b.d)
        const placed = this.hud.slice()
        let shown = 0
        for (const it of cand) {
            const s = THREE.MathUtils.clamp(1.12 - it.d / 2600, 0.78, 1)
            const w = it.w * s, h = it.h * s
            const r = { x: it.sx - 4, y: it.sy - h - 16, w: w + 8, h: h + 16 }
            const inside = r.x > 4 && r.y > 4 && r.x + r.w < W - 4 && r.y + r.h < H - 4
            const hits = placed.some(p => r.x < p.x + p.w && r.x + r.w > p.x && r.y < p.y + p.h && r.y + r.h > p.y)
            const show = inside && !hits && !it.occluded && shown < 26
            if (show) {
                placed.push(r)
                shown++
                if (Math.abs(it.x - it.sx) > 0.3 || Math.abs(it.y - it.sy) > 0.3 || it.s !== s) {
                    it.x = it.sx; it.y = it.sy; it.s = s
                    it.el.style.transform = `translate(${it.sx.toFixed(1)}px, ${(it.sy - h - 14).toFixed(1)}px) scale(${s.toFixed(3)})`
                }
                if (!it.on) { it.on = true; it.el.classList.add('on') }
            } else if (it.on) { it.on = false; it.el.classList.remove('on') }
        }
    }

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
