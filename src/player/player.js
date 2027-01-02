import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

const STEP = 1 / 120
const GRAVITY = -24
const RADIUS = 0.32
const HEIGHT = 1.78
const WALK = 2.1, RUN = 5.6, JUMP = 6.0
const BRISK = { Hips: 1.25, LeftUpLeg: 1.34, RightUpLeg: 1.34, LeftLeg: 1.18, RightLeg: 1.18, LeftFoot: 1.15, RightFoot: 1.15, LeftToeBase: 1.1, RightToeBase: 1.1, Spine02: 1.2, Spine01: 1.2, Spine: 1.15, LeftArm: 1.3, RightArm: 1.3, LeftForeArm: 1.15, RightForeArm: 1.15 }
const UP = new THREE.Vector3(0, 1, 0)
const CAM_MIN = 1.15
const FOLLOW_WAIT = 2000, FOLLOW_RATE = 0.9, FOLLOW_MAX = 0.6
const CAM_RAYS = [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.24], [0, -0.24]]
const THIN = /free_at_last|flock|rhett|bench|lamp|post|pole|rail|fence|sign|bollard|bike|hydrant|chair|towel|leaf|trunk|iron|bed/i
const isThin = (m) => !m || m.small || ['props', 'trees', 'foliage', 'label', 'bed'].includes(m.kind) || THIN.test(m.parent) || THIN.test(m.name) || THIN.test(m.mat)

export class Player {
    constructor({ scene, camera, collision, heightAt, dom, boundary = null }) {
        Object.assign(this, { scene, camera, collision, heightAt, dom, boundary })
        this.pos = new THREE.Vector3()
        this.vel = new THREE.Vector3()
        this.onGround = false
        this.wasGround = false
        this.yaw = 0
        this.pitch = -0.12
        this.yawT = 0
        this.pitchT = -0.12
        this.view = 'third'
        this.keys = {}
        this.acc = 0
        this.active = false
        this.ready = false
        this.visualY = 0
        this.camDist = 4.2
        this.bob = 0
        this.fov = 70
        this.facing = 0
        this.jumpT = 0
        this.seg = new THREE.Line3()
        this.box = new THREE.Box3()
        this.tri = new THREE.Vector3()
        this.cap = new THREE.Vector3()
        this.tmp = new THREE.Vector3()
        this.camPos = new THREE.Vector3()
        this.camCur = 4.2
        this._pivot = new THREE.Vector3(); this._right = new THREE.Vector3(); this._back = new THREE.Vector3(); this._up = new THREE.Vector3(); this._rayO = new THREE.Vector3(); this._look = new THREE.Vector3()
        this.air = 0
        this.group = new THREE.Group()
        this.group.name = 'player'
        scene.add(this.group)
        this._bind()
    }

    async load(url = '/models/student.glb') {
        const gltf = await new GLTFLoader().loadAsync(url)
        const model = gltf.scene
        model.updateMatrixWorld(true)
        const box = new THREE.Box3().setFromObject(model)
        model.scale.multiplyScalar(HEIGHT / (box.max.y - box.min.y))
        model.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false } })
        this.bones = {}
        model.traverse(o => { if (o.isBone) this.bones[o.name.replace('mixamorig', '').replace(':', '')] = o })
        model.updateMatrixWorld(true)
        const hipsRest = this.bones.Hips.position.clone()
        const inPlace = (c) => {
            c = c.clone()
            for (const t of c.tracks) {
                if (!/Hips\.position$/.test(t.name)) continue
                const v = t.values
                let y0 = 0
                for (let i = 1; i < v.length; i += 3) y0 += v[i]
                y0 /= v.length / 3
                for (let i = 0; i < v.length; i += 3) { v[i] = hipsRest.x; v[i + 1] = hipsRest.y + (v[i + 1] - y0); v[i + 2] = hipsRest.z }
            }
            c.tracks = c.tracks.filter(t => !/\.scale$/.test(t.name))
            return c
        }
        const find = (n) => gltf.animations.find(a => a.name.toLowerCase() === n)
        const built = { Idle: this._idleClip(model), Walk: brisk(inPlace(find('walk'))), Run: inPlace(find('run')) }
        built.Idle.name = 'Idle'; built.Walk.name = 'Walk'; built.Run.name = 'Run'
        this.model = model
        this.group.add(model)
        this.mixer = new THREE.AnimationMixer(model)
        this.actions = {}
        for (const n of ['Idle', 'Walk', 'Run']) {
            const a = this.mixer.clipAction(built[n])
            a.play()
            a.setEffectiveWeight(n === 'Idle' ? 1 : 0)
            this.actions[n] = a
        }
        const toe0 = this._lowest('Idle')
        this._groundPerKey('Walk', built.Walk)
        const stroll = inPlace(find('walk'))
        stroll.name = 'Stroll'
        this.actions.Stroll = this.mixer.clipAction(stroll)
        this.actions.Stroll.play()
        this._groundPerKey('Stroll', stroll)
        for (const n of ['Run']) {
            const dy = (this._lowest(n) - toe0) / this.bones.Hips.parent.getWorldScale(new THREE.Vector3()).y
            const t = built[n].tracks.find(t => /Hips\.position$/.test(t.name))
            if (t) for (let i = 1; i < t.values.length; i += 3) t.values[i] -= dy
        }
        this.stride = { Walk: this._stride('Walk'), Run: this._stride('Run'), Stroll: this._stride('Stroll') }
        this.actions.Stroll.stop()
        delete this.actions.Stroll
        this.weights = { Idle: 1, Walk: 0, Run: 0 }
        this.clips = { run: built.Run, idle: built.Idle, walk: built.Walk, stroll }
        for (const n of ['Idle', 'Walk', 'Run']) this.actions[n].setEffectiveWeight(n === 'Idle' ? 1 : 0).time = 0
        this.mixer.update(0)
        model.updateMatrixWorld(true)
        const b2 = new THREE.Box3().setFromObject(model)
        model.position.y -= b2.min.y - this.group.position.y
        this.baseModelY = model.position.y
    }

    _idleClip(model) {
        const b = this.bones
        const world = (o) => o.getWorldPosition(new THREE.Vector3())
        const fwd = b.headfront ? world(b.headfront).sub(world(b.Head)).setY(0).normalize() : new THREE.Vector3(0, 0, 1)
        const down = new THREE.Vector3(0, -1, 0)
        const rest = new Map()
        model.traverse(o => { if (o.isBone) rest.set(o, o.quaternion.clone()) })
        const aim = (bone, child, dir) => {
            bone.updateWorldMatrix(true, false)
            const from = world(child).sub(world(bone)).normalize()
            const wq = bone.getWorldQuaternion(new THREE.Quaternion())
            const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion())
            const turn = new THREE.Quaternion().setFromUnitVectors(from, dir.clone().normalize())
            bone.quaternion.copy(pq.invert().multiply(turn).multiply(wq))
            bone.updateWorldMatrix(false, true)
        }
        const pose = {}
        for (const side of ['Left', 'Right']) {
            const arm = b[side + 'Arm'], fore = b[side + 'ForeArm'], hand = b[side + 'Hand']
            if (!arm || !fore || !hand) continue
            const out = world(arm).sub(world(b.Hips)).setY(0)
            out.sub(fwd.clone().multiplyScalar(out.dot(fwd))).normalize()
            aim(arm, fore, down.clone().addScaledVector(out, 0.13).addScaledVector(fwd, 0.04))
            aim(fore, hand, down.clone().addScaledVector(out, 0.06).addScaledVector(fwd, 0.2))
            pose[arm.name] = arm.quaternion.clone()
            pose[fore.name] = fore.quaternion.clone()
        }
        for (const [o, q] of rest) { if (!pose[o.name]) continue; o.quaternion.copy(q) }
        model.updateMatrixWorld(true)
        const T = 4.8, N = 9, times = Array.from({ length: N }, (_, i) => (i / (N - 1)) * T)
        const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize()
        const tracks = []
        const track = (bone, fn) => {
            if (!bone) return
            const base = pose[bone.name] || rest.get(bone)
            const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion()), ipq = pq.clone().invert()
            const v = []
            for (const t of times) {
                const w = fn((t / T) * Math.PI * 2)
                const q = ipq.clone().multiply(w).multiply(pq).multiply(base)
                q.toArray(v, v.length)
            }
            tracks.push(new THREE.QuaternionKeyframeTrack(bone.name + '.quaternion', times, v))
        }
        const rot = (axis, a) => new THREE.Quaternion().setFromAxisAngle(axis, a)
        track(b.Hips, (p) => rot(fwd, Math.sin(p) * 0.012))
        track(b.Spine02, (p) => rot(right, Math.sin(p * 2) * 0.008))
        track(b.Spine01, (p) => rot(right, Math.sin(p * 2) * 0.01).multiply(rot(fwd, -Math.sin(p) * 0.01)))
        track(b.Spine, (p) => rot(right, Math.sin(p * 2 + 0.4) * 0.012))
        track(b.neck, (p) => rot(new THREE.Vector3(0, 1, 0), Math.sin(p) * 0.03))
        track(b.Head, (p) => rot(right, Math.sin(p * 2 + 1) * 0.015))
        for (const side of ['Left', 'Right']) {
            const s = side === 'Left' ? 1 : -1
            track(b[side + 'Arm'], (p) => rot(right, -Math.sin(p * 2 + 0.6) * 0.02).multiply(rot(fwd, s * Math.sin(p) * 0.01)))
            track(b[side + 'ForeArm'], () => new THREE.Quaternion())
        }
        return new THREE.AnimationClip('Idle', T, tracks)
    }

    _groundPerKey(name, clip) {
        const a = this.actions[name], b = this.bones, p = new THREE.Vector3()
        const t = clip.tracks.find(t => /Hips\.position$/.test(t.name))
        if (!t) return
        for (const n of Object.keys(this.actions)) this.actions[n].setEffectiveWeight(n === 'Idle' ? 1 : 0)
        a.time = 0; this.actions.Idle.time = 0
        this.mixer.update(0); this.model.updateMatrixWorld(true)
        const heel = b.LeftFoot.getWorldPosition(p).y - b.LeftToeBase.getWorldPosition(new THREE.Vector3()).y
        const rest = Math.min(b.LeftToeBase.getWorldPosition(p).y, b.RightToeBase.getWorldPosition(p).y)
        const scale = b.Hips.parent.getWorldScale(new THREE.Vector3()).y
        for (const n of Object.keys(this.actions)) this.actions[n].setEffectiveWeight(n === name ? 1 : 0)
        const low = []
        for (const time of t.times) {
            a.time = time
            this.mixer.update(0)
            this.model.updateMatrixWorld(true)
            let m = Infinity
            for (const side of ['Left', 'Right']) m = Math.min(m, b[side + 'ToeBase'].getWorldPosition(p).y, b[side + 'Foot'].getWorldPosition(p).y - heel)
            low.push(m)
        }
        low.forEach((m, i) => { t.values[i * 3 + 1] -= (m - rest) / scale })
    }

    _lowest(name) {
        const a = this.actions[name], clip = a.getClip(), b = this.bones
        for (const n of Object.keys(this.actions)) this.actions[n].setEffectiveWeight(n === name ? 1 : 0)
        const p = new THREE.Vector3()
        let lo = Infinity
        for (let i = 0; i < 32; i++) {
            a.time = clip.duration * i / 32
            this.mixer.update(0)
            this.model.updateMatrixWorld(true)
            let m = Infinity
            for (const n of ['LeftToeBase', 'RightToeBase', 'LeftFoot', 'RightFoot']) if (b[n]) m = Math.min(m, b[n].getWorldPosition(p).y)
            lo = Math.min(lo, m)
        }
        return lo
    }

    _stride(name) {
        const a = this.actions[name], clip = a.getClip(), b = this.bones
        for (const n of Object.keys(this.actions)) this.actions[n].setEffectiveWeight(n === name ? 1 : 0)
        const N = 120, feet = ['LeftToeBase', 'RightToeBase'].filter(n => b[n])
        const p = new THREE.Vector3(), h = new THREE.Vector3(), fwd = new THREE.Vector3(0, 0, 1)
        const samples = []
        for (let i = 0; i <= N; i++) {
            a.time = clip.duration * (i % N) / N
            this.mixer.update(0)
            this.model.updateMatrixWorld(true)
            b.Hips.getWorldPosition(h)
            samples.push(feet.map(n => { b[n].getWorldPosition(p); return [p.clone().sub(h).dot(fwd), p.y] }))
        }
        let low = Infinity
        for (const s of samples) for (const [, y] of s) low = Math.min(low, y)
        let dist = 0, time = 0
        const dt = clip.duration / N
        for (let i = 1; i <= N; i++) for (let f = 0; f < feet.length; f++) {
            const [z0, y0] = samples[i - 1][f], [z1, y1] = samples[i][f]
            if (Math.max(y0, y1) - low > 0.03 || z1 > z0) continue
            dist += z0 - z1
            time += dt
        }
        return time > 0 ? dist / time : 1.5
    }

    _bind() {
        addEventListener('keydown', (e) => {
            if (!this.active || e.target.tagName === 'INPUT') return
            this.keys[e.code] = true
            if (e.code === 'Space') { this.wantJump = true; e.preventDefault() }
            if (e.code === 'KeyV') this.toggleView()
            if (e.code === 'KeyE') this.onInteract?.()
        })
        addEventListener('keyup', (e) => { this.keys[e.code] = false })
        addEventListener('blur', () => { this.keys = {} })
        document.addEventListener('mousemove', (e) => {
            if (!this.active || document.pointerLockElement !== this.dom) return
            this.yawT -= e.movementX * 0.0022
            if (e.movementX || e.movementY) { this.lastMouse = performance.now(); this.mouseMoved = true }
            this.pitchT = THREE.MathUtils.clamp(this.pitchT - e.movementY * 0.0022, -1.2, 0.9)
        })
        this.dom.addEventListener('click', () => { if (this.active && document.pointerLockElement !== this.dom) this.dom.requestPointerLock?.() })
    }

    sit(at, yaw) {
        this.sitting = true
        this.pos.copy(at)
        this.vel.set(0, 0, 0)
        this.facing = yaw
        this.visualY = at.y
    }

    stand() {
        this.sitting = false
        this.pos.y += 0.05
    }

    toggleView() {
        this.view = this.view === 'third' ? 'first' : 'third'
        if (this.model) this.model.visible = this.view === 'third'
    }

    spawn(x, z, y = null, yaw = 0) {
        if (this.boundary) [x, z] = this.boundary.clamp(x, z)
        const gy = y ?? this.heightAt(x, z) + 0.5
        this.pos.set(x, gy + 0.2, z)
        this.vel.set(0, 0, 0)
        this.yaw = this.yawT = yaw
        this.moveYawSet = false
        this.facing = yaw + Math.PI
        this.visualY = this.pos.y
        this.ready = false
        this.camPos.copy(this.pos).add(new THREE.Vector3(0, 2.5, 4))
        this.camCur = this.camDist
    }

    setActive(on) {
        this.active = on
        this.group.visible = on
        if (!on) { this.keys = {}; if (document.pointerLockElement === this.dom) document.exitPointerLock() }
    }

    update(dt, extraStatics = []) {
        if (!this.active) return
        this.collision.radius = 240
        this.collision.update(this.pos)
        if (!this.ready) {
            if (!this.collision.ready(this.pos, 30)) return this._camera(dt)
            const g = this.collision.groundHeight(this.pos.x, this.pos.z, this.heightAt(this.pos.x, this.pos.z) + 3.5, 20)
            if (g) this.pos.y = g.y + 0.02
            this.visualY = this.pos.y
            this.ready = true
        }
        this._follow(dt)
        this.acc = Math.min(this.acc + dt, 0.1)
        if (this.sitting) {
            this.acc = 0
            const k = this.keys
            if (k.KeyW || k.KeyA || k.KeyS || k.KeyD || this.wantJump) { this.stand(); this.wantJump = false }
        } else while (this.acc >= STEP) { this._step(STEP); this.acc -= STEP }
        this._animate(dt)
        this._camera(dt)
    }

    _axes() {
        const k = this.keys
        let f = 0, s = 0
        if (k.KeyW || k.ArrowUp) f += 1
        if (k.KeyS || k.ArrowDown) f -= 1
        if (k.KeyD || k.ArrowRight) s += 1
        if (k.KeyA || k.ArrowLeft) s -= 1
        return [f, s]
    }

    _follow(dt) {
        const [f, s] = this._axes()
        const sig = f * 3 + s
        const latch = f > 0 && s !== 0
        if (!latch || sig !== this.moveSig || this.mouseMoved || !this.moveYawSet) { this.moveYaw = this.yaw; this.moveSig = sig; this.moveYawSet = true }
        this.mouseMoved = false
        const idle = performance.now() - (this.lastMouse ?? -1e9) > FOLLOW_WAIT
        const sp = Math.hypot(this.vel.x, this.vel.z)
        if (this.view !== 'third' || !idle || f <= 0 || !s || sp < 0.5 || this.sitting) return
        const heading = this.moveYaw + Math.atan2(-s, f)
        let d = heading - this.yawT
        d = Math.atan2(Math.sin(d), Math.cos(d))
        const step = Math.sign(d) * Math.min(Math.abs(d) * (1 - Math.exp(-FOLLOW_RATE * dt)), FOLLOW_MAX * dt)
        this.yawT += step
    }

    _wish() {
        const [f, s] = this._axes()
        const v = new THREE.Vector3()
        if (!f && !s) return v
        const yaw = this.moveYawSet ? this.moveYaw : this.yaw
        const fx = -Math.sin(yaw), fz = -Math.cos(yaw)
        v.set(fx * f - fz * s, 0, fz * f + fx * s)
        return v.normalize()
    }

    _step(dt) {
        const run = this.keys.ShiftLeft || this.keys.ShiftRight
        const wish = this._wish().multiplyScalar(run ? RUN : WALK)
        const accel = this.onGround ? 14 : 3
        this.vel.x = THREE.MathUtils.damp(this.vel.x, wish.x, accel, dt)
        this.vel.z = THREE.MathUtils.damp(this.vel.z, wish.z, accel, dt)
        if (this.wantJump && this.onGround) { this.vel.y = JUMP; this.onGround = false; this.jumpT = 0.0001 }
        this.wantJump = false
        if (this.onGround) this.vel.y = Math.max(this.vel.y, -2)
        this.vel.y += GRAVITY * dt
        const prev = this.pos.clone()
        this.pos.addScaledVector(this.vel, dt)
        this._collide(dt, prev)
        if (this.boundary) this.boundary.constrainPlayer(this.pos, this.vel, dt)
        if (this.pos.y < this.heightAt(this.pos.x, this.pos.z) - 6) this.spawn(this.pos.x, this.pos.z)
    }

    _collide(dt, prev) {
        const a = this.tmp.copy(this.pos).setY(this.pos.y + RADIUS)
        this.seg.start.copy(a)
        this.seg.end.copy(this.pos).setY(this.pos.y + HEIGHT - RADIUS)
        const start0 = this.seg.start.clone()
        for (let iter = 0; iter < 3; iter++) {
            this.box.makeEmpty().expandByPoint(this.seg.start).expandByPoint(this.seg.end)
            this.box.min.addScalar(-RADIUS); this.box.max.addScalar(RADIUS)
            let moved = false
            this.collision.forEachNear(this.box, (bvh) => {
                bvh.shapecast({
                    intersectsBounds: (b) => b.intersectsBox(this.box),
                    intersectsTriangle: (tri) => {
                        const d = tri.closestPointToSegment(this.seg, this.tri, this.cap)
                        if (d < RADIUS) {
                            const push = RADIUS - d
                            const dir = this.cap.clone().sub(this.tri)
                            if (dir.lengthSq() < 1e-10) dir.copy(tri.getNormal(new THREE.Vector3()))
                            dir.normalize()
                            if (dir.y > 0.55 && dir.y < 0.98) { dir.set(0, 1, 0) }
                            this.seg.start.addScaledVector(dir, push)
                            this.seg.end.addScaledVector(dir, push)
                            moved = true
                        }
                    },
                })
            })
            if (!moved) break
        }
        const delta = this.seg.start.clone().sub(start0)
        this.pos.add(delta)
        this._trunks()
        const grounded = delta.y > Math.abs(dt * this.vel.y) * 0.25
        if (grounded) { if (this.vel.y < 0) this.vel.y = 0 }
        else if (delta.lengthSq() > 1e-10) {
            const n = delta.clone().normalize()
            const into = n.dot(this.vel)
            if (into < 0) this.vel.addScaledVector(n, -into)
        }
        let onGround = grounded
        if (!onGround && this.wasGround && this.vel.y <= 0.01 && this.jumpT === 0) {
            const g = this.collision.groundHeight(this.pos.x, this.pos.z, this.pos.y + 0.25, 0.7)
            if (g && this.pos.y - g.y < 0.42 && this.pos.y - g.y > -0.05) { this.pos.y = g.y; this.vel.y = 0; onGround = true }
        }
        if (onGround) this.jumpT = 0
        this.wasGround = onGround
        this.onGround = onGround
    }

    _trunks() {
        const st = this.collision.streamer
        if (!st?.trunksNear) return
        for (const tr of st.trunksNear(this.pos.x, this.pos.z, this._near || (this._near = []))) {
            if (this.pos.y > tr.y1 || this.pos.y + HEIGHT < tr.y0) continue
            const dx = this.pos.x - tr.x, dz = this.pos.z - tr.z, d = Math.hypot(dx, dz), min = tr.r + RADIUS
            if (d >= min) continue
            const nx = d > 1e-5 ? dx / d : 1, nz = d > 1e-5 ? dz / d : 0
            this.pos.x = tr.x + nx * min
            this.pos.z = tr.z + nz * min
            const into = this.vel.x * nx + this.vel.z * nz
            if (into < 0) { this.vel.x -= nx * into; this.vel.z -= nz * into }
        }
    }

    _animate(dt) {
        if (!this.mixer) return
        const sp = Math.hypot(this.vel.x, this.vel.z)
        const t = this.weights
        const target = sp < 0.25 ? { Idle: 1, Walk: 0, Run: 0 } : sp < 3.4 ? { Idle: 0, Walk: 1, Run: 0 } : { Idle: 0, Walk: 0, Run: 1 }
        for (const k of Object.keys(t)) { t[k] = THREE.MathUtils.damp(t[k], target[k], 8, dt); this.actions[k].setEffectiveWeight(t[k]) }
        this.actions.Walk.timeScale = THREE.MathUtils.clamp(sp / (this.stride?.Walk ?? 1.7), 0.3, 2.5)
        this.actions.Run.timeScale = THREE.MathUtils.clamp(sp / (this.stride?.Run ?? 5.2), 0.3, 2.5)
        this.restorePose()
        this.mixer.update(dt)
        this._undo = ['LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'Spine', 'LeftArm', 'RightArm'].filter(n => this.bones[n]).map(n => [this.bones[n], this.bones[n].quaternion.clone()])
        if (sp > 0.2 && !this.sitting) this.facing = dampAngle(this.facing, Math.atan2(this.vel.x, this.vel.z), 10, dt)
        this.model.rotation.y = this.facing
        this.sitW = THREE.MathUtils.damp(this.sitW || 0, this.sitting ? 1 : 0, 8, dt)
        if (this.sitW > 0.01) {
            const b = this.bones, a = this.sitW
            for (const [n, x] of [['LeftUpLeg', -1.5], ['RightUpLeg', -1.5], ['LeftLeg', 1.5], ['RightLeg', 1.5], ['Spine', 0.08]]) if (b[n]) b[n].rotation.x += x * a
            this.model.position.y = this.baseModelY - 0.42 * a
        } else if (this.baseModelY !== undefined) this.model.position.y = this.baseModelY
        this.air = THREE.MathUtils.damp(this.air, this.onGround || this.sitting ? 0 : 1, 10, dt)
        if (this.air > 0.01) {
            const b = this.bones, a = this.air
            const rot = (n, x, z = 0) => { if (b[n]) { b[n].rotation.x += x * a; b[n].rotation.z += z * a } }
            rot('LeftUpLeg', -0.9); rot('LeftLeg', 1.3); rot('RightUpLeg', -0.35); rot('RightLeg', 0.9)
            rot('LeftArm', -0.5, 0.3); rot('RightArm', -0.5, -0.3); rot('Spine', 0.15)
        }
        this.visualY = this.onGround ? THREE.MathUtils.damp(this.visualY, this.pos.y, 18, dt) : this.pos.y
        this.group.position.set(this.pos.x, this.visualY, this.pos.z)
    }

    restorePose() {
        if (this._undo) for (const [b, q] of this._undo) b.quaternion.copy(q)
        this._undo = null
    }

    _camera(dt) {
        const cam = this.camera
        this.yaw = dampAngle(this.yaw, this.yawT, 22, dt)
        this.pitch = THREE.MathUtils.damp(this.pitch, this.pitchT, 22, dt)
        const sp = Math.hypot(this.vel.x, this.vel.z)
        const sprint = sp > 4 ? 1 : 0
        this.fov = THREE.MathUtils.damp(this.fov, 70 + 7 * sprint, 4, dt)
        if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix() }
        const dir = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch))
        if (this.view === 'first') {
            if (this.onGround && sp > 0.3) this.bob += dt * sp * 2.2
            const bobY = this.onGround ? Math.sin(this.bob * 2) * 0.035 * Math.min(1, sp / 2) : 0
            const bobX = Math.cos(this.bob) * 0.02 * Math.min(1, sp / 2)
            const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw))
            cam.position.set(this.pos.x, this.visualY + 1.66 + bobY, this.pos.z).addScaledVector(right, bobX)
            cam.lookAt(cam.position.clone().add(dir))
            return
        }
        const pivot = this._pivot.set(this.pos.x, this.visualY + 1.55, this.pos.z)
        const right = this._right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw))
        pivot.addScaledVector(right, 0.45)
        const back = this._back.copy(dir).negate()
        const up = this._up.crossVectors(right, back).normalize()
        const reach = this.camDist + 0.4
        const hits = []
        for (const [ox, oy] of CAM_RAYS) {
            const o = this._rayO.copy(pivot).addScaledVector(right, ox).addScaledVector(up, oy)
            const h = this.collision.raycastSolid(o, back, reach, isThin)
            hits.push(h ? h.distance : Infinity)
        }
        hits.sort((a, b) => a - b)
        const blocked = hits[2]
        const target = blocked < reach ? THREE.MathUtils.clamp(blocked - 0.35, CAM_MIN, this.camDist) : this.camDist
        this.camCur = THREE.MathUtils.damp(this.camCur, target, target < this.camCur ? 7 : 2.2, dt)
        this.camBlocked = blocked
        cam.position.copy(pivot).addScaledVector(back, this.camCur)
        cam.lookAt(this._look.copy(pivot).addScaledVector(dir, 6))
        if (this.model) this.model.visible = true
    }
}

function brisk(clip) {
    const c = clip.clone()
    const q = new THREE.Quaternion(), m = new THREE.Quaternion(), d = new THREE.Quaternion(), inv = new THREE.Quaternion(), axis = new THREE.Vector3()
    for (const t of c.tracks) {
        const [bone, prop] = t.name.split('.')
        const k = BRISK[bone]
        if (!k || prop !== 'quaternion') continue
        const v = t.values, n = v.length / 4
        const sum = [0, 0, 0, 0]
        m.fromArray(v, 0)
        for (let i = 0; i < n; i++) { q.fromArray(v, i * 4); const s = q.dot(m) < 0 ? -1 : 1; for (let j = 0; j < 4; j++) sum[j] += v[i * 4 + j] * s }
        m.set(sum[0], sum[1], sum[2], sum[3]).normalize()
        inv.copy(m).invert()
        for (let i = 0; i < n; i++) {
            q.fromArray(v, i * 4)
            d.copy(inv).multiply(q)
            if (d.w < 0) d.set(-d.x, -d.y, -d.z, -d.w)
            const ang = 2 * Math.acos(Math.min(1, d.w)), sn = Math.sqrt(Math.max(0, 1 - d.w * d.w))
            if (sn < 1e-6) continue
            axis.set(d.x / sn, d.y / sn, d.z / sn)
            d.setFromAxisAngle(axis, ang * k)
            q.copy(m).multiply(d)
            q.toArray(v, i * 4)
        }
    }
    return c
}

function dampAngle(a, b, k, dt) {
    let d = b - a
    d = Math.atan2(Math.sin(d), Math.cos(d))
    return a + d * (1 - Math.exp(-k * dt))
}
