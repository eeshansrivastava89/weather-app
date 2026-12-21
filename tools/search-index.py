"""Build the lazy city picker from GeoNames cities15000 and admin1CodesASCII (CC BY 4.0)."""
import gzip
import json
import sys
from pathlib import Path
from zipfile import ZipFile

# Common historical names, short forms and local spellings. GeoNames also
# lists airport codes and translations that can outrank unrelated towns.
aliases = {
    '1277333': ['Bangalore', 'ಬೆಂಗಳೂರು'], '1275339': ['Bombay', 'मुंबई'],
    '1275004': ['Calcutta', 'কলকাতা'], '1264527': ['Madras', 'சென்னை'],
    '1273294': ['दिल्ली'], '1273874': ['Cochin'], '1269743': ['इंदौर'],
    '1264733': ['लखनऊ'], '1275841': ['भोपाल'], '2867714': ['München', 'Muenchen'],
    '5128581': ['New York', 'NYC'], '5391959': ['SF'], '5368361': ['LA'],
    '524901': ['Москва', 'Moskva'], '703448': ['Kiev', 'Київ'],
    '1816670': ['北京', 'Peking'], '1850147': ['東京'], '1819729': ['香港'],
    '360630': ['القاهرة'], '3169070': ['Roma'], '2761369': ['Wien'],
    '3176959': ['Firenze'], '3530597': ['Ciudad de México', 'CDMX'],
    '1566083': ['Saigon'], '1609350': ['กรุงเทพมหานคร'], '292223': ['دبي'],
}
regions = {fields[0]: fields[1] for fields in
           (line.split('\t') for line in Path(sys.argv[2]).read_text(encoding='utf8').splitlines())}
rows = []
with ZipFile(sys.argv[1]) as archive, archive.open('cities15000.txt') as source:
    for line in source:
        f = line.decode().split('\t')
        if f[7] not in ('PPL', 'PPLC', 'PPLA', 'PPLA2', 'PPLA3', 'PPLA4', 'PPLA5'):
            continue
        extra = [f[2]] if f[1] != f[2] else []
        rows.append([f[1], f'{f[8]}.{f[10]}', float(f[4]), float(f[5]), int(f[14]),
                     *extra, *aliases.get(f[0], [])])
rows.sort(key=lambda row: -row[4])
used = {row[1] for row in rows}
data = [{k: v for k, v in sorted(regions.items()) if k in used}, rows]
packed = gzip.compress(json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode(), mtime=0)
Path('clock/places.bin').write_bytes(packed)
print(len(rows), 'cities,', len(packed), 'bytes')
