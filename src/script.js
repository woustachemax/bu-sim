import * as THREE from 'three'
import { MapControls } from 'three/examples/jsm/controls/MapControls.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { N8AOPass } from 'n8ao'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import gsap from 'gsap'

import { pairs, pointInRing, cumulative, sampleAt } from './lib/geo.js'
import { buildBuildings } from './world/buildings.js'
import { buildGround } from './world/ground.js'
import { buildWater } from './world/water.js'
import { buildTrains, buildCars, loadCarModels } from './world/traffic.js'
import { buildEnvironment, GOLDEN_HOUR } from './world/environment.js'
import { buildLandmarks } from './world/landmarks.js'
import { BLURBS, PLACES } from './places.js'
import { TileStreamer } from './world/tiles.js'
import { loadTerrain } from './lib/terrain.js'
import { CollisionWorld } from './world/collision.js'
import { LabelLayer } from './ui/labels.js'
import { MaterialLibrary } from './world/materials.js'
import { loadMemorial } from './world/memorial.js'
import { buildPlazas } from './world/plazas.js'
import { EggSystem, addFirstEggs } from './world/eggs.js'
import { addMoreEggs } from './world/eggs2.js'
import { buildProps } from './world/props.js'
import { Player } from './player/player.js'
import { Boundary } from './world/boundary.js'
import { buildSkyline } from './world/skyline.js'
import { buildMarsh, MARSH_CUTS } from './world/marsh.js'
import { Terraces } from './world/terraces.js'
import { buildSurfaces } from './world/surfaces.js'
import { buildPedestrians } from './world/pedestrians.js'
import { Ambience } from './world/ambience.js'

const $ = (s) => document.querySelector(s)
const step = (pct, text) => { $('#loadFill').style.width = pct + '%'; $('#loadStep').textContent = text }
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)))

// ------------------------------------------------------------------ renderer
const canvas = $('canvas.webgl')
const clipControl = (() => { const gl = document.createElement('canvas').getContext('webgl2'); const ok = !!gl?.getExtension('EXT_clip_control'); gl?.getExtension('WEBGL_lose_context')?.loseContext(); return ok })()
const DEPTH = new URLSearchParams(location.search).get('depth') || (clipControl ? 'rev' : 'log')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: DEPTH === 'log', reversedDepthBuffer: DEPTH === 'rev', powerPreference: 'high-performance' })
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
renderer.setSize(window.innerWidth, window.innerHeight)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.5, 60000)
camera.position.set(420, 380, 520)

const composer = new EffectComposer(renderer)
const ao = new N8AOPass(scene, camera, window.innerWidth, window.innerHeight)
Object.assign(ao.configuration, { aoRadius: 3, distanceFalloff: 1, intensity: 3, gammaCorrection: false, halfRes: true, screenSpaceRadius: false, transparencyAware: false })
ao.setQualityMode('Neural-Performance')
composer.addPass(ao)
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.0, 0.4, 1.0)
bloom.enabled = false
composer.addPass(bloom)
composer.addPass(new OutputPass())

const qsEnv = new URLSearchParams(location.search)
const HDRIS = { qwantani: '/hdri/qwantani_dusk_2_puresky_2k.hdr', evening: '/hdri/evening_road_01_puresky_2k.hdr' }
const env = buildEnvironment(renderer, scene, { hdri: qsEnv.get('env') === 'sky' ? null : HDRIS[qsEnv.get('env') || 'qwantani'] })

// ------------------------------------------------------------------ controls
const orbit = new MapControls(camera, canvas)
orbit.enableDamping = true
orbit.dampingFactor = 0.08
orbit.maxPolarAngle = Math.PI * 0.47
orbit.minDistance = 12
orbit.maxDistance = 5000
orbit.zoomToCursor = true
orbit.target.set(0, 0, 30)

let player = null
const boundary = new Boundary()
let mode = 'orbit'

// ------------------------------------------------------------------ world
let world = null

async function init() {
    step(8, 'Fetching map data')
    const res = await fetch('/data/campus.json')
    const data = await res.json()

    step(20, 'Loading lidar terrain')
    const terrain = await loadTerrain()
    const heightAt = terrain.sample
    terrainHeight = heightAt

    // OSM records only (names, footprints, heights) for labels, picking, minimap and walk collisions.
    // All geometry now comes from the district tiles.
    const buildings = buildBuildings(data, { skip: () => true })
    const ground = buildGround(data, scene) // not added to the scene: only its road / rail paths are used

    step(35, 'Streaming the district')
    const water = buildWater(data)
    const materials = new MaterialLibrary(renderer)
    await materials.load()
    const streamer = new TileStreamer({ scene, renderer, waterMaterial: water.mesh.material, materials, cuts: MARSH_CUTS })
    const manifest = await streamer.init()
    const qs0 = new URLSearchParams(location.search)
    const focus0 = qs0.get('look') ? new THREE.Vector3(...qs0.get('look').split(',').map(Number)) : new THREE.Vector3(-40, 0, 20)
    streamer.onChange = () => { if (!world) step(35 + Math.min(50, streamer.loadedCount), `Streaming the district (${streamer.loadedCount} tiles)`) }
    await streamer.preload(focus0, 700)

    step(88, 'Placing Green Line trains')
    await nextFrame()
    const trains = buildTrains(ground.trainPaths, heightAt)
    scene.add(trains.group)
    const carModels = await loadCarModels()
    const cars = buildCars(ground.roadPaths, 320, heightAt, { models: carModels, visibleParked: 170 })
    const surfaces = buildSurfaces({ data, heightAt, materials, records: buildings.records, parked: cars.parkedList, models: carModels.length })
    scene.add(surfaces.group)
    scene.add(cars.mesh)
    const props = buildProps({ roadPaths: ground.roadPaths, heightAt })
    scene.add(props.group)
    window.__props = props

    step(94, 'Placing landmarks')
    const landmarks = buildLandmarks({ records: buildings.records, roads: data.roads, scene, heightAt, citgoRoof: await citgoRoofHeight(streamer) })
    scene.add(landmarks.group)
    const chapelAxis = new THREE.Vector2(6.2, 1.6).addScaledVector(new THREE.Vector2(...MARSH_FACING), 18)
    const west = new THREE.Vector2(-MARSH_FACING[1], MARSH_FACING[0])
    const fal = chapelAxis.clone().addScaledVector(west, 7)
    const plazas = await buildPlazas({ heightAt, materials })
    scene.add(plazas.group)
    const marsh = buildMarsh({ heightAt, materials, plazas, streamer, plazaRing: plazas.rings[0] })
    scene.add(marsh.group)
    const terraces = new Terraces({ scene, streamer, materials })
    terraces.update(1)
    const memorial = await loadMemorial({ x: fal.x, z: fal.y, y: plazas.heightIn(fal.x, fal.y) ?? surfaceAt(streamer, fal.x, fal.y), yaw: Math.atan2(MARSH_FACING[0], MARSH_FACING[1]) })
    scene.add(memorial)
    const eggs = new EggSystem({ scene })
    const facadeRay = new THREE.Raycaster()
    const placeOnFacade = (x, z, dir) => {
        const y = surfaceAt(streamer, x, z)
        const start = new THREE.Vector3(x + dir[0] * 25, y + 1.6, z + dir[1] * 25)
        facadeRay.set(start, new THREE.Vector3(-dir[0], 0, -dir[1]))
        facadeRay.far = 45
        const hit = facadeRay.intersectObjects([...streamer.pickables], false).find(h => h.face && Math.abs(h.face.normal.y) < 0.5)
        if (!hit) return null
        const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).setY(0).normalize()
        const p = hit.point.clone().addScaledVector(n, 0.03)
        p.y = surfaceAt(streamer, p.x + n.x * 1.5, p.z + n.z * 1.5)
        return { point: p, normal: n }
    }
    await Promise.all([[-1229.8, -106.8], [-915.2, -192.3], [49, 102.3]].map(([x, z]) => streamer.preload(new THREE.Vector3(x, 0, z), 160)))
    await addFirstEggs(eggs, { placeOnFacade, surfaceAt: (x, z) => surfaceAt(streamer, x, z), records: buildings.records, materials })
    const trees = { count: manifest.tiles.reduce((a, t) => a + t.instances, 0) }

    const collision = new CollisionWorld(streamer)
    collision.addStatic(plazas.group)
    collision.addStatic(memorial)
    collision.addStatic(marsh.group)
    for (const st of eggs.statics) collision.addStatic(st)
    const tb = [terrain.x0, terrain.z0, terrain.x0 + (terrain.nx - 1) * terrain.res, terrain.z0 + (terrain.nz - 1) * terrain.res]
    const skyline = buildSkyline({ inner: tb, heightAt, waterAt: (x, z) => ground.inWater(x, z), uniforms: materials.uniforms })
    scene.add(skyline.mesh)
    player = new Player({ scene, camera, collision, heightAt, dom: canvas, boundary })
    await player.load()
    player.setActive(false)
    const staticsBefore = eggs.statics.length
    await addMoreEggs(eggs, { scene, surfaceAt: (x, z) => surfaceAt(streamer, x, z), plazas, marsh: { origin: [6.2, 1.6], facing: MARSH_FACING }, records: buildings.records, roads: data.roads,
        citgo: landmarks.citgoPos, player, student: player.model, anims: player.clips, heightAt, materials, rhettModel: eggs.rhettSource, night: () => env.state.night })
    for (const st of eggs.statics.slice(staticsBefore)) collision.addStatic(st)
    player.onInteract = () => eggs.interact()
    const pedestrians = await buildPedestrians({ scene, data, heightAt, collision, clip: player.clips.stroll, stride: player.stride.Stroll, extra: plazaWalks(plazas.rings[0]) })
    world = { data, buildings, ground, water, trees, trains, cars, surfaces, pedestrians, ambience: new Ambience({ roads: data.roads }), landmarks, streamer, terrain, heightAt, manifest, collision, materials, plazas, memorial, eggs, player, terraces }
    buildIndex()
    buildLabels()
    buildPlaces()
    buildMinimap()
    await env.ready
    setHour(GOLDEN_HOUR)

    step(100, 'Ready')
    await nextFrame()
    renderer.compile(scene, camera)
    $('#loader').classList.add('done')
    // ?cam=x,y,z&look=x,y,z&hour=17&noui  -> fixed review camera (used by the Playwright screenshots)
    const qs = new URLSearchParams(location.search)
    const vec = (k) => qs.get(k) && new THREE.Vector3(...qs.get(k).split(',').map(Number))
    if (qs.has('hour')) setHour(parseFloat(qs.get('hour')))
    if (qs.has('noui')) { document.body.classList.add('noui'); labelsOn = false }
    if (vec('cam')) {
        camera.position.copy(vec('cam'))
        orbit.target.copy(vec('look') || new THREE.Vector3())
        if (camera.position.y < 3) camera.near = 0.15
        orbit.maxPolarAngle = Math.PI - 0.01 // allow looking up from street level
        camera.updateProjectionMatrix()
        orbit.update()
    }
    if (qs.get('mode') === 'walk' || !vec('cam')) {
        const at = vec('cam') || SPAWN.pos, look = vec('look') || SPAWN.look
        player.spawn(at.x, at.z, null, Math.atan2(-(look.x - at.x), -(look.z - at.z)))
        if (qs.has('fp')) player.toggleView()
        setMode('walk')
        await world.collision.buildNow(player.pos)
    }
    document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('active', b.dataset.mode === mode))
    window.__debug = { renderer, scene, camera, world, ao, composer }
    window.__debug.pick = (px, py) => {
        const rc = new THREE.Raycaster()
        rc.setFromCamera(new THREE.Vector2(px / innerWidth * 2 - 1, -(py / innerHeight) * 2 + 1), camera)
        const hits = rc.intersectObjects(world.streamer.group.children, true).slice(0, 3)
        return hits.map(h => ({ node: h.object.name, parent: h.object.parent?.name, kind: h.object.userData.kind || h.object.parent?.userData?.kind, mat: h.object.material?.name, d: +h.distance.toFixed(1), p: h.point.toArray().map(v => +v.toFixed(2)) }))
    }
    window.__debug.ray = (o, d, far = 30) => {
        const rc = new THREE.Raycaster(new THREE.Vector3(...o), new THREE.Vector3(...d).normalize(), 0, far)
        return rc.intersectObjects([world.streamer.group, world.eggs.group, world.plazas.group], true).slice(0, 4).map(h => ({ node: h.object.name, parent: h.object.parent?.name, kind: h.object.userData.kind || h.object.parent?.userData?.kind, mat: h.object.material?.name, d: +h.distance.toFixed(2), p: h.point.toArray().map(v => +v.toFixed(2)), n: h.face ? h.face.normal.toArray().map(v => +v.toFixed(2)) : null }))
    }
    window.__ready = true
}

const MARSH_FACING = [-0.1648, 0.9863]
function plazaWalks(ring) {
    if (!ring) return []
    const n = ring.length, c = ring.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n], [0, 0])
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const inset = (p) => [p[0] + (c[0] - p[0]) * 0.12, p[1] + (c[1] - p[1]) * 0.12]
    const out = []
    for (let i = 0; i < n; i++) {
        const a = inset(ring[i]), b = inset(mid(ring[(i + Math.floor(n / 2)) % n], ring[(i + Math.floor(n / 2) + 1) % n]))
        out.push([a, c, b])
    }
    for (let i = 0; i < n; i++) out.push([inset(mid(ring[i], ring[(i + 1) % n])), inset(mid(ring[(i + 2) % n], ring[(i + 3) % n]))])
    return out
}
let terrainHeight = null
const SURFACE_KINDS = new Set(['ground', 'terrain', 'skirt', 'kerb'])
const downRay = new THREE.Raycaster()
function surfaceAt(streamer, x, z) {
    downRay.set(new THREE.Vector3(x, 300, z), new THREE.Vector3(0, -1, 0))
    downRay.far = 600
    const hits = downRay.intersectObjects(streamer.group.children, true)
    const h = hits.find(h => !h.object.isInstancedMesh && SURFACE_KINDS.has(h.object.userData.kind || h.object.parent?.userData?.kind))
    return h ? h.point.y : terrainHeight ? terrainHeight(x, z) + 0.26 : 0
}

// ------------------------------------------------------------------ spatial index (collision / picking)
const GRID = 40
const grid = new Map()
function buildIndex() {
    for (const r of world.buildings.records) {
        if (r.hidden) continue
        for (let gx = Math.floor(r.bb.minX / GRID); gx <= Math.floor(r.bb.maxX / GRID); gx++)
            for (let gz = Math.floor(r.bb.minZ / GRID); gz <= Math.floor(r.bb.maxZ / GRID); gz++) {
                const k = gx + ':' + gz
                if (!grid.has(k)) grid.set(k, [])
                grid.get(k).push(r)
            }
    }
}
function buildingAt(x, z, y) {
    const list = grid.get(Math.floor(x / GRID) + ':' + Math.floor(z / GRID)) || []
    const h = y - (world ? world.heightAt(x, z) : 0)
    return list.find(r => h < r.h + 0.3 && h > r.mh - 2 && x > r.bb.minX && x < r.bb.maxX && z > r.bb.minZ && z < r.bb.maxZ && pointInRing(x, z, r.ring))
}
function recordAt(x, z) {
    const list = grid.get(Math.floor(x / GRID) + ':' + Math.floor(z / GRID)) || []
    const hits = list.filter(r => x > r.bb.minX - 1 && x < r.bb.maxX + 1 && z > r.bb.minZ - 1 && z < r.bb.maxZ + 1 && pointInRing(x, z, r.ring))
    return hits.sort((a, b) => (b.name ? 1 : 0) - (a.name ? 1 : 0))[0] || null
}
async function citgoRoofHeight(streamer) {
    // top of the district's Kenmore sign building, if its tile is loaded; else null (landmarks falls back to OSM)
    const t = streamer.tiles.find(t => t.heroes?.includes('kenmore_sign_building'))
    if (!t) return null
    await streamer._load(t)
    let top = null
    t.root?.traverse(o => {
        if (!o.isMesh) return
        if (!(o.parent?.name?.includes('kenmore_sign_building') || o.name?.includes('kenmore_sign_building'))) return
        o.geometry.computeBoundingBox()
        top = Math.max(top ?? -Infinity, o.geometry.boundingBox.max.y)
    })
    return top
}

// ------------------------------------------------------------------ camera moves
let tween = null
function flyTo(pos, target, duration = 2.2) {
    if (mode === 'walk') {
        const at = camera.position.clone(), q = camera.quaternion.clone(), fov = camera.fov
        setMode('orbit')
        camera.position.copy(at)
        camera.quaternion.copy(q)
        orbit.target.copy(at).add(new THREE.Vector3(0, 0, -30).applyQuaternion(q))
        camera.fov = fov
        camera.updateProjectionMatrix()
        gsap.to(camera, { fov: 45, duration, ease: 'power2.inOut', onUpdate: () => camera.updateProjectionMatrix() })
    }
    tween?.kill()
    const from = { px: camera.position.x, py: camera.position.y, pz: camera.position.z, tx: orbit.target.x, ty: orbit.target.y, tz: orbit.target.z }
    tween = gsap.to(from, {
        px: pos.x, py: pos.y, pz: pos.z, tx: target.x, ty: target.y, tz: target.z, duration, ease: 'power2.inOut',
        onUpdate: () => {
            camera.position.set(from.px, from.py, from.pz)
            orbit.target.set(from.tx, from.ty, from.tz)
        },
    })
    return tween
}

function viewFor(place) {
    const p = resolvePlace(place)
    if (!p) return null
    const d = place.dist ?? Math.max(120, p.h * 3.2)
    const az = (place.az ?? 35) * Math.PI / 180
    const el = (place.el ?? 32) * Math.PI / 180
    const target = new THREE.Vector3(p.x, Math.min(p.h * 0.45, 40), p.z)
    const pos = target.clone().add(new THREE.Vector3(Math.sin(az) * Math.cos(el) * d, Math.sin(el) * d, Math.cos(az) * Math.cos(el) * d))
    return { pos, target, p }
}

function resolvePlace(place) {
    const recs = world.buildings.records
    if (place.building) {
        const matches = recs.filter(r => r.name === place.building)
        if (!matches.length) return null
        let x = 0, z = 0, h = 0, w = 0
        for (const r of matches) { const a = (r.bb.maxX - r.bb.minX) * (r.bb.maxZ - r.bb.minZ) + 1; x += r.cx * a; z += r.cz * a; w += a; h = Math.max(h, r.h) }
        return { x: x / w, z: z / w, h, gid: matches[0].gid, rec: matches.reduce((a, b) => (b.h > a.h ? b : a)) }
    }
    if (place.special === 'plaza') return { x: world.landmarks.plaza.x, z: world.landmarks.plaza.z, h: 20 }
    if (place.special === 'citgo') return { x: world.landmarks.citgoPos.x, z: world.landmarks.citgoPos.z, h: 45 }
    if (place.special === 'beach') return { x: world.landmarks.plaza.x - 15, z: world.landmarks.plaza.z - 95, h: 10 }
    if (place.special === 'road') {
        const r = world.data.roads.find(r => r.n === place.road && r.b)
        if (!r) return null
        const pts = pairs(r.p), cum = cumulative(pts)
        const [x, z] = sampleAt(pts, cum, cum.at(-1) / 2)
        return { x, z, h: 20 }
    }
    if (place.special === 'field') {
        const cands = world.data.pitches.filter(p => (p.t === 'stadium' || p.sp === 'american_football' || p.sp === 'soccer'))
            .map(p => { const ring = pairs(p.o); let x = 0, z = 0; ring.forEach(q => { x += q[0]; z += q[1] }); return { x: x / ring.length, z: z / ring.length, n: ring.length, ring } })
            .filter(c => c.x < -900 && c.x > -1400 && c.z > -400 && c.z < 0)
            .sort((a, b) => spanOf(b.ring) - spanOf(a.ring))
        return cands[0] ? { x: cands[0].x, z: cands[0].z, h: 15 } : null
    }
    return null
}
const spanOf = (ring) => { let a = Infinity, b = -Infinity; ring.forEach(p => { a = Math.min(a, p[0]); b = Math.max(b, p[0]) }); return b - a }

// ------------------------------------------------------------------ places panel + tour
function buildPlaces() {
    const ul = $('#placeList')
    for (const place of PLACES) {
        const v = viewFor(place)
        if (!v) continue
        const li = document.createElement('li')
        li.innerHTML = `<span>${place.title}</span><small>${place.kind || ''}</small>`
        li.onclick = () => {
            goToPlace(place)
            $('#places').classList.remove('open')
            $('#placesBtn').classList.remove('on')
        }
        ul.appendChild(li)
    }
}

function goToPlace(place) {
    const v = viewFor(place)
    if (!v) return
    flyTo(v.pos, v.target)
    walkStart = walkSpotFor(place, v)
    $('#info').hidden = true
    world.buildings.uniforms.uSelected.value = v.p.rec ? v.p.rec.gid : -1
}

let walkStart = null
function walkSpotFor(place, v) {
    const { p, target } = v
    let x = p.x, z = p.z
    if (place.special === 'road') {
        const r = world.data.roads.find(r => r.n === place.road && r.b)
        const pts = pairs(r.p), cum = cumulative(pts)
        ;[x, z] = sampleAt(pts, cum, cum.at(-1) * 0.04)
        const [ax, az] = sampleAt(pts, cum, cum.at(-1) * 0.5)
        return { x, z, yaw: Math.atan2(-(ax - x), -(az - z)) }
    }
    let dx = v.pos.x - target.x, dz = v.pos.z - target.z
    const L = Math.hypot(dx, dz) || 1
    dx /= L; dz /= L
    const blocked = (x, z) => recordAt(x, z) || world.ground.inWater(x, z)
    let s = place.special === 'plaza' ? 10 : 0, clear = 0
    while (s < 260) {
        if (blocked(x + dx * s, z + dz * s)) clear = 0
        else if ((clear += 1) >= 4) break
        s += 1
    }
    let back = place.special ? 2 : Math.min(28, Math.max(8, p.h * 0.3))
    while (back > 2 && blocked(x + dx * (s + back), z + dz * (s + back))) back -= 2
    x += dx * (s + back); z += dz * (s + back)
    return { x, z, yaw: Math.atan2(-(p.x - x), -(p.z - z)) }
}

let touring = false
async function runTour() {
    touring = true
    const stops = PLACES.filter(p => p.tour)
    while (touring) {
        for (const place of stops) {
            if (!touring) return
            const v = viewFor(place)
            if (!v) continue
            goToPlace(place)
            await new Promise(r => setTimeout(r, 2600))
            if (!touring) return
            // slow orbit around the stop
            const start = { a: 0 }
            const radius = Math.hypot(v.pos.x - v.target.x, v.pos.z - v.target.z)
            const baseAng = Math.atan2(v.pos.x - v.target.x, v.pos.z - v.target.z)
            tween = gsap.to(start, {
                a: 0.55, duration: 4.5, ease: 'sine.inOut',
                onUpdate: () => {
                    camera.position.x = v.target.x + Math.sin(baseAng + start.a) * radius
                    camera.position.z = v.target.z + Math.cos(baseAng + start.a) * radius
                },
            })
            await new Promise(r => setTimeout(r, 4600))
        }
    }
}

// ------------------------------------------------------------------ labels
let labelsOn = true
let labelLayer = null
let frameNo = 0
const placeNames = []
function buildLabels() {
    labelLayer = new LabelLayer({ host: $('#labels'), caption: $('#placeCaption'), camera, collision: world.collision })
    const byName = new Map()
    for (const r of world.buildings.records) {
        if (!r.name || !r.bu) continue
        const prev = byName.get(r.name)
        if (!prev || r.h > prev.h) byName.set(r.name, r)
    }
    const landmarkNames = new Set(PLACES.map(p => p.building).filter(Boolean))
    for (const [name, r] of byName) {
        const y = world.heightAt(r.cx, r.cz) + r.h + 4
        labelLayer.add({ name: shortName(name), pos: new THREE.Vector3(r.cx, y, r.cz), landmark: landmarkNames.has(name), onClick: () => select(r, true), ring: r.ring, base: world.heightAt(r.cx, r.cz), h: r.h })
    }
    const citgo = world.landmarks.citgoPos.clone().setY(world.landmarks.citgoPos.y + 14)
    const plaza = world.landmarks.plaza.clone().setY(world.heightAt(world.landmarks.plaza.x, world.landmarks.plaza.z) + 14)
    labelLayer.add({ name: 'Citgo Sign', pos: citgo, landmark: true, onClick: () => goToPlace(PLACES.find(p => p.title === 'Citgo Sign')) })
    labelLayer.add({ name: 'Marsh Plaza', pos: plaza, landmark: true, onClick: () => goToPlace(PLACES.find(p => p.title === 'Marsh Plaza')) })
    labelLayer.measure()
    for (const place of PLACES) {
        if (!place.special || place.special === 'field') continue
        const p = resolvePlace(place)
        if (p) placeNames.push({ name: place.title, x: p.x, z: p.z, r: place.special === 'road' ? 140 : place.special === 'beach' ? 90 : place.special === 'plaza' ? 28 : 40 })
    }
}
const shortName = (n) => n
    .replace('Boston University ', 'BU ')
    .replace('College of Health & Rehabilitation Sciences: Sargent College', 'Sargent College')
    .replace('Dahod Family Alumni Center at the Castle', 'The Castle')
    .replace('Boston University Wheelock College of Education & Human Development', 'Wheelock College')

const lookDir = new THREE.Vector3()
function walkPlaceName() {
    const eye = camera.position
    camera.getWorldDirection(lookDir)
    let best = null
    const hit = world.collision.raycast(eye, lookDir, 90)
    if (hit && Math.abs(hit.face?.normal?.y ?? 0) < 0.6) {
        const p = hit.point.clone().addScaledVector(lookDir, 0.8)
        const r = recordAt(p.x, p.z)
        if (r?.name) best = { name: shortName(r.name), d: hit.distance }
    }
    const here = recordAt(player.pos.x, player.pos.z)
    if (here?.name) return shortName(here.name)
    let near = null
    const gx = Math.floor(eye.x / GRID), gz = Math.floor(eye.z / GRID)
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        for (const r of grid.get((gx + i) + ':' + (gz + j)) || []) {
            if (!r.name || !r.bu) continue
            const dx = Math.max(r.bb.minX - eye.x, 0, eye.x - r.bb.maxX), dz = Math.max(r.bb.minZ - eye.z, 0, eye.z - r.bb.maxZ)
            const d = Math.hypot(dx, dz)
            if (d < 14 && (!near || d < near.d)) near = { name: shortName(r.name), d }
        }
    }
    for (const p of placeNames) {
        const d = Math.hypot(p.x - eye.x, p.z - eye.z)
        if (d < p.r && (!near || d * 0.5 < near.d)) near = { name: p.name, d: d * 0.5 }
    }
    if (best && (!near || best.d < 45 || near.d > 6)) return best.name
    return near ? near.name : (best ? best.name : '')
}

function updateLabels(dt) {
    if (!labelLayer) return
    frameNo++
    const walking = mode === 'walk'
    labelLayer.update(dt, { enabled: labelsOn && !document.body.classList.contains('noui'), frame: frameNo, walking })
    if (walking) labelLayer.setCaption(world.eggs.captionFor(player.pos) || walkPlaceName(), dt)
    else if (labelLayer.cap.shown) labelLayer.clearCaption()
}

// ------------------------------------------------------------------ picking / info card
const raycaster = new THREE.Raycaster()
const pointer = new THREE.Vector2()
let downAt = null
canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY] })
canvas.addEventListener('pointerup', (e) => {
    if (!world || mode === 'walk' || !downAt) return
    if (Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return
    pointer.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1)
    raycaster.setFromCamera(pointer, camera)
    const hit = raycaster.intersectObjects([...world.streamer.pickables], false)[0]
    if (!hit) { deselect(); return }
    // step 0.6 m into the wall along the view ray, then find the OSM footprint there
    const p = hit.point.clone().addScaledVector(raycaster.ray.direction, 0.6)
    const rec = recordAt(p.x, p.z)
    if (rec) select(rec)
    else deselect()
})

function select(rec, fly = false) {
    world.buildings.uniforms.uSelected.value = rec.gid
    const group = world.buildings.records.filter(r => r.gid === rec.gid)
    const h = Math.max(...group.map(r => r.h))
    const floors = Math.max(1, Math.round(h / 3.5))
    showInfo({
        name: rec.name ? shortName(rec.name) : 'Unnamed building',
        bu: rec.bu,
        meta: `${h.toFixed(0)} m · ${(h * 3.281).toFixed(0)} ft · ~${floors} floor${floors > 1 ? 's' : ''}`,
        blurb: BLURBS[rec.name] || BLURBS[shortName(rec.name || '')] || '',
    })
    if (fly) {
        const v = viewFor({ building: rec.name })
        if (v) flyTo(v.pos, v.target)
    }
}
function deselect() {
    world.buildings.uniforms.uSelected.value = -1
    $('#info').hidden = true
}
function showInfo({ name, bu, meta, blurb }) {
    $('#info').hidden = false
    $('#infoName').textContent = name
    $('#infoMeta').textContent = meta
    $('#infoBlurb').textContent = blurb || ''
    const tag = $('#infoTag')
    tag.textContent = bu ? 'Boston University' : 'Boston · Brookline · Cambridge'
    tag.classList.toggle('other', !bu)
}
$('#infoClose').onclick = deselect

// ------------------------------------------------------------------ minimap
const MM = { w: 300, h: 124 }
let mmScale = 1, mmOX = 0, mmOZ = 0
function buildMinimap() {
    const b = world.data.bound
    mmScale = MM.w / (b.xmax - b.xmin)
    MM.h = Math.round((b.zmax - b.zmin) * mmScale)
    mmOX = b.xmin; mmOZ = b.zmin
    const dpr = Math.min(window.devicePixelRatio, 2)
    for (const id of ['#minimap', '#minimapOverlay']) {
        const c = $(id)
        c.width = MM.w * dpr; c.height = MM.h * dpr
        c.style.width = MM.w + 'px'; c.style.height = MM.h + 'px'
        c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    $('.minimap').style.width = MM.w + 'px'
    $('.minimap').style.height = MM.h + 'px'
    const g = $('#minimap').getContext('2d')
    g.fillStyle = '#23262a'; g.fillRect(0, 0, MM.w, MM.h)
    const poly = (flat, fill) => {
        g.beginPath()
        for (let i = 0; i < flat.length; i += 2) {
            const x = (flat[i] - mmOX) * mmScale, y = (flat[i + 1] - mmOZ) * mmScale
            i ? g.lineTo(x, y) : g.moveTo(x, y)
        }
        g.fillStyle = fill; g.fill()
    }
    world.data.green.forEach(p => poly(p.o, '#34452c'))
    world.data.water.forEach(p => poly(p.o, '#2f5d7c'))
    g.strokeStyle = '#4a4d52'; g.lineWidth = 0.8
    for (const r of world.data.roads) {
        if (['footway', 'path', 'steps', 'cycleway', 'service'].includes(r.t)) continue
        g.beginPath()
        for (let i = 0; i < r.p.length; i += 2) {
            const x = (r.p[i] - mmOX) * mmScale, y = (r.p[i + 1] - mmOZ) * mmScale
            i ? g.lineTo(x, y) : g.moveTo(x, y)
        }
        g.stroke()
    }
    world.data.buildings.forEach(b => { if (!b.hidden) poly(b.o, b.bu ? '#d11a1a' : '#6e7075') })

    $('#minimapOverlay').addEventListener('click', (e) => {
        const rect = e.target.getBoundingClientRect()
        const x = (e.clientX - rect.left) / mmScale + mmOX
        const z = (e.clientY - rect.top) / mmScale + mmOZ
        const [cx, cz] = boundary.clamp(x, z)
        if (mode === 'walk') { player.spawn(cx, cz, null, player.yaw); return }
        const off = camera.position.clone().sub(orbit.target)
        flyTo(new THREE.Vector3(cx, 0, cz).add(off), new THREE.Vector3(cx, 0, cz), 1.4)
    })
}
function drawMinimapOverlay() {
    const g = $('#minimapOverlay').getContext('2d')
    g.clearRect(0, 0, MM.w, MM.h)
    const x = (camera.position.x - mmOX) * mmScale, y = (camera.position.z - mmOZ) * mmScale
    const dir = new THREE.Vector3()
    camera.getWorldDirection(dir)
    const a = Math.atan2(dir.z, dir.x)
    g.fillStyle = 'rgba(255,255,255,0.18)'
    g.beginPath(); g.moveTo(x, y); g.arc(x, y, 26, a - 0.45, a + 0.45); g.closePath(); g.fill()
    g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill()
}

// ------------------------------------------------------------------ time of day
function setHour(h) {
    env.setHour(h)
    const s = env.state
    world.buildings.uniforms.uNight.value = s.night
    world.materials.uniforms.uNight.value = s.night
    const wu = world.water.uniforms
    wu.uSunDir.value.copy(s.sunDir)
    wu.uNight.value = s.night
    wu.uHorizon.value.copy(env.horizon)
    wu.uZenith.value.copy(env.zenith)
    wu.uSunColor.value.copy(env.sun.color)
    bloom.enabled = s.night > 0.05
    bloom.strength = 0.35 * s.night
    bloom.threshold = 1.0
    $('#timeSlider').value = h
    const hh = Math.floor(h), mm = Math.floor((h - hh) * 60)
    $('#clock').textContent = `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh >= 12 ? 'PM' : 'AM'}`
}
let hourTween = null
$('#timeSlider').addEventListener('input', (e) => { hourTween?.kill(); setHour(parseFloat(e.target.value)) })
document.querySelectorAll('.presets button').forEach(b => b.addEventListener('click', () => animateHour(parseFloat(b.dataset.h))))
function animateHour(target) {
    hourTween?.kill()
    const o = { h: env.state.hour }
    hourTween = gsap.to(o, { h: target, duration: 2.5, ease: 'power1.inOut', onUpdate: () => setHour(o.h) })
}

// ------------------------------------------------------------------ modes
function setMode(m) {
    if (m === mode && m !== 'tour') return
    touring = false
    tween?.kill()
    document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('active', b.dataset.mode === m))
    document.body.classList.toggle('walking', m === 'walk')
    if (m === 'walk') {
        mode = 'walk'
        orbit.enabled = false
        if (walkStart) { player.spawn(walkStart.x, walkStart.z, null, walkStart.yaw); walkStart = null }
        else if (!player.pos.lengthSq()) player.spawn(SPAWN.pos.x, SPAWN.pos.z, null, 0)
        player.setActive(true)
        camera.near = 0.1; camera.updateProjectionMatrix()
    } else {
        if (mode === 'walk') {
            player.setActive(false)
            orbit.target.copy(player.pos)
            camera.position.copy(player.pos).add(new THREE.Vector3(-120, 140, 160))
            camera.fov = 45
            camera.near = 0.5; camera.updateProjectionMatrix()
        }
        mode = m
        orbit.enabled = true
        if (m === 'tour') runTour()
    }
}
document.querySelectorAll('#modeSeg button').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)))
canvas.addEventListener('wheel', () => { if (mode === 'tour') setMode('orbit') }, { passive: true })
canvas.addEventListener('pointerdown', () => { if (mode === 'tour') setMode('orbit') })

$('#labelsBtn').classList.add('on')
$('#labelsBtn').onclick = () => { labelsOn = !labelsOn; $('#labelsBtn').classList.toggle('on', labelsOn) }
$('#placesBtn').onclick = () => { $('#places').classList.toggle('open'); $('#placesBtn').classList.toggle('on') }
$('#helpBtn').onclick = () => { $('#help').hidden = false }
$('#helpClose').onclick = () => { $('#help').hidden = true }

window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return
    if (mode !== 'walk') {
        if (e.code === 'KeyW') setMode('walk')
        if (e.code === 'KeyO') setMode('orbit')
        if (e.code === 'KeyT') setMode('tour')
    } else if (e.code === 'KeyO') setMode('orbit')
    if (e.code === 'KeyL') $('#labelsBtn').click()
    if (e.code === 'KeyP') $('#placesBtn').click()
    if (e.code === 'KeyH') $('#help').hidden = !$('#help').hidden
    if (e.code === 'KeyN' && world) animateHour(env.state.night > 0.5 ? 13 : 21.5)
})

// ------------------------------------------------------------------ loop
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(window.innerWidth, window.innerHeight)
    composer.setSize(window.innerWidth, window.innerHeight)
})

const FREEZE = new URLSearchParams(location.search).has('freeze')
const streamAhead = new THREE.Vector3()
let shadowFrame = 0, lastSnap = ''
renderer.shadowMap.autoUpdate = false
const SPAWN = { pos: new THREE.Vector3(1.5, 0, 34), look: new THREE.Vector3(1.5, 0, 0) }
const clock = new THREE.Clock()
function tick() {
    const dt = Math.min(clock.getDelta(), 0.1)
    const t = clock.elapsedTime
    if (world) {
        const walking = mode === 'walk'
        if (walking) player.update(dt)
        world.terraces.update(dt)
        const fade = world.streamer.fade
        fade.uFadeOn.value = walking && player.view === 'third' ? 1 : 0
        if (walking) { fade.uFadeA.value.copy(camera.position); fade.uFadeB.value.set(player.pos.x, player.visualY + 1.2, player.pos.z) }
        else orbit.update()
        const focus = walking ? player.pos : orbit.target
        env.followTarget(focus)
        shadowFrame++
        const snapKey = Math.round(focus.x / 8) + ':' + Math.round(focus.z / 8)
        renderer.shadowMap.needsUpdate = snapKey !== lastSnap || shadowFrame % 2 === 0
        lastSnap = snapKey
        if (walking) world.streamer.update(streamAhead.copy(player.pos).addScaledVector(player.vel, 4), camera.position)
        else world.streamer.update(camera.position.y < 150 ? camera.position : focus, camera.position)
        env.sky.position.copy(camera.position)
        world.buildings.uniforms.uTime.value = t
        world.water.uniforms.uTime.value = t
        const simDt = FREEZE ? 0 : dt
        world.trains.update(simDt, env.state.night)
        world.cars.update(simDt, camera.position, env.state.night)
        world.landmarks.update(t, env.state.night, focus)
        world.pedestrians.update(simDt, focus, walking || camera.position.y < 220)
        world.ambience.update(dt, camera.position, env.state.night)
        world.eggs.update(dt, t, walking ? player.pos : camera.position, env.state.night)
        if (!walking) { boundary.pullTarget(orbit.target, camera, dt); world.collision.radius = 420; world.collision.update(camera.position.y < 150 ? camera.position : orbit.target) }
        updateLabels(dt)
        drawMinimapOverlay()
    }
    composer.render()
    requestAnimationFrame(tick)
}

init().catch((err) => {
    console.error(err)
    step(100, 'Something went wrong: ' + err.message)
})
tick()
