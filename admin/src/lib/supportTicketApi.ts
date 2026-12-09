import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebase'

function callableErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err && 'message' in err) {
    const message = String((err as { message: string }).message || '')
    if (message) return message.replace(/^Firebase:\s*/i, '').replace(/\s*\([^)]*\)\s*$/, '')
  }
  if (err instanceof Error && err.message) return err.message
  return fallback
}

const updateSupportTicketStatusFn = httpsCallable<
  { ticketId: string; status: 'open' | 'in_progress' | 'closed' },
  { ok: boolean; ticketId: string; status: string }
>(functions, 'updateSupportTicketStatus')

const sendSupportAdminMessageFn = httpsCallable<
  { ticketId: string; text: string },
  { ok: boolean; ticketId: string; chatId: string }
>(functions, 'sendSupportAdminMessage')

export async function updateSupportTicketStatus(
  ticketId: string,
  status: 'open' | 'in_progress' | 'closed',
) {
  try {
    const result = await updateSupportTicketStatusFn({ ticketId, status })
    return result.data
  } catch (err) {
    throw new Error(callableErrorMessage(err, 'Could not update ticket status.'))
  }
}

export async function sendSupportAdminMessage(ticketId: string, text: string) {
  try {
    const result = await sendSupportAdminMessageFn({ ticketId, text })
    return result.data
  } catch (err) {
    throw new Error(callableErrorMessage(err, 'Could not send reply.'))
  }
}
