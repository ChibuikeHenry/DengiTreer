import { FieldValue, getFirestore } from 'firebase-admin/firestore'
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
