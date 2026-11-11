<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createStreakFire, streakIntensity } from '../graphics/streak-fire'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ days: number }>()
const intensity = computed(() => streakIntensity(props.days))
const surface = ref<HTMLElement>()
const canvas = ref<HTMLCanvasElement>()
const supported = ref(true)
let render: ReturnType<typeof createStreakFire>
let motion: MediaQueryList | undefined
let inView = true
let animationFrame: number | undefined
let strength = intensity.value
let time = 4.2
let lastFrame = 0
let dispose = () => {}

function stop() {
  if (animationFrame !== undefined) cancelAnimationFrame(animationFrame)
  animationFrame = undefined
}

function tick(timestamp: number) {
  animationFrame = undefined
  if (timestamp - lastFrame >= 1000 / 30) {
    time += Math.min((timestamp - lastFrame) / 1000, .05)
    strength += (intensity.value - strength) * .14
    lastFrame = timestamp
    render?.draw(strength, time)
  }
  animationFrame = requestAnimationFrame(tick)
}

function syncPlayback() {
  stop()
  if (!render) return
  if (motion?.matches || intensity.value === 0) strength = intensity.value
  render.draw(strength, time)
  if (intensity.value > 0 && !motion?.matches && !document.hidden && inView) {
    lastFrame = performance.now()
    animationFrame = requestAnimationFrame(tick)
  }
}

function resize() {
  if (!surface.value || !render) return
  const bounds = surface.value.getBoundingClientRect()
  render.resize(bounds.width, bounds.height, window.devicePixelRatio || 1)
  syncPlayback()
}

watch(intensity, syncPlayback)
onMounted(() => {
  if (!canvas.value || !surface.value) return
  render = createStreakFire(canvas.value)
  supported.value = Boolean(render)
  if (!render) return
  motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  motion.addEventListener('change', syncPlayback)
  document.addEventListener('visibilitychange', syncPlayback)
  const observer = new IntersectionObserver(entries => {
    inView = entries.some(entry => entry.isIntersecting)
    syncPlayback()
  })
  observer.observe(surface.value)
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(surface.value)
  window.addEventListener('resize', resize)
  strength = intensity.value
  resize()
  dispose = () => {
    observer.disconnect()
    resizeObserver.disconnect()
    window.removeEventListener('resize', resize)
    motion?.removeEventListener('change', syncPlayback)
    document.removeEventListener('visibilitychange', syncPlayback)
  }
})

onBeforeUnmount(() => { stop(); dispose(); render = undefined })
</script>

<template>
  <span ref="surface" class="streak-flame" aria-hidden="true">
    <canvas v-show="supported && intensity > 0" ref="canvas" />
    <AppIcon v-if="!supported || intensity === 0" name="flame" :size="17" />
  </span>
</template>

<style scoped>
.streak-flame { position: relative; display: block; width: 64px; height: 64px; pointer-events: none; }
.streak-flame canvas { display: block; width: 100%; height: 100%; }
.streak-flame :deep(svg) { position: absolute; right: 16px; top: 16px; }
</style>
