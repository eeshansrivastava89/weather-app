// Regenerate locally from the Iowa Environmental Mesonet's online ASOS directory.
// curl -fsS 'https://mesonet.agron.iastate.edu/geojson/network.py?network=AZOS&only_online=1' -o /tmp/iem.json
// node tools/stations.mjs /tmp/iem.json
import { readFileSync, writeFileSync } from 'node:fs'
const sites = []
for (const { id, properties, geometry } of JSON.parse(readFileSync(process.argv[2])).features) {
  const [lon, lat] = geometry.coordinates
  const { elevation, online } = properties
  if (
    online &&
    /^[A-Z0-9]{3,4}$/.test(id) &&
    Number.isFinite(elevation) &&
    elevation > -500 &&
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
  )
    sites.push([id, lat, lon, Math.round(elevation)])
}
if (sites.length < 1000 || new Set(sites.map((row) => row[0])).size !== sites.length)
  throw Error('Invalid airport directory')
writeFileSync(new URL('../worker/stations.json', import.meta.url), JSON.stringify(sites) + '\n')
console.log(sites.length, 'stations')
