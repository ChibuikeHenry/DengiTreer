import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  collection,
  onSnapshot,
  orderBy,
  query,
  type Timestamp,
} from 'firebase/firestore'
import AdminPageToolbar from '../components/AdminPageToolbar'
import StatusBadge from '../components/StatusBadge'
import { db } from '../firebase'
import {
  sendSupportAdminMessage,
  updateSupportTicketStatus,
} from '../lib/supportTicketApi'

type SupportTicketStatus = 'open' | 'in_progress' | 'closed'

type SupportTicket = {
  id: string
  uid: string
  email: string | null
  displayName: string
  subject: string
  category: string
  refNumber: string | null
  status: SupportTicketStatus
  chatId: string
  assignedAdminName: string | null
  lastMessage: string
  lastMessageAt: Date | null
  createdAt: Date | null
  closedAt: Date | null
}

type ChatMessage = {
  id: string
  text: string
  senderId: string
  senderLabel: string | null
  kind: string | null
  createdAt: Date | null
}

type StatusFilter = 'all' | SupportTicketStatus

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

function statusBadge(status: SupportTicketStatus) {
  if (status === 'closed') return <StatusBadge variant="Expired" />
  if (status === 'in_progress') return <StatusBadge variant="Pending" />
  return <StatusBadge variant="Active" />
}

function statusLabel(status: SupportTicketStatus) {
  if (status === 'in_progress') return 'In progress'
  if (status === 'closed') return 'Closed'
  return 'Open'
}

export default function SupportTicketsPage() {
  const [tickets, setTickets] = useState<SupportTicket[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open')
  const [searchTerm, setSearchTerm] = useState('')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const q = query(collection(db, 'supportTickets'), orderBy('createdAt', 'desc'))
    return onSnapshot(
      q,
      (snap) => {
        setTickets(
          snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>
            const statusRaw = String(data.status ?? 'open')
            const status: SupportTicketStatus =
              statusRaw === 'in_progress' || statusRaw === 'closed' ? statusRaw : 'open'
            return {
              id: d.id,
              uid: typeof data.uid === 'string' ? data.uid : '',
              email: typeof data.email === 'string' ? data.email : null,
              displayName: typeof data.displayName === 'string' ? data.displayName : 'Member',
              subject: typeof data.subject === 'string' ? data.subject : 'Support request',
              category: typeof data.category === 'string' ? data.category : 'other',
              refNumber:
                typeof data.refNumber === 'string' && data.refNumber.trim()
                  ? data.refNumber.trim()
                  : null,
              status,
              chatId:
                typeof data.chatId === 'string' && data.chatId.trim()
                  ? data.chatId
                  : `support_${d.id}`,
              assignedAdminName:
                typeof data.assignedAdminName === 'string' ? data.assignedAdminName : null,
              lastMessage: typeof data.lastMessage === 'string' ? data.lastMessage : '',
              lastMessageAt: asDate(data.lastMessageAt),
              createdAt: asDate(data.createdAt),
              closedAt: asDate(data.closedAt),
            }
          }),
        )
        setLoading(false)
      },
      (err) => {
        setError(err.message)
        setLoading(false)
      },
    )
  }, [])

  const filtered = useMemo(() => {
    const term = searchTerm.trim().toLowerCase()
    return tickets.filter((ticket) => {
      const statusMatch = statusFilter === 'all' || ticket.status === statusFilter
      const textMatch =
        !term ||
        ticket.subject.toLowerCase().includes(term) ||
        ticket.refNumber?.toLowerCase().includes(term) ||
        ticket.email?.toLowerCase().includes(term) ||
        ticket.displayName.toLowerCase().includes(term) ||
        ticket.category.toLowerCase().includes(term)
      return statusMatch && textMatch
    })
  }, [tickets, statusFilter, searchTerm])

  const selected = useMemo(
    () => tickets.find((ticket) => ticket.id === selectedId) ?? filtered[0] ?? null,
    [tickets, selectedId, filtered],
  )

  useEffect(() => {
    if (!selected) {
      setMessages([])
      return
    }
    setSelectedId(selected.id)
    const q = query(
      collection(db, 'chats', selected.chatId, 'messages'),
      orderBy('createdAt', 'asc'),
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
                  : null,
              kind:
                typeof data.kind === 'string' && data.kind.trim()
                  ? data.kind.trim()
                  : null,
              createdAt: asDate(data.createdAt),
            }
          }),
        )
      },
      (err) => setError(err.message),
    )
  }, [selected?.id, selected?.chatId])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, selected?.id])

  const counts = useMemo(() => {
    return {
      open: tickets.filter((t) => t.status === 'open').length,
      in_progress: tickets.filter((t) => t.status === 'in_progress').length,
      closed: tickets.filter((t) => t.status === 'closed').length,
    }
  }, [tickets])

  async function handleStatus(status: SupportTicketStatus) {
    if (!selected || busy) return
    setBusy(true)
    setError('')
    try {
      await updateSupportTicketStatus(selected.id, status)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update ticket.')
    } finally {
      setBusy(false)
    }
  }

  async function handleSend(event: FormEvent) {
    event.preventDefault()
    if (!selected || busy || selected.status === 'closed') return
    const text = draft.trim()
    if (!text) return
    setBusy(true)
    setError('')
    try {
      await sendSupportAdminMessage(selected.id, text)
      setDraft('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send reply.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <AdminPageToolbar
        title="Support Tickets"
        subtitle="Open user support requests, reply in the ticket thread, and close when resolved."
        backTo="/dashboard"
      />

      <section
        className="dt-table-panel"
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(260px, 340px) minmax(0, 1fr)',
          gap: '1rem',
          alignItems: 'stretch',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', minWidth: 0 }}>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              aria-label="Filter by status"
              style={{
                padding: '0.45rem 0.75rem',
                borderRadius: '8px',
                border: '1px solid #c9dcb8',
                fontSize: '0.85rem',
                background: '#ffffff',
              }}
            >
              <option value="open">Open ({counts.open})</option>
              <option value="in_progress">In progress ({counts.in_progress})</option>
              <option value="closed">Closed ({counts.closed})</option>
              <option value="all">All ({tickets.length})</option>
            </select>
            <input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search subject or email"
              style={{
                flex: 1,
                minWidth: '140px',
                padding: '0.45rem 0.75rem',
                borderRadius: '8px',
                border: '1px solid #c9dcb8',
                fontSize: '0.85rem',
              }}
            />
          </div>

          <div
            style={{
              border: '1px solid #c9dcb8',
              borderRadius: '12px',
              overflow: 'auto',
              maxHeight: '70vh',
              background: '#f7faf4',
            }}
          >
            {loading ? <p style={{ padding: '1rem', color: '#5f7354' }}>Loading tickets…</p> : null}
            {!loading && filtered.length === 0 ? (
              <p style={{ padding: '1rem', color: '#5f7354' }}>No tickets in this filter.</p>
            ) : null}
            {filtered.map((ticket) => {
              const active = selected?.id === ticket.id
              return (
                <button
                  key={ticket.id}
                  type="button"
                  onClick={() => setSelectedId(ticket.id)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    border: 'none',
                    borderBottom: '1px solid #d7e5cc',
                    background: active ? '#e8f0e3' : 'transparent',
                    padding: '0.85rem 0.9rem',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                    <strong style={{ fontSize: '0.92rem', color: '#1b330e' }}>{ticket.subject}</strong>
                    {statusBadge(ticket.status)}
                  </div>
                  <div style={{ marginTop: '0.25rem', fontSize: '0.8rem', color: '#5f7354' }}>
                    {ticket.refNumber ? `${ticket.refNumber} · ` : ''}
                    {ticket.displayName}
                    {ticket.email ? ` · ${ticket.email}` : ''}
                  </div>
                  <div style={{ marginTop: '0.2rem', fontSize: '0.76rem', color: '#7a8f6e' }}>
                    {formatTime(ticket.lastMessageAt ?? ticket.createdAt)}
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', minWidth: 0 }}>
          {!selected ? (
            <p style={{ color: '#5f7354' }}>Select a ticket to open the support thread.</p>
          ) : (
            <>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: '1rem',
                  flexWrap: 'wrap',
                  alignItems: 'flex-start',
                }}
              >
                <div>
                  <h2 style={{ margin: '0 0 0.25rem', fontSize: '1.2rem' }}>{selected.subject}</h2>
                  <p style={{ margin: 0, color: '#5f7354', fontSize: '0.88rem' }}>
                    {selected.refNumber ? <strong>{selected.refNumber}</strong> : null}
                    {selected.refNumber ? ' · ' : ''}
                    {selected.displayName}
                    {selected.email ? ` · ${selected.email}` : ''} · {selected.category} ·{' '}
                    {statusLabel(selected.status)}
                    {selected.assignedAdminName ? ` · ${selected.assignedAdminName}` : ''}
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  {selected.status !== 'in_progress' ? (
                    <button
                      type="button"
                      className="dt-btn dt-btn-primary"
                      disabled={busy}
                      onClick={() => void handleStatus('in_progress')}
                    >
                      Open ticket
                    </button>
                  ) : null}
                  {selected.status !== 'closed' ? (
                    <button
                      type="button"
                      className="dt-btn"
                      disabled={busy}
                      onClick={() => void handleStatus('closed')}
                    >
                      Close ticket
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="dt-btn dt-btn-primary"
                      disabled={busy}
                      onClick={() => void handleStatus('open')}
                    >
                      Reopen ticket
                    </button>
                  )}
                </div>
              </div>

              {error ? (
                <p role="alert" style={{ color: '#b42318', margin: 0 }}>
                  {error}
                </p>
              ) : null}

              <div
                style={{
                  minHeight: '320px',
                  maxHeight: '52vh',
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
                {messages.length === 0 ? (
                  <p style={{ color: '#5f7354', margin: 0 }}>No messages in this ticket yet.</p>
                ) : null}
                {messages.map((message) => {
                  const label = message.senderLabel?.trim() || ''
                  const kind = message.kind?.trim().toLowerCase() || ''
                  const fromSupport =
                    kind === 'support' ||
                    kind === 'system' ||
                    label === 'DengiTree Support' ||
                    Boolean(message.senderId && message.senderId !== selected.uid)
                  const text = message.text.trim().toLowerCase()
                  const isSystem =
                    kind === 'system' ||
                    (fromSupport &&
                      (text.includes('opened this ticket') ||
                        text.includes('closed by dengitree support') ||
                        text.includes('was reopened')))
                  const fromUser = !fromSupport

                  if (isSystem) {
                    return (
                      <article
                        key={message.id}
                        style={{
                          alignSelf: 'center',
                          maxWidth: '92%',
                          textAlign: 'center',
                          background: 'rgba(27, 51, 14, 0.08)',
                          color: '#5f7354',
                          borderRadius: '999px',
                          padding: '0.55rem 0.9rem',
                          fontSize: '0.8rem',
                        }}
                      >
                        <p style={{ margin: 0, lineHeight: 1.35 }}>{message.text}</p>
                        <span style={{ display: 'block', marginTop: '0.2rem', fontSize: '0.68rem' }}>
                          {formatTime(message.createdAt)}
                        </span>
                      </article>
                    )
                  }

                  return (
                    <article
                      key={message.id}
                      style={{
                        alignSelf: fromUser ? 'flex-start' : 'flex-end',
                        background: fromUser ? '#ffffff' : '#1b330e',
                        color: fromUser ? '#1b330e' : '#ffffff',
                        borderRadius: fromUser ? '16px 16px 16px 5px' : '16px 16px 5px 16px',
                        padding: '0.8rem 0.95rem',
                        maxWidth: '85%',
                        border: fromUser ? '1px solid #d7e5cc' : 'none',
                      }}
                    >
                      <header
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          gap: '0.75rem',
                          marginBottom: '0.3rem',
                          fontSize: '0.75rem',
                          opacity: 0.85,
                        }}
                      >
                        <strong>
                          {fromUser
                            ? selected.displayName
                            : message.senderLabel || 'DengiTree Support'}
                        </strong>
                        <span>{formatTime(message.createdAt)}</span>
                      </header>
                      <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>
                        {message.text}
                      </p>
                    </article>
                  )
                })}
                <div ref={bottomRef} />
              </div>

              {selected.status === 'closed' ? (
                <p style={{ margin: 0, color: '#5f7354' }}>
                  Ticket closed{selected.closedAt ? ` · ${formatTime(selected.closedAt)}` : ''}.
                  Reopen to continue the conversation.
                </p>
              ) : (
                <form onSubmit={(e) => void handleSend(e)} style={{ display: 'grid', gap: '0.65rem' }}>
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value.slice(0, 2000))}
                    rows={3}
                    placeholder="Reply to the user…"
                    disabled={busy}
                    style={{
                      width: '100%',
                      resize: 'vertical',
                      borderRadius: '10px',
                      border: '1px solid #c9dcb8',
                      padding: '0.75rem 0.9rem',
                      font: 'inherit',
                    }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="submit"
                      className="dt-btn dt-btn-primary"
                      disabled={busy || !draft.trim()}
                    >
                      {busy ? 'Sending…' : 'Send reply'}
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </section>
    </>
  )
}
