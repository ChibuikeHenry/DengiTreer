import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebase'

const sendAdminBroadcastFn = httpsCallable<{ text: string }, { ok: boolean; chatId: string; messageId: string }>(
  functions,
  'sendAdminBroadcast',
)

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
