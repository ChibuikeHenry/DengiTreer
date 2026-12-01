import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import ProfileAvatar from '../components/ProfileAvatar'
import { DashIcons } from '../components/DashboardLayout'
import { useAuth } from '../context/AuthContext'
import {
  chatDisplayName,
  ensureMyFamilyGroupChat,
  getOrCreateDirectChat,
  isFamilyChat,
  otherParticipantId,
  participantDisplayName,
  sendChatMessage,
  subscribeChat,
  subscribeChatMessages,
  subscribeMyChats,
  type ChatMessage,
  type ChatSummary,
} from '../lib/chat'
import {
  avatarGenderToneForMember,
  buildTreeAvatarViewer,
  memberRelationshipLabel,
  subscribeTreeMembers,
  treeMemberRoleLabel,
  type TreeMember,
} from '../lib/familyTreeMembers'
import { getCallableErrorMessage } from '../lib/invitations'
import { isClaimedTreeMember } from '../lib/profileClaim'
import {
  fetchUserProfile,
  isChatEnabled,
  profileFullName,
  resolveUserProfileForForm,
} from '../lib/userProfile'

function formatMessageTime(date: Date | null) {
  if (!date) return ''
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export default function ChatPage() {
  const { chatId: chatIdParam } = useParams<{ chatId?: string }>()
  const chatId = chatIdParam ? decodeURIComponent(chatIdParam) : ''
  const navigate = useNavigate()
  const { user } = useAuth()

  const [members, setMembers] = useState<TreeMember[]>([])
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [chat, setChat] = useState<ChatSummary | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [startingUid, setStartingUid] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [myName, setMyName] = useState('You')
  const [myChatEnabled, setMyChatEnabled] = useState(true)
  const [peerChatEnabled, setPeerChatEnabled] = useState(true)
  const [viewerGender, setViewerGender] = useState<string | null>(null)
  const [viewerPhotoURL, setViewerPhotoURL] = useState<string | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!user) return
    let cancelled = false
    void resolveUserProfileForForm(user).then((profile) => {
      if (cancelled) return
      setMyName(profileFullName(profile) || user.displayName?.trim() || 'You')
      setMyChatEnabled(isChatEnabled(profile))
      setViewerGender(profile.gender ?? null)
      setViewerPhotoURL(user.photoURL ?? profile.photoURL ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [user])

  useEffect(() => {
    if (!user?.uid) return
    void ensureMyFamilyGroupChat().catch(() => {})
  }, [user?.uid])

  useEffect(() => {
    if (!user?.uid) return
    return subscribeTreeMembers(user.uid, setMembers)
  }, [user?.uid])

  useEffect(() => {
    if (!user?.uid) {
      setChats([])
      return
    }
    return subscribeMyChats(
      user.uid,
      setChats,
      (err) => setError(err.message),
    )
  }, [user?.uid])

  useEffect(() => {
    if (!chatId || !user?.uid) {
      setChat(null)
      return
    }
    setError('')
    return subscribeChat(
      chatId,
      (next) => {
        setChat(next)
        if (next && !next.participantIds.includes(user.uid)) {
          setError('You do not have access to this chat.')
        }
      },
      (err) => setError(err.message),
    )
  }, [chatId, user?.uid])

  useEffect(() => {
    if (!chatId || !user?.uid) {
      setMessages([])
      return
    }
    return subscribeChatMessages(chatId, setMessages, (err) => setError(err.message))
  }, [chatId, user?.uid])

  useEffect(() => {
    if (!chat || !user?.uid || isFamilyChat(chat)) {
      setPeerChatEnabled(true)
      return
    }
    const peerUid = otherParticipantId(chat, user.uid)
    if (!peerUid) {
      setPeerChatEnabled(true)
      return
    }
    let cancelled = false
    void fetchUserProfile(peerUid)
      .then((profile) => {
        if (!cancelled) setPeerChatEnabled(isChatEnabled(profile))
      })
      .catch(() => {
        if (!cancelled) setPeerChatEnabled(true)
      })
    return () => {
      cancelled = true
    }
  }, [chat, user?.uid])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, chatId])

  const avatarViewer = useMemo(
    () =>
      buildTreeAvatarViewer({
        uid: user?.uid ?? null,
        gender: viewerGender,
        photoURL: viewerPhotoURL,
        displayName: myName,
        positionLabel: null,
      }),
    [user?.uid, viewerGender, viewerPhotoURL, myName],
  )

  const chatableMembers = useMemo(() => {
    const q = query.trim().toLowerCase()
    return members
      .filter((m) => isClaimedTreeMember(m) && m.joinedUid && m.joinedUid !== user?.uid && m.chatEnabled !== false)
      .filter((m) => !q || m.displayName.toLowerCase().includes(q))
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
  }, [members, query, user?.uid])

  const listItems = useMemo(() => {
    const familyChats = chats.filter((c) => isFamilyChat(c))
    const memberRows = chatableMembers.map((member) => {
      const existing = chats.find(
        (c) =>
          !isFamilyChat(c) &&
          member.joinedUid &&
          c.participantIds.includes(member.joinedUid),
      )
      return { kind: 'member' as const, member, chat: existing ?? null }
    })
    return [
      ...familyChats.map((c) => ({ kind: 'family' as const, chat: c })),
      ...memberRows,
    ]
  }, [chats, chatableMembers])

  const title = chat && user?.uid ? chatDisplayName(chat, user.uid) : ''
  const family = chat ? isFamilyChat(chat) : false
  const isParticipant = Boolean(chat && user?.uid && chat.participantIds.includes(user.uid))
  const canCompose = Boolean(isParticipant && myChatEnabled && (family || peerChatEnabled))
  const composeBlockedNote = !myChatEnabled
    ? 'Chat is turned off in your profile. You can still read this conversation.'
    : !family && !peerChatEnabled
      ? `${title || 'This person'} has chat turned off. You can still read this conversation.`
      : null

  async function openMemberChat(member: TreeMember) {
    if (!user?.uid || !member.joinedUid || startingUid) return
    setStartingUid(member.joinedUid)
    setError('')
    try {
      const existing = chats.find(
        (c) => !isFamilyChat(c) && c.participantIds.includes(member.joinedUid!),
      )
      const id =
        existing?.id ??
        (await getOrCreateDirectChat({
          myUid: user.uid,
          peerUid: member.joinedUid,
          myName,
          peerName: member.displayName,
        }))
      navigate(`/home/chat/${encodeURIComponent(id)}`)
    } catch (err) {
      setError(getCallableErrorMessage(err))
    } finally {
      setStartingUid(null)
    }
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault()
    if (!user?.uid || !chatId || sending || !canCompose) return
    const text = draft.trim()
    if (!text) return
    setSending(true)
    setError('')
    try {
      await sendChatMessage(chatId, user.uid, text)
      setDraft('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.')
    } finally {
      setSending(false)
    }
  }

  if (!myChatEnabled) {
    return (
      <div className="chat-workspace chat-workspace-disabled">
        <div className="messages-empty-card">
          <h1>Chat is turned off</h1>
          <p className="messages-empty-hint">
            Enable chat in your profile to message family members. Existing conversations stay
            available after you turn chat back on.
          </p>
          <Link to="/home/profile" className="messages-empty-link">
            Open profile
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="chat-workspace">
      <aside className="chat-sidebar-panel" aria-label="Family members">
        <h1>Family Members</h1>
        <label className="chat-member-search">
          <span className="sr-only">Search family members</span>
          <span className="chat-member-search-icon" aria-hidden="true">
            {DashIcons.search()}
          </span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search family members..."
          />
        </label>

        <ul className="chat-member-list">
          {listItems.length === 0 ? (
            <li className="chat-member-empty">No claimed family members to chat with yet.</li>
          ) : (
            listItems.map((item) => {
              if (item.kind === 'family') {
                const active = item.chat.id === chatId
                return (
                  <li key={item.chat.id}>
                    <button
                      type="button"
                      className={`chat-member-row${active ? ' is-active' : ''}`}
                      onClick={() =>
                        navigate(`/home/chat/${encodeURIComponent(item.chat.id)}`)
                      }
                    >
                      <span className="chat-member-avatar is-family" aria-hidden="true">
                        F
                      </span>
                      <span className="chat-member-meta">
                        <strong>{chatDisplayName(item.chat, user?.uid ?? '')}</strong>
                        <span>Family group</span>
                      </span>
                    </button>
                  </li>
                )
              }

              const { member } = item
              const active =
                Boolean(item.chat && item.chat.id === chatId) ||
                Boolean(chat && member.joinedUid && chat.participantIds.includes(member.joinedUid))
              const role =
                memberRelationshipLabel(member) ?? treeMemberRoleLabel(member) ?? 'Family'
              return (
                <li key={member.id}>
                  <button
                    type="button"
                    className={`chat-member-row${active ? ' is-active' : ''}`}
                    disabled={startingUid === member.joinedUid}
                    onClick={() => void openMemberChat(member)}
                  >
                    <ProfileAvatar
                      photoURL={member.photoURL}
                      name={member.displayName}
                      gender={member.gender}
                      genderTone={avatarGenderToneForMember(member, avatarViewer)}
                      size="sm"
                      className="chat-member-avatar-img"
                    />
                    <span className="chat-member-meta">
                      <strong>{member.displayName}</strong>
                      <span>{role}</span>
                    </span>
                  </button>
                </li>
              )
            })
          )}
        </ul>
      </aside>

      <section className="chat-thread-panel">
        {error ? (
          <p className="modal-form-error" role="alert">
            {error}
          </p>
        ) : null}

        {!chatId ? (
          <div className="chat-thread-empty">
            <p>Select a family member to start chatting.</p>
          </div>
        ) : !chat ? (
          <p className="messages-empty">Loading chat…</p>
        ) : (
          <>
            <header className="chat-thread-panel-head">
              <div>
                <h2>{title}</h2>
                <p>{family ? `${chat.participantIds.length} members` : 'Family member'}</p>
              </div>
            </header>

            <div className="chat-thread-messages" role="log" aria-live="polite">
              {messages.length === 0 ? (
                <p className="messages-empty">
                  {family
                    ? 'No chats yet. Say hello to your family.'
                    : `No chats yet. Say hello to ${title}.`}
                </p>
              ) : (
                messages.map((message) => {
                  const mine = message.senderId === user?.uid
                  const senderLabel = participantDisplayName(chat, message.senderId)
                  return (
                    <div
                      key={message.id}
                      className={`chat-bubble-row${mine ? ' is-mine' : ''}`}
                    >
                      <div className={`chat-bubble${mine ? ' is-mine' : ''}`}>
                        {family && !mine ? (
                          <span className="chat-bubble-sender">{senderLabel}</span>
                        ) : null}
                        <p>{message.text}</p>
                        <time dateTime={message.createdAt?.toISOString()}>
                          {formatMessageTime(message.createdAt)}
                        </time>
                      </div>
                    </div>
                  )
                })
              )}
              <div ref={bottomRef} />
            </div>

            {canCompose ? (
              <form className="chat-compose chat-compose-modern" onSubmit={(e) => void handleSend(e)}>
                <label className="sr-only" htmlFor="chat-message-input">
                  Message
                </label>
                <input
                  id="chat-message-input"
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value.slice(0, 2000))}
                  placeholder="Type a message"
                  disabled={sending}
                  autoComplete="off"
                />
                <button type="submit" disabled={sending || !draft.trim()} aria-label="Send">
                  {sending ? '…' : 'Send'}
                </button>
              </form>
            ) : composeBlockedNote ? (
              <p className="chat-compose-disabled" role="status">
                {composeBlockedNote}
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  )
}
