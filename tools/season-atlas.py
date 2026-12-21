"""Rebuild the Weather Clock's 2025 satellite tiles from NASA GIBS.
Run python3 tools/season-atlas.py DIRECTORY [--download] with Python 3 and libpng.
Inputs stay in DIRECTORY. The runtime needs only the packed monthly tiles.
"""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import ctypes as C
from ctypes.util import find_library
import gzip
import xml.etree.ElementTree as ET
import subprocess
import sys

BASE = 'https://gibs.earthdata.nasa.gov'
LAYERS = {
    'ndvi': ('MODIS_Aqua_L3_NDVI_Monthly', 'MODIS_L3_NDVI'),
    'snow': ('MODIS_Terra_L3_Snow_Cover_Monthly_Average_Pct', 'MODIS_NDSI_Snow_Cover')
}

def sources():
    for key, (name, palette) in LAYERS.items():
        yield key + '.xml', f'{BASE}/colormaps/v1.3/{palette}.xml'
        for month in range(1, 13):
            yield f'{key}-{month:02}.png', (
                f'{BASE}/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS={name}'
                '&STYLES=&FORMAT=image/png&TRANSPARENT=true&SRS=EPSG:4326&BBOX=-180,-90,180,90'
                f'&WIDTH=3600&HEIGHT=1800&TIME=2025-{month:02}-01')

def download(item):
    name, url = item
    out = folder / name
    if out.exists():
        return
    tmp = folder / (name + '.part')
    subprocess.run(['curl', '-fsSL', '--retry', '2', '--max-time', '75', url, '-o', str(tmp)], check=True)
    if name.endswith('.png') and tmp.read_bytes()[:4] != b'\x89PNG':
        raise ValueError(name)
    tmp.replace(out)
    print(name, out.stat().st_size, flush=True)

# Decode via libpng's simplified RGBA interface. Palette entries with an alpha
# mask carry no usable signal (in particular zero snow and no data can coincide).
class Image(C.Structure):
    _fields_ = [('opaque', C.c_void_p), ('version', C.c_uint32),
                ('width', C.c_uint32), ('height', C.c_uint32),
                ('format', C.c_uint32), ('flags', C.c_uint32),
                ('colormap_entries', C.c_uint32), ('status', C.c_uint32),
                ('message', C.c_char * 64)]

def read_layer(kind, month):
    image = Image(version=1)
    lib = C.CDLL(find_library('png'))
    path = folder / f'{kind}-{month:02}.png'
    if not lib.png_image_begin_read_from_file(C.byref(image), bytes(path)):
        raise ValueError(image.message)
    if (image.width, image.height) != (3600, 1800):
        raise ValueError(path)
    image.format = 3  # PNG_FORMAT_RGBA
    data = C.create_string_buffer(3600 * 1800 * 4)
    if not lib.png_image_finish_read(C.byref(image), None, data, 0, None):
        raise ValueError(image.message)
    lib.png_image_free(C.byref(image))
    lookup = {}
    for entry in ET.parse(folder / f'{kind}.xml').iter('ColorMapEntry'):
        if entry.get('transparent') == 'true':
            continue
        rgb = bytes(map(int,entry.get('rgb').split(',')))
        values = list(map(float,entry.get('value')[1:-1].split(',')))
        mean = sum(values)/len(values)
        pct = round(mean * 100 if kind == 'ndvi' else mean)
        lookup[int.from_bytes(rgb + b'\xff',sys.byteorder)] = pct
    layer = bytes(lookup.get(pixel,255) for pixel in memoryview(data).cast('B').cast('I'))
    valid = len(layer) - layer.count(255)
    print(path.name, valid, flush=True)
    if valid < 1000:
        raise ValueError('Empty or unexpected palette')
    return layer

def pack():
    # Store one 30° square per file, 12 months of interleaved vegetation
    # and snow bytes. Values are percentages, 255 means unavailable.
    out = Path('seasons/atlas')
    out.mkdir(exist_ok=True)
    layers = [read_layer(kind, month) for month in range(1,13) for kind in LAYERS]
    for y in range(6):
        for x in range(12):
            # One-cell halo gives identical 3x3 neighborhoods across seams.
            tile = bytearray(302*302*24)
            for i, layer in enumerate(layers):
                rows = []
                for j in range(y*300-1,y*300+301):
                    if not 0 <= j < 1800:
                        rows.append(b'\xff'*302)
                        continue
                    k = j*3600
                    start = x*300
                    rows.append(layer[k+(start-1)%3600:k+(start-1)%3600+1] +
                                layer[k+start:k+start+300] +
                                layer[k+(start+300)%3600:k+(start+300)%3600+1])
                tile[i::24] = b''.join(rows)
            (out / f'{y*12+x}.bin').write_bytes(gzip.compress(tile,compresslevel=6,mtime=0))

if __name__ == '__main__':
    folder = Path(sys.argv[1])
    if '--download' in sys.argv:
        folder.mkdir(parents=True,exist_ok=True)
        with ThreadPoolExecutor(3) as pool:
            list(pool.map(download, sources()))
    pack()
