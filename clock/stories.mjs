// Symbols name the variable, not the weather on a particular day.
const symbols = {
  ridge: 'M2 19 11 3l5 9 2-3 4 10ZM7 10l3 1 2-2 3 2',
  snow: 'M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M4 10l4-1-1-4M20 14l-4 1 1 4M4 14l4 1-1 4M20 10l-4-1 1-4',
  temperature: 'M9 13V5a3 3 0 0 1 6 0v8a5 5 0 1 1-6 0ZM12 9v10m-1-2h2M18 6h2m-2 4h2',
  green: 'M5 18C-1 5 14 8 20 3c2 10-2 20-13 16M3 22 15 10m-6 6v-4m3 1h4',
  daylight:
    'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
  precip: 'M12 2C10 6 5 11 5 15a7 7 0 0 0 14 0c0-4-5-9-7-13ZM8.5 15a3.5 3.5 0 0 0 3 3.5',
  visibility: 'M2 12Q12-2 22 12 12 26 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
}
export function symbol(kind) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${symbols[kind]}"/></svg>`
}
