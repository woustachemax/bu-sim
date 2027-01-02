import math, os, sys, json, urllib.request
from PIL import Image
LAT0, LON0 = 42.35055, -71.10655
M_LAT = 111132.92 - 559.82 * math.cos(2 * LAT0 * math.pi / 180)
M_LON = 111412.84 * math.cos(LAT0 * math.pi / 180)
URL = 'https://tiles.arcgis.com/tiles/hGdibHYSPO59RG1h/arcgis/rest/services/Massachusetts_Aerial_Imagery_2025/MapServer/tile/{z}/{y}/{x}'
CACHE = '.work/imagery/tiles'
os.makedirs(CACHE, exist_ok=True)
def geo(x, z): return LAT0 - z / M_LAT, LON0 + x / M_LON
def px(lat, lon, z):
    n = 2 ** z * 256
    return (lon + 180) / 360 * n, (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n
def tile(z, x, y):
    f = f'{CACHE}/{z}_{x}_{y}.jpg'
    if not os.path.exists(f):
        req = urllib.request.Request(URL.format(z=z, x=x, y=y), headers={'User-Agent': 'campus-compare/1.0'})
        open(f, 'wb').write(urllib.request.urlopen(req, timeout=30).read())
    return Image.open(f).convert('RGB')
def mosaic(x0, z0, x1, z1, out, zoom=19, size=1200):
    la0, lo0 = geo(x0, z1); la1, lo1 = geo(x1, z0)
    ax, ay = px(la1, lo0, zoom); bx, by = px(la0, lo1, zoom)
    tx0, ty0, tx1, ty1 = int(ax // 256), int(ay // 256), int(bx // 256), int(by // 256)
    W = (tx1 - tx0 + 1) * 256; H = (ty1 - ty0 + 1) * 256
    img = Image.new('RGB', (W, H))
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            img.paste(tile(zoom, tx, ty), ((tx - tx0) * 256, (ty - ty0) * 256))
    crop = img.crop((int(ax - tx0 * 256), int(ay - ty0 * 256), int(bx - tx0 * 256), int(by - ty0 * 256)))
    w = size; h = int(size * (z1 - z0) / (x1 - x0))
    crop.resize((w, h), Image.LANCZOS).save(out)
if __name__ == '__main__':
    x0, z0, x1, z1 = map(float, sys.argv[1:5])
    mosaic(x0, z0, x1, z1, sys.argv[5])
