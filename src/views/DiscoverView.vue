<script setup lang="ts">
import AppIcon from '../components/AppIcon.vue'
import { t } from '../i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { shuffleOxford, type OxfordDataset, type OxfordWord } from '../domain/oxford'
import { bundledSentence, type OxfordExample } from '../domain/oxford-examples'
import { normalizeLemma } from '../domain/learning'
import { discoverySentence } from '../domain/discovery-sentence'
import { audio } from '../adapters/audio'
import { ignoreOxfordWord, oxfordIgnoredKey, readIgnoredOxford } from '../adapters/oxford-ignored'
import { loadOxfordDiscovery } from '../adapters/oxford-discovery'
import { lookupLocalDictionary } from '../adapters/local-dictionary'
import { useLibrary } from '../stores/library'
import { useAccount } from '../stores/account'
import { useDiscoveryPreferences } from '../stores/discovery-preferences'
import type { LookupSnapshot } from '../domain/content'
import WordLookupDialog from '../components/WordLookupDialog.vue'
import WordEditor from '../components/WordEditor.vue'

const store = useLibrary()
const account = useAccount()
const dataset = shallowRef<OxfordDataset>()
const deck = shallowRef<OxfordWord[]>([])
const index = ref(0)
const { level, onlyNew } = storeToRefs(useDiscoveryPreferences())
const loading = ref(true)
const error = ref('')
const examples = shallowRef(new Map<string, OxfordExample[]>())
const lookupLemma = ref('')
const collectionLookup = ref<LookupSnapshot>()
const editingLemma = ref('')
const ignored = ref(new Set<string>())
const ignoreError = ref('')
const flipAngle = ref(0)
const slideDirection = ref(1)
const deckElement = ref<HTMLElement>()
const flipped = computed(() => Math.abs(flipAngle.value % 360) === 180)
const translation = ref('')
const translating = ref(false)
const translationError = ref('')
let translationController: AbortController | undefined
const current = computed(() => deck.value[index.value])
const saved = computed(() => store.data.words.find(word => word.lemma === current.value?.lemma))
const savedExamples = computed(() => new Map(store.data.words.flatMap(word => {
  const sentence = discoverySentence(word)
  return sentence ? [[word.lemma, sentence] as const] : []
})))
const example = computed(() => {
  const lemma = current.value?.lemma
  if (!lemma) return
  const savedExample = savedExamples.value.get(lemma)
  if (savedExample) return savedExample
  const bundled = examples.value.get(lemma)?.[0]
  return bundled && bundledSentence(lemma, bundled)
})
let alive = true
const poolController = new AbortController()
interface CardGesture {
  id: number
  x: number
  y: number
  axis: 'horizontal' | 'vertical' | null
  card: HTMLElement
}
let gesture: CardGesture | null = null
let returning: { card: HTMLElement; animation: Animation } | null = null
let wheelUntil = 0
let suppressWordClickUntil = 0

function resetTranslation() {
  translationController?.abort()
  translationController = undefined
  flipAngle.value = 0
  translation.value = ''
  translating.value = false
  translationError.value = ''
}

async function loadBack() {
  const word = current.value
  if (!word || translating.value || translation.value) return
  if (example.value?.translation) {
    translation.value = example.value.translation
    return
  }
  const controller = new AbortController()
  translationController = controller
  translating.value = true
  translationError.value = ''
  try {
    const entries = await lookupLocalDictionary(word.lemma, controller.signal)
    if (!alive || translationController !== controller) return
    const definitions = entries.flatMap(entry => entry.collegiate.filter(([kind]) => kind === 'dt'))
    const first = definitions.find(part => part[2]) ?? definitions[0]
    translation.value = first?.[2] || first?.[1] || saved.value?.meaningZh || ''
    if (!translation.value) translationError.value = '本地词典未收录这个词。'
  } catch {
    if (alive && translationController === controller) translationError.value = '本地词典暂不可用，请重试。'
  } finally {
    if (translationController === controller) translating.value = false
  }
}

function flip(direction = -1) {
  if (!current.value || !example.value || editingLemma.value || lookupLemma.value) return
  resetGesture()
  const restoreFocus = deckElement.value?.contains(document.activeElement)
  flipAngle.value += direction * 180
  if (flipped.value) void loadBack()
  // The active face becomes inert; keep keyboard navigation on the card.
  if (restoreFocus) void nextTick(() => deckElement.value?.focus({ preventScroll: true }))
}

function resetDeck() {
  const previous = current.value?.lemma
  const excluded = new Set(ignored.value)
  if (onlyNew.value) for (const word of store.data.words) excluded.add(word.lemma)
  const available = (dataset.value?.words ?? []).filter(word => examples.value.has(word.lemma) || savedExamples.value.has(word.lemma))
  const next = shuffleOxford(available, level.value, excluded)
  // A new cycle should not immediately repeat the last card of the old one.
  if (next.length > 1 && next[0]?.lemma === previous) [next[0], next[1]] = [next[1]!, next[0]!]
  deck.value = next
  index.value = 0
}

async function load(force = false) {
  loading.value = true
  error.value = ''
  try {
    const snapshot = await loadOxfordDiscovery(poolController.signal, force)
    if (!alive) return
    dataset.value = snapshot.dataset
    examples.value = snapshot.examples
    resetDeck()
  } catch (e) { if (alive) error.value = e instanceof Error ? e.message : '词表加载失败，请重试。' }
  finally { if (alive) loading.value = false }
}

function move(direction: number) {
  if (!current.value || editingLemma.value || lookupLemma.value) return
  resetGesture()
  slideDirection.value = direction
  if (direction > 0 && index.value === deck.value.length - 1) resetDeck()
  else index.value = Math.max(0, index.value + direction)
}

function freezeCard(element: HTMLElement) {
  if (!deckElement.value || element.style.position === 'fixed') return
  const deckBounds = deckElement.value.getBoundingClientRect()
  const left = deckBounds.left + element.offsetLeft
  const top = deckBounds.top + element.offsetTop
  const width = element.offsetWidth, height = element.offsetHeight
  Object.assign(element.style, { position: 'fixed', left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
}

function leaveCard(element: Element) {
  // Keep the departing card visible, but remove its controls from interaction.
  if (element.contains(document.activeElement)) deckElement.value?.focus({ preventScroll: true })
  element.setAttribute('inert', '')
  element.setAttribute('aria-hidden', 'true')
  if (!(element instanceof HTMLElement) || !deckElement.value) return
  // A dragged card is already fixed; preserve its position for a seamless release.
  freezeCard(element)
  const top = Number.parseFloat(element.style.top)
  const width = element.offsetWidth, height = element.offsetHeight
  const mainBottom = element.closest('.main-content')?.getBoundingClientRect().bottom ?? 0
  const margin = width * .11 + 32 // Room for the tilted corners and shadow.
  const distance = slideDirection.value > 0 ? -(top + height + margin) : Math.max(window.innerHeight, mainBottom) - top + margin
  element.style.setProperty('--oxford-flight-y', `${distance}px`)
}

function restoreCard(element: HTMLElement) {
  element.classList.remove('oxford-dragging')
  for (const property of ['position', 'left', 'top', 'width', 'height', '--oxford-drag-transform']) element.style.removeProperty(property)
  deckElement.value?.style.removeProperty('min-height')
}

function releasePointer(id: number) {
  if (deckElement.value?.hasPointerCapture(id)) deckElement.value.releasePointerCapture(id)
}

function resetGesture() {
  const active = gesture
  gesture = null
  if (active) {
    if (active.axis) suppressWordClickUntil = performance.now() + 400
    releasePointer(active.id)
    if (active.axis === 'vertical') restoreCard(active.card)
  }
  if (returning) {
    returning.animation.cancel()
    restoreCard(returning.card)
    returning = null
  }
}

function returnCard(card: HTMLElement) {
  const from = getComputedStyle(card).transform
  card.classList.remove('oxford-dragging')
  card.style.removeProperty('--oxford-drag-transform')
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { restoreCard(card); return }
  const animation = card.animate([{ transform: from }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2, .8, .2, 1)' })
  returning = { card, animation }
  void animation.finished.then(() => {
    if (returning?.animation !== animation) return
    restoreCard(card)
    returning = null
  }, () => undefined)
}

function pruneIgnored() {
  const lemma = current.value?.lemma
  const previousIndex = index.value
  const collected = onlyNew.value ? new Set(store.data.words.map(word => word.lemma)) : new Set<string>()
  const remaining = deck.value.filter(word => !ignored.value.has(word.lemma) && !collected.has(word.lemma))
  const position = remaining.findIndex(word => word.lemma === lemma)
  deck.value = remaining
  index.value = position >= 0 ? position : Math.min(previousIndex, Math.max(0, remaining.length - 1))
}

function readIgnored() {
  try {
    ignored.value = readIgnoredOxford(account.scope)
    ignoreError.value = ''
    return true
  } catch (e) { ignoreError.value = e instanceof Error ? e.message : '无法读取忽略记录。'; return false }
}

function ignoreCurrent() {
  const word = current.value
  if (!word || !account.user || editingLemma.value || lookupLemma.value) return
  try {
    // Only remove the card after the durable write succeeds.
    ignored.value = ignoreOxfordWord(account.scope, word.lemma)
    ignoreError.value = ''
    slideDirection.value = 1
    pruneIgnored()
  } catch (e) { ignoreError.value = e instanceof Error ? e.message : '未能保存忽略记录，请重试。' }
}

function ignoredChanged(event: StorageEvent) {
  if (event.key !== null && event.key !== oxfordIgnoredKey(account.scope)) return
  if (readIgnored()) pruneIgnored()
}

function interactive(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest('button,a,input,select,dialog'))
}
function sentenceWord(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest('.sentence-word'))
}
function wheel(event: WheelEvent) {
  if (event.ctrlKey || (interactive(event.target) && !sentenceWord(event.target))) return
  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY) * 1.3
  const vertical = Math.abs(event.deltaY) > Math.abs(event.deltaX) * 1.3
  if (!horizontal && !vertical) return
  event.preventDefault()
  if (Math.abs(horizontal ? event.deltaX : event.deltaY) < 10 || performance.now() < wheelUntil) return
  wheelUntil = performance.now() + 500
  if (horizontal) flip(event.deltaX > 0 ? -1 : 1)
  else move(event.deltaY > 0 ? 1 : -1)
}
function pointerStart(event: PointerEvent) {
  if (!event.isPrimary) { resetGesture(); return }
  if (event.button !== 0 || editingLemma.value || lookupLemma.value || (interactive(event.target) && !sentenceWord(event.target))) return
  resetGesture()
  const card = deckElement.value?.querySelector<HTMLElement>('.oxford-flip:not([inert])')
  if (!card) return
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, axis: null, card }
}

function pointerMove(event: PointerEvent) {
  const active = gesture
  if (!active || active.id !== event.pointerId) return
  const dy = event.clientY - active.y, dx = event.clientX - active.x
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 8 && !active.axis) return
  suppressWordClickUntil = performance.now() + 400
  if (!active.axis) {
    if (Math.abs(dy) > Math.abs(dx) * 1.3) active.axis = 'vertical'
    else if (Math.abs(dx) > Math.abs(dy) * 1.3) active.axis = 'horizontal'
    else return
    deckElement.value?.setPointerCapture(active.id)
    if (active.axis === 'vertical' && deckElement.value) {
      for (const animation of active.card.getAnimations()) animation.finish()
      deckElement.value.style.minHeight = `${deckElement.value.getBoundingClientRect().height}px`
      freezeCard(active.card)
      active.card.classList.add('oxford-dragging')
    }
  }
  event.preventDefault()
  if (active.axis === 'vertical') {
    const atEdge = deck.value.length < 2 || (dy > 0 && index.value === 0)
    const offset = atEdge ? dy * .25 : dy
    const tilt = Math.max(-6, Math.min(6, offset / 25))
    active.card.style.setProperty('--oxford-drag-transform', `translateY(${offset}px) rotate(${tilt}deg)`)
  }
}

function pointerEnd(event: PointerEvent) {
  if (!gesture || gesture.id !== event.pointerId) return
  pointerMove(event)
  const active = gesture
  gesture = null
  releasePointer(active.id)
  const dy = event.clientY - active.y, dx = event.clientX - active.x
  if (active.axis) suppressWordClickUntil = performance.now() + 400
  if (active.axis === 'vertical') {
    active.card.classList.remove('oxford-dragging')
    const previous = current.value?.lemma
    if (Math.abs(dy) >= 60) move(dy < 0 ? 1 : -1)
    if (current.value?.lemma === previous) returnCard(active.card)
    // The old DOM keeps its drag transform until Vue starts the leave transition.
    else void nextTick(() => { if (!gesture) deckElement.value?.style.removeProperty('min-height') })
  } else if (active.axis === 'horizontal' && Math.abs(dx) >= 60) flip(dx < 0 ? -1 : 1)
}

function pointerCancel(event: PointerEvent) {
  // Touch capture transfers from the word button to the deck once dragging starts.
  if (event.type === 'lostpointercapture' && event.target !== deckElement.value) return
  if (!gesture || gesture.id !== event.pointerId) return
  const active = gesture
  gesture = null
  releasePointer(active.id)
  if (active.axis) suppressWordClickUntil = performance.now() + 400
  if (active.axis === 'vertical') returnCard(active.card)
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.repeat || (interactive(event.target) && !sentenceWord(event.target)) || document.querySelector('dialog[open]')) return
  if (['ArrowDown', 'PageDown', 'ArrowUp', 'PageUp'].includes(event.key)) {
    event.preventDefault()
    move(['ArrowDown', 'PageDown'].includes(event.key) ? 1 : -1)
  } else if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault()
    flip(event.key === 'ArrowLeft' ? -1 : 1)
  }
}

function openLookup(lemma: string) {
  if (performance.now() < suppressWordClickUntil || editingLemma.value) return
  lookupLemma.value = normalizeLemma(lemma)
}

function collectFromLookup(lemma: string, snapshot?: LookupSnapshot) {
  collectionLookup.value = snapshot
  lookupLemma.value = ''
  editingLemma.value = lemma
}

function closeEditor() { editingLemma.value = ''; collectionLookup.value = undefined }

watch([level, onlyNew], resetDeck)
watch(() => account.scope, () => { ignored.value = new Set(); readIgnored(); resetDeck() }, { immediate: true, flush: 'sync' })
watch(() => store.data.words.map(word => word.lemma).sort().join('\n'), () => { if (onlyNew.value) pruneIgnored() })
watch(current, () => { audio.stop(); resetGesture() })
watch([() => current.value?.lemma, () => example.value?.text, () => account.scope], resetTranslation, { flush: 'sync' })
onMounted(() => { window.addEventListener('storage', ignoredChanged); window.addEventListener('blur', resetGesture); window.addEventListener('resize', resetGesture); void load() })
onBeforeUnmount(() => { alive = false; resetGesture(); resetTranslation(); window.removeEventListener('storage', ignoredChanged); window.removeEventListener('blur', resetGesture); window.removeEventListener('resize', resetGesture); poolController.abort(); audio.stop() })
</script>

<template>
  <h1 class="sr-only">{{ t('发现单词') }}</h1>
  <p v-if="ignoreError" class="alert alert-error" role="alert">{{ t(ignoreError) }}</p>
  <p v-if="loading" class="panel loading-state" role="status">{{ t('正在读取本地词表与例句…') }}</p>
  <div v-else-if="error" class="alert alert-error" role="alert">{{ t(error) }}<button class="btn btn-soft" @click="load(true)">{{ t('重新读取') }}</button></div>
  <section v-else-if="!current" class="panel oxford-empty"><h2>{{ t('当前范围没有可抽取的单词') }}</h2><RouterLink v-if="level !== 'all' || onlyNew" to="/settings#discover-settings" class="btn btn-outline">{{ t('调整选词设置') }}</RouterLink></section>
  <section v-else ref="deckElement" class="oxford-deck" :data-lemma="current.lemma" :data-side="flipped ? 'translation' : 'english'" tabindex="0" :aria-label="t('Oxford 单词卡')" @wheel="wheel" @pointerdown="pointerStart" @pointermove="pointerMove" @pointerup="pointerEnd" @pointercancel="pointerCancel" @lostpointercapture="pointerCancel" @keydown="keydown">
    <div v-if="deck.length > 2" class="panel oxford-stack-layer oxford-stack-far" aria-hidden="true"></div>
    <div v-if="deck.length > 1" class="panel oxford-stack-layer oxford-stack-near" aria-hidden="true"></div>
    <Transition :name="slideDirection > 0 ? 'oxford-next' : 'oxford-previous'" enter-active-class="oxford-slide-active" leave-active-class="oxford-slide-active oxford-slide-leaving" @before-leave="leaveCard">
      <div :key="`${current.lemma}:${example?.text}`" class="oxford-flip">
        <div class="oxford-surface" :style="{ transform: `rotateY(${flipAngle}deg)` }">
          <div v-for="side in ['front', 'back']" :key="side" class="panel oxford-face" :class="`oxford-${side}`" :inert="(side === 'back') !== flipped" :aria-hidden="(side === 'back') !== flipped">
            <div class="oxford-position">
              <AppIcon name="book" :size="24" />
              <div class="oxford-card-actions"><span v-if="saved">{{ saved.archivedAt ? t('已归档') : t('已收藏') }}</span><button type="button" class="text-link" :aria-pressed="side === 'back'" @click="flip()"><AppIcon name="translate" :size="18" />{{ side === 'back' ? t('查看原文') : t(example?.translation ? '查看译文' : '查看释义') }}</button><button class="text-link" @click="ignoreCurrent">{{ t('忽略此词') }}</button></div></div>
            <div v-if="side === 'front'" class="oxford-face-content">
              <template v-if="example">
                <p class="oxford-sentence" data-testid="oxford-sentence" lang="en"><template v-for="(part, partIndex) in example.parts" :key="partIndex"><button v-if="part.lookup" type="button" class="sentence-word" :class="{ 'target-word': part.target }" :aria-label="t('查询单词 {0}', part.lookup)" @click="openLookup(part.lookup)">{{ part.text }}</button><span v-else>{{ part.text }}</span></template></p>
              </template>
            </div>
            <div v-else class="oxford-face-content" :aria-busy="translating" aria-live="polite">
              <p v-if="translating" class="oxford-translation-status" role="status">{{ t('正在查词…') }}</p>
              <template v-else-if="translationError">
                <p class="oxford-translation-error" role="alert">{{ t(translationError) }}</p>
                <button type="button" class="btn btn-soft" @click="loadBack">{{ t('重试查词') }}</button>
              </template>
              <template v-else-if="translation">
                <p class="oxford-translation" data-testid="oxford-translation" lang="zh-CN">{{ translation }}</p>
                <span v-if="!example?.translation" class="oxford-translation-credit" lang="en">{{ current.lemma }}</span>
              </template>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </section>
  <WordLookupDialog v-if="lookupLemma" :key="lookupLemma" :lemma="lookupLemma" @close="lookupLemma = ''" @collect="collectFromLookup" />
  <WordEditor v-if="editingLemma" :key="editingLemma" :initial-lemma="editingLemma" :initial-lookup="collectionLookup" @close="closeEditor" @saved="closeEditor" />
</template>

<style scoped>
.oxford-deck { position: relative; isolation: isolate; display: grid; max-width: 760px; margin: 0 auto; padding-bottom: 26px; overscroll-behavior: contain; touch-action: none; }
.oxford-deck:focus { outline: none; }
.oxford-deck:focus-visible .oxford-flip:not([inert]) .oxford-face { outline: 2px solid #389882; outline-offset: 4px; }
.oxford-stack-layer, .oxford-face { border-radius: 8px; background: white; border: 1px solid var(--border); }
.oxford-stack-layer { grid-area: 1 / 1; min-width: 0; pointer-events: none; transform-origin: center bottom; box-shadow: 0 5px 16px #293b3308; }
.oxford-stack-far { background: #d2e7e0; transform: translateY(24px) scale(.92); }
.oxford-stack-near { background: #edf6f3; transform: translateY(12px) scale(.96); }
.oxford-position { display: flex; justify-content: space-between; align-items: center; gap: 8px; color: var(--accent); font-size: 13px; }
.oxford-card-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 4px 18px; }
.oxford-card-actions button { min-height: 44px; font-size: 14px; }
.oxford-card-actions button:last-child { color: var(--muted); }
.oxford-flip { z-index: 1; grid-area: 1 / 1; min-width: 0; display: grid; perspective: 1600px; transform-origin: center bottom; transform: var(--oxford-drag-transform, none); }
.oxford-flip.oxford-dragging { user-select: none; transition: none; }
.oxford-slide-active { transition: transform .5s cubic-bezier(.22, .68, .2, 1), opacity .18s ease-in .32s; }
.oxford-slide-leaving { z-index: 2; pointer-events: none; }
.oxford-next-enter-from, .oxford-previous-enter-from { transform: translateY(12px) scale(.96); }
.oxford-next-leave-to { transform: translateY(var(--oxford-flight-y)) rotate(-6deg); opacity: 0; }
.oxford-previous-leave-to { transform: translateY(var(--oxford-flight-y)) rotate(6deg); opacity: 0; }
.oxford-surface { display: grid; min-width: 0; transform-style: preserve-3d; transition: transform .46s cubic-bezier(.22, .68, .2, 1); }
.oxford-face { grid-area: 1 / 1; min-width: 0; min-height: min(580px, 70dvh); display: flex; flex-direction: column; padding: 22px 36px; box-shadow: 0 12px 32px #1836320d; -webkit-backface-visibility: hidden; backface-visibility: hidden; }
.oxford-face-content { flex: 1; min-height: 250px; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 18px; padding: 34px 0; text-align: center; }
.oxford-front { transform: rotateY(0deg); }
.oxford-back { background: #f4fbf8; transform: rotateY(180deg); }
.oxford-face[aria-hidden="true"] { pointer-events: none; }
.oxford-translation { width: 100%; font-size: 32px; line-height: 1.85; text-align: left; overflow-wrap: anywhere; }
.oxford-translation-status, .oxford-translation-credit { color: var(--muted); font-size: 14px; }
.oxford-translation-error { color: #9b4c3d; line-height: 1.7; }
.oxford-sentence { width: 100%; font-family: var(--serif); font-size: 40px; font-weight: 400; line-height: 1.7; text-align: left; overflow-wrap: anywhere; }
.sentence-word { display: inline; border: 0; padding: 0; background: transparent; color: inherit; font: inherit; line-height: inherit; text-align: inherit; cursor: pointer; }
.sentence-word:hover { background: var(--tint); }
.sentence-word:focus-visible { outline: 2px solid #389882; outline-offset: 3px; border-radius: 2px; }
.target-word { color: var(--accent); font-weight: 700; text-decoration: underline; text-decoration-color: #70bfa9; text-underline-offset: .16em; text-decoration-thickness: .07em; }
.oxford-empty { display: grid; justify-items: center; gap: 24px; padding: 60px 20px; }
@media (max-width: 640px) {
  .oxford-face { padding: 14px 18px; min-height: min(63dvh, 540px); }
  .oxford-face-content { min-height: 220px; }
  .oxford-card-actions { gap: 0 12px; }
  .oxford-card-actions button { font-size: 13px; }
  .oxford-sentence { font-size: 28px; line-height: 1.6; }
  .oxford-translation { font-size: 23px; }
}
@media (prefers-reduced-motion: reduce) { .oxford-surface, .oxford-slide-active { transition: none; } }
</style>
