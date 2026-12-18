import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { DashIcons } from '../components/DashboardLayout'
import { useAuth } from '../context/AuthContext'
import { getCallableErrorMessage } from '../lib/invitations'
import {
  sendChatMessage,
  subscribeChat,
  subscribeChatMessages,
  type ChatMessage,
  type ChatSummary,
} from '../lib/chat'
import {
  createSupportTicket,
  SUPPORT_CATEGORIES,
  subscribeMySupportTickets,
  subscribeSupportTicket,
  supportCategoryLabel,
  supportStatusLabel,
  type SupportCategory,
  type SupportTicket,
} from '../lib/supportTickets'

function formatTime(date: Date | null) {
  if (!date) return ''
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function statusClass(status: SupportTicket['status']) {
  if (status === 'closed') return 'is-closed'
  if (status === 'in_progress') return 'is-progress'
  return 'is-open'
}

function isSupportSystemMessage(text: string) {
  const value = text.trim().toLowerCase()
  return (
    value.includes('opened this ticket') ||
    value.includes('closed by dengitree support') ||
    value.includes('was reopened')
  )
}

type SupportBubbleSide = 'system' | 'outgoing' | 'incoming'

/**
 * WhatsApp-style sides for the ticket owner view:
 * - You (requester) → right / outgoing
 * - DengiTree Support (admin) → left / incoming
 * Prefer kind + senderLabel so dual-role admins still split correctly.
 */
function resolveSupportBubbleSide(row: ChatMessage, requesterUid: string): SupportBubbleSide {
  const kind = row.kind?.trim().toLowerCase() || ''
  const text = row.text.trim()
  if (kind === 'system' || isSupportSystemMessage(text)) return 'system'

  const label = row.senderLabel?.trim() || ''
  if (kind === 'support' || label === 'DengiTree Support') return 'incoming'
  if (kind === 'user') return 'outgoing'

  const sender = row.senderId.trim()
  if (requesterUid && sender && sender === requesterUid) return 'outgoing'
  if (requesterUid && sender && sender !== requesterUid) return 'incoming'

  // Legacy rows without sender metadata: treat as your side in your ticket thread.
  return 'outgoing'
}

export default function SupportPage() {
  const { ticketId: ticketIdParam } = useParams<{ ticketId?: string }>()
  const ticketId = ticketIdParam ? decodeURIComponent(ticketIdParam) : ''
  const creating = ticketId === 'new'
  const navigate = useNavigate()
  const { user } = useAuth()

  const [tickets, setTickets] = useState<SupportTicket[]>([])
  const [ticket, setTicket] = useState<SupportTicket | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [chatMeta, setChatMeta] = useState<ChatSummary | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const [subject, setSubject] = useState('')
  const [category, setCategory] = useState<SupportCategory>('other')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!user?.uid) {
      setTickets([])
      setLoading(false)
      return
    }
    return subscribeMySupportTickets(
      user.uid,
      (rows) => {
        setTickets(rows)
        setLoading(false)
      },
      (err) => {
        setError(err.message)
        setLoading(false)
      },
    )
  }, [user?.uid])

  useEffect(() => {
    if (!ticketId || creating) {
      setTicket(null)
      return
    }
    return subscribeSupportTicket(
      ticketId,
      setTicket,
      (err) => setError(err.message),
    )
  }, [ticketId, creating])

  useEffect(() => {
    if (!ticket?.chatId || creating) {
      setMessages([])
      setChatMeta(null)
      return
    }
    const unsubChat = subscribeChat(ticket.chatId, setChatMeta, (err) => setError(err.message))
    const unsubMessages = subscribeChatMessages(ticket.chatId, setMessages, (err) =>
      setError(err.message),
    )
    return () => {
      unsubChat()
      unsubMessages()
    }
  }, [ticket?.chatId, creating])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, ticketId])

  const openCount = useMemo(
    () => tickets.filter((t) => t.status !== 'closed').length,
    [tickets],
  )

  async function handleCreate(event: FormEvent) {
    event.preventDefault()
    if (!user || submitting) return
    setSubmitting(true)
    setError('')
    try {
      const result = await createSupportTicket({
        subject: subject.trim(),
        category,
        message: message.trim(),
      })
      setSubject('')
      setMessage('')
      navigate(`/home/support/${encodeURIComponent(result.ticketId)}`)
    } catch (err) {
      setError(getCallableErrorMessage(err) || 'Could not create your support request.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSend(event: FormEvent) {
    event.preventDefault()
    if (!user?.uid || !ticket || ticket.status === 'closed' || sending) return
    const text = draft.trim()
    if (!text) return
    setSending(true)
    setError('')
    try {
      await sendChatMessage(ticket.chatId, user.uid, text)
      setDraft('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your message.')
    } finally {
      setSending(false)
    }
  }

  if (creating) {
    return (
      <section className="home-card support-page">
        <header className="support-page-head">
          <Link to="/home/support" className="support-back">
            ← All tickets
          </Link>
          <h1>Request support</h1>
          <p>Tell us what you need help with. Our team will reply in this ticket.</p>
          <p className="support-required-note">
            Fields marked with <span aria-hidden="true">*</span>
            <span className="sr-only">asterisk</span> are required.
          </p>
        </header>

        {error ? (
          <p className="modal-form-error" role="alert">
            {error}
          </p>
        ) : null}

        <form className="support-form" onSubmit={(e) => void handleCreate(e)} noValidate>
          <label>
            <span>
              Subject <span className="support-required" aria-hidden="true">*</span>
            </span>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value.slice(0, 120))}
              placeholder="Short summary of the issue"
              required
              aria-required="true"
              disabled={submitting}
            />
          </label>
          <label>
            <span>Category</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as SupportCategory)}
              disabled={submitting}
            >
              {SUPPORT_CATEGORIES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>
              How can we help? <span className="support-required" aria-hidden="true">*</span>
            </span>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value.slice(0, 2000))}
              rows={6}
              placeholder="Share details so we can help faster…"
              required
              aria-required="true"
              disabled={submitting}
            />
          </label>
          {!subject.trim() || !message.trim() ? (
            <p className="support-field-hint" role="status">
              Enter a subject and message to open a ticket.
            </p>
          ) : null}
          <div className="support-form-actions">
            <span>
              {message.trim().length}/2000
            </span>
            <button type="submit" className="btn-primary" disabled={submitting || !subject.trim() || !message.trim()}>
              {submitting ? 'Sending…' : 'Open support ticket'}
            </button>
          </div>
        </form>
      </section>
    )
  }

  if (ticketId && ticket) {
    const closed = ticket.status === 'closed'
    const requesterUid =
      ticket.uid.trim() || chatMeta?.requesterUid?.trim() || user?.uid?.trim() || ''
    return (
      <section className="home-card support-page support-thread">
        <header className="support-page-head">
          <Link to="/home/support" className="support-back">
            ← All tickets
          </Link>
          <div className="support-thread-title-row">
            <h1>{ticket.subject}</h1>
            <span className={`support-status ${statusClass(ticket.status)}`}>
              {supportStatusLabel(ticket.status)}
            </span>
          </div>
          <p>
            {ticket.refNumber ? <strong>{ticket.refNumber}</strong> : null}
            {ticket.refNumber ? ' · ' : ''}
            {supportCategoryLabel(ticket.category)}
            {ticket.assignedAdminName ? ` · ${ticket.assignedAdminName}` : ''}
            {ticket.createdAt ? ` · opened ${formatTime(ticket.createdAt)}` : ''}
          </p>
        </header>

        {error ? (
          <p className="modal-form-error" role="alert">
            {error}
          </p>
        ) : null}

        {closed ? (
          <p className="support-closed-banner" role="status">
            This ticket is closed. Open a new request if you still need help.
          </p>
        ) : null}

        <div className="support-messages support-wa" role="log" aria-live="polite">
          {messages.length === 0 ? (
            <p className="messages-empty">No messages yet.</p>
          ) : (
            messages.map((row) => {
              const side = resolveSupportBubbleSide(row, requesterUid)
              const fromYou = side === 'outgoing'
              const fromSupport = side === 'incoming'

              if (side === 'system') {
                return (
                  <div key={row.id} className="support-system-row">
                    <div className="support-system-chip">
                      <p>{row.text}</p>
                      <time dateTime={row.createdAt?.toISOString()}>
                        {formatTime(row.createdAt)}
                      </time>
                    </div>
                  </div>
                )
              }

              return (
                <div
                  key={row.id}
                  className={`chat-bubble-row support-wa-row${fromYou ? ' is-requester' : ' is-support'}`}
                >
                  {fromSupport ? (
                    <span className="support-wa-avatar" aria-hidden="true">
                      DT
                    </span>
                  ) : null}
                  <div
                    className={`chat-bubble support-wa-bubble${fromYou ? ' is-requester' : ' is-support'}`}
                  >
                    {fromSupport ? (
                      <span className="chat-bubble-sender">DengiTree Support</span>
                    ) : (
                      <span className="chat-bubble-sender support-wa-you-label">You</span>
                    )}
                    <p>{row.text}</p>
                    <time dateTime={row.createdAt?.toISOString()}>
                      {formatTime(row.createdAt)}
                    </time>
                  </div>
                </div>
              )
            })
          )}
          <div ref={bottomRef} />
        </div>

        {!closed ? (
          <form
            className="chat-compose chat-compose-modern support-wa-compose"
            onSubmit={(e) => void handleSend(e)}
          >
            <label className="sr-only" htmlFor="support-reply">
              Reply
            </label>
            <input
              id="support-reply"
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, 2000))}
              placeholder="Reply to support…"
              disabled={sending}
              autoComplete="off"
            />
            <button type="submit" disabled={sending || !draft.trim()} aria-label="Send">
              {sending ? '…' : 'Send'}
            </button>
          </form>
        ) : (
          <div className="support-form-actions">
            <Link to="/home/support/new" className="btn-primary">
              Request support again
            </Link>
          </div>
        )}
      </section>
    )
  }

  if (ticketId && !ticket && !loading) {
    return (
      <section className="home-card support-page">
        <p className="modal-form-error" role="alert">
          {error || 'Support ticket not found.'}
        </p>
        <Link to="/home/support">Back to support</Link>
      </section>
    )
  }

  return (
    <section className="home-card support-page">
      <header className="support-page-head support-page-head-row">
        <div>
          <h1>Support</h1>
          <p>
            {openCount > 0
              ? `${openCount} open ticket${openCount === 1 ? '' : 's'}`
              : 'Request help from DengiTree support'}
          </p>
        </div>
        {tickets.length > 0 ? (
          <Link to="/home/support/new" className="btn-primary support-new-btn">
            <span aria-hidden="true">{DashIcons.help()}</span>
            Request support
          </Link>
        ) : null}
      </header>

      {error ? (
        <p className="modal-form-error" role="alert">
          {error}
        </p>
      ) : null}

      {loading ? <p className="messages-empty">Loading tickets…</p> : null}

      {!loading && tickets.length === 0 ? (
        <div className="support-empty">
          <p>No support tickets yet.</p>
          <Link to="/home/support/new" className="btn-primary">
            Request support
          </Link>
        </div>
      ) : null}

      {!loading && tickets.length > 0 ? (
        <ul className="support-ticket-list">
          {tickets.map((row) => (
            <li key={row.id}>
              <Link
                to={`/home/support/${encodeURIComponent(row.id)}`}
                className="support-ticket-row"
              >
                <div className="support-ticket-main">
                  <strong>{row.subject}</strong>
                  <span>
                    {row.refNumber ? `${row.refNumber} · ` : ''}
                    {supportCategoryLabel(row.category)}
                    {row.lastMessage ? ` · ${row.lastMessage}` : ''}
                  </span>
                </div>
                <div className="support-ticket-meta">
                  <span className={`support-status ${statusClass(row.status)}`}>
                    {supportStatusLabel(row.status)}
                  </span>
                  <time dateTime={row.updatedAt?.toISOString() || row.createdAt?.toISOString()}>
                    {formatTime(row.updatedAt ?? row.createdAt)}
                  </time>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
