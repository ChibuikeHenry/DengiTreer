import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import ProfileAvatar from '../components/ProfileAvatar'
import { DashIcons } from '../components/DashboardLayout'
import { useAuth } from '../context/AuthContext'
import {
  awaitingFirstReplyMessage,
  chatDisplayName,
  ensureMyFamilyGroupChat,
  getOrCreateDirectChat,
  isAwaitingPeerFirstReply,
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
  const [showGroupInfo, setShowGroupInfo] = useState(false)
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

  useEffect(() => {
    if (!chat || !isFamilyChat(chat)) {
      setShowGroupInfo(false)
    }
  }, [chat])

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

  const sidebarMembers = useMemo(() => {
    const q = query.trim().toLowerCase()
    return members
      .filter((m) => !m.joinedUid || m.joinedUid !== user?.uid)
      .filter((m) => !q || m.displayName.toLowerCase().includes(q))
      .sort((a, b) => {
        const aClaimed = isClaimedTreeMember(a) && Boolean(a.joinedUid)
        const bClaimed = isClaimedTreeMember(b) && Boolean(b.joinedUid)
        if (aClaimed !== bClaimed) return aClaimed ? -1 : 1
        return a.displayName.localeCompare(b.displayName)
      })
  }, [members, query, user?.uid])

  const listItems = useMemo(() => {
    const familyChats = chats.filter((c) => isFamilyChat(c))
    const memberRows = sidebarMembers.map((member) => {
      const canDm =
        isClaimedTreeMember(member) &&
        Boolean(member.joinedUid) &&
        member.chatEnabled !== false
      const existing = chats.find(
        (c) =>
          !isFamilyChat(c) &&
          member.joinedUid &&
          c.participantIds.includes(member.joinedUid),
      )
      return { kind: 'member' as const, member, chat: existing ?? null, canDm }
    })
    return [
      ...familyChats.map((c) => ({ kind: 'family' as const, chat: c })),
      ...memberRows,
    ]
  }, [chats, sidebarMembers])

  const title = chat && user?.uid ? chatDisplayName(chat, user.uid) : ''
  const family = chat ? isFamilyChat(chat) : false
  const isParticipant = Boolean(chat && user?.uid && chat.participantIds.includes(user.uid))
  const awaitingFirstReply = Boolean(
    chat &&
      user?.uid &&
      !family &&
      isAwaitingPeerFirstReply(messages, user.uid),
  )
  const canCompose = Boolean(
    isParticipant && myChatEnabled && (family || peerChatEnabled) && !awaitingFirstReply,
  )
  const composeBlockedNote = !myChatEnabled
    ? 'Chat is turned off in your profile. You cannot send or receive messages.'
    : !family && !peerChatEnabled
      ? `${title || 'This person'} has chat turned off, so they cannot send or receive messages.`
      : awaitingFirstReply
        ? awaitingFirstReplyMessage(title)
        : null

  type FamilyGroupMemberRow = {
    key: string
    uid: string | null
    name: string
    role: string
    isOwner: boolean
    isYou: boolean
    hasAccount: boolean
    photoURL: string | null
    gender: string | null
    treeMember: TreeMember | null
  }

  /** Everyone on the family tree (claimed + pending), plus any orphan chat participants. */
  const groupMembers = useMemo((): FamilyGroupMemberRow[] => {
    if (!chat || !family || !user?.uid) return []
    const ownerUid = chat.treeOwnerUid?.trim() || null
    const rows: FamilyGroupMemberRow[] = []
    const seenKeys = new Set<string>()
    const seenUids = new Set<string>()

    const pushRow = (row: FamilyGroupMemberRow) => {
      if (seenKeys.has(row.key)) return
      if (row.uid && seenUids.has(row.uid)) return
      seenKeys.add(row.key)
      if (row.uid) seenUids.add(row.uid)
      rows.push(row)
    }

    pushRow({
      key: `self:${user.uid}`,
      uid: user.uid,
      name: myName,
      role: ownerUid && ownerUid === user.uid ? 'Tree owner' : 'You',
      isOwner: Boolean(ownerUid && ownerUid === user.uid),
      isYou: true,
      hasAccount: true,
      photoURL: viewerPhotoURL,
      gender: viewerGender,
      treeMember: null,
    })

    for (const treeMember of members) {
      const uid = treeMember.joinedUid?.trim() || null
      const hasAccount = Boolean(uid && isClaimedTreeMember(treeMember))
      const isOwner = Boolean(ownerUid && uid === ownerUid)
      pushRow({
        key: treeMember.id,
        uid,
        name: treeMember.displayName,
        role: isOwner
          ? 'Tree owner'
          : memberRelationshipLabel(treeMember) ??
            treeMemberRoleLabel(treeMember) ??
            'Family member',
        isOwner,
        isYou: Boolean(uid && uid === user.uid),
        hasAccount,
        photoURL: treeMember.photoURL ?? null,
        gender: treeMember.gender ?? null,
        treeMember,
      })
    }

    for (const uid of chat.participantIds) {
      if (seenUids.has(uid)) continue
      const treeMember =
        members.find((m) => m.joinedUid === uid) ??
        (ownerUid && uid === ownerUid
          ? members.find((m) => m.id.startsWith('inviter-') && m.joinedUid === uid)
          : null) ??
        null
      pushRow({
        key: `participant:${uid}`,
        uid,
        name:
          chat.participantNames[uid]?.trim() ||
          treeMember?.displayName ||
          (uid === user.uid ? myName : 'Family member'),
        role:
          uid === user.uid
            ? 'You'
            : ownerUid && uid === ownerUid
              ? 'Tree owner'
              : treeMember
                ? memberRelationshipLabel(treeMember) ??
                  treeMemberRoleLabel(treeMember) ??
                  'Family member'
                : 'Family member',
        isOwner: Boolean(ownerUid && uid === ownerUid),
        isYou: uid === user.uid,
        hasAccount: true,
        photoURL: treeMember?.photoURL ?? (uid === user.uid ? viewerPhotoURL : null),
        gender: treeMember?.gender ?? (uid === user.uid ? viewerGender : null),
        treeMember,
      })
    }

    return rows.sort((a, b) => {
      if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1
      if (a.isYou !== b.isYou) return a.isYou ? -1 : 1
      if (a.hasAccount !== b.hasAccount) return a.hasAccount ? -1 : 1
      return a.name.localeCompare(b.name)
    })
  }, [chat, family, members, user?.uid, myName, viewerPhotoURL, viewerGender])

  const familyGroupCount = groupMembers.length

  async function openDirectChatWithUid(peerUid: string, peerName: string) {
    if (!user?.uid || !peerUid || peerUid === user.uid || startingUid) return
    setStartingUid(peerUid)
    setError('')
    setShowGroupInfo(false)
    try {
      const existing = chats.find(
        (c) => !isFamilyChat(c) && c.participantIds.includes(peerUid),
      )
      const id =
        existing?.id ??
        (await getOrCreateDirectChat({
          myUid: user.uid,
          peerUid,
          myName,
          peerName,
        }))
      navigate(`/home/chat/${encodeURIComponent(id)}`)
    } catch (err) {
      setError(getCallableErrorMessage(err))
    } finally {
      setStartingUid(null)
    }
  }

  async function openMemberChat(member: TreeMember) {
    if (!member.joinedUid) return
    await openDirectChatWithUid(member.joinedUid, member.displayName)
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
            With Chat Status off, you cannot send or receive messages. Turn it on in your profile
            to use Chat again. Older conversations stay saved.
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
            <li className="chat-member-empty">No family members on your tree yet.</li>
          ) : (
            listItems.map((item) => {
              if (item.kind === 'family') {
                const active = item.chat.id === chatId
                const count =
                  item.chat.id === chat?.id && family
                    ? familyGroupCount
                    : Math.max(item.chat.participantIds.length, members.length + 1)
                return (
                  <li key={item.chat.id}>
                    <button
                      type="button"
                      className={`chat-member-row${active ? ' is-active' : ''}`}
                      onClick={() => {
                        setShowGroupInfo(true)
                        navigate(`/home/chat/${encodeURIComponent(item.chat.id)}`)
                      }}
                    >
                      <span className="chat-member-avatar is-family" aria-hidden="true">
                        F
                      </span>
                      <span className="chat-member-meta">
                        <strong>{chatDisplayName(item.chat, user?.uid ?? '')}</strong>
                        <span>
                          Family group · {count} member{count === 1 ? '' : 's'}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              }

              const { member, canDm } = item
              const active =
                Boolean(item.chat && item.chat.id === chatId) ||
                Boolean(chat && member.joinedUid && chat.participantIds.includes(member.joinedUid))
              const role =
                memberRelationshipLabel(member) ?? treeMemberRoleLabel(member) ?? 'Family'
              return (
                <li key={member.id}>
                  <button
                    type="button"
                    className={`chat-member-row${active ? ' is-active' : ''}${canDm ? '' : ' is-pending'}`}
                    disabled={!canDm || startingUid === member.joinedUid}
                    onClick={() => {
                      if (!canDm) return
                      void openMemberChat(member)
                    }}
                    title={canDm ? undefined : 'This relative needs a DengiTree account to chat'}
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
                      <span>{canDm ? role : `${role} · not on DengiTree yet`}</span>
                    </span>
                  </button>
                </li>
              )
            })
          )}
        </ul>
      </aside>

      <div className={`chat-main-stage${family && showGroupInfo ? ' has-group-info' : ''}`}>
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
                <div className="chat-thread-panel-head-main">
                  {family ? (
                    <span className="chat-group-badge" aria-hidden="true">
                      F
                    </span>
                  ) : null}
                  <div>
                    <h2>{title}</h2>
                    {family ? (
                      <button
                        type="button"
                        className="chat-member-count-btn"
                        onClick={() => setShowGroupInfo((open) => !open)}
                      >
                        {familyGroupCount} member
                        {familyGroupCount === 1 ? '' : 's'}
                        <span aria-hidden="true">{showGroupInfo ? ' ▴' : ' ▾'}</span>
                      </button>
                    ) : (
                      <p>Family member</p>
                    )}
                  </div>
                </div>
                {family ? (
                  <div className="chat-group-avatars" aria-hidden="true">
                    {groupMembers.slice(0, 4).map((member) => (
                      <span
                        key={member.key}
                        className={`chat-group-avatar-chip${member.hasAccount ? '' : ' is-pending'}`}
                        title={member.name}
                      >
                        {member.photoURL ? (
                          <img src={member.photoURL} alt="" />
                        ) : (
                          member.name.slice(0, 1).toUpperCase()
                        )}
                      </span>
                    ))}
                    {groupMembers.length > 4 ? (
                      <span className="chat-group-avatar-chip is-more">
                        +{groupMembers.length - 4}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </header>

              {family ? (
                <p className="chat-group-banner">
                  This group includes everyone on your family tree. Relatives without a DengiTree
                  account are listed here and can message once they join. Tap the member count to
                  see the full list.
                </p>
              ) : null}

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

              {awaitingFirstReply ? (
                <div className="chat-waiting-banner" role="status">
                  <span className="chat-waiting-banner-icon" aria-hidden="true">
                    !
                  </span>
                  <div>
                    <strong>Waiting for a response</strong>
                    <p>{awaitingFirstReplyMessage(title)}</p>
                  </div>
                </div>
              ) : null}

              {canCompose ? (
                <form
                  className="chat-compose chat-compose-modern"
                  onSubmit={(e) => void handleSend(e)}
                >
                  <label className="sr-only" htmlFor="chat-message-input">
                    Message
                  </label>
                  <input
                    id="chat-message-input"
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value.slice(0, 2000))}
                    placeholder={family ? 'Message the family group…' : 'Type a message'}
                    disabled={sending}
                    autoComplete="off"
                  />
                  <button type="submit" disabled={sending || !draft.trim()} aria-label="Send">
                    {sending ? '…' : 'Send'}
                  </button>
                </form>
              ) : composeBlockedNote && !awaitingFirstReply ? (
                <p className="chat-compose-disabled" role="status">
                  {composeBlockedNote}
                </p>
              ) : null}
            </>
          )}
        </section>

        {family && showGroupInfo && chat ? (
          <aside className="chat-group-info" aria-label="Family group members">
            <header className="chat-group-info-head">
              <div>
                <h3>Group members</h3>
                <p>
                  {groupMembers.length} people in this family group
                  {chat.treeOwnerUid ? ' · shared tree chat' : ''}
                </p>
              </div>
              <button
                type="button"
                className="chat-group-info-close"
                aria-label="Close group members"
                onClick={() => setShowGroupInfo(false)}
              >
                ✕
              </button>
            </header>

            <ul className="chat-group-member-list">
              {groupMembers.map((member) => (
                <li
                  key={member.key}
                  className={`chat-group-member-row${member.hasAccount ? '' : ' is-pending'}`}
                >
                  <ProfileAvatar
                    photoURL={member.photoURL}
                    name={member.name}
                    gender={member.gender}
                    size="sm"
                  />
                  <div className="chat-group-member-meta">
                    <strong>
                      {member.name}
                      {member.isYou ? ' (you)' : ''}
                    </strong>
                    <span>
                      {member.role}
                      {member.isOwner && !member.isYou ? ' · owns this tree' : ''}
                      {!member.hasAccount ? ' · not on DengiTree yet' : ''}
                    </span>
                  </div>
                  <div className="chat-group-member-actions">
                    {member.treeMember ? (
                      <Link
                        to={`/home/member/${encodeURIComponent(member.treeMember.id)}`}
                        className="chat-group-member-link"
                      >
                        Profile
                      </Link>
                    ) : null}
                    {!member.isYou && member.hasAccount && member.uid ? (
                      <button
                        type="button"
                        className="chat-group-member-dm"
                        disabled={startingUid === member.uid}
                        onClick={() => void openDirectChatWithUid(member.uid!, member.name)}
                      >
                        {startingUid === member.uid ? '…' : 'Chat'}
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </aside>
        ) : null}
      </div>
    </div>
  )
}
