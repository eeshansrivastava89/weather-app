"""Compute the clock's wet-day reference from a NOAA PSL NetCDF classic subset.

Download the URL below as a local file, then run python3 tools/rain-reference.py FILE.
The browser only needs the resulting quantiles, not the source grid.
"""
import math
import struct
import sys

URL = ('https://psl.noaa.gov/thredds/ncss/grid/Datasets/cpc_global_precip/precip.2025.nc?'
       'var=precip&north=89&south=-89&east=359&west=0&horizStride=8&'
       'time_start=2025-01-01T00:00:00Z&time_end=2025-12-31T00:00:00Z&timeStride=1&accept=netcdf')


def subset(f):
    """Read only the fixed-size variables in this specific NCSS export."""
    def integer():
        return struct.unpack('>I', f.read(4))[0]

    def array(size=1):
        n = integer() * size
        return f.read((n + 3) // 4 * 4)[:n]

    def listing(kind):
        tag, n = integer(), integer()
        if tag != kind and (tag or n):
            raise ValueError('Unexpected header')
        return range(n)

    def attributes():
        attrs = {}
        for _ in listing(12):
            name, kind = array(), integer()
            attrs[name] = array([0, 1, 1, 2, 4, 4, 8][kind])
        return attrs

    if f.read(8) != b'CDF\x01\0\0\0\0':
        raise ValueError('Expected classic NetCDF without record dimensions')
    dims = [(array(), integer()) for _ in listing(10)]
    attributes()
    data = {}
    for _ in listing(11):
        name = array()
        axes = [dims[integer()] for _ in range(integer())]
        attrs = attributes()
        kind, size, offset = integer(), integer(), integer()
        pos = f.tell()
        if name == b'precip':
            assert [a[0] for a in axes] == [b'time', b'lat', b'lon']
            assert attrs[b'units'].strip() == b'mm'
        f.seek(offset)
        n = math.prod(axis[1] for axis in axes)
        data[name] = struct.unpack('>' + str(n) + {5:'f', 6:'d'}[kind], f.read(size))
        f.seek(pos)
    return data


if __name__ == '__main__':
    with open(sys.argv[1], 'rb') as stream:
        grid = subset(stream)
    times, lat, lon = (grid[k] for k in (b'time', b'lat', b'lon'))
    assert (len(lat), len(lon)) == (45, 91)
    assert len(times) == 365 and times[-1]-times[0] == 364*24
    wet = []
    for i, rain in enumerate(grid[b'precip']):
        # The NCSS export repeats the seam at 360 degrees.
        if i % len(lon) == len(lon)-1 and lon[-1]-lon[0] == 360:
            continue
        if 1 <= rain < 10000:
            latitude = lat[i//len(lon) % len(lat)]
            wet.append((rain, math.cos(math.radians(latitude))))
    print('Wet grid days',len(wet))
    total = sum(w for _, w in wet)
    weight = 0
    target = 5
    for rain, w in sorted(wet):
        weight += w
        if weight >= total * target / 100:
            print(target, round(rain, 3))
            target += 5
