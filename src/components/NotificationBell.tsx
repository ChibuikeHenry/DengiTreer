import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useNotificationFeed } from '../hooks/useNotificationFeed'
import {
  formatNotificationTime,
  isNotificationUnread,
  type AppNotification,
} from '../lib/notifications'
import { DashIcons } from './DashboardLayout'

function kindLabel(kind: AppNotification['kind']) {
  switch (kind) {
    case 'broadcast':
      return 'Announcement'
    case 'invite':
      return 'Invitation'
    case 'merge':
      return 'Tree merge'
    case 'chat':
      return 'Chat'
    case 'support':
      return 'Support'
    default:
      return 'Update'
  }
}

export default function NotificationBell() {
  const { user } = useAuth()
  const panelId = useId()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const { items, unreadCount, inAppEnabled, seenAt, markAllSeen } = useNotificationFeed(
    user?.uid,
    user?.email ?? null,
  )

  useEffect(() => {
    if (!open) return
    markAllSeen()
    // Only mark when the panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional open-edge trigger
  }, [open])

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div className="dash-notif" ref={rootRef}>
      <button
        type="button"
        className={`dash-icon-btn${unreadCount > 0 ? ' has-unread' : ''}`}
        aria-label={
          unreadCount > 0
            ? `Notifications, ${unreadCount} unread`
            : 'Notifications'
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        {DashIcons.bell()}
        {unreadCount > 0 ? (
          <span className="dash-notif-badge" aria-hidden="true">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          id={panelId}
          className="dash-notif-panel"
          role="dialog"
          aria-label="Recent notifications"
        >
          <header className="dash-notif-panel-head">
            <div>
              <strong>Notifications</strong>
              <p>
                {inAppEnabled
                  ? unreadCount > 0
                    ? `${unreadCount} new update${unreadCount === 1 ? '' : 's'}`
                    : 'Recent activity'
                  : 'In-app alerts are off'}
              </p>
            </div>
            <Link to="/home/settings" className="dash-notif-settings" onClick={() => setOpen(false)}>
              Settings
            </Link>
          </header>

          {!inAppEnabled ? (
            <p className="dash-notif-empty">
              Turn on <strong>In-App Notifications</strong> in Settings to see updates here.
            </p>
          ) : items.length === 0 ? (
            <p className="dash-notif-empty">No recent notifications yet.</p>
          ) : (
            <ul className="dash-notif-list">
              {items.map((item) => {
                const unread = isNotificationUnread(item, seenAt)
                return (
                  <li key={item.id}>
                    <Link
                      to={item.href}
                      className={`dash-notif-item${unread ? ' is-unread' : ''}`}
                      onClick={() => setOpen(false)}
                    >
                      <span className="dash-notif-kind">{kindLabel(item.kind)}</span>
                      <strong>{item.title}</strong>
                      <span className="dash-notif-body">{item.body}</span>
                      <time dateTime={item.at.toISOString()}>
                        {formatNotificationTime(item.at)}
                      </time>
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  )
}
