"""Building-class DSM (max height of lidar class-6 returns per cell) for the roof check.
   python scripts/lidar_dsm.py   ->  raw/dsm_bld.bin (+ .json), metres above Marsh Plaza grade, NaN = no building return"""
import json, os
import numpy as np
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
pts = np.load(os.path.join(ROOT, 'raw/lidar/building_points.npz'))
x, z, y = pts['x'], pts['z'], pts['y']
keep = (x > -1750) & (x < 1250) & (z > -950) & (z < 870)  # district extent (shallow EPT tiles hold points from the whole state)
x, z, y = x[keep], z[keep], y[keep]
res = 0.5
x0, z0 = float(np.floor(x.min())), float(np.floor(z.min()))
nx, nz = int((x.max() - x0) / res) + 1, int((z.max() - z0) / res) + 1
ix = ((x - x0) / res).astype(np.int64); iz = ((z - z0) / res).astype(np.int64)
dsm = np.full(nx * nz, -np.inf, np.float32)
np.maximum.at(dsm, iz * nx + ix, y)
cnt = np.bincount(iz * nx + ix, minlength=nx * nz)
dsm[~np.isfinite(dsm)] = np.nan
dsm.tofile(os.path.join(ROOT, 'raw/dsm_bld.bin'))
json.dump(dict(x0=x0, z0=z0, res=res, nx=nx, nz=nz, points=int(len(x)), cells_with_returns=int((cnt > 0).sum()),
               source='USGS 3DEP MA_CentralEastern_1_2021, class 6 (building)'), open(os.path.join(ROOT, 'raw/dsm_bld.json'), 'w'))
print(f'dsm {nx}x{nz} @ {res} m, {len(x):,} building returns, {(cnt > 0).mean():.0%} of cells have a return')
