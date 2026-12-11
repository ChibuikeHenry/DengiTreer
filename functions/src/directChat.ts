import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { onCall, HttpsError } from 'firebase-functions/v2/https'

const db = getFirestore()
const PENDING_PEER_PREFIX = 'inv_'
const MAX_MESSAGE_LENGTH = 2000

function pendingPeerId(token: string) {
  const t = String(token ?? '').trim()
  if (!t) return ''
  return t.startsWith(PENDING_PEER_PREFIX) ? t : `${PENDING_PEER_PREFIX}${t}`
}

function inviteTokenFromPeerId(peerId: string) {
  const id = String(peerId ?? '').trim()
  if (!id.startsWith(PENDING_PEER_PREFIX)) return ''
  return id.slice(PENDING_PEER_PREFIX.length).trim()
}

function isPendingPeerId(peerId: string) {
  return String(peerId ?? '').trim().startsWith(PENDING_PEER_PREFIX)
}

function directChatId(uidA: string, uidB: string) {
  return [uidA.trim(), uidB.trim()].filter(Boolean).sort().join('_')
}

function displayName(value: unknown, fallback: string) {
  const name = String(value ?? '').trim()
  return name || fallback
}

async function familyMemberDocExists(ownerUid: string, token: string) {
  const uid = ownerUid.trim()
  const id = token.trim()
  if (!uid || !id) return false
  const snap = await db.collection('users').doc(uid).collection('familyMembers').doc(id).get()
  return snap.exists
}

/**
 * Pending invite DMs are allowed when the caller owns the invite, hosts the
 * member doc, or belongs to the same tree as the invite's inviter (joined via
 * invitedByUid). That matches who Chat already lists in Family Members.
 */
async function callerCanMessagePendingInvite(
  myUid: string,
  token: string,
  invite: Record<string, unknown>,
) {
  const inviterUid = String(invite.inviterUid ?? '').trim()
  if (!inviterUid || inviterUid === myUid) return true
  if (await familyMemberDocExists(myUid, token)) return true

  const myUserSnap = await db.collection('users').doc(myUid).get()
  const myInvitedBy = String(myUserSnap.data()?.invitedByUid ?? '').trim()

  // Joined this inviter's tree — same relatives the client shows via inviter invites.
  if (myInvitedBy && myInvitedBy === inviterUid) return true

  // Member lives on the caller's tree root (owner or another relative's host).
  const treeRoot = myInvitedBy || myUid
  if (treeRoot !== myUid && (await familyMemberDocExists(treeRoot, token))) return true

  // Invite stored under inviter and caller is also claimed on that tree.
  if (await familyMemberDocExists(inviterUid, token)) {
    if (myInvitedBy === inviterUid) return true
    const meOnTree = await db
      .collection('users')
      .doc(inviterUid)
      .collection('familyMembers')
      .where('joinedUid', '==', myUid)
      .limit(1)
      .get()
    if (!meOnTree.empty) return true
  }

  return false
}

/**
 * Start or continue a 1:1 family chat, including relatives who have not joined yet.
 * Enforces: only one outbound message until the peer replies.
 */
export const sendDirectChatMessage = onCall(async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Sign in to send a message.')
  }

  const myUid = request.auth.uid
  const text = String((request.data as { text?: string })?.text ?? '').trim()
  const peerName = displayName((request.data as { peerName?: string })?.peerName, 'Family member')
  const myName = displayName((request.data as { myName?: string })?.myName, 'You')
  const inviteToken = String((request.data as { inviteToken?: string })?.inviteToken ?? '').trim()
  let peerUid = String((request.data as { peerUid?: string })?.peerUid ?? '').trim()

  if (!text) throw new HttpsError('invalid-argument', 'Type a message first.')
  if (text.length > MAX_MESSAGE_LENGTH) {
    throw new HttpsError(
      'invalid-argument',
      `Chats can be up to ${MAX_MESSAGE_LENGTH.toLocaleString()} characters.`,
    )
  }

  if (!peerUid && inviteToken) peerUid = pendingPeerId(inviteToken)
  if (!peerUid) throw new HttpsError('invalid-argument', 'Choose someone to message.')
  if (peerUid === myUid) {
    throw new HttpsError('invalid-argument', 'You cannot start a chat with yourself.')
  }

  const peerIsPending = isPendingPeerId(peerUid)
  const token = inviteToken || inviteTokenFromPeerId(peerUid)

  // If this invite was claimed, prefer the real uid chat while still finding the pending one.
  if (token && !peerIsPending) {
    const inviteSnap = await db.collection('invitations').doc(token).get()
    const joined = String(inviteSnap.data()?.joinedUid ?? '').trim()
    if (joined) peerUid = joined
  }

  if (peerIsPending && token) {
    const inviteSnap = await db.collection('invitations').doc(token).get()
    if (!inviteSnap.exists) {
      throw new HttpsError('not-found', 'This family invite was not found.')
    }
    const invite = inviteSnap.data() ?? {}
    const joined = String(invite.joinedUid ?? '').trim()
    if (joined) {
      peerUid = joined
    } else {
      // Must be a relative on the caller's tree — including when the caller
      // joined someone else's tree and is messaging that owner's pending invites.
      const allowed = await callerCanMessagePendingInvite(myUid, token, invite)
      if (!allowed) {
        throw new HttpsError(
          'permission-denied',
          'You can only message relatives on your family tree.',
        )
      }
      peerUid = pendingPeerId(token)
    }
  }

  // Reuse pending chat doc if it already exists for this invite.
  let chatId = directChatId(myUid, peerUid)
  if (token) {
    const pendingId = directChatId(myUid, pendingPeerId(token))
    const pendingSnap = await db.collection('chats').doc(pendingId).get()
    if (pendingSnap.exists) chatId = pendingId
  }

  const chatRef = db.collection('chats').doc(chatId)
  const chatSnap = await chatRef.get()
  const finalPeerIsPending = isPendingPeerId(peerUid)

  if (!chatSnap.exists) {
    await chatRef.set({
      type: 'direct',
      participantIds: [myUid, peerUid].sort(),
      participantNames: {
        [myUid]: myName,
        [peerUid]: peerName,
      },
      pendingInviteToken: finalPeerIsPending ? token || null : token || null,
      lastMessage: '',
      lastMessageAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdBy: myUid,
    })
  } else {
    const data = chatSnap.data() ?? {}
    const participantIds = Array.isArray(data.participantIds)
      ? data.participantIds.filter((id): id is string => typeof id === 'string')
      : []
    if (!participantIds.includes(myUid)) {
      throw new HttpsError('permission-denied', 'You do not have access to this chat.')
    }
  }

  const messagesSnap = await chatRef.collection('messages').orderBy('createdAt', 'asc').get()
  let mine = 0
  let theirs = 0
  for (const docSnap of messagesSnap.docs) {
    const senderId = String(docSnap.data()?.senderId ?? '').trim()
    if (senderId === myUid) mine += 1
    else if (senderId) theirs += 1
  }
  if (mine >= 1 && theirs === 0) {
    throw new HttpsError(
      'failed-precondition',
      `You can't send another message until ${peerName} replies to your first message.`,
    )
  }

  const messageRef = await chatRef.collection('messages').add({
    text,
    senderId: myUid,
    createdAt: FieldValue.serverTimestamp(),
  })

  await chatRef.set(
    {
      participantIds: [myUid, peerUid].sort(),
      participantNames: {
        [myUid]: myName,
        [peerUid]: peerName,
      },
      pendingInviteToken: finalPeerIsPending ? token || null : FieldValue.delete(),
      lastMessage: text.slice(0, 240),
      lastMessageAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  )

  return {
    ok: true,
    chatId,
    messageId: messageRef.id,
    pending: finalPeerIsPending,
  }
})
