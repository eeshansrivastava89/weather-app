// Synthetic inputs for offline tests only. The browser never imports this file.
function seasonal(i) {
  return Math.round(100 * (12 + 14 * Math.sin((2 * Math.PI * i) / 365) + 4 * Math.cos(i * 1.7))) / 100
}

export function sampleDays(temperature = seasonal) {
  return Array.from({ length: 735 }, (_, i) => {
    const date = new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10)
    const t = temperature(i)
    return { date, t, low: t - 4, high: t + 5, rain: i % 7, wind: 10 + (i % 4) }
  })
}
