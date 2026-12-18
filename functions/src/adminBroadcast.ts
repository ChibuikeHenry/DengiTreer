import { FieldValue, getFirestore, type DocumentReference } from 'firebase-admin/firestore'
import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { requireAdminCaller } from './adminAccounts'

const db = getFirestore()

export const PLATFORM_BROADCAST_CHAT_ID = 'platform_broadcast'
const MAX_MESSAGE_LENGTH = 2000

function displayNameForAdmin(user: {
  displayName?: string
  email?: string
}): string {
  const name = String(user.displayName ?? '').trim()
  if (name) return name
  const email = String(user.email ?? '').trim()
  if (email) return email.split('@')[0] || 'DengiTree Admin'
  return 'DengiTree Admin'
}

/**
 * Sends a platform announcement to every signed-in user via a shared broadcast chat.
 * Users read `chats/platform_broadcast`; only admins can post (via this callable).
 */
export const sendAdminBroadcast = onCall(async (request) => {
  const admin = await requireAdminCaller(request.auth?.uid)
  const text = String((request.data as { text?: string })?.text ?? '').trim()
  if (!text) {
    throw new HttpsError('invalid-argument', 'Type a message to send to all users.')
  }
  if (text.length > MAX_MESSAGE_LENGTH) {
    throw new HttpsError(
      'invalid-argument',
      `Messages can be up to ${MAX_MESSAGE_LENGTH.toLocaleString()} characters.`,
    )
  }

  const chatRef = db.collection('chats').doc(PLATFORM_BROADCAST_CHAT_ID)
  const senderLabel = displayNameForAdmin(admin)
  const preview = text.slice(0, 240)
  const chatSnap = await chatRef.get()
  const chatPayload: Record<string, unknown> = {
    type: 'broadcast',
    title: 'DengiTree Announcements',
    participantIds: [],
    participantNames: {},
    lastMessage: preview,
    lastMessageAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    createdBy: admin.uid,
  }
  if (!chatSnap.exists) {
    chatPayload.createdAt = FieldValue.serverTimestamp()
  }
  await chatRef.set(chatPayload, { merge: true })

  const messageRef = await chatRef.collection('messages').add({
    text,
    senderId: admin.uid,
    senderLabel,
    createdAt: FieldValue.serverTimestamp(),
  })

  return {
    ok: true,
    chatId: PLATFORM_BROADCAST_CHAT_ID,
    messageId: messageRef.id,
  }
})

function parseMessageId(data: unknown): string {
  const messageId = String((data as { messageId?: string })?.messageId ?? '').trim()
  // Doc ids can't contain '/'; reject so callers can't address other paths.
  if (!messageId || messageId.includes('/')) {
    throw new HttpsError('invalid-argument', 'Missing broadcast message id.')
  }
  return messageId
}

/** Points the chat's lastMessage/lastMessageAt at the newest remaining message (or clears them). */
async function syncBroadcastLastMessage(chatRef: DocumentReference) {
  const latest = await chatRef.collection('messages').orderBy('createdAt', 'desc').limit(1).get()
  if (latest.empty) {
    await chatRef.set(
      {
        lastMessage: '',
        lastMessageAt: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    )
    return
  }
  const data = latest.docs[0].data()
  await chatRef.set(
    {
      lastMessage: String(data.text ?? '').slice(0, 240),
      lastMessageAt: data.createdAt ?? FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  )
}

/** Admin edits the text of an existing broadcast message. */
export const updateAdminBroadcast = onCall(async (request) => {
  const admin = await requireAdminCaller(request.auth?.uid)
  const messageId = parseMessageId(request.data)
  const text = String((request.data as { text?: string })?.text ?? '').trim()
  if (!text) {
    throw new HttpsError('invalid-argument', 'Message text cannot be empty.')
  }
  if (text.length > MAX_MESSAGE_LENGTH) {
    throw new HttpsError(
      'invalid-argument',
      `Messages can be up to ${MAX_MESSAGE_LENGTH.toLocaleString()} characters.`,
    )
  }

  const chatRef = db.collection('chats').doc(PLATFORM_BROADCAST_CHAT_ID)
  const messageRef = chatRef.collection('messages').doc(messageId)
  const messageSnap = await messageRef.get()
  if (!messageSnap.exists) {
    throw new HttpsError('not-found', 'Broadcast message was not found.')
  }

  await messageRef.update({
    text,
    editedAt: FieldValue.serverTimestamp(),
    editedBy: admin.uid,
  })
  await syncBroadcastLastMessage(chatRef)

  return { ok: true, chatId: PLATFORM_BROADCAST_CHAT_ID, messageId }
})

/** Admin deletes a broadcast message and refreshes the chat's last-message preview. */
export const deleteAdminBroadcast = onCall(async (request) => {
  await requireAdminCaller(request.auth?.uid)
  const messageId = parseMessageId(request.data)

  const chatRef = db.collection('chats').doc(PLATFORM_BROADCAST_CHAT_ID)
  const messageRef = chatRef.collection('messages').doc(messageId)
  const messageSnap = await messageRef.get()
  if (!messageSnap.exists) {
    throw new HttpsError('not-found', 'Broadcast message was not found.')
  }

  await messageRef.delete()
  await syncBroadcastLastMessage(chatRef)

  return { ok: true, chatId: PLATFORM_BROADCAST_CHAT_ID, messageId }
})
