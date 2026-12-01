import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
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

export type ChatType = 'direct' | 'family'

export type ChatSummary = {
  id: string
  type: ChatType
  title: string
  treeOwnerUid: string | null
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

export function isFamilyChat(chat: Pick<ChatSummary, 'type' | 'id'>) {
  return chat.type === 'family' || chat.id.startsWith('family_')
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
}) {
  const myUid = options.myUid.trim()
  const peerUid = options.peerUid.trim()
  if (!myUid || !peerUid) throw new Error('Both people are required to start a chat.')
  if (myUid === peerUid) throw new Error('You cannot start a chat with yourself.')

  await assertUserCanChat(myUid, 'you')
  await assertUserCanChat(peerUid, 'them')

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

export async function sendChatMessage(chatId: string, senderId: string, text: string) {
  const trimmed = text.trim()
  if (!trimmed) throw new Error('Type a message first.')
  if (trimmed.length > 2000) throw new Error('Chats can be up to 2,000 characters.')

  await assertUserCanChat(senderId, 'you')

  const chatRef = doc(db, 'chats', chatId)
  const chatSnap = await getDoc(chatRef)
  if (!chatSnap.exists()) throw new Error('This chat was not found.')

  const data = chatSnap.data() as Record<string, unknown>
  const type: ChatType =
    data.type === 'family' || chatId.startsWith('family_') ? 'family' : 'direct'
  const participantIds = Array.isArray(data.participantIds)
    ? data.participantIds.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
    : []

  if (!participantIds.includes(senderId)) {
    throw new Error('You do not have access to this chat.')
  }

  // Direct chats: both people must have Chat Status on to send or receive.
  if (type === 'direct') {
    const peerUid = participantIds.find((id) => id !== senderId)
    if (peerUid) await assertUserCanChat(peerUid, 'them')

    const existing = await getDocs(
      query(collection(db, 'chats', chatId, 'messages'), orderBy('createdAt', 'asc')),
    )
    const prior = existing.docs.map((d) => {
      const row = d.data() as Record<string, unknown>
      return { senderId: typeof row.senderId === 'string' ? row.senderId : '' }
    })
    if (isAwaitingPeerFirstReply(prior, senderId)) {
      const names = asStringMap(data.participantNames)
      const peerName = (peerUid && names[peerUid]) || 'them'
      throw new Error(
        `Waiting for a response. ${awaitingFirstReplyMessage(peerName)}`,
      )
    }
  }

  await addDoc(collection(db, 'chats', chatId, 'messages'), {
    text: trimmed,
    senderId,
    createdAt: serverTimestamp(),
  })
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
    data.type === 'family' || id.startsWith('family_') ? 'family' : 'direct'
  return {
    id,
    type,
    title: typeof data.title === 'string' ? data.title : type === 'family' ? 'Family group' : '',
    treeOwnerUid: typeof data.treeOwnerUid === 'string' ? data.treeOwnerUid : null,
    participantIds,
    participantNames: asStringMap(data.participantNames),
    lastMessage: typeof data.lastMessage === 'string' ? data.lastMessage : '',
    lastMessageAt: asDate(data.lastMessageAt),
    updatedAt: asDate(data.updatedAt),
  }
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
            createdAt: asDate(data.createdAt),
          }
        }),
      )
    },
    (err) => onError?.(err),
  )
}
