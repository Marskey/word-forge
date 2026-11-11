// Procedural horizontal fire. The component owns playback and resize observation.
export function streakIntensity(days: number): number {
  const safeDays = Number.isFinite(days) ? Math.max(0, Math.min(100, days)) : 0
  return Math.log1p(safeDays) / Math.log(101)
}

const warmPalette: [number, number, number][] = [[237, 75, 27], [255, 145, 35], [255, 211, 76], [255, 247, 183]]
const spectrum: [number, number, number][] = [
  [255, 127, 39], [255, 213, 74], [60, 215, 103], [32, 210, 171],
  [47, 176, 243], [113, 103, 244], [214, 100, 211], [255, 120, 102],
]
// A cyclic palette lets adjacent tongues carry different colors without seams.
const colorLookup = Array.from({ length: 256 }, (_, index) => {
  const position = index / 256 * spectrum.length
  const start = Math.floor(position)
  const blend = position - start
  const color = spectrum[start]!.map((channel, i) => channel + (spectrum[(start + 1) % spectrum.length]![i]! - channel) * blend)
  return [0, .12, .4, .87].map(white => color.map(channel => Math.round(channel + (255 - channel) * white)))
})

function colorRichness(value: number) {
  const amount = Math.max(0, Math.min(1, (value - .45) / .55))
  return amount * amount * (3 - 2 * amount)
}
function fadeOut(start: number, end: number, position: number) {
  const t = Math.max(0, Math.min(1, (position - start) / (end - start)))
  return 1 - t * t * (3 - 2 * t)
}

const lattice = new Float32Array(256 * 256)
let seed = 971
for (let i = 0; i < lattice.length; i++) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  lattice[i] = seed / 4294967296
}

function noise(x: number, y: number) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const a = lattice[((iy & 255) << 8) | (ix & 255)]!
  const b = lattice[((iy & 255) << 8) | ((ix + 1) & 255)]!
  const c = lattice[(((iy + 1) & 255) << 8) | (ix & 255)]!
  const d = lattice[(((iy + 1) & 255) << 8) | ((ix + 1) & 255)]!
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy
}

function turbulence(x: number, y: number) {
  return noise(x, y) * .57 + noise(x * 2.1 + 17, y * 2.1) * .29 + noise(x * 4.3, y * 4.3 + 31) * .14
}

export function createStreakFire(canvas: HTMLCanvasElement) {
  const targetContext = canvas.getContext('2d')
  const buffer = document.createElement('canvas')
  const sourceContext = buffer.getContext('2d')
  if (!targetContext || !sourceContext) return undefined
  const context = targetContext
  const bufferContext = sourceContext
  let width = 1
  let height = 1
  let pixelRatio = 1
  let frame = bufferContext.createImageData(width, height)

  function resize(cssWidth: number, cssHeight: number, dpr: number) {
    pixelRatio = dpr || 1
    const nextWidth = Math.max(1, Math.ceil(cssWidth / 2))
    const nextHeight = Math.max(1, Math.ceil(cssHeight / 2))
    const backingWidth = Math.max(1, Math.round(cssWidth * pixelRatio))
    const backingHeight = Math.max(1, Math.round(cssHeight * pixelRatio))
    if (canvas.width !== backingWidth) canvas.width = backingWidth
    if (canvas.height !== backingHeight) canvas.height = backingHeight
    if (width !== nextWidth || height !== nextHeight) {
      width = buffer.width = nextWidth
      height = buffer.height = nextHeight
      frame = bufferContext.createImageData(width, height)
    }
  }

  function draw(strength: number, time: number) {
    frame.data.fill(0)
    const length = width * (.14 + strength * .86)
    const fadeStart = Math.min(length * .95, width * .75)
    const fadeEnd = Math.min(length * 1.75, width - Math.max(8, width * .04))
    const speed = 1.1 + strength * .7
    const richness = colorRichness(strength)
    if (strength > .001) {
      for (let y = 0; y < height; y++) {
        // Noise is measured in CSS pixels: a larger card gains more tongues,
        // rather than stretching a small flame and its existing color patches.
        const across = y * 2 / 27
        for (let x = 0; x < width; x++) {
          // Calculate beyond the old length cutoff; extinguish the tail before the canvas edge.
          const fade = fadeOut(fadeStart, fadeEnd, x)
          if (fade <= 0) continue
          const progress = x / length
          const along = x * 2 / 56
          const bend = Math.sin(along * .7 - time) * .45
          const flow = turbulence(along - time * speed, across + bend)
          const curl = turbulence(along * 2.2 - time * speed * 1.4 + 52, across * 1.8 + 31)
          const envelope = 1 - Math.pow(progress, 1.25)
          const heat = Math.max(progress < .025 ? .8 : 0, envelope + (flow - .5) * (.6 + progress * 2) + (curl - .5) * .3 - (1 - fade) * .5)
          if (heat <= .02) continue
          const hot = Math.min(1, heat + Math.sin(progress * 16 - time * 2.1) * .045)
          const band = hot > .76 ? 3 : hot > .51 ? 2 : hot > .27 ? 1 : 0
          const warm = warmPalette[band]!
          const colorFlow = across * .13 + progress * .6 + flow * 1.2 + curl * .4 - time * .1
          const color = colorLookup[Math.floor(((colorFlow % 1 + 1) % 1) * 256)]![band]!
          const mix = richness * (band === 3 ? .7 : 1)
          const i = (y * width + x) * 4
          frame.data[i] = warm[0] + (color[0]! - warm[0]) * mix
          frame.data[i + 1] = warm[1] + (color[1]! - warm[1]) * mix
          frame.data[i + 2] = warm[2] + (color[2]! - warm[2]) * mix
          frame.data[i + 3] = Math.round(Math.min(1, heat * 13) * fade * fade * 255)
        }
      }
    }
    bufferContext.putImageData(frame, 0, 0)
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.imageSmoothingEnabled = false
    if (strength > .001) {
      context.save()
      context.globalAlpha = .1
      context.filter = `blur(${3 * pixelRatio}px)`
      context.drawImage(buffer, 0, 0, canvas.width, canvas.height)
      context.restore()
      context.drawImage(buffer, 0, 0, canvas.width, canvas.height)
      for (let i = 0; i < 9; i++) {
        const phase = (time * (.25 + i * .013) + i * .139) % 1
        const x = phase * fadeEnd / width * canvas.width
        const y = ((i * .137 + Math.sin(phase * 5 + i) * .025) % 1) * canvas.height
        context.globalAlpha = Math.sin(phase * Math.PI) * strength * .6 * fadeOut(.72, 1, phase)
        const spark = colorLookup[Math.floor(((i / 9 + time * .08) % 1) * 256)]![1]!
        context.fillStyle = `rgb(${warmPalette[1]!.map((channel, index) => Math.round(channel + (spark[index]! - channel) * richness)).join(',')})`
        context.fillRect(Math.round(x), Math.round(y), 2 * pixelRatio, pixelRatio)
      }
      context.globalAlpha = 1
    } else {
      context.fillStyle = '#d4c3aa'
      context.fillRect(0, canvas.height / 2 - 6 * pixelRatio, 2 * pixelRatio, 12 * pixelRatio)
    }
  }

  return { draw, resize }
}
