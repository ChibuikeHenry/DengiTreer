import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from './firebase'

export const SUPPORT_CATEGORIES = [
  { value: 'billing', label: 'Billing & Premium' },
  { value: 'account', label: 'Account & login' },
  { value: 'tree', label: 'Family tree' },
  { value: 'other', label: 'Something else' },
] as const

export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number]['value']
export type SupportTicketStatus = 'open' | 'in_progress' | 'closed'

export type SupportTicket = {
  id: string
  uid: string
  email: string | null
  displayName: string
  subject: string
  category: SupportCategory
  /** Human-readable ticket id, e.g. DT-20261211-AB12CD */
  refNumber: string | null
  status: SupportTicketStatus
  chatId: string
  assignedAdminUid: string | null
  assignedAdminName: string | null
  lastMessage: string
  lastMessageAt: Date | null
  createdAt: Date | null
  updatedAt: Date | null
  closedAt: Date | null
}

export function supportChatId(ticketId: string) {
  return `support_${ticketId}`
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

function mapTicket(id: string, data: Record<string, unknown>): SupportTicket {
  const categoryRaw = String(data.category ?? 'other')
  const category = (SUPPORT_CATEGORIES.some((c) => c.value === categoryRaw)
    ? categoryRaw
    : 'other') as SupportCategory
  const statusRaw = String(data.status ?? 'open')
  const status: SupportTicketStatus =
    statusRaw === 'in_progress' || statusRaw === 'closed' ? statusRaw : 'open'
  return {
    id,
    uid: typeof data.uid === 'string' ? data.uid : '',
    email: typeof data.email === 'string' ? data.email : null,
    displayName: typeof data.displayName === 'string' ? data.displayName : 'Member',
    subject: typeof data.subject === 'string' ? data.subject : 'Support request',
    category,
    refNumber: typeof data.refNumber === 'string' && data.refNumber.trim() ? data.refNumber.trim() : null,
    status,
    chatId:
      typeof data.chatId === 'string' && data.chatId.trim()
        ? data.chatId
        : supportChatId(id),
    assignedAdminUid: typeof data.assignedAdminUid === 'string' ? data.assignedAdminUid : null,
    assignedAdminName:
      typeof data.assignedAdminName === 'string' ? data.assignedAdminName : null,
    lastMessage: typeof data.lastMessage === 'string' ? data.lastMessage : '',
    lastMessageAt: asDate(data.lastMessageAt),
    createdAt: asDate(data.createdAt),
    updatedAt: asDate(data.updatedAt),
    closedAt: asDate(data.closedAt),
  }
}

export function supportStatusLabel(status: SupportTicketStatus) {
  if (status === 'in_progress') return 'In progress'
  if (status === 'closed') return 'Closed'
  return 'Open'
}

export function supportCategoryLabel(category: SupportCategory) {
  return SUPPORT_CATEGORIES.find((item) => item.value === category)?.label ?? category
}

const createSupportTicketFn = httpsCallable<
  { subject: string; category: SupportCategory; message: string },
  { ok: boolean; ticketId: string; chatId: string; refNumber?: string }
>(functions, 'createSupportTicket')

export async function createSupportTicket(input: {
  subject: string
  category: SupportCategory
  message: string
}) {
  const result = await createSupportTicketFn(input)
  return result.data
}

export function subscribeMySupportTickets(
  uid: string,
  onData: (tickets: SupportTicket[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'supportTickets'),
    where('uid', '==', uid),
    orderBy('createdAt', 'desc'),
  )
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => mapTicket(d.id, d.data() as Record<string, unknown>)))
    },
    (err) => onError?.(err),
  )
}

export function subscribeSupportTicket(
  ticketId: string,
  onData: (ticket: SupportTicket | null) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    doc(db, 'supportTickets', ticketId),
    (snap) => {
      onData(snap.exists() ? mapTicket(snap.id, snap.data() as Record<string, unknown>) : null)
    },
    (err) => onError?.(err),
  )
}
