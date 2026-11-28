<script setup lang="ts">
import { t } from '../i18n'
import { computed, ref } from 'vue'
import type { WordSense } from '../domain/content'
import { groupSenses } from '../domain/senses'

const props = defineProps<{ senses: WordSense[] }>()
const focused = ref(false)
const otherDetails = ref<HTMLDetailsElement>()
const groups = computed(() => groupSenses(props.senses, focused.value))
function focusLeft(event: FocusEvent) {
  if (!(event.relatedTarget instanceof Node) || !(event.currentTarget as HTMLElement).contains(event.relatedTarget)) focused.value = false
}
defineExpose({ reveal(id: string) {
  if (otherDetails.value && groups.value.other.some(item => item.sense.id === id)) otherDetails.value.open = true
} })
</script>

<template>
  <div class="sense-groups" @focusin="focused = true" @focusout="focusLeft">
    <slot v-for="item in groups.visible" :key="item.sense.id" :sense="item.sense" :index="item.index" />
    <details v-if="groups.other.length" ref="otherDetails" class="other-senses">
      <summary>{{ t('其他词义（{0}）', groups.other.length) }}</summary>
      <div class="other-sense-list">
        <slot v-for="item in groups.other" :key="item.sense.id" :sense="item.sense" :index="item.index" />
      </div>
    </details>
  </div>
</template>
