<script setup lang="ts">
import { t } from '../i18n'
import { onMounted, ref } from 'vue'
import { useModalDialog } from '../composables/use-modal-dialog'
import { useLibrary } from '../stores/library'
import AppIcon from './AppIcon.vue'

const emit = defineEmits<{ close: [] }>()
const store = useLibrary()
const dialog = ref<HTMLDialogElement>()
const { showModal, close } = useModalDialog(dialog)
const tabs = [{ id: 'all', label: '全部' }, { id: 'mastered', label: '长期掌握' }] as const
const selected = ref(0)
const tabList = ref<HTMLDivElement>()

function focusTab(index: 0 | 1) {
  selected.value = index
  tabList.value?.querySelectorAll('button')[index]?.focus()
}
onMounted(showModal)
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="word-dialog" aria-labelledby="vocabulary-dialog-title"
      @cancel.prevent="close" @close="emit('close')">
      <div class="vocabulary-dialog-layout">
        <header class="editor-header">
          <h2 id="vocabulary-dialog-title">{{ t('词族与各词掌握情况') }}</h2>
          <button type="button" class="icon-btn" :aria-label="t('关闭')" @click="close"><AppIcon name="close" /></button>
        </header>
        <div ref="tabList" class="segmented vocabulary-tabs" role="tablist" :aria-label="t('掌握情况')"
          @keydown.left.prevent="focusTab(selected === 0 ? 1 : 0)" @keydown.right.prevent="focusTab(selected === 0 ? 1 : 0)"
          @keydown.home.prevent="focusTab(0)" @keydown.end.prevent="focusTab(1)">
          <button v-for="(tab, index) in tabs" :id="`vocabulary-tab-${tab.id}`" :key="tab.id" type="button" role="tab"
            :aria-controls="`vocabulary-panel-${tab.id}`" :aria-selected="selected === index" :tabindex="selected === index ? 0 : -1"
            :class="{ selected: selected === index }" @click="selected = index">{{ t(tab.label) }}</button>
        </div>
        <div v-show="selected === 0" id="vocabulary-panel-all" class="vocabulary-panel" role="tabpanel" aria-labelledby="vocabulary-tab-all" tabindex="0">
          <p v-if="!store.vocabulary.familyCount" class="muted text-sm">{{ t('暂无词族') }}</p>
          <section v-for="family in store.vocabulary.families" :key="family.key" class="vocabulary-family" :aria-label="t('词族 {0}', family.key)">
            <h3 lang="en">{{ family.key }}</h3>
            <p class="settings-hint">{{ t('{0} 个已收藏词条 · 已学 {1} · 长期掌握 {2}', family.members.length, family.learned, family.mastered) }}</p>
            <div class="vocabulary-members">
              <RouterLink v-for="member in family.members" :key="member.word.id" :to="`/words/${member.word.id}`">
                <span lang="en">{{ member.word.lemma }}</span>
                <small :class="{ mastered: member.mastered }">{{ member.mastered ? t('长期掌握') : member.learned ? t('学习中') : t('未学习') }}</small>
                <small v-if="member.word.archivedAt">{{ t('已归档') }}</small>
              </RouterLink>
            </div>
          </section>
        </div>
        <div v-show="selected === 1" id="vocabulary-panel-mastered" class="vocabulary-panel" role="tabpanel" aria-labelledby="vocabulary-tab-mastered" tabindex="0">
          <p v-if="!store.vocabulary.mastered" class="muted text-sm">{{ t('暂无长期掌握的单词') }}</p>
          <div v-else class="vocabulary-members">
            <RouterLink v-for="word in store.vocabulary.masteredWords" :key="word.id" :to="`/words/${word.id}`">
              <span lang="en">{{ word.lemma }}</span><small v-if="word.archivedAt">{{ t('已归档') }}</small>
            </RouterLink>
          </div>
        </div>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.vocabulary-dialog-layout { display: grid; grid-template-rows: auto auto minmax(0, 1fr); height: min(540px, calc(var(--dialog-max-height) - 2px)); }
.vocabulary-dialog-layout h2 { font-size: 20px; }
.vocabulary-tabs { justify-self: start; margin: 16px 20px 4px; }
.vocabulary-panel { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 12px 20px 20px; overflow-wrap: anywhere; }
.vocabulary-family + .vocabulary-family { border-top: 1px solid #e5e9df; margin-top: 14px; padding-top: 14px; }
.vocabulary-family h3 { font-size: 15px; }
.vocabulary-family .vocabulary-members { margin-top: 8px; }
.vocabulary-members { display: flex; flex-wrap: wrap; gap: 8px; }
.vocabulary-members a { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; max-width: 100%; padding: 6px 10px; border: 1px solid #e1e7d8; border-radius: 8px; font-size: 14px; font-weight: 600; }
.vocabulary-members a:hover { background: #f4f7f0; }
.vocabulary-members small { font-size: 11px; font-weight: 400; color: #65705c; }
.vocabulary-members .mastered { color: #426d32; }
</style>
