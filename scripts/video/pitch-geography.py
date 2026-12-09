"""Reduce the local Busan snapshot to public geometry for the animated pitch."""
import gzip
import json
import math
from collections import Counter
from pathlib import Path
from urllib.request import urlretrieve
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
with gzip.open(ROOT / 'server/examples/public-demo/snapshot.json.gz', 'rt', encoding='utf-8') as source:
    snapshot = json.load(source)
districts = json.loads((ROOT / 'data/busan-districts.json').read_text(encoding='utf-8'))
def project(lng, lat):
    return [round((lng - 129.04) * 124, 3), round((35.19 - lat) * 153, 3)]
density = Counter()
for shop in snapshot['stores']:
    if shop['lng'] and shop['lat']:
        x, z = project(shop['lng'], shop['lat'])
        density[round(x / .72), round(z / .72)] += 1
data = {
    'districts': [{'name': f['properties']['name'],
                   'rings': [[project(x, y) for x, y in poly[0]] for poly in f['geometry']['coordinates']]}
                  for f in districts['features']],
    'texture': [[round(x*.72, 2), round(z*.72, 2), n] for (x,z), n in sorted(density.items()) if n >= 2],
    'listings': [project(s['lng'], s['lat']) for s in snapshot['listings'] if s['lat'] and s['lng']],
    'ventures': [project(s['venture']['lng'], s['venture']['lat']) for s in snapshot['ventures']],
    'daeyeon': project(129.08186741099, 35.138453962946)
}
# Mapzen Terrarium RGB tiles in the AWS Open Data elevation archive, zoom 9.
# Only sampled land inside the Busan district polygons is included in the film.
step, west, north, cols, rows = .53, -38, -32, 147, 130
mask = Image.new('1', (cols, rows), 0)
draw = ImageDraw.Draw(mask)
for district in data['districts']:
    for ring in district['rings']:
        draw.polygon([((x-west)/step, (z-north)/step) for x,z in ring], fill=1)
tiles = {}
tile_dir = ROOT / 'data/cache/gachi-pitch-studio/elevation'
tile_dir.mkdir(exist_ok=True, parents=True)
def elevation(x, z):
    lon, lat = 129.04+x/124, 35.19-z/153
    tx = (lon+180)/360*512
    ty = (1-math.asinh(math.tan(math.radians(lat)))/math.pi)*256
    key = (int(tx),int(ty))
    if key not in tiles:
        file = tile_dir / ('%s-%s.png' % key)
        if not file.exists():
            urlretrieve('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/9/%s/%s.png' % key, file)
        tiles[key] = Image.open(file).convert('RGB')
    r,g,b = tiles[key].getpixel((int((tx-key[0])*256),int((ty-key[1])*256)))
    return max(0,round(r*256+g+b/256-32768))
data['terrain'] = dict(west=west,north=north,step=step,cols=cols,rows=rows,
                       h=[elevation(west+i*step,north+j*step) if mask.getpixel((i,j)) else -1
                          for j in range(rows) for i in range(cols)])
(ROOT / 'docs/pitch/assets/twin/geography.js').write_text('window.BUSAN_GEOMETRY='+json.dumps(data,ensure_ascii=False,separators=(',',':'))+';',encoding='utf-8')
