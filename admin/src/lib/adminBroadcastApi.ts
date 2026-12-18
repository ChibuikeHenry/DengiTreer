import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebase'

const sendAdminBroadcastFn = httpsCallable<{ text: string }, { ok: boolean; chatId: string; messageId: string }>(
  functions,
  'sendAdminBroadcast',
)

const updateAdminBroadcastFn = httpsCallable<
  { messageId: string; text: string },
  { ok: boolean; chatId: string; messageId: string }
>(functions, 'updateAdminBroadcast')

const deleteAdminBroadcastFn = httpsCallable<
  { messageId: string },
  { ok: boolean; chatId: string; messageId: string }
>(functions, 'deleteAdminBroadcast')

function callableErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err && 'message' in err) {
    const message = String((err as { message: string }).message || '')
    if (message) return message.replace(/^Firebase:\s*/i, '').replace(/\s*\([^)]*\)\s*$/, '')
  }
  if (err instanceof Error && err.message) return err.message
  return fallback
}

export async function sendAdminBroadcast(text: string) {
  try {
    const result = await sendAdminBroadcastFn({ text })
    return result.data
  } catch (err) {
    throw new Error(callableErrorMessage(err, 'Could not send broadcast message.'))
  }
}

export async function updateAdminBroadcast(messageId: string, text: string) {
  try {
    const result = await updateAdminBroadcastFn({ messageId, text })
    return result.data
  } catch (err) {
    throw new Error(callableErrorMessage(err, 'Could not update broadcast message.'))
  }
}

export async function deleteAdminBroadcast(messageId: string) {
  try {
    const result = await deleteAdminBroadcastFn({ messageId })
    return result.data
  } catch (err) {
    throw new Error(callableErrorMessage(err, 'Could not delete broadcast message.'))
  }
}
