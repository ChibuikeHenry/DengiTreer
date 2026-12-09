export type NotificationKind = 'broadcast' | 'invite' | 'merge' | 'chat' | 'support'

export type AppNotification = {
  id: string
  kind: NotificationKind
  title: string
  body: string
  href: string
  at: Date
}

function seenStorageKey(uid: string) {
  return `dengitree.notifSeenAt.${uid}`
}

export function loadNotificationsSeenAt(uid: string): Date | null {
  try {
    const raw = localStorage.getItem(seenStorageKey(uid))
    if (!raw) return null
    const ms = Date.parse(raw)
    return Number.isFinite(ms) ? new Date(ms) : null
  } catch {
    return null
  }
}

export function markNotificationsSeen(uid: string, at = new Date()) {
  localStorage.setItem(seenStorageKey(uid), at.toISOString())
}

export function isNotificationUnread(item: AppNotification, seenAt: Date | null) {
  if (!seenAt) return true
  return item.at.getTime() > seenAt.getTime()
}

export function formatNotificationTime(date: Date) {
  const now = Date.now()
  const diffMs = now - date.getTime()
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  if (diffMs < minute) return 'Just now'
  if (diffMs < hour) return `${Math.floor(diffMs / minute)}m ago`
  if (diffMs < day) return `${Math.floor(diffMs / hour)}h ago`
  if (diffMs < 7 * day) return `${Math.floor(diffMs / day)}d ago`
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function sortNotifications(items: AppNotification[]) {
  return [...items].sort((a, b) => b.at.getTime() - a.at.getTime())
}
