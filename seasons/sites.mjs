import { landscapeVersion } from './ground.mjs'

// Name, anchor in decimal degrees and optional sightline height in metres.
// Corcovado includes the hill. Apollo Bunder anchors the paired waterfront.
const sites = [
  ['needle', 'Space Needle', 47.62042, -122.34936, 184],
  ['corcovado', 'Christ the Redeemer on Corcovado', -22.95194, -43.21056, 748],
  ['apollo', 'Gateway of India and Taj Mahal Palace', 18.92198, 72.83465],
  ['rajwada', 'Rajwada Palace', 22.71802, 75.85476],
  ['taj', 'Taj-ul-Masajid', 23.262934, 77.392802],
  ['charbagh', 'Charbagh railway station', 26.830675, 80.925291],
  ['jama', 'Jama Masjid', 28.6507, 77.2334],
  ['county', 'Salt Lake City and County Building', 40.759583, -111.886806],
  ['tocho', 'Tokyo Metropolitan Government Building', 35.68972, 139.69222, 243],
  ['liberty', 'One World Trade Center', 40.71306, -74.01333, 541],
  ['empire', 'Empire State Building', 40.7483, -73.9856, 443],
  ['salesforce', 'Salesforce Tower', 37.78978, -122.39691, 326],
  ['elizabeth', 'Elizabeth Tower', 51.5007, -0.1245, 96],
  ['eiffel', 'Eiffel Tower', 48.858222, 2.2945, 330],
  ['burj', 'Burj Khalifa', 25.197525, 55.274288, 828],
]
const rad = Math.PI / 180

export function nearbySites({ latitude: lat, longitude: lon }) {
  const nearby = []
  for (const [id, name, latitude, longitude, height] of sites) {
    const north = (latitude - lat) * 111195
    if (Math.abs(north) > 18000) continue
    const east = (((longitude - lon + 540) % 360) - 180) * 111195 * Math.cos(((latitude + lat) * rad) / 2)
    const distance = Math.hypot(north, east)
    if (distance <= 18000) nearby.push({ id, name, latitude, longitude, height, north, east, distance })
  }
  return nearby
}

// Only turn toward a distant structure with substantial angular height.
// Leave nearby architecture on the orthographic plane. The fixed districts
// and existing city-to-city skyline bearings keep their original cameras.
export function focusBearing(point) {
  const far = nearbySites(point).filter((s) => s.distance > 3200 && s.height / s.distance >= 0.04)
  const target = far.sort((a, b) => b.height / b.distance - a.height / a.distance)[0]
  if (target) return (Math.atan2(target.east, target.north) / rad + 360) % 360
}

// Version the camera cache independently of the portable scene format.
export const cameraVersion = landscapeVersion + '-districts-poi-infill'
export function mapVersion(point) {
  return focusBearing(point) == null ? cameraVersion : cameraVersion + '-focus'
}
