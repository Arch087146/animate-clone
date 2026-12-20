/** Deterministic hashing + PRNG used by hand-drawn jitter and line boil. */

export function hashString(text: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Smooth periodic value in -1..1 from seed + argument. */
export function waveNoise(seed: string, t: number, frequency = 1): number {
  const rand = mulberry32(hashString(seed))
  const phase = rand() * Math.PI * 2
  const phase2 = rand() * Math.PI * 2
  return Math.sin(t * Math.PI * 2 * frequency + phase) * 0.65 + Math.sin(t * Math.PI * 2 * (frequency + 1.7) + phase2) * 0.35
}
