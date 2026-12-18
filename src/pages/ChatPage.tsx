import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import ProfileAvatar from '../components/ProfileAvatar'
import { DashIcons } from '../components/DashboardLayout'
import { useAuth } from '../context/AuthContext'
import {
  awaitingFirstReplyMessage,
  chatDisplayName,
  ensureMyFamilyGroupChat,
  directChatId,
  isAwaitingPeerFirstReply,
  isBroadcastChat,
  isFamilyChat,
  isPendingPeerId,
  otherParticipantId,
  participantDisplayName,
  PENDING_PEER_PREFIX,
  pendingPeerId,
  PLATFORM_BROADCAST_CHAT_ID,
  sendChatMessage,
  sendDirectChatMessage,
  subscribeChat,
  subscribeChatMessages,
  subscribeMyChats,
  subscribePlatformBroadcast,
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
import { isClaimedTreeMember } from '../lib/profileClaim'
import {
  fetchUserProfile,
  isChatEnabled,
  profileFullName,
  resolveUserProfileForForm,
} from '../lib/userProfile'

function pendingChatId(myUid: string, inviteToken: string) {
  return directChatId(myUid, pendingPeerId(inviteToken))
}

function formatMessageTime(date: Date | null) {
  if (!date) return ''
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export default function ChatPage() {
  const { chatId: chatIdParam } = useParams<{ chatId?: string }>()
  const chatId = chatIdParam ? decodeURIComponent(chatIdParam).trim() : ''
  const navigate = useNavigate()
  const { user } = useAuth()
  const viewingBroadcast = isBroadcastChat(chatId)

  const [members, setMembers] = useState<TreeMember[]>([])
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [broadcastChat, setBroadcastChat] = useState<ChatSummary | null>(null)
  const [chat, setChat] = useState<ChatSummary | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [myName, setMyName] = useState('You')
  const [myChatEnabled, setMyChatEnabled] = useState(true)
  const [peerChatEnabled, setPeerChatEnabled] = useState(true)
  const [viewerGender, setViewerGender] = useState<string | null>(null)
  const [viewerPhotoURL, setViewerPhotoURL] = useState<string | null>(null)
  const [showGroupInfo, setShowGroupInfo] = useState(false)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!chatId) return
    document.documentElement.classList.add('chat-thread-open')
    return () => document.documentElement.classList.remove('chat-thread-open')
  }, [chatId])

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
    return subscribeMyChats(user.uid, setChats, () => {
      // Private chat list errors must not block announcements.
    })
  }, [user?.uid])

  useEffect(() => {
    if (!user?.uid) {
      setBroadcastChat(null)
      return
    }
    return subscribePlatformBroadcast(
      (next) => {
        setBroadcastChat(next)
      },
      () => {
        // Keep the pinned announcements row even if the doc listen flaps on refresh.
      },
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
        // Announcements are public to every signed-in user (empty participantIds).
        if (viewingBroadcast || (next != null && isBroadcastChat(next))) {
          setError('')
          return
        }
        // Pending invite thread: chat doc may not exist until the first message is sent.
        if (!next && chatId.includes(`_${PENDING_PEER_PREFIX}`)) {
          setError('')
          return
        }
        if (next && !next.participantIds.includes(user.uid)) {
          setError('You do not have access to this chat.')
          return
        }
        setError('')
      },
      (err) => {
        if (viewingBroadcast || chatId.includes(`_${PENDING_PEER_PREFIX}`)) {
          // Missing pending chat doc is expected before the first send.
          setError('')
          return
        }
        setError(err.message)
      },
    )
  }, [chatId, user?.uid, viewingBroadcast])

  useEffect(() => {
    if (!chatId || !user?.uid) {
      setMessages([])
      return
    }
    return subscribeChatMessages(
      chatId,
      (next) => {
        setMessages(next)
        if (viewingBroadcast) setError('')
      },
      (err) => {
        if (viewingBroadcast) {
          setError(
            'Could not load announcements right now. Refresh once — every member can read these.',
          )
          return
        }
        setError(err.message)
      },
    )
  }, [chatId, user?.uid, viewingBroadcast])

  useEffect(() => {
    if (!chat || !user?.uid || isFamilyChat(chat) || isBroadcastChat(chat) || viewingBroadcast) {
      setPeerChatEnabled(true)
      return
    }
    const peerUid = otherParticipantId(chat, user.uid)
    if (!peerUid || isPendingPeerId(peerUid)) {
      // Not-yet-joined relatives can still receive the first message.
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
  }, [chat, user?.uid, viewingBroadcast])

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
      const pendingId =
        member.id && !member.id.startsWith('inviter-') ? pendingPeerId(member.id) : ''
      // Claimed or not-yet-joined relatives can receive a first DM (one message until reply).
      const canDm =
        member.chatEnabled !== false &&
        (Boolean(member.joinedUid) || Boolean(pendingId)) &&
        !member.id.startsWith('inviter-')
      const existing = chats.find((c) => {
        if (isFamilyChat(c) || isBroadcastChat(c)) return false
        if (member.joinedUid && c.participantIds.includes(member.joinedUid)) return true
        if (pendingId && c.participantIds.includes(pendingId)) return true
        if (c.pendingInviteToken && c.pendingInviteToken === member.id) return true
        return false
      })
      return { kind: 'member' as const, member, chat: existing ?? null, canDm }
    })
    // Always pin announcements — channel is public to signed-in users even before
    // the first snapshot resolves (and even if the chat doc listen briefly fails).
    const broadcastRow = [
      {
        kind: 'broadcast' as const,
        chat:
          broadcastChat ??
          ({
            id: PLATFORM_BROADCAST_CHAT_ID,
            type: 'broadcast' as const,
            title: 'DengiTree Announcements',
            treeOwnerUid: null,
            requesterUid: null,
            pendingInviteToken: null,
            participantIds: [],
            participantNames: {},
            lastMessage: '',
            lastMessageAt: null,
            updatedAt: null,
          } satisfies ChatSummary),
      },
    ]
    return [
      ...broadcastRow,
      ...familyChats.map((c) => ({ kind: 'family' as const, chat: c })),
      ...memberRows,
    ]
  }, [broadcastChat, chats, sidebarMembers])

  const pendingThreadMember =
    user?.uid && chatId
      ? sidebarMembers.find((m) => {
          if (m.id.startsWith('inviter-')) return false
          if (!m.joinedUid && chatId === pendingChatId(user.uid, m.id)) return true
          if (m.joinedUid && chatId === directChatId(user.uid, m.joinedUid)) return true
          return false
        })
      : undefined
  const title =
    viewingBroadcast || (chat != null && isBroadcastChat(chat))
      ? chat?.title?.trim() || 'DengiTree Announcements'
      : pendingThreadMember
        ? pendingThreadMember.displayName
        : chat && user?.uid
          ? chatDisplayName(chat, user.uid)
          : ''
  const family = chat ? isFamilyChat(chat) : false
  const broadcast = viewingBroadcast || (chat != null && isBroadcastChat(chat))
  const isParticipant = Boolean(
    broadcast ||
      pendingThreadMember ||
      (chat && user?.uid && chat.participantIds.includes(user.uid)) ||
      // Deterministic direct-chat URLs are owned by the signed-in user.
      (user?.uid && chatId.startsWith(`${user.uid}_`)) ||
      (user?.uid && chatId.endsWith(`_${user.uid}`)),
  )
  const awaitingFirstReply = Boolean(
    chat &&
      user?.uid &&
      !family &&
      !broadcast &&
      isAwaitingPeerFirstReply(messages, user.uid),
  )
  const canCompose = Boolean(
    !broadcast &&
      isParticipant &&
      myChatEnabled &&
      (family || peerChatEnabled || Boolean(pendingThreadMember) || Boolean(chatId && !family && !broadcast)) &&
      !awaitingFirstReply,
  )
  const composeBlockedNote = broadcast
    ? 'Announcements from DengiTree are read-only. Only admins can post here.'
    : !myChatEnabled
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

  function openDirectChatWithUid(peerUid: string, _peerName: string) {
    if (!user?.uid || !peerUid || peerUid === user.uid) return
    setError('')
    setShowGroupInfo(false)
    const existing = chats.find(
      (c) => !isFamilyChat(c) && !isBroadcastChat(c) && c.participantIds.includes(peerUid),
    )
    const id = existing?.id ?? directChatId(user.uid, peerUid)
    navigate(`/home/chat/${encodeURIComponent(id)}`)
  }

  function openMemberChat(member: TreeMember) {
    if (!user?.uid) return
    if (member.id.startsWith('inviter-')) return
    const peerKey = member.joinedUid?.trim() || pendingPeerId(member.id)
    if (!peerKey) return

    setError('')
    setShowGroupInfo(false)

    const existing = chats.find((c) => {
      if (isFamilyChat(c) || isBroadcastChat(c)) return false
      if (member.joinedUid && c.participantIds.includes(member.joinedUid)) return true
      const pendingId = pendingPeerId(member.id)
      if (pendingId && c.participantIds.includes(pendingId)) return true
      if (c.pendingInviteToken && c.pendingInviteToken === member.id) return true
      return false
    })
    // Always navigate immediately — first Send creates the chat via callable.
    const id =
      existing?.id ||
      (member.joinedUid
        ? directChatId(user.uid, member.joinedUid)
        : pendingChatId(user.uid, member.id))
    navigate(`/home/chat/${encodeURIComponent(id)}`)
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault()
    if (!user?.uid || sending || !canCompose) return
    const text = draft.trim()
    if (!text) return
    setSending(true)
    setError('')
    try {
      if (family || broadcast) {
        if (!chatId) return
        await sendChatMessage(chatId, user.uid, text)
        setDraft('')
        return
      }

      // All 1:1 DMs (joined or invite-pending) go through the callable.
      const selectedMember =
        sidebarMembers.find((m) => {
          if (m.id.startsWith('inviter-')) return false
          if (m.joinedUid && chatId === directChatId(user.uid, m.joinedUid)) return true
          if (!m.joinedUid && chatId === pendingChatId(user.uid, m.id)) return true
          const pendingId = pendingPeerId(m.id)
          if (chat?.participantIds.includes(pendingId)) return true
          if (m.joinedUid && chat?.participantIds.includes(m.joinedUid)) return true
          if (chat?.pendingInviteToken === m.id) return true
          return false
        }) || null

      const peerUid =
        selectedMember?.joinedUid?.trim() ||
        (selectedMember ? pendingPeerId(selectedMember.id) : '') ||
        (chat ? otherParticipantId(chat, user.uid) : '') ||
        ''

      if (!peerUid) {
        setError('Choose someone to message.')
        return
      }

      const result = await sendDirectChatMessage({
        text,
        peerUid,
        peerName: selectedMember?.displayName || title || 'Family member',
        myName,
        inviteToken: selectedMember?.id || chat?.pendingInviteToken || null,
      })
      setDraft('')
      if (result.chatId && result.chatId !== chatId) {
        navigate(`/home/chat/${encodeURIComponent(result.chatId)}`)
      }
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
    <div className={`chat-workspace${chatId ? ' has-thread' : ' is-list'}`}>
      <aside className="chat-sidebar-panel" aria-label="Family members">
        <header className="chat-sidebar-head">
          <h1>Chats</h1>
        </header>
        <label className="chat-member-search">
          <span className="sr-only">Search family members</span>
          <span className="chat-member-search-icon" aria-hidden="true">
            {DashIcons.search()}
          </span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats"
          />
        </label>

        <ul className="chat-member-list">
          {listItems.length === 0 ? (
            <li className="chat-member-empty">No family members on your tree yet.</li>
          ) : (
            listItems.map((item) => {
              if (item.kind === 'broadcast') {
                const active = item.chat.id === chatId
                return (
                  <li key={item.chat.id}>
                    <button
                      type="button"
                      className={`chat-member-row${active ? ' is-active' : ''}`}
                      onClick={() => {
                        setShowGroupInfo(false)
                        navigate(`/home/chat/${encodeURIComponent(item.chat.id)}`)
                      }}
                    >
                      <span className="chat-member-avatar is-family" aria-hidden="true">
                        DT
                      </span>
                      <span className="chat-member-meta">
                        <strong>{chatDisplayName(item.chat, user?.uid ?? '')}</strong>
                        <span>
                          {item.chat.lastMessage?.trim()
                            ? item.chat.lastMessage
                            : 'Official announcements'}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              }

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
              const pendingId = pendingPeerId(member.id)
              const active =
                Boolean(item.chat && item.chat.id === chatId) ||
                Boolean(
                  user?.uid &&
                    (member.joinedUid
                      ? chatId === directChatId(user.uid, member.joinedUid)
                      : chatId === pendingChatId(user.uid, member.id)),
                ) ||
                Boolean(
                  chat &&
                    ((member.joinedUid && chat.participantIds.includes(member.joinedUid)) ||
                      (pendingId && chat.participantIds.includes(pendingId))),
                )
              const role =
                memberRelationshipLabel(member) ?? treeMemberRoleLabel(member) ?? 'Family'
              const claimed = isClaimedTreeMember(member) && Boolean(member.joinedUid)
              return (
                <li key={member.id}>
                  <button
                    type="button"
                    className={`chat-member-row${active ? ' is-active' : ''}${canDm ? '' : ' is-disabled'}`}
                    disabled={!canDm}
                    onClick={() => {
                      if (!canDm) return
                      openMemberChat(member)
                    }}
                    title={
                      canDm
                        ? claimed
                          ? undefined
                          : 'Send a first message — they can reply after joining DengiTree'
                        : 'This relative cannot be messaged yet'
                    }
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
                      <span>
                        {claimed
                          ? role
                          : canDm
                            ? `${role} · invite pending · 1st message OK`
                            : `${role} · not on DengiTree yet`}
                      </span>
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
          ) : !chat &&
            !viewingBroadcast &&
            !pendingThreadMember &&
            !(user?.uid && (chatId.startsWith(`${user.uid}_`) || chatId.endsWith(`_${user.uid}`))) ? (
            <p className="messages-empty">Loading chat…</p>
          ) : (
            <>
              <header className="chat-thread-panel-head">
                <div className="chat-thread-panel-head-main">
                  <button
                    type="button"
                    className="chat-thread-back"
                    aria-label="Back to chats"
                    onClick={() => {
                      setShowGroupInfo(false)
                      navigate('/home/chat')
                    }}
                  >
                    ←
                  </button>
                  {family || broadcast ? (
                    <span className="chat-group-badge" aria-hidden="true">
                      {broadcast ? 'DT' : 'F'}
                    </span>
                  ) : null}
                  <div>
                    <h2>
                      {title ||
                        pendingThreadMember?.displayName ||
                        (viewingBroadcast ? 'DengiTree Announcements' : '')}
                    </h2>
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
                    ) : broadcast ? (
                      <p>Official DengiTree announcements</p>
                    ) : pendingThreadMember && !pendingThreadMember.joinedUid ? (
                      <p>Invite pending · you can send 1 message until they reply</p>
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
                    const mine = !broadcast && message.senderId === user?.uid
                    // Broadcasts always show the brand, never the posting admin's name.
                    const senderLabel = broadcast
                      ? 'DengiTree Announcements'
                      : message.senderLabel?.trim() ||
                        (chat
                          ? participantDisplayName(chat, message.senderId, 'DengiTree Admin')
                          : 'DengiTree Admin')
                    return (
                      <div
                        key={message.id}
                        className={`chat-bubble-row${mine ? ' is-mine' : ''}`}
                      >
                        <div className={`chat-bubble${mine ? ' is-mine' : ''}`}>
                          {(family || broadcast) && !mine ? (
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
                        onClick={() => openDirectChatWithUid(member.uid!, member.name)}
                      >
                        Chat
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
