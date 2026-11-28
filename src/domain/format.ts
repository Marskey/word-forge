import { locale, t } from '../i18n'
export function formatDate(value: string | null): string {
  return value ? new Intl.DateTimeFormat(locale.value, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : t('尚未复习')
}

export function intervalLabel(dueAt: string, now = new Date()): string {
  const minutes = Math.max(1, Math.round((Date.parse(dueAt) - now.getTime()) / 60000))
  if (minutes < 60) return t('{0} 分钟', minutes)
  if (minutes < 1440) return t('{0} 小时', Math.round(minutes / 60))
  return t('{0} 天', Math.round(minutes / 1440))
}
