"""Filter the CC BY GeoNames cities15000.zip for skyline search.
Source: https://download.geonames.org/export/dump/cities15000.zip
Alternate centers: https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places_simple.geojson
Usage: python3 tools/city-index.py /path/to/cities15000.zip /path/to/ne_10m_populated_places_simple.geojson
"""
import json
from pathlib import Path
import sys
import math
from zipfile import ZipFile

alternatives = {}
for feature in json.loads(Path(sys.argv[2]).read_text())['features']:
    data = feature['properties']
    lng, lat = feature['geometry']['coordinates']
    alternatives.setdefault((data['iso_a2'],data['nameascii']),[]).append((lat,lng))
centers = []
with ZipFile(sys.argv[1]) as archive:
    for line in archive.open('cities15000.txt'):
        fields = line.decode('utf8').split('\t')
        population = int(fields[14])
        # Drop sections of cities, historical settlements and abandoned places.
        if population < 75000 or fields[7] not in {'PPL', 'PPLA', 'PPLA2', 'PPLA3', 'PPLA4', 'PPLC'}:
            continue
        lat, lng = float(fields[4]), float(fields[5])
        row = [fields[1],lat,lng,population]
        for alt_lat, alt_lng in alternatives.get((fields[8],fields[2]),[]):
            km = 111.195 * math.hypot(alt_lat-lat,(alt_lng-lng)*math.cos(math.radians(lat)))
            if 1.6 < km < 10:
                row.append([alt_lat,alt_lng])
                break
        centers.append(row)
centers.sort(key=lambda row:row[1])
Path('seasons/centers.json').write_text(json.dumps(centers, ensure_ascii=False,separators=(',',':')))
print(len(centers), 'centers')
