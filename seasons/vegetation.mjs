import { random, mix, pi } from './studio.mjs'
export function palm(g, x, y, h, tilt, p, seed) {
  const { c, path, line, at } = g
  const rand = random(seed)
  at(x, y, h / 100, () => {
    c.rotate(tilt)
    path('M-4 0Q2 -54 -1 -91L2 -90Q6 -48 3 0Z', p.ink)
    for (let j = 0; j < 18; j++) line(0, -j * 5, 2, -j * 5 - 0.8, p.mid, 0.85)
    for (let k = 0; k < 11; k++) {
      c.save()
      c.translate(0, -89)
      c.rotate(-0.65 + (1.28 * (k % 6)) / 5 + rand() * 0.37)
      c.scale(k < 6 ? 1 : -1, 1)
      const len = 28 + rand() * 28,
        rise = 10 + rand() * 28,
        drop = rand() * 22
      const col = mix(p.ink, p.leaf, rand() * 0.65)
      for (let j = 0; j < 35; j++) {
        const t = j / 35,
          xx = t * len,
          yy = t * t * drop - 4 * t * (1 - t) * rise * 0.6
        const blade = (1 + rand() * 0.45) * (2 + 11 * Math.sin(pi * t))
        line(xx, yy, xx + blade * 0.45, yy + blade, col, 1.3)
        line(xx, yy, xx + blade * 0.75, yy + blade * 0.55, col, 1.1)
      }
      c.restore()
    }
  })
}
export function branches(g, p, s, x, y, scale, flip, seed) {
  const { c, dot, line, at } = g
  const r = random(seed)
  const color = mix(mix(p.leaf, p.stone, s.bloom * 0.38), p.ink, 0.1)
  const flower = mix('#ffb4b6', p.ink, p.dark ? 0.54 : 0.06)
  at(x, y, scale, () => {
    c.scale(flip, 1)
    function twig(x, y, len, dir, depth) {
      const a = x + len * Math.cos(dir),
        b = y + len * Math.sin(dir)
      line(x, y, a, b, p.ink, 0.42 + depth ** 2 * 0.22)
      if (depth > 0) {
        twig(a, b, len * (0.7 + r() * 0.21), dir - 0.22 - r() * 0.45, depth - 1)
        twig(a, b, len * (0.62 + r() * 0.33), dir + 0.18 + r() * 0.58, depth - 1)
        if (depth === 3) twig(a, b, len * 0.77, dir + 0.2, depth - 1)
      } else {
        const foliage = Math.max(s.bud, s.bloom, s.autumn)
        for (let j = 0; j < 16; j++) {
          const dx = r() * 23 - 10,
            dy = r() * 17 - 10
          const base = r() < s.bloom ? flower : color
          const col = mix(base, dy < 0 ? p.stone : p.ink, r() * 0.6)
          const radius = (1 + r() * 4) * foliage
          dot(a + dx * foliage, b + dy * foliage, radius, radius * 0.58, col, dir + dx)
        }
      }
    }
    twig(0, 0, 44, -0.87, 5)
  })
}
