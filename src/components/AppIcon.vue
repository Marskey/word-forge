<script setup lang="ts">
import {
  Archive, ArrowLeft, ArrowRight, BookOpen, BookPlus, CalendarDays, CalendarCheck,
  Check, ChevronDown, CircleCheck, CircleHelp, Clock3, Compass, Download, Eye, EyeOff,
  Flame, Globe2, Headphones, Keyboard, LayoutDashboard, Leaf, LockKeyhole, Mail,
  Pencil, Plus, Search, SlidersHorizontal, Target, Trash2, TriangleAlert, Upload,
  UserRound, Volume2, Wifi, X, Zap, Languages, type LucideIcon,
} from '@lucide/vue'

withDefaults(defineProps<{ name: string; size?: number }>(), { size: 20 })
const icons: Record<string, LucideIcon> = {
  home: LayoutDashboard, book: BookOpen, study: Zap, settings: SlidersHorizontal,
  arrow: ArrowRight, back: ArrowLeft, chevron: ChevronDown, plus: Plus, sound: Volume2,
  check: Check, close: X, search: Search, clock: Clock3, calendar: CalendarDays,
  flame: Flame, leaf: Leaf, download: Download, upload: Upload, edit: Pencil,
  archive: Archive, trash: Trash2, wifi: Wifi, target: Target, keyboard: Keyboard,
  headphones: Headphones, warning: TriangleAlert, help: CircleHelp, user: UserRound,
  mail: Mail, lock: LockKeyhole, eye: Eye, eyeOff: EyeOff, globe: Globe2, compass: Compass,
  translate: Languages,
  added: BookPlus, completed: CircleCheck, days: CalendarCheck,
}
</script>

<template>
  <component :is="icons[name] ?? BookOpen" :size="size" :stroke-width="1.8" aria-hidden="true" />
</template>
