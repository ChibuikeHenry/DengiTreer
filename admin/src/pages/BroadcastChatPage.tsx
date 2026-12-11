import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  type Timestamp,
} from 'firebase/firestore'
import AdminPageToolbar from '../components/AdminPageToolbar'
import { db } from '../firebase'
import { sendAdminBroadcast } from '../lib/adminBroadcastApi'

const PLATFORM_BROADCAST_CHAT_ID = 'platform_broadcast'
const MAX_LENGTH = 2000

type BroadcastMessage = {
  id: string
  text: string
  senderId: string
  senderLabel: string
  createdAt: Date | null
}

function asDate(value: unknown): Date | null {
  if (!value) return null
  if (value instanceof Date) return value
  if (typeof value === 'object' && value !== null && 'toDate' in value) {
    try {
      return (value as Timestamp).toDate()
    } catch {
      return null
    }
  }
  return null
}

function formatTime(date: Date | null) {
  if (!date) return ''
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export default function BroadcastChatPage() {
  const [messages, setMessages] = useState<BroadcastMessage[]>([])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const q = query(
      collection(db, 'chats', PLATFORM_BROADCAST_CHAT_ID, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(200),
    )
    return onSnapshot(
      q,
      (snap) => {
        setMessages(
          snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>
            return {
              id: d.id,
              text: typeof data.text === 'string' ? data.text : '',
              senderId: typeof data.senderId === 'string' ? data.senderId : '',
              senderLabel:
                typeof data.senderLabel === 'string' && data.senderLabel.trim()
                  ? data.senderLabel.trim()
                  : 'DengiTree Admin',
              createdAt: asDate(data.createdAt),
            }
          }),
        )
        setLoading(false)
        setError('')
      },
      (err) => {
        setLoading(false)
        setError(err.message || 'Could not load broadcast messages.')
      },
    )
  }, [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const text = draft.trim()
    if (!text || sending) return
    setSending(true)
    setError('')
    setNotice('')
    try {
      await sendAdminBroadcast(text)
      setDraft('')
      setNotice('Message sent to all users.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send broadcast message.')
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <AdminPageToolbar
        title="Broadcast Chat"
        subtitle="Send a message that appears for every DengiTree user in Chat → Announcements."
        backTo="/dashboard"
      />

      <section className="dt-table-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div className="dt-table-panel-head">
          <h2>Announcements to all users</h2>
          <p>
            Users see these messages as a read-only thread in their chat. Only admins can post here.
          </p>
        </div>

        <div
          style={{
            minHeight: '320px',
            maxHeight: '480px',
            overflowY: 'auto',
            border: '1px solid #c9dcb8',
            borderRadius: '12px',
            background: '#f7faf4',
            padding: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem',
          }}
        >
          {loading ? <p style={{ color: '#5f7354', margin: 0 }}>Loading messages…</p> : null}
          {!loading && messages.length === 0 ? (
            <p style={{ color: '#5f7354', margin: 0 }}>No broadcasts yet. Send the first announcement below.</p>
          ) : null}
          {messages.map((message) => (
            <article
              key={message.id}
              style={{
                alignSelf: 'stretch',
                background: '#1b330e',
                color: '#ffffff',
                borderRadius: '12px',
                padding: '0.85rem 1rem',
                maxWidth: '720px',
              }}
            >
              <header
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  marginBottom: '0.35rem',
                  fontSize: '0.8rem',
                  opacity: 0.85,
                }}
              >
                <strong>{message.senderLabel}</strong>
                <span>{formatTime(message.createdAt)}</span>
              </header>
              <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>{message.text}</p>
            </article>
          ))}
          <div ref={bottomRef} />
        </div>

        {error ? (
          <p role="alert" style={{ color: '#b42318', margin: 0 }}>
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" style={{ color: '#1b330e', margin: 0 }}>
            {notice}
          </p>
        ) : null}

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'grid', gap: '0.75rem' }}>
          <label style={{ display: 'grid', gap: '0.35rem' }}>
            <span style={{ fontWeight: 700, color: '#1b330e' }}>Message to all users</span>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, MAX_LENGTH))}
              rows={4}
              placeholder="Write an announcement for every DengiTree user…"
              disabled={sending}
              style={{
                width: '100%',
                resize: 'vertical',
                borderRadius: '10px',
                border: '1px solid #c9dcb8',
                padding: '0.75rem 0.9rem',
                font: 'inherit',
              }}
            />
          </label>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem' }}>
            <span style={{ color: '#5f7354', fontSize: '0.85rem' }}>
              {draft.trim().length}/{MAX_LENGTH}
            </span>
            <button
              type="submit"
              className="dt-btn dt-btn-primary"
              disabled={sending || !draft.trim()}
            >
              {sending ? 'Sending…' : 'Send to all users'}
            </button>
          </div>
        </form>
      </section>
    </>
  )
}
