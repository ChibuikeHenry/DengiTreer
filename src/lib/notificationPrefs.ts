export type NotificationPrefs = {
  email: boolean
  inApp: boolean
  weekly: boolean
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  email: true,
  inApp: true,
  weekly: false,
}

export function notificationPrefsKey(uid: string) {
  return `dengitree.notifPrefs.${uid}`
}

export function loadNotificationPrefs(uid: string): NotificationPrefs {
  try {
    const raw = localStorage.getItem(notificationPrefsKey(uid))
    if (!raw) return DEFAULT_NOTIFICATION_PREFS
    return { ...DEFAULT_NOTIFICATION_PREFS, ...JSON.parse(raw) }
  } catch {
    return DEFAULT_NOTIFICATION_PREFS
  }
}

export function saveNotificationPrefs(uid: string, prefs: NotificationPrefs) {
  localStorage.setItem(notificationPrefsKey(uid), JSON.stringify(prefs))
}
