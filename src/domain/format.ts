export function formatDate(value: string | null): string {
  return value ? new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : '尚未复习'
}

export function intervalLabel(dueAt: string, now = new Date()): string {
  const minutes = Math.max(1, Math.round((Date.parse(dueAt) - now.getTime()) / 60000))
  if (minutes < 60) return `${minutes} 分钟`
  if (minutes < 1440) return `${Math.round(minutes / 60)} 小时`
  return `${Math.round(minutes / 1440)} 天`
}
