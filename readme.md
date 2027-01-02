# BU Simulator

The scene is `bu_district.glb` (from the Blender track), fitted to USGS 3DEP lidar terrain, split into 250 m
meshopt-compressed tiles and streamed by distance in three.js.

```bash
npm install
npm run dev                 # http://localhost:5173  (add ?cam=x,y,z&look=x,y,z&hour=16.5&noui for fixed shots)
```

## Pipeline (rerun after any change to the district, terrain or details)
```bash
python scripts/lidar_fetch.py fetch      # USGS 3DEP 2021 point cloud -> static/data/terrain.* + raw/lidar/*.npz (BOUNDS=xmin,zmin,xmax,zmax)
python scripts/lidar_dsm.py              # building-class lidar DSM -> raw/dsm_bld.* (roof check)
node scripts/register_district.mjs --write   # district -> lidar/OSM horizontal registration -> scripts/district_shift.json
npm run district                         # build tiles, then door check + terrain fixes until clean
npm run check:roofs                      # roof heights vs lidar (--fix-blocks rescales generic blocks, --fix also remaps heroes)
node scripts/shot.mjs <name> "<cam>" "<look>" [hour]   # Playwright screenshot + fps into shots/
```
The Python steps need `laspy[lazrs] numpy scipy pillow`.

| file | what it holds |
|---|---|
| `scripts/district_shift.json` | registration of the district to lidar/OSM (+3.5, +5.5 m) |
| `scripts/terrain_fixes.json` | cuts/fills written by `check_doors.mjs --fix` |
| `scripts/roof_fixes.json` | hero height remaps and block scales written by `check_roofs.mjs` |
| `static/data/terrain4.*` | the graded 4 m terrain that tiles, traffic, lamps and the walk camera all sample |

Map data © OpenStreetMap contributors (ODbL). Terrain: USGS 3DEP (public domain).
An independent fan project, not affiliated with Boston University.

## Credits

- Map data © OpenStreetMap contributors, ODbL.
- Terrain: USGS 3DEP lidar, MA_CentralEastern_1_2021, public domain.
- Sky lighting: "Qwantani Dusk 2 (Pure Sky)" by Poly Haven, CC0 (`static/hdri/qwantani_dusk_2_puresky_2k.hdr`). `evening_road_01_puresky_2k.hdr` is kept for comparison (`?env=evening`, or `?env=sky` for the procedural sky only).
- Ambient occlusion: N8AO by N8python, CC0.

Made with love by [woustachemax](https://github.com/woustachemax).

### Textures (Poly Haven, CC0)
- Asphalt 02 by Rob Tuytel
- Asphalt 04 by Jenelle van Heerden, Sergej Majboroda
- Concrete Pavement by Charlotte Baglioni
- Red Brick Floor by Charlotte Baglioni
- Red Brick by Rob Tuytel
- Large Sandstone Blocks 01 by Rob Tuytel
- Concrete Wall 008 by Dario Barresi, Charlotte Baglioni
- Grey Roof 01 by Rob Tuytel
- Granite Tile 04 by Amal Kumar
- Leafy Grass by Charlotte Baglioni

### Models
- Student character: "Hoodie Teen" (rigged, with walk and run) by Grab3D, CC0 1.0, https://grab3d.com/models/characters/hoodie-teen/. AI-assisted asset (Meshy base mesh, reworked in Blender). Decimated and resized for the web as `static/models/student.glb`. The standing idle is generated at load.
- Cars, district and hero buildings: the Blender track (`~/scratch/bu-models`).
- Free at Last (Sergio Castillo, 1975) and Rhett: modelled in Blender by `scripts/blender/free_at_last.py` and `scripts/blender/rhett.py`.

### Reference photos
- `refs/free_at_last`: City of Boston Archives, CC BY 2.0, via Wikimedia Commons. See `sources.json` in each `refs` folder.

### Libraries
- three-mesh-bvh (MIT), N8AO (CC0).
