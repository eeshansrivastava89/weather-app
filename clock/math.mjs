export const mean = (values) => values.reduce((sum, x) => sum + x, 0) / values.length
export const clamp = (n) => Math.min(1, Math.max(0, n))
