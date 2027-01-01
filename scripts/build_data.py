"""
Turns raw OpenStreetMap JSON (raw/osm.json) into a compact, meter-scale scene
description (static/data/campus.json) for the three.js viewer.

Coordinate system (three.js): origin = Marsh Plaza, +x = east, -z = north, y = up.
1 unit = 1 meter. Run:  python3 scripts/build_data.py
"""
import json, math, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'raw', 'osm.json')
OUT = os.path.join(ROOT, 'static', 'data', 'campus.json')

LAT0, LON0 = 42.35055, -71.10655          # Marsh Plaza
M_PER_DEG_LAT = 111_132.92 - 559.82 * math.cos(2 * math.radians(LAT0))
M_PER_DEG_LON = 111_412.84 * math.cos(math.radians(LAT0))

# area we keep at full detail (meters around origin)
BOUND = dict(xmin=-1500, xmax=1550, zmin=-700, zmax=500)


def proj(lat, lon):
    return (round((lon - LON0) * M_PER_DEG_LON, 2), round(-(lat - LAT0) * M_PER_DEG_LAT, 2))


def parse_len(v):
    if v is None:
        return None
    v = v.strip().lower().replace(',', '.')
    m = re.match(r'^([\d.]+)\s*(m|ft|\')?', v)
    if not m:
        return None
    n = float(m.group(1))
    if m.group(2) in ('ft', "'"):
        n *= 0.3048
    return n


# ---------------------------------------------------------------------------
# Hand-tuned data for BU landmarks (heights from public building specs and
# Google Earth reference). Keyed by OSM name.
# ---------------------------------------------------------------------------
OVERRIDES = {
    'Center for Computing & Data Sciences Building': dict(h=93, style='cds', label='Center for Computing & Data Sciences'),
    'Education School Tower': dict(h=81, style='concrete', label='BU Law Tower'),
    'Sumner M. Redstone Building': dict(h=20, style='concrete'),
    'Mugar Memorial Library': dict(h=28, style='concrete'),
    'George Sherman Union': dict(h=18, style='concrete'),
    'Marsh Chapel': dict(h=17, style='gothic', roof='gabled'),
    'College of Arts and Sciences': dict(h=22, style='gothic'),
    'School of Theology': dict(h=20, style='gothic'),
    'Warren Towers': dict(h=16, style='warren'),
    'Shields Tower': dict(h=60, style='warren'),
    'Marshall Tower': dict(h=60, style='warren'),
    'Fairfield Tower': dict(h=60, style='warren'),
    'Boston University Student Village': dict(h=62, style='stuvi', label='StuVi I'),
    'Student Village Phase Two': dict(h=88, style='stuvi', label='StuVi II'),
    'Agganis Arena': dict(h=26, style='arena'),
    'Photonics Center': dict(h=40, style='brick'),
    'Questrom School of Business': dict(h=30, style='brick'),
    'Myles Standish Hall': dict(h=34, style='brick'),
    'Kilachand Hall': dict(h=33, style='brick'),
    'The Towers': dict(h=31, style='brick'),
    'Sleeper Hall': dict(h=38, style='brick'),
    'Rich Hall': dict(h=38, style='brick'),
    'Claflin Hall': dict(h=38, style='brick'),
    'Dahod Family Alumni Center at the Castle': dict(h=14, style='stone', roof='gabled'),
    'Boston University Fitness & Recreation Center': dict(h=20, style='glass', label='FitRec'),
    'Life Science and Engineering Building': dict(h=36, style='brick'),
    'Center for Integrated Life Sciences and Engineering': dict(h=40, style='glass'),
    'Metcalf Science Center': dict(h=20, style='brick'),
    'Tsai Performance Center': dict(h=14, style='gothic'),
    'Morse Auditorium': dict(h=16, style='stone'),
    'College of Fine Arts': dict(h=18, style='stone'),
    'Hotel Commonwealth': dict(h=24, style='brick'),
    'Kenmore Tower': dict(h=37),
    'HoJo Dormitory': dict(h=27, style='brick'),
}

# which named buildings belong to BU (for labels / highlight)
BU_HINTS = ('boston university', 'bu ', 'hall', 'tower', 'questrom', 'mugar', 'marsh', 'sherman',
            'agganis', 'photonics', 'metcalf', 'kilachand', 'myles', 'warren', 'student village',
            'computing', 'college of', 'school of', 'sargent', 'castle', 'tsai', 'morse', 'case ',
            'yawkey', 'redstone', 'life science', 'stone science', 'pierce', 'hojo', 'wheelock',
            'theology', 'booth theatre', 'hillel', 'wiesel', 'fitness', 'track & tennis',
            'catholic center', 'sailing', 'dewolfe', 'fireman', 'physics and biology', 'integrated life')
NOT_BU_PREFIX = re.compile(r'^(W\d|NW\d|WW\d)')


def is_bu(name, x, z):
    if not name:
        return False
    n = name.lower()
    if NOT_BU_PREFIX.match(name) or 'mit ' in n or n.startswith('mit'):
        return False
    if z < -330:  # across the river = Cambridge / MIT
        return False
    return any(h in n for h in BU_HINTS)


# ---------------------------------------------------------------------------
def ring_from_geom(geom):
    return [proj(p['lat'], p['lon']) for p in geom]


def join_rings(segments):
    """Join open way segments (lists of points) into closed rings."""
    segs = [list(s) for s in segments if len(s) >= 2]
    rings = []
    while segs:
        ring = segs.pop(0)
        changed = True
        while ring[0] != ring[-1] and changed:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == ring[-1]:
                    ring += s[1:]
                elif s[-1] == ring[-1]:
                    ring += s[::-1][1:]
                elif s[-1] == ring[0]:
                    ring = s[:-1] + ring
                elif s[0] == ring[0]:
                    ring = s[::-1][:-1] + ring
                else:
                    continue
                segs.pop(i)
                changed = True
                break
        if len(ring) >= 4:
            rings.append(ring)
    return rings


def area(r):
    a = 0
    for i in range(len(r) - 1):
        a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]
    return a / 2


def centroid(r):
    xs = [p[0] for p in r[:-1]] or [p[0] for p in r]
    zs = [p[1] for p in r[:-1]] or [p[1] for p in r]
    return sum(xs) / len(xs), sum(zs) / len(zs)


def pip(pt, ring):
    x, z = pt
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, zi = ring[i]
        xj, zj = ring[j]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi + 1e-12) + xi:
            inside = not inside
        j = i
    return inside


def in_bound(pt, pad=0):
    x, z = pt
    return BOUND['xmin'] - pad <= x <= BOUND['xmax'] + pad and BOUND['zmin'] - pad <= z <= BOUND['zmax'] + pad


def simplify(pts, tol=0.35):
    """Ramer-Douglas-Peucker."""
    if len(pts) < 3:
        return pts

    def d(p, a, b):
        ax, az = a; bx, bz = b; px, pz = p
        dx, dz = bx - ax, bz - az
        L = dx * dx + dz * dz
        if L == 0:
            return math.hypot(px - ax, pz - az)
        t = max(0, min(1, ((px - ax) * dx + (pz - az) * dz) / L))
        return math.hypot(px - ax - t * dx, pz - az - t * dz)

    dmax, idx = 0, 0
    for i in range(1, len(pts) - 1):
        dd = d(pts[i], pts[0], pts[-1])
        if dd > dmax:
            dmax, idx = dd, i
    if dmax > tol:
        return simplify(pts[:idx + 1], tol)[:-1] + simplify(pts[idx:], tol)
    return [pts[0], pts[-1]]


def flat(r):
    return [c for p in r for c in p]


# ---------------------------------------------------------------------------
def building_height(t, name):
    o = OVERRIDES.get(name, {})
    if 'h' in o:
        return o['h']
    h = parse_len(t.get('height'))
    if h:
        return h
    lv = t.get('building:levels')
    try:
        lv = float(lv) if lv else None
    except ValueError:
        lv = None
    rl = 0
    try:
        rl = float(t.get('roof:levels', 0))
    except ValueError:
        pass
    if lv:
        return lv * 3.4 + rl * 2.2 + 1.0
    b = t.get('building') or t.get('building:part') or 'yes'
    return {
        'house': 10, 'detached': 10, 'garage': 4, 'garages': 4, 'shed': 3, 'roof': 5,
        'apartments': 16, 'residential': 14, 'dormitory': 18, 'university': 16, 'school': 12,
        'church': 16, 'commercial': 12, 'retail': 7, 'industrial': 9, 'warehouse': 9,
        'parking': 12, 'hotel': 20, 'office': 18, 'construction': 10, 'service': 5,
    }.get(b, 11)


def building_style(t, name, x, z):
    o = OVERRIDES.get(name, {})
    if 'style' in o:
        return o['style']
    mat = (t.get('building:material') or '').lower()
    if 'glass' in mat:
        return 'glass'
    if 'concrete' in mat:
        return 'concrete'
    if 'stone' in mat or 'sandstone' in mat or 'limestone' in mat:
        return 'stone'
    if 'brick' in mat:
        return 'brick'
    b = t.get('building') or ''
    # Bay State Road / Back Bay rowhouses: brownstone + brick
    if b in ('house', 'residential', 'apartments', 'terrace', 'dormitory', 'university') and -330 < z < 80:
        return 'brick' if (hash(name or str(x)) % 3) else 'brownstone'
    if b in ('commercial', 'retail', 'industrial', 'warehouse', 'parking', 'garage', 'service'):
        return 'commercial'
    return 'brick'


ROAD_W = {
    'motorway': 11, 'trunk': 10, 'primary': 10, 'secondary': 9, 'tertiary': 8,
    'motorway_link': 6, 'trunk_link': 6, 'primary_link': 6, 'secondary_link': 6,
    'residential': 7.5, 'unclassified': 7, 'service': 4.5, 'living_street': 6,
    'pedestrian': 6, 'busway': 7, 'footway': 2.4, 'path': 2.2, 'cycleway': 2.2,
    'steps': 2.4, 'track': 3, 'construction': 6,
}


def main():
    data = json.load(open(SRC))
    els = data['elements']
    buildings, parts, roads, rails, water, green, pitches, trees, parking = [], [], [], [], [], [], [], [], []

    def areas_of(el):
        """Return list of (outer, [holes]) for a way or multipolygon relation."""
        if el['type'] == 'way':
            g = el.get('geometry')
            if not g:
                return []
            r = ring_from_geom(g)
            if r[0] != r[-1]:
                return []
            return [(r, [])]
        outers = join_rings([ring_from_geom(m['geometry']) for m in el.get('members', [])
                             if m.get('role') == 'outer' and m.get('geometry')])
        inners = join_rings([ring_from_geom(m['geometry']) for m in el.get('members', [])
                             if m.get('role') == 'inner' and m.get('geometry')])
        res = []
        for o in outers:
            hs = [i for i in inners if pip(i[0], o)]
            res.append((o, hs))
        return res

    for el in els:
        t = el.get('tags', {})
        if el['type'] == 'node':
            if t.get('natural') == 'tree':
                p = proj(el['lat'], el['lon'])
                if in_bound(p):
                    trees.append(p)
            continue

        if 'building' in t or 'building:part' in t:
            if t.get('building') in ('no', 'roof') and 'building:part' not in t:
                continue
            for outer, holes in areas_of(el):
                c = centroid(outer)
                if not in_bound(c):
                    continue
                name = t.get('name')
                h = building_height(t, name)
                mh = parse_len(t.get('min_height')) or 0
                if not mh and t.get('building:min_level'):
                    try:
                        mh = float(t['building:min_level']) * 3.4
                    except ValueError:
                        pass
                o = OVERRIDES.get(name, {})
                rec = dict(
                    id=el['id'],
                    o=flat(simplify(outer, 0.15)),
                    hl=[flat(simplify(hh, 0.15)) for hh in holes],
                    h=round(h, 1), mh=round(mh, 1),
                    s=building_style(t, name, *c),
                )
                col = t.get('building:colour') or t.get('building:facade:colour')
                if col:
                    rec['c'] = col
                rc = t.get('roof:colour')
                if rc:
                    rec['rc'] = rc
                roof = o.get('roof') or t.get('roof:shape')
                if roof in ('gabled', 'hipped', 'pyramidal', 'dome', 'skillion') and h < 30:
                    rec['rf'] = roof
                if name:
                    rec['n'] = o.get('label', name)
                    if is_bu(name, *c) or name in OVERRIDES:
                        rec['bu'] = 1
                (parts if 'building:part' in t and 'building' not in t else buildings).append(rec)
            continue

        if 'highway' in t and el['type'] == 'way':
            hw = t['highway']
            if hw in ('corridor', 'proposed', 'elevator', 'platform', 'bus_stop') or t.get('tunnel') in ('yes', 'building_passage'):
                continue
            if t.get('indoor') == 'yes' or t.get('level', '0').startswith('-'):
                continue
            pts = ring_from_geom(el['geometry'])
            if not any(in_bound(p, 150) for p in pts):
                continue
            w = ROAD_W.get(hw, 5)
            lanes = t.get('lanes')
            if lanes and hw not in ('footway', 'path', 'cycleway', 'steps'):
                try:
                    w = max(w * 0.6, float(lanes) * 3.4 + 1)
                except ValueError:
                    pass
            r = dict(p=flat(simplify(pts)), t=hw, w=round(w, 1))
            if t.get('bridge') and t['bridge'] != 'no':
                r['b'] = 1
                try:
                    r['l'] = int(t.get('layer', 1))
                except ValueError:
                    r['l'] = 1
            if t.get('area') == 'yes':
                r['a'] = 1
            if t.get('oneway') in ('yes', '1', 'true') or hw in ('motorway', 'motorway_link') or t.get('junction') == 'roundabout':
                r['ow'] = 1
            if t.get('name'):
                r['n'] = t['name']
            roads.append(r)
            continue

        if 'railway' in t and el['type'] == 'way':
            rw = t['railway']
            if rw not in ('light_rail', 'rail', 'tram') or t.get('tunnel'):
                continue
            pts = ring_from_geom(el['geometry'])
            if not any(in_bound(p, 100) for p in pts):
                continue
            r = dict(p=flat(simplify(pts, 0.2)), t=rw, n=t.get('name', ''))
            if t.get('bridge') and t['bridge'] != 'no':
                r['b'] = 1
            rails.append(r)
            continue

        if t.get('natural') == 'water' or t.get('waterway') == 'riverbank':
            for outer, holes in areas_of(el):
                water.append(dict(o=flat(simplify(outer, 0.8)), hl=[flat(simplify(hh, 0.8)) for hh in holes]))
            continue

        if t.get('leisure') in ('park', 'garden') or t.get('landuse') == 'grass':
            for outer, holes in areas_of(el):
                if any(in_bound(p, 200) for p in outer):
                    green.append(dict(o=flat(simplify(outer, 0.5)), hl=[flat(simplify(hh, 0.5)) for hh in holes]))
            continue

        if t.get('leisure') in ('pitch', 'stadium', 'track'):
            for outer, holes in areas_of(el):
                if any(in_bound(p, 200) for p in outer):
                    pitches.append(dict(o=flat(simplify(outer, 0.3)), t=t.get('leisure'), sp=t.get('sport', ''),
                                        sf=t.get('surface', '')))
            continue

        if t.get('amenity') == 'parking' and t.get('parking', 'surface') == 'surface':
            for outer, holes in areas_of(el):
                if any(in_bound(p, 100) for p in outer):
                    parking.append(dict(o=flat(simplify(outer, 0.3))))

    # de-duplicate identical rings (relations sometimes list a way twice)
    seen, uniq = set(), []
    for b in buildings:
        k = (tuple(sorted(zip(b['o'][0::2], b['o'][1::2]))), b['mh'])
        if k in seen:
            continue
        seen.add(k); uniq.append(b)
    buildings = uniq

    # drop building outlines that are fully described by building:parts
    part_cs = [centroid(list(zip(p['o'][0::2], p['o'][1::2]))) for p in parts]
    kept = []
    for b in buildings:
        ring = list(zip(b['o'][0::2], b['o'][1::2]))
        inside = [c for c in part_cs if pip(c, ring)]
        if inside and b.get('n') != 'Warren Towers':
            b['hidden'] = 1  # keep for labels, but not rendered
        elif inside:
            # Warren Towers podium: parts are only the three towers, keep the base
            pass
        kept.append(b)

    out = dict(
        origin=[LAT0, LON0], bound=BOUND,
        buildings=kept + parts, roads=roads, rails=rails, water=water,
        green=green, pitches=pitches, trees=trees, parking=parking,
        attribution='© OpenStreetMap contributors (ODbL)',
    )
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print(f"buildings {len(kept)} parts {len(parts)} roads {len(roads)} rails {len(rails)} water {len(water)} "
          f"green {len(green)} pitches {len(pitches)} trees {len(trees)} parking {len(parking)} "
          f"-> {os.path.getsize(OUT)/1e6:.2f} MB")


if __name__ == '__main__':
    main()
