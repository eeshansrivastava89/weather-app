"""Regenerate the static landmark shards offline. See docs/fidelity.md for source and schema."""
import gzip
import json
import sys
from pathlib import Path

import duckdb

SOURCE = '52211cd980c87e42273913627f92d080f54d492f'
# Direct instance-of statements. Avoid broad subclasses such as organizations,
# settlements, transport networks and historical events.
TYPES = {
    'tower': [11303, 11166728, 1440300, 12518, 853854, 1440476, 200334, 274153, 417700, 947103, 748998, 815448, 48356],
    'lighthouse': [39715],
    'worship': [2977, 56242215, 120560, 317557, 32815, 842402, 16970, 108325, 337986, 199451, 44539, 34627, 845945, 44613, 5393308, 180987, 141140, 427287, 2001465, 867143],
    'palace': [16560, 23413, 751876, 57821, 162875, 2087181, 1785071, 57831, 1408475, 89468, 89691, 879050],
    'civic': [705680, 2132405, 1137809, 856584, 28564, 543654, 25550691, 2080521, 2663692, 7138926, 1940809],
    'culture': [153562, 18704634, 24354, 33506, 24699794, 62832],
    'station': [55488],
    'stadium': [483110],
    'monument': [4989906, 143912, 53060, 2319498, 12516],
    'mill': [38720, 185187],
    'gate': [82117, 277760, 1550436],
    'heritage': [35112127, 63099748],
    'memorial': [575759, 1935728],
    'hotel': [27686],
}
ROOT = Path(__file__).resolve().parents[1] / 'seasons'
DATA = ROOT / 'landmark-data'


def records(folder):
    db = duckdb.connect(config={'threads': 4, 'memory_limit': '2GB'})
    for table in ['wikidata', 'links', 'wikidata_locations']:
        db.read_parquet(str(folder / (table + '.parquet'))).create_view(table)
    types = ','.join(f"('Q{qid}','{kind}',{order})"
                     for order, (kind, ids) in enumerate(TYPES.items()) for qid in ids)
    # OpenFreeMap encodes the OSM type in the last decimal digit. A link
    # describing a namesake or subject is never a link to the object itself.
    return db.sql(f"""
        WITH kinds AS (SELECT * FROM (VALUES {types}) t(qid, kind, priority)),
        selected AS (
            SELECT wikidata_id, arg_min(kind,priority) kind, arg_min(qid,(priority, qid)) type_id
            FROM (SELECT wikidata_id, unnest(instance_of) AS qid FROM wikidata)
            JOIN kinds USING(qid) GROUP BY wikidata_id
        ), direct AS (
            SELECT DISTINCT wikidata_id, osm_id * 10 + CASE osm_type
                WHEN 'node' THEN 1 WHEN 'way' THEN 2 WHEN 'relation' THEN 3 END fid
            FROM links
            WHERE ((source='osm_wikidata' AND osm_tag='wikidata')
                OR source IN ('wikidata_p402','wikidata_p10689','wikidata_p11693'))
                AND osm_id > 0
        ), unique_ids AS (
            SELECT fid, min(wikidata_id) wikidata_id FROM direct
            WHERE fid IS NOT NULL GROUP BY fid HAVING count(*)=1
        ), ids AS (
            SELECT wikidata_id, list(fid ORDER BY fid) features, bool_or(fid%10 IN (2,3)) has_outline
            FROM unique_ids GROUP BY wikidata_id
        ), locations AS (
            -- Nearby coordinates can describe the same complex. Use one
            -- real pair, never the latitude and longitude of different rows.
            SELECT wikidata_id, first(latitude ORDER BY precision NULLS LAST, latitude, longitude) lat,
                   first(longitude ORDER BY precision NULLS LAST, latitude, longitude) lon,
                   CASE WHEN count(*)=count(precision) THEN max(precision) END resolution
            FROM wikidata_locations JOIN selected USING(wikidata_id)
            WHERE qualifier_property IS NULL AND latitude BETWEEN -90 AND 90
                AND longitude BETWEEN -180 AND 180 AND (latitude!=0 OR longitude!=0)
                AND (precision IS NULL OR precision <= 0.01)
            GROUP BY wikidata_id HAVING
                sqrt(pow((max(latitude)-min(latitude))*111320,2)+pow(
                      (max(longitude)-min(longitude))*111320*cos(radians(avg(latitude))),2)) <= 60
        )
        SELECT round(lon*100000)::INTEGER x, round(lat*100000)::INTEGER y,
               substr(wikidata_id,2)::INTEGER id, trim(label), kind, coalesce(qrank,0),
               features, coalesce(resolution <= 0.0001, false), substr(type_id,2)::INTEGER
        FROM selected JOIN wikidata USING(wikidata_id) JOIN locations USING(wikidata_id)
        JOIN ids USING(wikidata_id)
        WHERE length(trim(label)) BETWEEN 2 AND 120
            -- Generic hotels must have an actual linked way/relation and
            -- attention in roughly the top decile for hotels in this snapshot.
            AND (kind!='hotel' OR (has_outline AND qrank>=9000))
            AND NOT list_contains(instance_of, 'Q15893266')
            AND NOT regexp_matches(lower(coalesce(description,'')),
                '(^former |demolished|destroyed|unbuilt|defunct|proposed |under construction|no longer exist)')
        ORDER BY id
    """).fetchall()


def generate(rows):
    # Each entry is one 10-degree sector or a finer subdivision in dense areas.
    # Read adjacent shards at a boundary instead of duplicating records.
    DATA.mkdir(exist_ok=True)
    leaves, splits = [], []
    def pack(items, level=0):
        groups = {}
        for row in items:
            x = ((row[0] + 18000000) * (1 << level) // 1000000) % (36 << level)
            y = (row[1] + 9000000) * (1 << level) // 1000000
            groups.setdefault(f'{level}-{x}-{y}', []).append(row)
        for key, group in sorted(groups.items()):
            if len(group) > 2400 and level < 8:
                splits.append(key)
                pack(group, level + 1)
            else:
                leaves.append(key)
                data = json.dumps(group, ensure_ascii=False, separators=(',', ':')).encode()
                (DATA / (key + '.bin')).write_bytes(gzip.compress(data, mtime=0))
    pack(rows)
    (ROOT / 'landmark-index.mjs').write_text(
        '// Generated by tools/prepare-landmarks.py\n'
        f"export const edition = '{SOURCE}-3'\n"
        f"export const splits = new Set('{' '.join(sorted(splits))}'.split(' '))\n"
        f"export const sectors = new Set('{' '.join(sorted(leaves))}'.split(' '))\n")
    print(len(rows), 'items in', len(leaves), 'shards')


if __name__ == '__main__':
    generate(records(Path(sys.argv[1])))
