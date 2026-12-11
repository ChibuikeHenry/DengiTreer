import {
  addDoc,
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from './firebase'
import { fetchUserProfile, isChatEnabled } from './userProfile'

async function assertUserCanChat(uid: string, as: 'you' | 'them' = 'you') {
  const profile = await fetchUserProfile(uid)
  if (!isChatEnabled(profile)) {
    throw new Error(
      as === 'you'
        ? 'Chat is turned off in your profile. Turn Chat Status on to send or receive messages.'
        : 'This person has chat turned off, so they cannot send or receive messages.',
    )
  }
}

export type ChatType = 'direct' | 'family' | 'broadcast' | 'support'

export const PLATFORM_BROADCAST_CHAT_ID = 'platform_broadcast'

export type ChatSummary = {
  id: string
  type: ChatType
  title: string
  treeOwnerUid: string | null
  /** Ticket requester for support chats */
  requesterUid: string | null
  /** Invitation token when the peer has not joined DengiTree yet. */
  pendingInviteToken: string | null
  participantIds: string[]
  participantNames: Record<string, string>
  lastMessage: string
  lastMessageAt: Date | null
  updatedAt: Date | null
}

export type ChatMessage = {
  id: string
  text: string
  senderId: string
  senderLabel: string | null
  /** support | system when set by support ticket flows */
  kind: string | null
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

function asStringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {}
  const out: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'string' && entry.trim()) out[key] = entry.trim()
  }
  return out
}

export function directChatId(uidA: string, uidB: string) {
  return [uidA.trim(), uidB.trim()].filter(Boolean).sort().join('_')
}

/** Peer key for relatives who have not joined DengiTree yet (invitation token). */
export const PENDING_PEER_PREFIX = 'inv_'
/** Older pending-peer prefix (colon broke some clients / rules edge cases). */
export const LEGACY_PENDING_PEER_PREFIX = 'invite:'

export function pendingPeerId(inviteToken: string) {
  const token = inviteToken.trim()
  if (!token) return ''
  if (token.startsWith(PENDING_PEER_PREFIX) || token.startsWith(LEGACY_PENDING_PEER_PREFIX)) {
    return token.startsWith(LEGACY_PENDING_PEER_PREFIX)
      ? `${PENDING_PEER_PREFIX}${token.slice(LEGACY_PENDING_PEER_PREFIX.length)}`
      : token
  }
  return `${PENDING_PEER_PREFIX}${token}`
}

export function isPendingPeerId(peerId: string | null | undefined) {
  const id = String(peerId ?? '')
  return id.startsWith(PENDING_PEER_PREFIX) || id.startsWith(LEGACY_PENDING_PEER_PREFIX)
}

export function inviteTokenFromPeerId(peerId: string) {
  if (peerId.startsWith(PENDING_PEER_PREFIX)) return peerId.slice(PENDING_PEER_PREFIX.length).trim()
  if (peerId.startsWith(LEGACY_PENDING_PEER_PREFIX)) {
    return peerId.slice(LEGACY_PENDING_PEER_PREFIX.length).trim()
  }
  return ''
}

export function isFamilyChat(chat: Pick<ChatSummary, 'type' | 'id'>) {
  return chat.type === 'family' || chat.id.startsWith('family_')
}

export function isBroadcastChat(
  chat: Pick<ChatSummary, 'type' | 'id' | 'title'> | string,
) {
  if (typeof chat === 'string') {
    const id = chat.trim()
    return id === PLATFORM_BROADCAST_CHAT_ID || id.startsWith('platform_broadcast')
  }
  const id = String(chat.id ?? '').trim()
  return (
    chat.type === 'broadcast' ||
    id === PLATFORM_BROADCAST_CHAT_ID ||
    id.startsWith('platform_broadcast') ||
    String(chat.title ?? '')
      .trim()
      .toLowerCase() === 'dengitree announcements'
  )
}

export function isSupportChat(chat: Pick<ChatSummary, 'type' | 'id'> | string) {
  if (typeof chat === 'string') return chat.startsWith('support_')
  return chat.type === 'support' || chat.id.startsWith('support_')
}

export function otherParticipantId(chat: Pick<ChatSummary, 'participantIds'>, myUid: string) {
  return chat.participantIds.find((id) => id !== myUid) ?? null
}

export function chatPeerName(
  chat: Pick<ChatSummary, 'participantIds' | 'participantNames'>,
  myUid: string,
  fallback = 'Family member',
) {
  const peerId = otherParticipantId(chat, myUid)
  if (!peerId) return fallback
  return chat.participantNames[peerId]?.trim() || fallback
}

export function chatDisplayName(
  chat: Pick<ChatSummary, 'type' | 'id' | 'title' | 'participantIds' | 'participantNames'>,
  myUid: string,
) {
  if (isBroadcastChat(chat)) {
    return chat.title.trim() || 'DengiTree Announcements'
  }
  if (isSupportChat(chat)) {
    return chat.title.trim() || 'Support'
  }
  if (isFamilyChat(chat)) {
    return chat.title.trim() || 'Family group'
  }
  return chatPeerName(chat, myUid)
}

export function participantDisplayName(
  chat: Pick<ChatSummary, 'participantNames'>,
  senderId: string,
  fallback = 'Family member',
) {
  return chat.participantNames[senderId]?.trim() || fallback
}

/** First direct conversation: only one outbound message until the other person replies. */
export function isAwaitingPeerFirstReply(
  messages: Pick<ChatMessage, 'senderId'>[],
  myUid: string,
) {
  const uid = myUid.trim()
  if (!uid || messages.length === 0) return false
  let mine = 0
  let theirs = 0
  for (const message of messages) {
    if (message.senderId === uid) mine += 1
    else if (message.senderId) theirs += 1
  }
  return mine >= 1 && theirs === 0
}

export function awaitingFirstReplyMessage(peerName: string) {
  const name = peerName.trim() || 'them'
  return `You can't send another message until ${name} replies to your first message.`
}

export async function getOrCreateDirectChat(options: {
  myUid: string
  peerUid: string
  myName: string
  peerName: string
  /** When set, prefer/reuse the pending invite chat if the peer has not joined yet. */
  inviteToken?: string | null
}) {
  const myUid = options.myUid.trim()
  const peerUid = options.peerUid.trim()
  const inviteToken = options.inviteToken?.trim() || inviteTokenFromPeerId(peerUid) || ''
  const peerIsPending = isPendingPeerId(peerUid) || Boolean(inviteToken && peerUid === pendingPeerId(inviteToken))
  if (!myUid || !peerUid) throw new Error('Both people are required to start a chat.')
  if (myUid === peerUid) throw new Error('You cannot start a chat with yourself.')

  await assertUserCanChat(myUid, 'you')
  // Not-yet-joined relatives can still receive the first message.
  if (!peerIsPending) {
    await assertUserCanChat(peerUid, 'them')
  }

  // Prefer an existing pending chat for this invite before opening a uid-uid thread.
  if (inviteToken && !peerIsPending) {
    const pendingId = directChatId(myUid, pendingPeerId(inviteToken))
    const pendingRef = doc(db, 'chats', pendingId)
    const pendingSnap = await getDoc(pendingRef)
    if (pendingSnap.exists()) {
      await setDoc(
        pendingRef,
        {
          participantIds: [myUid, peerUid].sort(),
          participantNames: {
            [myUid]: options.myName.trim() || 'You',
            [peerUid]: options.peerName.trim() || 'Family member',
          },
          pendingInviteToken: inviteToken,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      )
      return pendingId
    }
  }

  const chatId = directChatId(myUid, peerUid)
  const ref = doc(db, 'chats', chatId)
  const snap = await getDoc(ref)
  const myName = options.myName.trim() || 'You'
  const peerName = options.peerName.trim() || 'Family member'

  if (!snap.exists()) {
    await setDoc(ref, {
      type: 'direct',
      participantIds: [myUid, peerUid].sort(),
      participantNames: {
        [myUid]: myName,
        [peerUid]: peerName,
      },
      pendingInviteToken: peerIsPending ? inviteToken || inviteTokenFromPeerId(peerUid) || null : null,
      lastMessage: '',
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: myUid,
    })
  } else {
    await setDoc(
      ref,
      {
        participantNames: {
          [myUid]: myName,
          [peerUid]: peerName,
        },
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    )
  }

  return chatId
}

const ensureMyFamilyGroupChatFn = httpsCallable<
  Record<string, never>,
  { ok: boolean; chatId: string | null; treeOwnerUid: string }
>(functions, 'ensureMyFamilyGroupChat')

export async function ensureMyFamilyGroupChat() {
  const result = await ensureMyFamilyGroupChatFn({})
  return result.data
}

const sendDirectChatMessageFn = httpsCallable<
  {
    text: string
    peerUid?: string
    peerName?: string
    myName?: string
    inviteToken?: string | null
  },
  { ok: boolean; chatId: string; messageId: string; pending?: boolean }
>(functions, 'sendDirectChatMessage')

/** Reliable path for 1:1 DMs (including not-yet-joined relatives). */
export async function sendDirectChatMessage(options: {
  text: string
  peerUid: string
  peerName: string
  myName: string
  inviteToken?: string | null
}) {
  try {
    const result = await sendDirectChatMessageFn({
      text: options.text,
      peerUid: options.peerUid,
      peerName: options.peerName,
      myName: options.myName,
      inviteToken: options.inviteToken ?? null,
    })
    return result.data
  } catch (err) {
    if (err instanceof Error && err.message) {
      throw new Error(err.message.replace(/^Firebase:\s*/i, '').replace(/\s*\([^)]*\)\s*$/, ''))
    }
    throw new Error('Could not send message.')
  }
}

export async function sendChatMessage(chatId: string, senderId: string, text: string) {
  const trimmed = text.trim()
  if (!trimmed) throw new Error('Type a message first.')
  if (trimmed.length > 2000) throw new Error('Chats can be up to 2,000 characters.')

  const chatRef = doc(db, 'chats', chatId)
  const chatSnap = await getDoc(chatRef)
  if (!chatSnap.exists()) throw new Error('This chat was not found.')

  const data = chatSnap.data() as Record<string, unknown>
  const type: ChatType =
    data.type === 'broadcast' || chatId === PLATFORM_BROADCAST_CHAT_ID
      ? 'broadcast'
      : data.type === 'support' || chatId.startsWith('support_')
        ? 'support'
        : data.type === 'family' || chatId.startsWith('family_')
          ? 'family'
          : 'direct'
  if (type === 'broadcast') {
    throw new Error('Only DengiTree admins can post announcements.')
  }

  const participantIds = Array.isArray(data.participantIds)
    ? data.participantIds.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
    : []
  const peerUid = participantIds.find((id) => id !== senderId) || ''
  const pendingToken =
    (typeof data.pendingInviteToken === 'string' && data.pendingInviteToken.trim()) ||
    inviteTokenFromPeerId(peerUid) ||
    ''

  // Direct chats (including pending invites) go through the callable so create/send
  // is not blocked by client Firestore rules edge cases.
  if (type === 'direct') {
    const names = asStringMap(data.participantNames)
    await sendDirectChatMessage({
      text: trimmed,
      peerUid: peerUid || pendingPeerId(pendingToken),
      peerName: (peerUid && names[peerUid]) || 'Family member',
      myName: names[senderId] || 'You',
      inviteToken: pendingToken || null,
    })
    return
  }

  if (type !== 'support') {
    await assertUserCanChat(senderId, 'you')
  }

  if (!participantIds.includes(senderId)) {
    throw new Error('You do not have access to this chat.')
  }

  const messagePayload: Record<string, unknown> = {
    text: trimmed,
    senderId,
    createdAt: serverTimestamp(),
  }
  if (type === 'support') {
    // Ticket-owner replies from the user app are always tagged as user messages
    // so they stay distinct from admin replies (kind: 'support') even when the
    // same account is both requester and admin.
    messagePayload.kind = 'user'
  }

  await addDoc(collection(db, 'chats', chatId, 'messages'), messagePayload)
  await updateDoc(chatRef, {
    lastMessage: trimmed.slice(0, 240),
    lastMessageAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
}

function mapChatDoc(id: string, data: Record<string, unknown>): ChatSummary {
  const participantIds = Array.isArray(data.participantIds)
    ? data.participantIds.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
    : []
  const type: ChatType =
    data.type === 'broadcast' || id === PLATFORM_BROADCAST_CHAT_ID
      ? 'broadcast'
      : data.type === 'support' || id.startsWith('support_')
        ? 'support'
        : data.type === 'family' || id.startsWith('family_')
          ? 'family'
          : 'direct'
  return {
    id,
    type,
    title:
      typeof data.title === 'string'
        ? data.title
        : type === 'broadcast'
          ? 'DengiTree Announcements'
          : type === 'support'
            ? 'Support'
            : type === 'family'
              ? 'Family group'
              : '',
    treeOwnerUid: typeof data.treeOwnerUid === 'string' ? data.treeOwnerUid : null,
    requesterUid:
      typeof data.requesterUid === 'string' && data.requesterUid.trim()
        ? data.requesterUid.trim()
        : typeof data.createdBy === 'string' && data.createdBy.trim()
          ? data.createdBy.trim()
          : null,
    pendingInviteToken:
      typeof data.pendingInviteToken === 'string' && data.pendingInviteToken.trim()
        ? data.pendingInviteToken.trim()
        : null,
    participantIds,
    participantNames: asStringMap(data.participantNames),
    lastMessage: typeof data.lastMessage === 'string' ? data.lastMessage : '',
    lastMessageAt: asDate(data.lastMessageAt),
    updatedAt: asDate(data.updatedAt),
  }
}

export function subscribePlatformBroadcast(
  onData: (chat: ChatSummary | null) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return subscribeChat(PLATFORM_BROADCAST_CHAT_ID, onData, onError)
}

export function subscribeMyChats(
  uid: string,
  onData: (chats: ChatSummary[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  // array-contains alone needs no composite index; sort newest-first on the client.
  const q = query(collection(db, 'chats'), where('participantIds', 'array-contains', uid))
  return onSnapshot(
    q,
    (snap) => {
      const chats = snap.docs.map((d) => mapChatDoc(d.id, d.data() as Record<string, unknown>))
      chats.sort((a, b) => {
        const aTime = a.lastMessageAt?.getTime() ?? a.updatedAt?.getTime() ?? 0
        const bTime = b.lastMessageAt?.getTime() ?? b.updatedAt?.getTime() ?? 0
        return bTime - aTime
      })
      onData(chats)
    },
    (err) => onError?.(err),
  )
}

export function subscribeChat(
  chatId: string,
  onData: (chat: ChatSummary | null) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    doc(db, 'chats', chatId),
    (snap) => {
      if (!snap.exists()) {
        onData(null)
        return
      }
      onData(mapChatDoc(snap.id, snap.data() as Record<string, unknown>))
    },
    (err) => onError?.(err),
  )
}

export function subscribeChatMessages(
  chatId: string,
  onData: (messages: ChatMessage[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  const q = query(collection(db, 'chats', chatId, 'messages'), orderBy('createdAt', 'asc'))
  return onSnapshot(
    q,
    (snap) => {
      onData(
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
    (err) => onError?.(err),
  )
}
