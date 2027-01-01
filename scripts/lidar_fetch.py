"""
Fetch USGS 3DEP lidar (MA_CentralEastern_1_2021, public Entwine Point Tiles on AWS) for the BU scene.

  python scripts/lidar_fetch.py plan            # print point counts per depth for our area
  python scripts/lidar_fetch.py fetch           # download tiles into raw/lidar/ and build rasters

Outputs (static/data/):
  terrain.bin / terrain.json   bare-earth DTM (Float32, metres above Marsh Plaza grade) for the whole scene
  raw/lidar/hero_points.npz    full-density classified points around each hero (for scripts/fit_heroes.py)
Needs: laspy[lazrs], numpy, scipy (see scripts/requirements-lidar.txt)
"""
import json, math, os, sys, time, urllib.request, concurrent.futures as cf
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/MA_CentralEastern_1_2021/'
UA = 'bu-campus-lidar/0.1'
CACHE = os.path.join(ROOT, 'raw', 'lidar')
OUT = os.path.join(ROOT, 'static', 'data')

LAT0, LON0 = 42.35055, -71.10655
M_LAT = 111132.92 - 559.82 * math.cos(2 * math.radians(LAT0))
M_LON = 111412.84 * math.cos(math.radians(LAT0))
R = 6378137.0


def local_to_ll(x, z):
    return LAT0 - z / M_LAT, LON0 + x / M_LON


def ll_to_local(lat, lon):
    return (lon - LON0) * M_LON, -(lat - LAT0) * M_LAT


def ll_to_3857(lat, lon):
    return R * math.radians(lon), R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def m3857_to_ll(x, y):
    return np.degrees(2 * np.arctan(np.exp(y / R)) - np.pi / 2), np.degrees(x / R)


def get(url, binary=False, tries=5):
    for a in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            return data if binary else json.loads(data)
        except Exception as e:
            if a == tries - 1:
                raise
            time.sleep(2 * (a + 1))


def local_box_to_3857(x0, z0, x1, z1):
    pts = [ll_to_3857(*local_to_ll(x, z)) for x in (x0, x1) for z in (z0, z1)]
    xs, ys = zip(*pts)
    return min(xs), min(ys), max(xs), max(ys)


def node_bounds(ept, key):
    d, x, y, z = map(int, key.split('-'))
    b = ept['bounds']
    size = (b[3] - b[0]) / 2 ** d
    return b[0] + x * size, b[1] + y * size, b[0] + (x + 1) * size, b[1] + (y + 1) * size


def walk(ept, boxes, max_depth):
    """Yield (key, count) of hierarchy nodes intersecting any box (3857 xy) down to each box's depth."""
    os.makedirs(CACHE, exist_ok=True)
    def hier(key):
        p = os.path.join(CACHE, f'h-{key}.json')
        if os.path.exists(p):
            return json.load(open(p))
        h = get(BASE + f'ept-hierarchy/{key}.json')
        json.dump(h, open(p, 'w'))
        return h
    out = {}
    stack = ['0-0-0-0']
    loaded = {}
    loaded.update(hier('0-0-0-0'))
    while stack:
        key = stack.pop()
        cnt = loaded.get(key)
        if cnt is None:
            continue
        if cnt == -1:
            loaded.update(hier(key))
            cnt = loaded[key]
        bx = node_bounds(ept, key)
        d = int(key.split('-')[0])
        hit_depth = -1
        for (b, md) in boxes:
            if bx[0] < b[2] and bx[2] > b[0] and bx[1] < b[3] and bx[3] > b[1]:
                hit_depth = max(hit_depth, md)
        if hit_depth < d:
            continue
        out[key] = cnt
        if d < min(hit_depth, max_depth):
            dd, x, y, z = map(int, key.split('-'))
            for cx in (0, 1):
                for cy in (0, 1):
                    for cz in (0, 1):
                        stack.append(f'{dd + 1}-{2 * x + cx}-{2 * y + cy}-{2 * z + cz}')
    return out


def scene_bounds(data):
    """Terrain extent: the district model's building extent if present (env BOUNDS=xmin,zmin,xmax,zmax), else OSM bound."""
    if os.environ.get('BOUNDS'):
        a = [float(v) for v in os.environ['BOUNDS'].split(',')]
        return dict(xmin=a[0], zmin=a[1], xmax=a[2], zmax=a[3])
    return data['bound']


def hero_boxes(pad=25):
    cfg = json.load(open(os.path.join(ROOT, 'scripts', 'lidar_heroes.json')))
    data = json.load(open(os.path.join(OUT, 'campus.json')))
    boxes = {}
    for h in cfg:
        if h.get('place') == 'foul_lines':
            boxes[h['key']] = (680, 350, 860, 520)  # Fenway Park around home plate
            continue
        recs = select(data, h)
        xs = [x for r in recs for x in r['o'][0::2]]
        zs = [z for r in recs for z in r['o'][1::2]]
        boxes[h['key']] = (min(xs) - pad, min(zs) - pad, max(xs) + pad, max(zs) + pad)
    return boxes


def select(data, h):
    sel = h['osm']
    out = []
    for b in data['buildings']:
        if isinstance(sel, int) and b['id'] == sel:
            out.append(b)
        elif isinstance(sel, str) and b.get('n') == sel:
            out.append(b)
        elif isinstance(sel, list) and (b.get('n') in sel or b['id'] in sel):
            out.append(b)
    return out


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'plan'
    ept = get(BASE + 'ept.json')
    data = json.load(open(os.path.join(OUT, 'campus.json')))
    B = scene_bounds(data)
    scene = local_box_to_3857(B['xmin'] - 100, B['zmin'] - 100, B['xmax'] + 100, B['zmax'] + 100)
    hb = hero_boxes()
    TERRAIN_DEPTH = int(os.environ.get('TERRAIN_DEPTH', 10))
    FULL = 20
    boxes = [(scene, TERRAIN_DEPTH)] + [(local_box_to_3857(*b), FULL) for b in hb.values()]
    nodes = walk(ept, boxes, FULL)
    by_depth = {}
    for k, c in nodes.items():
        d = int(k.split('-')[0])
        by_depth.setdefault(d, [0, 0])
        by_depth[d][0] += 1
        by_depth[d][1] += c
    for d in sorted(by_depth):
        n, c = by_depth[d]
        size = (ept['bounds'][3] - ept['bounds'][0]) / 2 ** d
        print(f'depth {d:2d}  node {size:9.1f} m  tiles {n:5d}  points {c:12,d}')
    print('total points', f'{sum(nodes.values()):,}', 'tiles', len(nodes))
    if cmd == 'plan':
        return
    fetch_and_build(ept, nodes, data, hb)


def fetch_and_build(ept, nodes, data, hb):
    import laspy
    os.makedirs(CACHE, exist_ok=True)
    keys = [k for k, c in nodes.items() if c > 0]

    def dl(k):
        p = os.path.join(CACHE, f'{k}.laz')
        if not os.path.exists(p):
            blob = get(BASE + f'ept-data/{k}.laz', binary=True)
            with open(p + '.part', 'wb') as f:
                f.write(blob)
            os.replace(p + '.part', p)
        return p
    t0 = time.time()
    with cf.ThreadPoolExecutor(8) as ex:
        paths = list(ex.map(dl, keys))
    print(f'downloaded {len(paths)} tiles in {time.time() - t0:.0f}s, '
          f'{sum(os.path.getsize(p) for p in paths) / 1e6:.0f} MB cached in raw/lidar/')

    # decode -> local coordinates
    X, Z, Y, C, RN = [], [], [], [], []
    for p in paths:
        las = laspy.read(p)
        lat, lon = m3857_to_ll(np.asarray(las.x), np.asarray(las.y))
        x, z = ll_to_local(lat, lon)
        X.append(x.astype(np.float32)); Z.append(z.astype(np.float32)); Y.append(np.asarray(las.z, np.float32))
        C.append(np.asarray(las.classification, np.uint8)); RN.append(np.asarray(las.return_number, np.uint8))
    X, Z, Y, C, RN = map(np.concatenate, (X, Z, Y, C, RN))
    print('points', len(X), 'classes', dict(zip(*np.unique(C, return_counts=True))))
    keep = (C != 7) & (C != 18)   # drop noise
    X, Z, Y, C, RN = X[keep], Z[keep], Y[keep], C[keep], RN[keep]

    # datum: Marsh Plaza grade -> y = 0 in the scene
    near = (np.hypot(X - 0, Z - 40) < 15) & (C == 2)
    y0 = float(np.median(Y[near])) if near.any() else float(np.percentile(Y[C == 2], 5))
    print('Marsh Plaza grade (NAVD88 m):', round(y0, 2))

    B = scene_bounds(data)
    build_dtm(X, Z, Y - y0, C, B, res=2.0)
    bld = C == 6
    np.savez_compressed(os.path.join(CACHE, 'building_points.npz'), x=X[bld], z=Z[bld], y=(Y[bld] - y0).astype(np.float32))
    print('building-class points', int(bld.sum()))
    # keep the full-density points around each hero for the roof / footprint fitting
    keep = np.zeros(len(X), bool)
    for (x0, z0, x1, z1) in hb.values():
        keep |= (X >= x0) & (X < x1) & (Z >= z0) & (Z < z1)
    np.savez_compressed(os.path.join(CACHE, 'hero_points.npz'), x=X[keep], z=Z[keep], y=(Y[keep] - y0).astype(np.float32),
                        c=C[keep], r=RN[keep], y0=y0)
    json.dump(dict(y0_navd88=y0, boxes=hb), open(os.path.join(OUT, 'lidar.json'), 'w'), indent=1)
    print('hero points', int(keep.sum()))


def build_dtm(X, Z, Y, C, B, res):
    from scipy.interpolate import griddata
    from scipy.ndimage import median_filter
    g = (C == 2) | (C == 9)  # ground + water
    x0, z0, x1, z1 = B['xmin'] - 100, B['zmin'] - 100, B['xmax'] + 100, B['zmax'] + 100
    nx, nz = int((x1 - x0) / res) + 1, int((z1 - z0) / res) + 1
    # cell minima of ground points, then fill holes (under buildings) by linear interpolation
    ix = ((X[g] - x0) / res).astype(int); iz = ((Z[g] - z0) / res).astype(int)
    ok = (ix >= 0) & (ix < nx) & (iz >= 0) & (iz < nz)
    grid = np.full(nz * nx, np.inf, np.float32)
    np.minimum.at(grid, iz[ok] * nx + ix[ok], Y[g][ok])
    grid = grid.reshape(nz, nx)
    have = np.isfinite(grid)
    yy, xx = np.nonzero(have)
    qy, qx = np.nonzero(~have)
    filled = grid.copy()
    if len(qy):
        filled[qy, qx] = griddata((yy, xx), grid[have], (qy, qx), method='linear')
        still = ~np.isfinite(filled)
        if still.any():
            filled[still] = griddata((yy, xx), grid[have], np.nonzero(still), method='nearest')
    filled = median_filter(filled, size=3).astype(np.float32)
    filled.tofile(os.path.join(OUT, 'terrain.bin'))
    meta = dict(x0=x0, z0=z0, res=res, nx=nx, nz=nz, min=float(filled.min()), max=float(filled.max()),
                coverage=float(have.mean()), source='USGS 3DEP MA_CentralEastern_1_2021 (public domain)')
    json.dump(meta, open(os.path.join(OUT, 'terrain.json'), 'w'))
    print('terrain', nx, 'x', nz, f'@{res} m, ground coverage {have.mean():.0%}, range {filled.min():.1f}..{filled.max():.1f} m')


if __name__ == '__main__':
    main()
