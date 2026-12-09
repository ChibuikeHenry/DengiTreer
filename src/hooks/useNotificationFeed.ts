import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  chatDisplayName,
  isBroadcastChat,
  isSupportChat,
  PLATFORM_BROADCAST_CHAT_ID,
  subscribeMyChats,
  subscribePlatformBroadcast,
  type ChatSummary,
} from '../lib/chat'
import { subscribeReceivedInvitations, subscribeSentInvitations, type InvitationRecord } from '../lib/invitations'
import {
  isNotificationUnread,
  loadNotificationsSeenAt,
  markNotificationsSeen,
  sortNotifications,
  type AppNotification,
} from '../lib/notifications'
import { loadNotificationPrefs } from '../lib/notificationPrefs'
import { subscribeMySupportTickets, type SupportTicket } from '../lib/supportTickets'
import { subscribeMergeRequestsForTokens, type TreeMergeRequest } from '../lib/treeMerge'

const FEED_LIMIT = 25

function inviteeLabel(invite: InvitationRecord) {
  return (
    invite.inviteeName?.trim() ||
    [invite.inviteeFirstName, invite.inviteeLastName].filter(Boolean).join(' ').trim() ||
    invite.inviteeEmail?.trim() ||
    'a relative'
  )
}

function buildFeed(input: {
  uid: string
  broadcast: ChatSummary | null
  chats: ChatSummary[]
  received: InvitationRecord[]
  sent: InvitationRecord[]
  merges: Map<string, TreeMergeRequest | null>
  supportTickets: SupportTicket[]
}): AppNotification[] {
  const items: AppNotification[] = []
  const { uid, broadcast, chats, received, sent, merges, supportTickets } = input

  if (broadcast?.lastMessage?.trim() && broadcast.lastMessageAt) {
    items.push({
      id: `broadcast:${broadcast.id}:${broadcast.lastMessageAt.getTime()}`,
      kind: 'broadcast',
      title: 'DengiTree Announcement',
      body: broadcast.lastMessage.trim(),
      href: `/home/chat/${encodeURIComponent(PLATFORM_BROADCAST_CHAT_ID)}`,
      at: broadcast.lastMessageAt,
    })
  }

  for (const invite of received) {
    if (invite.status !== 'pending' || !invite.createdAt) continue
    items.push({
      id: `invite-received:${invite.token}`,
      kind: 'invite',
      title: 'Family invitation',
      body: `${invite.inviterName?.trim() || 'Someone'} invited you to join their family tree.`,
      href: '/home/invitations',
      at: invite.createdAt,
    })
  }

  for (const invite of sent) {
    if (!invite.createdAt) continue
    if (invite.status === 'joined') {
      items.push({
        id: `invite-joined:${invite.token}`,
        kind: 'invite',
        title: 'Invitation accepted',
        body: `${inviteeLabel(invite)} joined your family tree.`,
        href: '/home/invitations',
        at: invite.createdAt,
      })
    } else if (invite.status === 'declined') {
      items.push({
        id: `invite-declined:${invite.token}`,
        kind: 'invite',
        title: 'Invitation declined',
        body: `${inviteeLabel(invite)} declined your invitation.`,
        href: '/home/invitations',
        at: invite.createdAt,
      })
    } else if (invite.treeMergeInviterNotice?.trim()) {
      items.push({
        id: `invite-merge-notice:${invite.token}`,
        kind: 'merge',
        title: 'Tree merge update',
        body: invite.treeMergeInviterNotice.trim(),
        href: '/home/invitations',
        at: invite.createdAt,
      })
    }
  }

  for (const [token, merge] of merges) {
    if (!merge) continue
    const at = merge.respondedAt ?? merge.createdAt
    if (!at) continue
    if (merge.status === 'pending' && merge.inviteeUid === uid) {
      items.push({
        id: `merge-pending:${token}`,
        kind: 'merge',
        title: 'Tree merge request',
        body: 'Someone asked to merge family trees with you.',
        href: `/home/merge/incoming/${encodeURIComponent(token)}`,
        at,
      })
    } else if (merge.status === 'accepted' && merge.inviterUid === uid) {
      items.push({
        id: `merge-accepted:${token}`,
        kind: 'merge',
        title: 'Tree merge accepted',
        body: 'Your tree merge request was accepted.',
        href: '/home/invitations',
        at,
      })
    } else if (merge.status === 'declined' && merge.inviterUid === uid) {
      items.push({
        id: `merge-declined:${token}`,
        kind: 'merge',
        title: 'Tree merge declined',
        body: 'Your tree merge request was declined.',
        href: '/home/invitations',
        at,
      })
    }
  }

  for (const ticket of supportTickets) {
    const at = ticket.lastMessageAt ?? ticket.updatedAt ?? ticket.createdAt
    if (!at) continue
    items.push({
      id: `support:${ticket.id}:${at.getTime()}`,
      kind: 'support',
      title:
        ticket.status === 'closed'
          ? 'Support ticket closed'
          : ticket.status === 'in_progress'
            ? 'Support is helping'
            : 'Support ticket',
      body: ticket.lastMessage?.trim() || ticket.subject,
      href: `/home/support/${encodeURIComponent(ticket.id)}`,
      at,
    })
  }

  for (const chat of chats) {
    if (isBroadcastChat(chat) || isSupportChat(chat)) continue
    if (!chat.lastMessage?.trim() || !chat.lastMessageAt) continue
    items.push({
      id: `chat:${chat.id}:${chat.lastMessageAt.getTime()}`,
      kind: 'chat',
      title: chatDisplayName(chat, uid),
      body: chat.lastMessage.trim(),
      href: `/home/chat/${encodeURIComponent(chat.id)}`,
      at: chat.lastMessageAt,
    })
  }

  return sortNotifications(items).slice(0, FEED_LIMIT)
}

export function useNotificationFeed(uid: string | null | undefined, email: string | null | undefined) {
  const [broadcast, setBroadcast] = useState<ChatSummary | null>(null)
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [received, setReceived] = useState<InvitationRecord[]>([])
  const [sent, setSent] = useState<InvitationRecord[]>([])
  const [merges, setMerges] = useState<Map<string, TreeMergeRequest | null>>(new Map())
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([])
  const [seenAt, setSeenAt] = useState<Date | null>(null)
  const [inAppEnabled, setInAppEnabled] = useState(true)

  useEffect(() => {
    if (!uid) {
      setSeenAt(null)
      setInAppEnabled(true)
      return
    }
    setSeenAt(loadNotificationsSeenAt(uid))
    setInAppEnabled(loadNotificationPrefs(uid).inApp)

    const onStorage = (event: StorageEvent) => {
      if (!event.key) return
      if (event.key === `dengitree.notifPrefs.${uid}`) {
        setInAppEnabled(loadNotificationPrefs(uid).inApp)
      }
      if (event.key === `dengitree.notifSeenAt.${uid}`) {
        setSeenAt(loadNotificationsSeenAt(uid))
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [uid])

  useEffect(() => {
    if (!uid) {
      setBroadcast(null)
      return
    }
    return subscribePlatformBroadcast(setBroadcast, () => setBroadcast(null))
  }, [uid])

  useEffect(() => {
    if (!uid) {
      setChats([])
      return
    }
    return subscribeMyChats(uid, setChats)
  }, [uid])

  useEffect(() => {
    if (!uid) {
      setSent([])
      return
    }
    return subscribeSentInvitations(uid, setSent)
  }, [uid])

  useEffect(() => {
    if (!uid) {
      setSupportTickets([])
      return
    }
    return subscribeMySupportTickets(uid, setSupportTickets)
  }, [uid])

  useEffect(() => {
    if (!email) {
      setReceived([])
      return
    }
    return subscribeReceivedInvitations(email, setReceived)
  }, [email])

  const mergeTokens = useMemo(() => {
    const tokens = new Set<string>()
    for (const invite of [...received, ...sent]) {
      if (invite.treeMergeOffered || invite.treesMerged || invite.treeMergeInviterNotice) {
        tokens.add(invite.token)
      }
    }
    return [...tokens]
  }, [received, sent])

  useEffect(() => {
    if (!uid || mergeTokens.length === 0) {
      setMerges(new Map())
      return
    }
    return subscribeMergeRequestsForTokens(mergeTokens, setMerges)
  }, [uid, mergeTokens])

  const items = useMemo(() => {
    if (!uid || !inAppEnabled) return []
    return buildFeed({ uid, broadcast, chats, received, sent, merges, supportTickets })
  }, [uid, inAppEnabled, broadcast, chats, received, sent, merges, supportTickets])

  const unreadCount = useMemo(
    () => items.filter((item) => isNotificationUnread(item, seenAt)).length,
    [items, seenAt],
  )

  const markAllSeen = useCallback(() => {
    if (!uid) return
    const now = new Date()
    markNotificationsSeen(uid, now)
    setSeenAt(now)
  }, [uid])

  return {
    items,
    unreadCount,
    inAppEnabled,
    seenAt,
    markAllSeen,
  }
}
