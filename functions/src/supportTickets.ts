import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { requireAdminCaller } from './adminAccounts'

const db = getFirestore()

export const SUPPORT_CATEGORIES = ['billing', 'account', 'tree', 'other'] as const
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number]
export type SupportTicketStatus = 'open' | 'in_progress' | 'closed'

const MAX_SUBJECT = 120
const MAX_MESSAGE = 2000

export function supportChatId(ticketId: string) {
  return `support_${ticketId}`
}

function parseCategory(raw: unknown): SupportCategory {
  const value = String(raw ?? '').trim()
  if ((SUPPORT_CATEGORIES as readonly string[]).includes(value)) {
    return value as SupportCategory
  }
  throw new HttpsError('invalid-argument', 'Choose a valid support category.')
}

function parseStatus(raw: unknown): SupportTicketStatus {
  const value = String(raw ?? '').trim()
  if (value === 'open' || value === 'in_progress' || value === 'closed') return value
  throw new HttpsError('invalid-argument', 'Choose a valid ticket status.')
}

function displayNameForAdmin(user: { displayName?: string; email?: string }): string {
  const name = String(user.displayName ?? '').trim()
  if (name) return name
  const email = String(user.email ?? '').trim()
  if (email) return email.split('@')[0] || 'DengiTree Support'
  return 'DengiTree Support'
}

/** User creates a support ticket and linked support chat thread. */
export const createSupportTicket = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in to request support.')
  }

  const uid = request.auth.uid
  const data = (request.data ?? {}) as {
    subject?: string
    category?: string
    message?: string
  }
  const subject = String(data.subject ?? '').trim()
  const message = String(data.message ?? '').trim()
  const category = parseCategory(data.category)

  if (!subject) throw new HttpsError('invalid-argument', 'Add a short subject for your request.')
  if (subject.length > MAX_SUBJECT) {
    throw new HttpsError('invalid-argument', `Subject can be up to ${MAX_SUBJECT} characters.`)
  }
  if (!message) throw new HttpsError('invalid-argument', 'Describe how we can help.')
  if (message.length > MAX_MESSAGE) {
    throw new HttpsError(
      'invalid-argument',
      `Messages can be up to ${MAX_MESSAGE.toLocaleString()} characters.`,
    )
  }

  const email =
    (typeof request.auth.token.email === 'string' && request.auth.token.email.trim().toLowerCase()) ||
    ''
  const displayName =
    (typeof request.auth.token.name === 'string' && request.auth.token.name.trim()) ||
    email.split('@')[0] ||
    'Member'

  const ticketRef = db.collection('supportTickets').doc()
  const chatId = supportChatId(ticketRef.id)
  const chatRef = db.collection('chats').doc(chatId)
  const preview = message.slice(0, 240)
  const now = new Date()
  const y = now.getUTCFullYear()
  const m = String(now.getUTCMonth() + 1).padStart(2, '0')
  const d = String(now.getUTCDate()).padStart(2, '0')
  const shortId = ticketRef.id.slice(0, 6).toUpperCase()
  const refNumber = `DT-${y}${m}${d}-${shortId}`

  const batch = db.batch()
  batch.set(ticketRef, {
    uid,
    email: email || null,
    displayName,
    subject,
    category,
    refNumber,
    status: 'open' satisfies SupportTicketStatus,
    chatId,
    assignedAdminUid: null,
    assignedAdminName: null,
    lastMessage: preview,
    lastMessageAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    closedAt: null,
  })
  batch.set(chatRef, {
    type: 'support',
    ticketId: ticketRef.id,
    refNumber,
    title: subject,
    requesterUid: uid,
    participantIds: [uid],
    participantNames: { [uid]: displayName },
    lastMessage: preview,
    lastMessageAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    createdBy: uid,
  })
  batch.set(chatRef.collection('messages').doc(), {
    text: message,
    senderId: uid,
    kind: 'user',
    createdAt: FieldValue.serverTimestamp(),
  })
  await batch.commit()

  return { ok: true, ticketId: ticketRef.id, chatId, refNumber }
})

/** Admin opens (in progress) or closes a support ticket. */
export const updateSupportTicketStatus = onCall(async (request) => {
  const admin = await requireAdminCaller(request.auth?.uid)
  const data = (request.data ?? {}) as { ticketId?: string; status?: string }
  const ticketId = String(data.ticketId ?? '').trim()
  const status = parseStatus(data.status)
  if (!ticketId) throw new HttpsError('invalid-argument', 'Missing support ticket.')

  const ticketRef = db.collection('supportTickets').doc(ticketId)
  const ticketSnap = await ticketRef.get()
  if (!ticketSnap.exists) throw new HttpsError('not-found', 'Support ticket not found.')

  const ticket = ticketSnap.data() as {
    chatId?: string
    status?: string
    subject?: string
  }
  const chatId = String(ticket.chatId ?? supportChatId(ticketId))
  const adminName = displayNameForAdmin(admin)

  const systemText =
    status === 'closed'
      ? 'This support ticket was closed by DengiTree Support.'
      : status === 'in_progress'
        ? `${adminName} opened this ticket and is assisting you.`
        : 'This support ticket was reopened.'

  const updates: Record<string, unknown> = {
    status,
    updatedAt: FieldValue.serverTimestamp(),
    lastMessage: systemText.slice(0, 240),
    lastMessageAt: FieldValue.serverTimestamp(),
  }
  if (status === 'in_progress') {
    updates.assignedAdminUid = admin.uid
    updates.assignedAdminName = adminName
    updates.closedAt = null
  } else if (status === 'open') {
    updates.closedAt = null
  } else if (status === 'closed') {
    updates.closedAt = FieldValue.serverTimestamp()
    updates.assignedAdminUid = admin.uid
    updates.assignedAdminName = adminName
  }

  const batch = db.batch()
  batch.update(ticketRef, updates)
  batch.set(
    db.collection('chats').doc(chatId),
    {
      lastMessage: systemText.slice(0, 240),
      lastMessageAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  )
  batch.set(db.collection('chats').doc(chatId).collection('messages').doc(), {
    text: systemText,
    senderId: admin.uid,
    senderLabel: 'DengiTree Support',
    kind: 'system',
    createdAt: FieldValue.serverTimestamp(),
  })
  await batch.commit()

  return { ok: true, ticketId, status }
})

/** Admin reply in a support ticket chat. */
export const sendSupportAdminMessage = onCall(async (request) => {
  const admin = await requireAdminCaller(request.auth?.uid)
  const data = (request.data ?? {}) as { ticketId?: string; text?: string }
  const ticketId = String(data.ticketId ?? '').trim()
  const text = String(data.text ?? '').trim()
  if (!ticketId) throw new HttpsError('invalid-argument', 'Missing support ticket.')
  if (!text) throw new HttpsError('invalid-argument', 'Type a reply first.')
  if (text.length > MAX_MESSAGE) {
    throw new HttpsError(
      'invalid-argument',
      `Messages can be up to ${MAX_MESSAGE.toLocaleString()} characters.`,
    )
  }

  const ticketRef = db.collection('supportTickets').doc(ticketId)
  const ticketSnap = await ticketRef.get()
  if (!ticketSnap.exists) throw new HttpsError('not-found', 'Support ticket not found.')
  const ticket = ticketSnap.data() as { chatId?: string; status?: string }
  if (ticket.status === 'closed') {
    throw new HttpsError('failed-precondition', 'This ticket is closed. Reopen it to reply.')
  }

  const chatId = String(ticket.chatId ?? supportChatId(ticketId))
  const adminName = displayNameForAdmin(admin)
  const preview = text.slice(0, 240)

  const batch = db.batch()
  batch.set(db.collection('chats').doc(chatId).collection('messages').doc(), {
    text,
    senderId: admin.uid,
    senderLabel: 'DengiTree Support',
    kind: 'support',
    createdAt: FieldValue.serverTimestamp(),
  })
  batch.set(
    db.collection('chats').doc(chatId),
    {
      lastMessage: preview,
      lastMessageAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  )
  batch.update(ticketRef, {
    status: ticket.status === 'open' ? 'in_progress' : ticket.status,
    assignedAdminUid: admin.uid,
    assignedAdminName: adminName,
    lastMessage: preview,
    lastMessageAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    closedAt: null,
  })
  await batch.commit()

  return { ok: true, ticketId, chatId }
})
