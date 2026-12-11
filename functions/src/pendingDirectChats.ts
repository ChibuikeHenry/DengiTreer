import { FieldValue, getFirestore } from 'firebase-admin/firestore'

const db = getFirestore()
const PENDING_PEER_PREFIX = 'inv_'

function pendingPeerId(token: string) {
  const t = token.trim()
  if (!t) return ''
  return t.startsWith(PENDING_PEER_PREFIX) ? t : `${PENDING_PEER_PREFIX}${t}`
}

/** Legacy prefix from the first pending-DM attempt. */
function legacyPendingPeerId(token: string) {
  const t = token.trim()
  if (!t) return ''
  return t.startsWith('invite:') ? t : `invite:${t}`
}

/**
 * When someone accepts/claims an invitation, attach any first-message DMs that
 * were sent to `invite:{token}` so the new account can read and reply.
 */
export async function attachPendingDirectChatsOnJoin(options: {
  inviteToken: string
  joinedUid: string
}) {
  const token = options.inviteToken.trim()
  const joinedUid = options.joinedUid.trim()
  if (!token || !joinedUid) return { updated: 0 }

  const pendingIds = Array.from(
    new Set([pendingPeerId(token), legacyPendingPeerId(token)].filter(Boolean)),
  )

  const snaps = await Promise.all(
    pendingIds.map((pendingId) =>
      db.collection('chats').where('participantIds', 'array-contains', pendingId).get(),
    ),
  )

  const docs = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>()
  for (const snap of snaps) {
    for (const docSnap of snap.docs) docs.set(docSnap.id, docSnap)
  }
  if (docs.size === 0) return { updated: 0 }

  let updated = 0
  for (const docSnap of docs.values()) {
    const data = docSnap.data() ?? {}
    const participantIds = Array.isArray(data.participantIds)
      ? data.participantIds.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
      : []
    const pendingInChat = pendingIds.find((id) => participantIds.includes(id))
    if (!pendingInChat) continue
    if (participantIds.includes(joinedUid)) continue

    const names =
      data.participantNames && typeof data.participantNames === 'object'
        ? { ...(data.participantNames as Record<string, unknown>) }
        : {}
    const pendingName =
      typeof names[pendingInChat] === 'string' ? String(names[pendingInChat]).trim() : ''
    delete names[pendingInChat]
    if (pendingName) names[joinedUid] = pendingName

    const nextIds = Array.from(
      new Set(participantIds.map((id) => (id === pendingInChat ? joinedUid : id))),
    )

    await docSnap.ref.set(
      {
        participantIds: nextIds,
        participantNames: names,
        pendingInviteToken: token,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    )
    updated += 1
  }

  return { updated }
}
