import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

const STEP = 1 / 120
const GRAVITY = -24
const RADIUS = 0.32
const HEIGHT = 1.78
const WALK = 2.1, RUN = 5.6, JUMP = 6.0
const IDLE_FRAME = +(new URLSearchParams(location.search).get('idleframe') ?? 9)
const UP = new THREE.Vector3(0, 1, 0)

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
        this.air = 0
        this.group = new THREE.Group()
        this.group.name = 'player'
        scene.add(this.group)
        this._bind()
    }

    async load(url = '/models/student.glb', animUrl = '/models/anims.glb') {
        const loader = new GLTFLoader()
        const [gltf, anims] = await Promise.all([loader.loadAsync(url), loader.loadAsync(animUrl)])
        const model = gltf.scene
        model.updateMatrixWorld(true)
        anims.scene.updateMatrixWorld(true)
        const names = new Set()
        model.traverse(o => { if (o.isBone) names.add(o.name) })
        const restM = new Map(), restS = new Map()
        model.traverse(o => { if (o.isBone) restM.set(o.name, o.quaternion.clone()) })
        for (const t of anims.animations.find(a => a.name === 'TPose').tracks) {
            const [node, prop] = t.name.split('.')
            if (prop === 'quaternion') restS.set(node, new THREE.Quaternion().fromArray(t.values, 0))
        }
        const qa = new THREE.Quaternion(), qd = new THREE.Quaternion()
        const clip = (n) => {
            const c = anims.animations.find(a => a.name === n).clone()
            c.tracks = c.tracks.filter(t => {
                const [node, prop] = t.name.split('.')
                if (!names.has(node) || prop !== 'quaternion') return false
                if (!/Hips$/.test(node)) return true
                const rm = restM.get(node), inv = (restS.get(node) || rm).clone().invert(), v = t.values
                for (let i = 0; i < v.length; i += 4) { qa.fromArray(v, i); qd.copy(inv).multiply(qa); qa.copy(rm).multiply(qd); qa.toArray(v, i) }
                return true
            })
            return c
        }
        const walkClip = clip('Walk'), fps = 30
        const built = { Idle: THREE.AnimationUtils.subclip(walkClip, 'Idle', IDLE_FRAME, IDLE_FRAME + 1, fps), Walk: walkClip, Run: clip('Run') }
        const box = new THREE.Box3().setFromObject(model)
        const h = box.max.y - box.min.y
        model.scale.multiplyScalar(HEIGHT / h)
        model.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false } })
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
        this.bones = {}
        model.traverse(o => { if (o.isBone) this.bones[o.name.replace('mixamorig', '').replace(':', '')] = o })
        this.weights = { Idle: 1, Walk: 0, Run: 0 }
        this.clips = { run: built.Run, idle: built.Idle, walk: built.Walk }
        this.mixer.update(0)
        model.updateMatrixWorld(true)
        const b2 = new THREE.Box3().setFromObject(model)
        model.position.y -= b2.min.y - this.group.position.y
        this.baseModelY = model.position.y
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
        this.facing = yaw + Math.PI
        this.visualY = this.pos.y
        this.ready = false
        this.camPos.copy(this.pos).add(new THREE.Vector3(0, 2.5, 4))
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
        this.acc = Math.min(this.acc + dt, 0.1)
        if (this.sitting) {
            this.acc = 0
            const k = this.keys
            if (k.KeyW || k.KeyA || k.KeyS || k.KeyD || this.wantJump) { this.stand(); this.wantJump = false }
        } else while (this.acc >= STEP) { this._step(STEP); this.acc -= STEP }
        this._animate(dt)
        this._camera(dt)
    }

    _wish() {
        const k = this.keys
        let f = 0, s = 0
        if (k.KeyW || k.ArrowUp) f += 1
        if (k.KeyS || k.ArrowDown) f -= 1
        if (k.KeyD || k.ArrowRight) s += 1
        if (k.KeyA || k.ArrowLeft) s -= 1
        const v = new THREE.Vector3()
        if (!f && !s) return v
        const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw)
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
        const pivot = new THREE.Vector3(this.pos.x, this.visualY + 1.55, this.pos.z)
        const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw))
        pivot.addScaledVector(right, 0.45)
        const back = dir.clone().negate()
        let dist = this.camDist
        const hit = this.collision.raycast(pivot, back, dist + 0.3)
        if (hit) dist = Math.max(0.35, hit.distance - 0.3)
        const want = pivot.clone().addScaledVector(back, dist)
        const k = hit ? 30 : 10
        this.camPos.x = THREE.MathUtils.damp(this.camPos.x, want.x, k, dt)
        this.camPos.y = THREE.MathUtils.damp(this.camPos.y, want.y, k, dt)
        this.camPos.z = THREE.MathUtils.damp(this.camPos.z, want.z, k, dt)
        if (this.camPos.distanceTo(pivot) > dist + 0.05) this.camPos.copy(pivot).addScaledVector(this.camPos.clone().sub(pivot).normalize(), dist)
        cam.position.copy(this.camPos)
        cam.lookAt(pivot.clone().addScaledVector(dir, 6))
        if (this.model) this.model.visible = this.camPos.distanceTo(pivot) > 0.6
    }
}

function dampAngle(a, b, k, dt) {
    let d = b - a
    d = Math.atan2(Math.sin(d), Math.cos(d))
    return a + d * (1 - Math.exp(-k * dt))
}
