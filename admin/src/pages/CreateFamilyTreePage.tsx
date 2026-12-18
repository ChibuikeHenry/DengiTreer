import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import {
  collection,
  onSnapshot,
  query,
  orderBy,
  doc,
  updateDoc,
  serverTimestamp,
} from 'firebase/firestore'
import { db } from '../firebase'
import AdminPageToolbar from '../components/AdminPageToolbar'
import { useUserFamilyTree, type AdminTreeMember } from '../lib/useUserFamilyTree'
import { useMemberSubtree } from '../lib/useMemberSubtree'
import { IconTree } from '../components/AdminNavIcons'
import {
  adminCreateFamilyMemberForTree,
  adminRemoveFamilyMemberFromTree,
  adminUpdateFamilyMemberForTree,
} from '../lib/adminTreeBuildApi'
import { type AddRoleType } from '../lib/mapAnchorRelative'

function roleToAddType(rawRole: string): AddRoleType {
  const role = rawRole.toLowerCase().trim()
  if (role === 'grandparent' || role === 'great-grandparent') return 'grandparent'
  if (role === 'father' || role === 'mother' || role === 'parent') return 'parent'
  if (role === 'sibling') return 'sibling'
  if (role === 'spouse') return 'spouse'
  if (role === 'child') return 'child'
  return 'parent'
}

function isSyntheticMemberId(id: string): boolean {
  return id.startsWith('inviter-') || id === 'self'
}

/** True when this profile is a real tree doc admins can edit/delete. */
function canEditTreeMember(member: AdminTreeMember | null | undefined): boolean {
  if (!member) return false
  if (member.editable === false) return false
  if (isSyntheticMemberId(member.id)) return false
  return true
}

/**
 * When drilled into a member's sub-tree, Self is that member's profile on the host tree.
 * Admins should still be able to edit/delete that profile.
 */
function focusSelfEditableMember(
  focus: BuildFocus | null,
): AdminTreeMember | null {
  if (!focus || focus.kind !== 'member') return null
  const member = focus.member
  if (!canEditTreeMember({ ...member, isSelf: false })) return null
  return member
}

export type TreeRequest = {
  id: string
  uid: string
  fullName: string
  email: string
  phone: string
  dateOfBirth?: string
  location?: string
  notes: string
  fileName?: string
  fileDownloadUrl?: string
  intendedTree?: string
  relationshipFocus?: string
  status: 'pending' | 'in_progress' | 'completed'
  createdAt: string
  timestampMs: number
}

// Default fallback sample requests matching the design screens when Firestore is empty
const INITIAL_SAMPLE_REQUESTS: TreeRequest[] = [
  {
    id: 'req-sample-1',
    uid: 'sample-uid-1',
    fullName: 'Chinyere Achoromadu',
    email: 'chinyereachoromadu44@gmail.com',
    phone: '09034444237',
    dateOfBirth: '07 / 24 / 1988',
    location: 'Lagos, Nigeria',
    notes: 'Please help me build my family tree starting from my parents and siblings.',
    fileName: 'Family_Tree_Data.xlsx',
    fileDownloadUrl: '#',
    intendedTree: 'Paternal & Maternal Lineage',
    relationshipFocus: 'Immediate & Extended Family',
    status: 'pending',
    createdAt: 'OCT.25, 2026 2:30PM',
    timestampMs: Date.now() - 3600000,
  },
  {
    id: 'req-sample-2',
    uid: 'sample-uid-2',
    fullName: 'Chinwe Nwosu',
    email: 'chinwe.nwosu@gmail.com',
    phone: '08023334455',
    dateOfBirth: '11 / 12 / 1990',
    location: 'Abuja, Nigeria',
    notes: 'I have attached my family records excel sheet.',
    fileName: 'Nwosu_Family_Records.xlsx',
    fileDownloadUrl: '#',
    intendedTree: 'Maternal Lineage',
    relationshipFocus: 'Grandparents & Siblings',
    status: 'pending',
    createdAt: 'OCT.24, 2026 2:30PM',
    timestampMs: Date.now() - 86400000,
  },
  {
    id: 'req-sample-3',
    uid: 'sample-uid-3',
    fullName: 'Daniel Peters',
    email: 'daniel4peter@gmail.com',
    phone: '08134445566',
    dateOfBirth: '03 / 15 / 1985',
    location: 'Port Harcourt, Nigeria',
    notes: 'Assistance needed to organize my family records.',
    fileName: 'Peters_Family_Tree.xlsx',
    fileDownloadUrl: '#',
    intendedTree: 'Paternal Lineage',
    relationshipFocus: 'Children & Spouses',
    status: 'in_progress',
    createdAt: 'OCT.23, 2026 2:30PM',
    timestampMs: Date.now() - 172800000,
  },
]

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/)
  if (!parts[0]) return '?'
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function formatDateStr(timestamp: any): string {
  if (!timestamp) return 'OCT.25, 2026 2:30PM'
  try {
    const d = timestamp.toDate ? timestamp.toDate() : new Date(timestamp)
    return (
      d
        .toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
        .toUpperCase() +
      ' ' +
      d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
    )
  } catch {
    return 'OCT.25, 2026 2:30PM'
  }
}

type FocusTreeUser = {
  uid: string
  name: string
  email: string
}

/** Account tree or an unclaimed member sub-tree the admin is building. */
type BuildFocus =
  | { kind: 'account'; uid: string; name: string; email: string }
  | { kind: 'member'; hostUid: string; member: AdminTreeMember }

export default function CreateFamilyTreePage() {
  const [requests, setRequests] = useState<TreeRequest[]>(INITIAL_SAMPLE_REQUESTS)
  const [selectedRequestId, setSelectedRequestId] = useState<string>('req-sample-1')
  const [searchTerm, setSearchTerm] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'in_progress' | 'completed'>('all')

  // Request owner stays fixed; focusStack is who we're currently building for.
  const [buildingTreeForUser, setBuildingTreeForUser] = useState<FocusTreeUser | null>(null)
  const [focusStack, setFocusStack] = useState<BuildFocus[]>([])
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>('self')

  const [activeAddModalRole, setActiveAddModalRole] = useState<AddRoleType | null>(null)
  const [editingMember, setEditingMember] = useState<AdminTreeMember | null>(null)
  const [removingMemberId, setRemovingMemberId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [quickActionsMenuOpen, setQuickActionsMenuOpen] = useState(false)

  const activeFocus: BuildFocus | null = focusStack.length
    ? focusStack[focusStack.length - 1]
    : buildingTreeForUser
      ? { kind: 'account', ...buildingTreeForUser }
      : null

  const accountFocusUid = activeFocus?.kind === 'account' ? activeFocus.uid : null
  const memberFocus =
    activeFocus?.kind === 'member'
      ? { hostUid: activeFocus.hostUid, member: activeFocus.member }
      : null

  // Listen to Firestore treeBuildRequests
  useEffect(() => {
    const q = query(collection(db, 'treeBuildRequests'), orderBy('createdAt', 'desc'))
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (!snap.empty) {
          const loaded: TreeRequest[] = snap.docs.map((d) => {
            const data = d.data()
            const rawStatus = data.status || 'pending'
            const status: TreeRequest['status'] =
              rawStatus === 'in_progress' || rawStatus === 'queued'
                ? 'in_progress'
                : rawStatus === 'completed'
                  ? 'completed'
                  : 'pending'

            return {
              id: d.id,
              uid: data.uid || d.id,
              fullName: data.fullName || data.name || 'User',
              email: data.email || '',
              phone: data.phone || '—',
              dateOfBirth: data.dateOfBirth || '—',
              location: data.location || '—',
              notes: data.notes || data.message || 'No additional notes provided.',
              fileName: data.fileName || 'Family_Tree_Data.xlsx',
              fileDownloadUrl: data.fileDownloadUrl || '#',
              intendedTree: data.intendedTree || 'Paternal & Maternal Lineage',
              relationshipFocus: data.relationshipFocus || 'Immediate Family',
              status,
              createdAt: formatDateStr(data.createdAt),
              timestampMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now(),
            }
          })
          setRequests(loaded)
          if (loaded.length > 0 && !loaded.some((r) => r.id === selectedRequestId)) {
            setSelectedRequestId(loaded[0].id)
          }
        }
      },
      (err) => {
        console.warn('Error fetching tree build requests:', err)
      },
    )
    return () => unsub()
  }, [])

  // Currently selected request object
  const activeRequest = requests.find((r) => r.id === selectedRequestId) || requests[0]

  // Filtered requests list
  const filteredRequests = requests.filter((r) => {
    const matchesSearch =
      r.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.email.toLowerCase().includes(searchTerm.toLowerCase())
    const matchesStatus =
      statusFilter === 'all'
        ? true
        : statusFilter === 'pending'
          ? r.status === 'pending'
          : statusFilter === 'in_progress'
            ? r.status === 'in_progress'
            : r.status === 'completed'

    return matchesSearch && matchesStatus
  })

  // Stats calculation
  const totalCount = requests.length
  const pendingCount = requests.filter((r) => r.status === 'pending').length
  const inProgressCount = requests.filter((r) => r.status === 'in_progress').length
  const completedCount = requests.filter((r) => r.status === 'completed').length

  // Handle Status Update
  async function handleUpdateStatus(reqId: string, newStatus: TreeRequest['status']) {
    setRequests((prev) => prev.map((r) => (r.id === reqId ? { ...r, status: newStatus } : r)))
    try {
      if (!reqId.startsWith('req-sample-')) {
        await updateDoc(doc(db, 'treeBuildRequests', reqId), {
          status: newStatus,
          updatedAt: serverTimestamp(),
        })
      }
    } catch (err) {
      console.warn('Error updating status:', err)
    }
  }

  // Host account tree: also loaded while focused on a member so sparse sub-trees can be
  // hydrated with relatives already linked on the host tree.
  const accountTreeData = useUserFamilyTree(accountFocusUid ?? memberFocus?.hostUid ?? null)
  const memberTreeData = useMemberSubtree(
    memberFocus?.hostUid ?? null,
    memberFocus?.member ?? null,
    accountTreeData.members,
  )
  const userTreeData = memberFocus ? memberTreeData : accountTreeData

  const activeTreeUser = useMemo(() => {
    if (!activeFocus) return null
    if (activeFocus.kind === 'account') {
      return { uid: activeFocus.uid, name: activeFocus.name, email: activeFocus.email }
    }
    return {
      uid: activeFocus.member.id,
      name: activeFocus.member.name.replace(/\s*\(Self\)\s*$/i, ''),
      email: activeFocus.member.email || '',
    }
  }, [activeFocus])

  const writeTarget = useMemo(() => {
    if (!activeFocus || !buildingTreeForUser) return null
    if (activeFocus.kind === 'account') {
      return { treeOwnerUid: activeFocus.uid, builtForMemberId: null as string | null }
    }
    return { treeOwnerUid: activeFocus.hostUid, builtForMemberId: activeFocus.member.id }
  }, [activeFocus, buildingTreeForUser])

  const editingFocusSelf = Boolean(
    editingMember && activeFocus?.kind === 'member' && editingMember.id === activeFocus.member.id,
  )

  const selectedMember = useMemo(() => {
    if (!selectedMemberId || selectedMemberId === 'self') {
      return userTreeData.members.find((m) => m.isSelf) ?? null
    }
    return userTreeData.members.find((m) => m.id === selectedMemberId) ?? null
  }, [selectedMemberId, userTreeData.members])

  function enterBuilder(user: FocusTreeUser) {
    setBuildingTreeForUser(user)
    setFocusStack([])
    setSelectedMemberId('self')
    setQuickActionsMenuOpen(false)
  }

  function leaveBuilder() {
    setBuildingTreeForUser(null)
    setFocusStack([])
    setSelectedMemberId('self')
    setActiveAddModalRole(null)
    setEditingMember(null)
    setActionError(null)
  }

  function currentHostUid(): string {
    if (!activeFocus) return buildingTreeForUser?.uid || ''
    if (activeFocus.kind === 'account') return activeFocus.uid
    return activeFocus.hostUid
  }

  /** Click a person → select them for edit / remove / open-their-tree. */
  function handleSelectMember(member: AdminTreeMember) {
    setActionError(null)
    if (member.isSelf) {
      setSelectedMemberId('self')
      return
    }
    setSelectedMemberId(member.id)
  }

  /** Drill into this person's tree (claimed account or unclaimed sub-tree). */
  function handleOpenMemberTree(member: AdminTreeMember) {
    if (member.isSelf) {
      setSelectedMemberId('self')
      return
    }

    if (member.claimed && member.targetTreeUid) {
      const next: BuildFocus = {
        kind: 'account',
        uid: member.targetTreeUid,
        name: member.name,
        email: member.email || '',
      }
      setFocusStack((prev) => {
        const last = prev[prev.length - 1]
        if (last?.kind === 'account' && last.uid === next.uid) return prev
        return [...prev, next]
      })
      setSelectedMemberId('self')
      return
    }

    const hostUid = currentHostUid()
    const next: BuildFocus = {
      kind: 'member',
      hostUid,
      member: { ...member, isSelf: false },
    }
    setFocusStack((prev) => {
      const last = prev[prev.length - 1]
      if (last?.kind === 'member' && last.member.id === next.member.id) return prev
      return [...prev, next]
    })
    setSelectedMemberId('self')
  }

  function resolveMemberWriteTarget(member: AdminTreeMember): {
    treeOwnerUid: string
    builtForMemberId: string | null
    token: string
  } | null {
    if (!buildingTreeForUser || !activeFocus) return null

    // Drilled-in focus person (shown as Self, or edited via that profile) lives on the host tree.
    if (
      activeFocus.kind === 'member' &&
      (member.isSelf || member.id === activeFocus.member.id)
    ) {
      const focusMember = focusSelfEditableMember(activeFocus)
      if (!focusMember) return null
      return {
        treeOwnerUid: activeFocus.hostUid,
        builtForMemberId: null,
        token: focusMember.id,
      }
    }

    if (!writeTarget || member.isSelf || !canEditTreeMember(member)) return null
    return {
      treeOwnerUid: writeTarget.treeOwnerUid,
      builtForMemberId: writeTarget.builtForMemberId,
      token: member.id,
    }
  }

  async function handleRemoveMember(member: AdminTreeMember) {
    const target = resolveMemberWriteTarget(member)
    if (!target) return
    const confirmed = window.confirm(
      `Delete ${member.name.replace(/\s*\(Self\)\s*$/i, '')} from this tree?\n\nThis removes their profile link${
        member.claimed ? ' (their DengiTree account stays, but they leave this tree)' : ''
      }.`,
    )
    if (!confirmed) return

    setRemovingMemberId(member.id)
    setActionError(null)
    try {
      await adminRemoveFamilyMemberFromTree({
        treeOwnerUid: target.treeOwnerUid,
        builtForMemberId: target.builtForMemberId,
        token: target.token,
      })
      setSelectedMemberId('self')
      setEditingMember(null)
      // If we deleted the person whose sub-tree we were building, step back.
      if (member.isSelf && activeFocus?.kind === 'member') {
        setFocusStack((prev) => prev.slice(0, -1))
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not delete this profile.')
    } finally {
      setRemovingMemberId(null)
    }
  }

  function handleEditMember(member: AdminTreeMember) {
    setActionError(null)
    if (member.isSelf && activeFocus?.kind === 'member') {
      const focusMember = focusSelfEditableMember(activeFocus)
      if (!focusMember) return
      setEditingMember({ ...focusMember, isSelf: false })
      return
    }
    if (!canEditTreeMember(member) || member.isSelf) return
    setEditingMember(member)
  }

  function handleFocusBack() {
    setFocusStack((prev) => prev.slice(0, -1))
    setSelectedMemberId('self')
  }

  return (
    <>
      <AdminPageToolbar
        title="Create Family Tree"
        subtitle="Open a request and edit that user’s tree — add, update, or remove relatives for the right person."
      />

      {/* Main Container */}
      <div style={{ padding: '1.25rem 1.75rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
        {/* VIEW 1: Tree Builder Mode */}
        {buildingTreeForUser && activeTreeUser ? (
          <TreeBuilderCanvasView
            requestOwner={buildingTreeForUser}
            targetUser={activeTreeUser}
            focusKind={activeFocus?.kind ?? 'account'}
            treeData={userTreeData}
            selectedMemberId={selectedMemberId}
            selectedMember={selectedMember}
            canFocusBack={focusStack.length > 0}
            onFocusBack={handleFocusBack}
            onSelectMember={handleSelectMember}
            onSelectSelf={() => setSelectedMemberId('self')}
            onOpenMemberTree={handleOpenMemberTree}
            onEditMember={handleEditMember}
            onRemoveMember={(member) => void handleRemoveMember(member)}
            removingMemberId={removingMemberId}
            actionError={actionError}
            onBack={leaveBuilder}
            onOpenAddModal={(role) => setActiveAddModalRole(role)}
            quickActionsOpen={quickActionsMenuOpen}
            setQuickActionsOpen={setQuickActionsMenuOpen}
            canEditFocusSelf={Boolean(focusSelfEditableMember(activeFocus))}
          />
        ) : (
          /* VIEW 2: Requests List & Details Panel */
          <>
            {/* Top Stat Summary Cards */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                gap: '1rem',
              }}
            >
              <StatCard
                icon="👥"
                bgColor="#eef6e8"
                iconColor="#163706"
                count={totalCount}
                label="Total Requests"
              />
              <StatCard
                icon="🕒"
                bgColor="#fef3c7"
                iconColor="#92400e"
                count={pendingCount}
                label="Pending Review"
              />
              <StatCard
                icon="⚙"
                bgColor="#dbeafe"
                iconColor="#1e40af"
                count={inProgressCount}
                label="In Progress"
              />
              <StatCard
                icon="✓"
                bgColor="#dcfce7"
                iconColor="#166534"
                count={completedCount}
                label="Completed"
              />
            </div>

            {/* Two-Column Grid: List & Selected Request */}
            <div className="dt-tree-requests-grid">
              {/* Left Column: Request List */}
              <div
                style={{
                  background: '#ffffff',
                  border: '1px solid #d4d9cf',
                  borderRadius: '14px',
                  padding: '1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.85rem',
                }}
              >
                {/* Search & Filter Header */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as any)}
                    style={{
                      padding: '0.45rem 0.65rem',
                      borderRadius: '8px',
                      border: '1px solid #c8d2c2',
                      background: '#f8faf6',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      color: '#163706',
                      cursor: 'pointer',
                    }}
                  >
                    <option value="all">Request ({filteredRequests.length})</option>
                    <option value="pending">Pending ({pendingCount})</option>
                    <option value="in_progress">In Progress ({inProgressCount})</option>
                    <option value="completed">Completed ({completedCount})</option>
                  </select>

                  <div style={{ flex: 1, position: 'relative' }}>
                    <input
                      type="text"
                      placeholder="Search by name or email..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '0.45rem 0.65rem 0.45rem 1.8rem',
                        borderRadius: '8px',
                        border: '1px solid #c8d2c2',
                        fontSize: '0.78rem',
                        background: '#ffffff',
                      }}
                    />
                    <span
                      style={{
                        position: 'absolute',
                        left: '0.55rem',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        fontSize: '0.75rem',
                        color: '#717d6a',
                      }}
                    >
                      🔍
                    </span>
                  </div>
                </div>

                {/* List Items */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', minHeight: '380px' }}>
                  {filteredRequests.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '2rem', color: '#717d6a', fontSize: '0.85rem' }}>
                      No build requests found.
                    </div>
                  ) : (
                    filteredRequests.map((req) => {
                      const isSelected = req.id === activeRequest?.id
                      return (
                        <div
                          key={req.id}
                          onClick={() => setSelectedRequestId(req.id)}
                          style={{
                            padding: '0.75rem 0.85rem',
                            borderRadius: '10px',
                            border: isSelected ? '2px solid #34611d' : '1px solid #e1e7dc',
                            background: isSelected ? '#f2f8ed' : '#ffffff',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.75rem',
                            transition: 'all 0.15s ease',
                          }}
                        >
                          <div
                            style={{
                              width: '38px',
                              height: '38px',
                              borderRadius: '50%',
                              background: isSelected ? '#163706' : '#d4e3c7',
                              color: isSelected ? '#ffffff' : '#163706',
                              fontWeight: 700,
                              fontSize: '0.85rem',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            {getInitials(req.fullName)}
                          </div>

                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.35rem' }}>
                              <strong
                                style={{
                                  fontSize: '0.85rem',
                                  color: '#163706',
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                              >
                                {req.fullName}
                              </strong>
                              <StatusPill status={req.status} />
                            </div>

                            <p
                              style={{
                                margin: '0.15rem 0 0',
                                fontSize: '0.74rem',
                                color: '#5c6456',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {req.email}
                            </p>

                            <span style={{ fontSize: '0.68rem', color: '#828e7a', marginTop: '0.1rem', display: 'block' }}>
                              {req.createdAt}
                            </span>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>

                {/* Pagination footer */}
                <div
                  style={{
                    paddingTop: '0.5rem',
                    borderTop: '1px solid #e1e7dc',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: '0.72rem',
                    color: '#5c6456',
                  }}
                >
                  <span>Showing 1-{filteredRequests.length} of {requests.length} requests</span>
                  <div style={{ display: 'flex', gap: '0.25rem' }}>
                    <button
                      type="button"
                      disabled
                      style={{ border: '1px solid #d0d8c8', background: '#fff', borderRadius: '4px', padding: '0.1rem 0.4rem', cursor: 'not-allowed' }}
                    >
                      &lt;
                    </button>
                    <span style={{ fontWeight: 700, padding: '0.1rem 0.3rem' }}>1</span>
                    <button
                      type="button"
                      disabled
                      style={{ border: '1px solid #d0d8c8', background: '#fff', borderRadius: '4px', padding: '0.1rem 0.4rem', cursor: 'not-allowed' }}
                    >
                      &gt;
                    </button>
                  </div>
                </div>
              </div>

              {/* Right Column: Selected Request Details */}
              {activeRequest ? (
                <div
                  style={{
                    background: '#ffffff',
                    border: '1px solid #d4d9cf',
                    borderRadius: '14px',
                    padding: '1.25rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '1.25rem',
                  }}
                >
                  {/* Selected Request Header */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      borderBottom: '1px solid #e1e7dc',
                      paddingBottom: '1rem',
                      flexWrap: 'wrap',
                      gap: '0.75rem',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
                      <div
                        style={{
                          width: '46px',
                          height: '46px',
                          borderRadius: '50%',
                          background: '#163706',
                          color: '#ffffff',
                          fontWeight: 700,
                          fontSize: '1.05rem',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {getInitials(activeRequest.fullName)}
                      </div>

                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700, color: '#163706' }}>
                            {activeRequest.fullName}
                          </h2>
                          <StatusPill status={activeRequest.status} />
                        </div>
                        <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: '#5c6456' }}>
                          {activeRequest.email} · {activeRequest.createdAt}
                        </p>
                      </div>
                    </div>

                    {/* Button: Start Building Family Tree */}
                    <button
                      type="button"
                      onClick={() =>
                        enterBuilder({
                          uid: activeRequest.uid,
                          name: activeRequest.fullName,
                          email: activeRequest.email,
                        })
                      }
                      style={{
                        background: '#163706',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '0.6rem 1.1rem',
                        fontSize: '0.85rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.45rem',
                        boxShadow: '0 2px 5px rgba(22, 55, 6, 0.2)',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <IconTree size={16} />
                      Edit Family Tree
                    </button>
                  </div>

                  {/* Grid Cards for Request Details */}
                  <div className="dt-tree-detail-grid">
                    {/* User Information */}
                    <div
                      style={{
                        background: '#f8faf6',
                        border: '1px solid #dce5d5',
                        borderRadius: '10px',
                        padding: '1rem',
                      }}
                    >
                      <h3 style={{ fontSize: '0.82rem', fontWeight: 700, color: '#163706', margin: '0 0 0.85rem', borderBottom: '1px solid #e1e8db', paddingBottom: '0.4rem' }}>
                        User Information
                      </h3>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.8rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: '#5c6456', fontWeight: 600 }}>Full Name:</span>
                          <strong style={{ color: '#163706' }}>{activeRequest.fullName}</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: '#5c6456', fontWeight: 600 }}>Email Address:</span>
                          <span style={{ color: '#163706' }}>{activeRequest.email}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: '#5c6456', fontWeight: 600 }}>Phone Number:</span>
                          <span style={{ color: '#163706' }}>{activeRequest.phone}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: '#5c6456', fontWeight: 600 }}>Date of Birth:</span>
                          <span style={{ color: '#163706' }}>{activeRequest.dateOfBirth}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: '#5c6456', fontWeight: 600 }}>Location:</span>
                          <span style={{ color: '#163706' }}>{activeRequest.location}</span>
                        </div>
                      </div>
                    </div>

                    {/* User's Message */}
                    <div
                      style={{
                        background: '#f8faf6',
                        border: '1px solid #dce5d5',
                        borderRadius: '10px',
                        padding: '1rem',
                        display: 'flex',
                        flexDirection: 'column',
                      }}
                    >
                      <h3 style={{ fontSize: '0.82rem', fontWeight: 700, color: '#163706', margin: '0 0 0.6rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <span>ℹ</span> User's Message
                      </h3>
                      <div
                        style={{
                          background: '#ffffff',
                          border: '1px solid #e1e8db',
                          borderRadius: '8px',
                          padding: '0.75rem',
                          fontSize: '0.8rem',
                          color: '#2a3325',
                          flex: 1,
                          lineHeight: 1.45,
                        }}
                      >
                        {activeRequest.notes}
                      </div>
                    </div>

                    {/* Upload Excel File */}
                    <div
                      style={{
                        background: '#f8faf6',
                        border: '1px solid #dce5d5',
                        borderRadius: '10px',
                        padding: '1rem',
                      }}
                    >
                      <h3 style={{ fontSize: '0.82rem', fontWeight: 700, color: '#163706', margin: '0 0 0.6rem' }}>
                        Uploaded File
                      </h3>
                      <div
                        style={{
                          background: '#ffffff',
                          border: '1px dashed #b8caab',
                          borderRadius: '8px',
                          padding: '0.75rem',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '0.5rem',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <span style={{ fontSize: '1.2rem' }}>📊</span>
                          <div>
                            <strong style={{ fontSize: '0.8rem', color: '#163706', display: 'block' }}>
                              {activeRequest.fileName || 'Family_Tree_Data.xlsx'}
                            </strong>
                            <span style={{ fontSize: '0.7rem', color: '#68775f' }}>Spreadsheet Data</span>
                          </div>
                        </div>

                        {activeRequest.fileDownloadUrl && activeRequest.fileDownloadUrl !== '#' ? (
                          <a
                            href={activeRequest.fileDownloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              background: '#34611d',
                              color: '#ffffff',
                              borderRadius: '6px',
                              padding: '0.3rem 0.65rem',
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              textDecoration: 'none',
                            }}
                          >
                            Download
                          </a>
                        ) : (
                          <span style={{ fontSize: '0.75rem', color: '#828e7a' }}>Attached</span>
                        )}
                      </div>
                    </div>

                    {/* Family Tree Details */}
                    <div
                      style={{
                        background: '#f8faf6',
                        border: '1px solid #dce5d5',
                        borderRadius: '10px',
                        padding: '1rem',
                      }}
                    >
                      <h3 style={{ fontSize: '0.82rem', fontWeight: 700, color: '#163706', margin: '0 0 0.6rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <span>ℹ</span> Family Tree Details
                      </h3>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.8rem' }}>
                        <div>
                          <span style={{ color: '#5c6456', fontSize: '0.74rem', display: 'block' }}>Intended Family Tree:</span>
                          <strong style={{ color: '#163706' }}>{activeRequest.intendedTree}</strong>
                        </div>
                        <div>
                          <span style={{ color: '#5c6456', fontSize: '0.74rem', display: 'block' }}>Relationship Focus:</span>
                          <strong style={{ color: '#163706' }}>{activeRequest.relationshipFocus}</strong>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Next Steps Panel */}
                  <div
                    style={{
                      background: '#f2f7ee',
                      border: '1px solid #c9dcb8',
                      borderRadius: '10px',
                      padding: '1rem 1.25rem',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '1rem',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <h3 style={{ fontSize: '0.85rem', fontWeight: 700, color: '#163706', margin: '0 0 0.3rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        💡 Next Steps
                      </h3>
                      <p style={{ margin: '0 0 0.4rem', fontSize: '0.75rem', color: '#5c6456' }}>
                        Review the uploaded file and help the user create their family tree:
                      </p>
                      <div style={{ display: 'flex', gap: '1rem', fontSize: '0.75rem', color: '#163706', fontWeight: 600 }}>
                        <span>✓ Check family members list</span>
                        <span>✓ Confirm tree structure</span>
                        <span>✓ Notify user when completed</span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      {activeRequest.status === 'pending' ? (
                        <button
                          type="button"
                          onClick={() => handleUpdateStatus(activeRequest.id, 'in_progress')}
                          style={{
                            background: '#1e40af',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: '8px',
                            padding: '0.55rem 1rem',
                            fontSize: '0.8rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          ✓ Mark as In Progress
                        </button>
                      ) : null}

                      {activeRequest.status !== 'completed' ? (
                        <button
                          type="button"
                          onClick={() => handleUpdateStatus(activeRequest.id, 'completed')}
                          style={{
                            background: '#166534',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: '8px',
                            padding: '0.55rem 1rem',
                            fontSize: '0.8rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          ✓ Mark as Completed
                        </button>
                      ) : (
                        <span
                          style={{
                            background: '#dcfce7',
                            color: '#166534',
                            border: '1px solid #86efac',
                            borderRadius: '8px',
                            padding: '0.55rem 1rem',
                            fontSize: '0.8rem',
                            fontWeight: 700,
                          }}
                        >
                          ✓ Tree Completed
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </>
        )}
      </div>

      {/* Add Relative Modal — always adds for the person whose tree is currently focused */}
      {activeAddModalRole && buildingTreeForUser && activeTreeUser && writeTarget ? (
        <AddRelativeModal
          role={activeAddModalRole}
          focusName={activeTreeUser.name}
          treeOwnerUid={writeTarget.treeOwnerUid}
          builtForMemberId={writeTarget.builtForMemberId}
          treeMembers={userTreeData.members}
          onClose={() => setActiveAddModalRole(null)}
          onCreated={() => {
            setActiveAddModalRole(null)
            setSelectedMemberId('self')
          }}
        />
      ) : null}

      {editingMember && buildingTreeForUser && activeTreeUser && writeTarget ? (
        <AddRelativeModal
          role={roleToAddType(editingMember.rawRole)}
          focusName={editingFocusSelf ? accountTreeData.ownerName || activeTreeUser.name : activeTreeUser.name}
          treeOwnerUid={
            resolveMemberWriteTarget(editingMember)?.treeOwnerUid ?? writeTarget.treeOwnerUid
          }
          builtForMemberId={
            resolveMemberWriteTarget(editingMember)?.builtForMemberId ??
            writeTarget.builtForMemberId
          }
          // The focus person's own profile lives on the host tree, so its parent links
          // (and pick lists) must resolve against host members.
          treeMembers={editingFocusSelf ? accountTreeData.members : userTreeData.members}
          connectionMembers={userTreeData.members}
          editingMember={editingMember}
          onClose={() => setEditingMember(null)}
          onCreated={() => {
            setEditingMember(null)
          }}
        />
      ) : null}
    </>
  )
}

/* Stat Card Component */
function StatCard({
  icon,
  bgColor,
  iconColor,
  count,
  label,
}: {
  icon: string
  bgColor: string
  iconColor: string
  count: number
  label: string
}) {
  return (
    <div
      style={{
        background: '#ffffff',
        border: '1px solid #d4d9cf',
        borderRadius: '12px',
        padding: '0.85rem 1.1rem',
        display: 'flex',
        alignItems: 'center',
        gap: '0.85rem',
      }}
    >
      <div
        style={{
          width: '42px',
          height: '42px',
          borderRadius: '50%',
          background: bgColor,
          color: iconColor,
          fontSize: '1.1rem',
          fontWeight: 700,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        {icon}
      </div>
      <div>
        <span style={{ fontSize: '1.35rem', fontWeight: 800, color: '#163706', lineHeight: 1 }}>
          {count}
        </span>
        <span style={{ display: 'block', fontSize: '0.78rem', color: '#5c6456', fontWeight: 600, marginTop: '0.15rem' }}>
          {label}
        </span>
      </div>
    </div>
  )
}

/* Status Pill Badge Component */
function StatusPill({ status }: { status: TreeRequest['status'] }) {
  if (status === 'completed') {
    return (
      <span
        style={{
          background: '#dcfce7',
          color: '#166534',
          border: '1px solid #86efac',
          borderRadius: '999px',
          padding: '0.15rem 0.55rem',
          fontSize: '0.72rem',
          fontWeight: 700,
        }}
      >
        Completed
      </span>
    )
  }
  if (status === 'in_progress') {
    return (
      <span
        style={{
          background: '#dbeafe',
          color: '#1e40af',
          border: '1px solid #93c5fd',
          borderRadius: '999px',
          padding: '0.15rem 0.55rem',
          fontSize: '0.72rem',
          fontWeight: 700,
        }}
      >
        In Progress
      </span>
    )
  }
  return (
    <span
      style={{
        background: '#fef3c7',
        color: '#92400e',
        border: '1px solid #fde68a',
        borderRadius: '999px',
        padding: '0.15rem 0.55rem',
        fontSize: '0.72rem',
        fontWeight: 700,
      }}
    >
      Pending
    </span>
  )
}

/* Tree Builder Canvas Component */
function TreeBuilderCanvasView({
  requestOwner,
  targetUser,
  focusKind,
  treeData,
  selectedMemberId,
  selectedMember,
  canFocusBack,
  onFocusBack,
  onSelectMember,
  onSelectSelf,
  onOpenMemberTree,
  onEditMember,
  onRemoveMember,
  removingMemberId,
  actionError,
  onBack,
  onOpenAddModal,
  quickActionsOpen,
  setQuickActionsOpen,
  canEditFocusSelf,
}: {
  requestOwner: { uid: string; name: string; email: string }
  targetUser: { uid: string; name: string; email: string }
  focusKind: 'account' | 'member'
  treeData: ReturnType<typeof useUserFamilyTree>
  selectedMemberId: string | null
  selectedMember: AdminTreeMember | null
  canFocusBack: boolean
  onFocusBack: () => void
  onSelectMember: (member: AdminTreeMember) => void
  onSelectSelf: () => void
  onOpenMemberTree: (member: AdminTreeMember) => void
  onEditMember: (member: AdminTreeMember) => void
  onRemoveMember: (member: AdminTreeMember) => void
  removingMemberId: string | null
  actionError: string | null
  onBack: () => void
  onOpenAddModal: (role: AddRoleType) => void
  quickActionsOpen: boolean
  setQuickActionsOpen: (open: boolean) => void
  canEditFocusSelf: boolean
}) {
  const { members, loading } = treeData
  const selfMember = members.find((m) => m.isSelf)
  const anchorLabel = targetUser.name
  const isDrilledIn = canFocusBack

  const grandparents = members.filter((m) => !m.isSelf && m.rawRole === 'grandparent')
  const parents = members.filter(
    (m) => !m.isSelf && (m.rawRole === 'father' || m.rawRole === 'mother' || m.rawRole === 'parent'),
  )
  const spouses = members.filter((m) => !m.isSelf && m.rawRole === 'spouse')
  const siblings = members.filter((m) => !m.isSelf && m.rawRole === 'sibling')
  const children = members.filter((m) => !m.isSelf && m.rawRole === 'child')

  const userInitials = getInitials(targetUser.name)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {/* Back Top Nav Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={onBack}
            style={{
              background: '#ffffff',
              border: '1px solid #c9dcb8',
              borderRadius: '8px',
              padding: '0.5rem 0.9rem',
              fontSize: '0.82rem',
              fontWeight: 700,
              color: '#163706',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
            }}
          >
            ← Back to Requests
          </button>
          {canFocusBack ? (
            <button
              type="button"
              onClick={onFocusBack}
              style={{
                background: '#eef5e8',
                border: '1px solid #c9dcb8',
                borderRadius: '8px',
                padding: '0.5rem 0.9rem',
                fontSize: '0.82rem',
                fontWeight: 700,
                color: '#163706',
                cursor: 'pointer',
              }}
            >
              ← Back to {requestOwner.name}
            </button>
          ) : null}
        </div>

        <span style={{ fontSize: '0.85rem', color: '#5c6456', textAlign: 'right' }}>
          Request:{' '}
          <strong style={{ color: '#163706' }}>{requestOwner.name}</strong>
          {isDrilledIn ? (
            <>
              {' '}
              · Building for:{' '}
              <strong style={{ color: '#163706' }}>{targetUser.name}</strong>
              {focusKind === 'member' ? ' (unclaimed)' : ''}
            </>
          ) : null}
        </span>
      </div>

      <div
        style={{
          background: '#eef5e8',
          border: '1px solid #c9dcb8',
          borderRadius: '10px',
          padding: '0.65rem 0.9rem',
          fontSize: '0.82rem',
          color: '#163706',
        }}
      >
        Click a person to <strong>select</strong> them, then use Quick Actions to
        <strong> edit</strong>, <strong>remove</strong>, or <strong>open their tree</strong>
        {focusKind === 'member' ? ' (unclaimed profile — admin sub-tree)' : ''}.
        Currently building for: <strong>{anchorLabel}</strong>
        {selectedMember && !selectedMember.isSelf ? ` · Selected: ${selectedMember.name}` : null}
      </div>

      {actionError ? (
        <div
          style={{
            background: '#fee2e2',
            color: '#991b1b',
            border: '1px solid #fecaca',
            borderRadius: '10px',
            padding: '0.65rem 0.9rem',
            fontSize: '0.82rem',
            fontWeight: 600,
          }}
          role="alert"
        >
          {actionError}
        </div>
      ) : null}

      {/* Main Builder Grid: Canvas & Quick Actions */}
      <div className="dt-tree-builder-grid">
        {/* Interactive Tree Canvas */}
        <div
          className="dt-tree-builder-canvas"
          style={{
            background: '#f6fae2',
            border: '1px solid #d0dfbe',
            borderRadius: '16px',
            padding: 'clamp(0.85rem, 3vw, 2rem)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            position: 'relative',
          }}
        >
          {loading ? (
            <div style={{ color: '#5c6456', fontSize: '0.9rem' }}>Loading family tree data…</div>
          ) : members.length <= 1 ? (
            /* Standard Initial Tree Star Layout from Design Screenshots */
            <div className="dt-tree-star">
              <svg
                viewBox="0 0 380 380"
                preserveAspectRatio="xMidYMid meet"
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
              >
                <line x1="190" y1="190" x2="190" y2="70" stroke="#7e9c6b" strokeWidth="2" />
                <line x1="190" y1="190" x2="70" y2="190" stroke="#7e9c6b" strokeWidth="2" />
                <line x1="190" y1="190" x2="310" y2="190" stroke="#7e9c6b" strokeWidth="2" />
                <line x1="190" y1="190" x2="190" y2="310" stroke="#7e9c6b" strokeWidth="2" />
              </svg>

              <button
                type="button"
                onClick={onSelectSelf}
                className="dt-tree-star-node dt-tree-star-node--center"
                style={{
                  background: '#163706',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: 'clamp(0.95rem, 4vw, 1.4rem)',
                  boxShadow:
                    selectedMemberId === 'self' || selectedMember?.isSelf
                      ? '0 0 0 3px #fff, 0 0 0 6px #163706'
                      : '0 4px 12px rgba(22, 55, 6, 0.3)',
                  border: 'none',
                  cursor: 'pointer',
                }}
                title="Select tree owner"
              >
                {userInitials}
              </button>

              <button
                type="button"
                onClick={() => onOpenAddModal('parent')}
                className="dt-tree-star-node dt-tree-star-node--top"
              >
                <span style={{ fontSize: '1.1rem', lineHeight: 1 }}>+</span>
                <span>Add Parent</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenAddModal('sibling')}
                className="dt-tree-star-node dt-tree-star-node--left"
              >
                <span style={{ fontSize: '1.1rem', lineHeight: 1 }}>+</span>
                <span>Add Sibling</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenAddModal('spouse')}
                className="dt-tree-star-node dt-tree-star-node--right"
              >
                <span style={{ fontSize: '1.1rem', lineHeight: 1 }}>+</span>
                <span>Add Spouse</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenAddModal('child')}
                className="dt-tree-star-node dt-tree-star-node--bottom"
              >
                <span style={{ fontSize: '1.1rem', lineHeight: 1 }}>+</span>
                <span>Add Child</span>
              </button>
            </div>
          ) : (
            /* Rendered Pedigree Tree Members Diagram */
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '1.5rem', alignItems: 'center' }}>
              {/* Grandparents */}
              {grandparents.length > 0 ? (
                <div style={{ textAlign: 'center', width: '100%' }}>
                  <span style={{ fontSize: '0.7rem', textTransform: 'uppercase', color: '#68775f', fontWeight: 700 }}>Grandparents</span>
                  <div style={{ display: 'flex', justifyContent: 'center', gap: '1rem', marginTop: '0.4rem', flexWrap: 'wrap' }}>
                    {grandparents.map((m) => (
                      <CanvasMemberPill
                        key={m.id}
                        member={m}
                        selected={selectedMemberId === m.id}
                        onSelect={onSelectMember}
                        canEdit={canEditTreeMember(m)}
                        onEdit={onEditMember}
                        onRemove={onRemoveMember}
                        removing={removingMemberId === m.id}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              {grandparents.length > 0 ? (
                <div
                  aria-hidden="true"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '0.15rem',
                    color: '#4f6544',
                  }}
                >
                  <div style={{ width: 2, height: 16, background: '#7e9c6b', borderRadius: 2 }} />
                  <svg width="16" height="10" viewBox="0 0 16 10" fill="none">
                    <path d="M8 10L1 0h14L8 10z" fill="#34611d" />
                  </svg>
                  <span style={{ fontSize: '0.65rem', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                    Grandparents → Parents
                  </span>
                </div>
              ) : null}

              {/* Parents */}
              <div style={{ textAlign: 'center', width: '100%' }}>
                <span style={{ fontSize: '0.7rem', textTransform: 'uppercase', color: '#68775f', fontWeight: 700 }}>Parents</span>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '1rem', marginTop: '0.4rem', flexWrap: 'wrap' }}>
                  {parents.map((m) => (
                    <CanvasMemberPill
                      key={m.id}
                      member={m}
                      selected={selectedMemberId === m.id}
                      onSelect={onSelectMember}
                      canEdit={canEditTreeMember(m)}
                      onEdit={onEditMember}
                      onRemove={onRemoveMember}
                      removing={removingMemberId === m.id}
                    />
                  ))}
                  <button
                    type="button"
                    onClick={() => onOpenAddModal('parent')}
                    style={{
                      width: '56px',
                      height: '56px',
                      borderRadius: '50%',
                      border: '2px dashed #7e9c6b',
                      background: '#fff',
                      color: '#163706',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    +
                  </button>
                </div>
              </div>

              <div
                aria-hidden="true"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '0.15rem',
                  color: '#4f6544',
                }}
              >
                <div style={{ width: 2, height: 16, background: '#7e9c6b', borderRadius: 2 }} />
                <svg width="16" height="10" viewBox="0 0 16 10" fill="none">
                  <path d="M8 10L1 0h14L8 10z" fill="#34611d" />
                </svg>
                <span style={{ fontSize: '0.65rem', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                  Parents → Self
                </span>
              </div>

              {/* Self, Siblings & Spouses */}
              <div style={{ textAlign: 'center', width: '100%' }}>
                <span style={{ fontSize: '0.7rem', textTransform: 'uppercase', color: '#68775f', fontWeight: 700 }}>Self, Siblings & Spouses</span>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '1rem', marginTop: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    onClick={() => onOpenAddModal('sibling')}
                    style={{
                      width: '56px',
                      height: '56px',
                      borderRadius: '50%',
                      border: '2px dashed #7e9c6b',
                      background: '#fff',
                      color: '#163706',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                    title="Add Sibling"
                  >
                    +
                  </button>
                  {siblings.map((m) => (
                    <CanvasMemberPill
                      key={m.id}
                      member={m}
                      selected={selectedMemberId === m.id}
                      onSelect={onSelectMember}
                      canEdit={canEditTreeMember(m)}
                      onEdit={onEditMember}
                      onRemove={onRemoveMember}
                      removing={removingMemberId === m.id}
                    />
                  ))}
                  {selfMember ? (
                    <CanvasMemberPill
                      member={selfMember}
                      isSelf
                      selected={selectedMemberId === 'self' || selectedMemberId === selfMember.id}
                      onSelect={() => onSelectSelf()}
                      canEdit={canEditFocusSelf}
                      onEdit={onEditMember}
                      onRemove={onRemoveMember}
                      removing={removingMemberId === selfMember.id}
                    />
                  ) : null}
                  {spouses.map((m) => (
                    <CanvasMemberPill
                      key={m.id}
                      member={m}
                      selected={selectedMemberId === m.id}
                      onSelect={onSelectMember}
                      canEdit={canEditTreeMember(m)}
                      onEdit={onEditMember}
                      onRemove={onRemoveMember}
                      removing={removingMemberId === m.id}
                    />
                  ))}
                  <button
                    type="button"
                    onClick={() => onOpenAddModal('spouse')}
                    style={{
                      width: '56px',
                      height: '56px',
                      borderRadius: '50%',
                      border: '2px dashed #7e9c6b',
                      background: '#fff',
                      color: '#163706',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                    title="Add Spouse"
                  >
                    +
                  </button>
                </div>
              </div>

              {/* Children */}
              <div style={{ textAlign: 'center', width: '100%' }}>
                <span style={{ fontSize: '0.7rem', textTransform: 'uppercase', color: '#68775f', fontWeight: 700 }}>Children</span>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '1rem', marginTop: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  {children.map((m) => (
                    <CanvasMemberPill
                      key={m.id}
                      member={m}
                      selected={selectedMemberId === m.id}
                      onSelect={onSelectMember}
                      canEdit={canEditTreeMember(m)}
                      onEdit={onEditMember}
                      onRemove={onRemoveMember}
                      removing={removingMemberId === m.id}
                    />
                  ))}
                  <button
                    type="button"
                    onClick={() => onOpenAddModal('child')}
                    style={{
                      width: '56px',
                      height: '56px',
                      borderRadius: '50%',
                      border: '2px dashed #7e9c6b',
                      background: '#fff',
                      color: '#163706',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                    title="Add Child"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Quick Actions Right Panel */}
        <div
          className="dt-tree-builder-actions"
          style={{
            background: '#ffffff',
            border: '1px solid #d4d9cf',
            borderRadius: '16px',
            padding: '1.25rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '1rem',
          }}
        >
          <h3 style={{ fontSize: '0.95rem', fontWeight: 800, color: '#163706', margin: 0 }}>
            Quick Actions
          </h3>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', position: 'relative' }}>
            {/* Add family member with expanded dropdown */}
            <div
              style={{
                border: '1px solid #d0dfbe',
                borderRadius: '12px',
                background: '#f8faf6',
                overflow: 'hidden',
              }}
            >
              <button
                type="button"
                onClick={() => setQuickActionsOpen(!quickActionsOpen)}
                style={{
                  width: '100%',
                  padding: '0.75rem 0.85rem',
                  border: 'none',
                  background: 'transparent',
                  color: '#163706',
                  fontWeight: 700,
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', textAlign: 'left' }}>
                  <span style={{ fontSize: '1rem' }}>👥</span>
                  <span>Add relative for {anchorLabel}</span>
                </div>
                <span>{quickActionsOpen ? '▲' : '>'}</span>
              </button>

              {/* Sub-menu matching Design Screenshots 1 & 3 */}
              {quickActionsOpen ? (
                <div
                  style={{
                    background: '#eef4ea',
                    borderTop: '1px solid #d0dfbe',
                    display: 'flex',
                    flexDirection: 'column',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onOpenAddModal('grandparent')
                      setQuickActionsOpen(false)
                    }}
                    style={{
                      padding: '0.65rem 1rem',
                      border: 'none',
                      borderBottom: '1px solid #e1ebdb',
                      background: 'transparent',
                      textAlign: 'left',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      color: '#163706',
                      cursor: 'pointer',
                    }}
                  >
                    Grand Parents
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onOpenAddModal('parent')
                      setQuickActionsOpen(false)
                    }}
                    style={{
                      padding: '0.65rem 1rem',
                      border: 'none',
                      borderBottom: '1px solid #e1ebdb',
                      background: 'transparent',
                      textAlign: 'left',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      color: '#163706',
                      cursor: 'pointer',
                    }}
                  >
                    Parents
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onOpenAddModal('sibling')
                      setQuickActionsOpen(false)
                    }}
                    style={{
                      padding: '0.65rem 1rem',
                      border: 'none',
                      borderBottom: '1px solid #e1ebdb',
                      background: 'transparent',
                      textAlign: 'left',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      color: '#163706',
                      cursor: 'pointer',
                    }}
                  >
                    Siblings
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onOpenAddModal('spouse')
                      setQuickActionsOpen(false)
                    }}
                    style={{
                      padding: '0.65rem 1rem',
                      border: 'none',
                      borderBottom: '1px solid #e1ebdb',
                      background: 'transparent',
                      textAlign: 'left',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      color: '#163706',
                      cursor: 'pointer',
                    }}
                  >
                    Spouse
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onOpenAddModal('child')
                      setQuickActionsOpen(false)
                    }}
                    style={{
                      padding: '0.65rem 1rem',
                      border: 'none',
                      background: 'transparent',
                      textAlign: 'left',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      color: '#163706',
                      cursor: 'pointer',
                    }}
                  >
                    Child
                  </button>
                </div>
              ) : null}
            </div>

            {selectedMember ? (
              <div
                style={{
                  border: '1px solid #d0dfbe',
                  borderRadius: '12px',
                  background: '#ffffff',
                  padding: '0.85rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.5rem',
                }}
              >
                <div style={{ fontSize: '0.78rem', color: '#5c6456', fontWeight: 700 }}>
                  Selected profile
                </div>
                <strong style={{ fontSize: '0.9rem', color: '#163706' }}>
                  {selectedMember.name.replace(/\s*\(Self\)\s*$/i, '')}
                </strong>
                <span style={{ fontSize: '0.78rem', color: '#5c6456' }}>
                  {selectedMember.relationship}
                  {selectedMember.claimed ? ' · Claimed' : ' · Unclaimed'}
                </span>

                {(selectedMember.isSelf ? canEditFocusSelf : canEditTreeMember(selectedMember)) ? (
                  <>
                    <QuickActionButton
                      icon="✎"
                      label="Edit profile"
                      onClick={() => onEditMember(selectedMember)}
                    />
                    <button
                      type="button"
                      onClick={() => onRemoveMember(selectedMember)}
                      disabled={removingMemberId === selectedMember.id}
                      style={{
                        width: '100%',
                        padding: '0.75rem 0.85rem',
                        border: '1px solid #fecaca',
                        borderRadius: '12px',
                        background: '#fff5f5',
                        color: '#991b1b',
                        fontWeight: 700,
                        fontSize: '0.85rem',
                        cursor:
                          removingMemberId === selectedMember.id ? 'wait' : 'pointer',
                        opacity: removingMemberId === selectedMember.id ? 0.7 : 1,
                      }}
                    >
                      {removingMemberId === selectedMember.id
                        ? 'Deleting…'
                        : 'Delete profile'}
                    </button>
                  </>
                ) : selectedMember.isSelf && focusKind === 'account' ? (
                  <p style={{ margin: 0, fontSize: '0.78rem', color: '#5c6456', lineHeight: 1.4 }}>
                    Tree owner account can’t be deleted here. Select a relative to edit or delete
                    their profile.
                  </p>
                ) : (
                  <p style={{ margin: 0, fontSize: '0.78rem', color: '#5c6456', lineHeight: 1.4 }}>
                    This link is inferred from another tree and can’t be edited here. Open their
                    tree to manage members under that account.
                  </p>
                )}

                {!selectedMember.isSelf ? (
                  <QuickActionButton
                    icon="🌳"
                    label={`Open ${selectedMember.name.split(' ')[0]}'s tree`}
                    onClick={() => onOpenMemberTree(selectedMember)}
                  />
                ) : null}
              </div>
            ) : null}

            {/* Other Quick Action Buttons */}
            <QuickActionButton icon="🍃" label="View Full Tree" onClick={() => {}} />
            <QuickActionButton icon="📥" label="Download Tree" onClick={() => {}} />
            <QuickActionButton icon="📤" label="Share Tree" onClick={() => {}} />
          </div>
        </div>
      </div>

      {/* Sticky Edit / Delete on phones when a profile is selected */}
      {selectedMember &&
      (selectedMember.isSelf ? canEditFocusSelf : canEditTreeMember(selectedMember)) ? (
        <div className="dt-tree-mobile-actions" role="region" aria-label="Selected profile actions">
          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#5c6456' }}>
            {selectedMember.name.replace(/\s*\(Self\)\s*$/i, '')}
          </div>
          <div className="dt-tree-mobile-actions-row">
            <button
              type="button"
              onClick={() => onEditMember(selectedMember)}
              style={{
                border: '1px solid #c9dcb8',
                borderRadius: '10px',
                background: '#e8f0e3',
                color: '#163706',
                fontWeight: 700,
                fontSize: '0.85rem',
                cursor: 'pointer',
              }}
            >
              Edit profile
            </button>
            <button
              type="button"
              onClick={() => onRemoveMember(selectedMember)}
              disabled={removingMemberId === selectedMember.id}
              style={{
                border: '1px solid #fecaca',
                borderRadius: '10px',
                background: '#fff5f5',
                color: '#991b1b',
                fontWeight: 700,
                fontSize: '0.85rem',
                cursor: removingMemberId === selectedMember.id ? 'wait' : 'pointer',
                opacity: removingMemberId === selectedMember.id ? 0.7 : 1,
              }}
            >
              {removingMemberId === selectedMember.id ? 'Deleting…' : 'Delete profile'}
            </button>
          </div>
          {!selectedMember.isSelf ? (
            <button
              type="button"
              onClick={() => onOpenMemberTree(selectedMember)}
              style={{
                width: '100%',
                minHeight: 44,
                border: '1px solid #d0dfbe',
                borderRadius: '10px',
                background: '#ffffff',
                color: '#163706',
                fontWeight: 700,
                fontSize: '0.85rem',
                cursor: 'pointer',
              }}
            >
              Open their tree
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function QuickActionButton({
  icon,
  label,
  onClick,
}: {
  icon: string
  label: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        width: '100%',
        padding: '0.75rem 0.85rem',
        border: '1px solid #d0dfbe',
        borderRadius: '12px',
        background: '#ffffff',
        color: '#163706',
        fontWeight: 700,
        fontSize: '0.85rem',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        transition: 'all 0.15s ease',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <span style={{ fontSize: '1rem' }}>{icon}</span>
        <span>{label}</span>
      </div>
      <span>&gt;</span>
    </button>
  )
}

/* Canvas Member Pill Component */
function CanvasMemberPill({
  member,
  isSelf = false,
  selected = false,
  onSelect,
  canEdit = false,
  onEdit,
  onRemove,
  removing = false,
}: {
  member: AdminTreeMember
  isSelf?: boolean
  selected?: boolean
  onSelect?: (member: AdminTreeMember) => void
  canEdit?: boolean
  onEdit?: (member: AdminTreeMember) => void
  onRemove?: (member: AdminTreeMember) => void
  removing?: boolean
}) {
  const initials = getInitials(member.name)
  const pillActionStyle: CSSProperties = {
    border: 'none',
    borderRadius: '8px',
    width: '36px',
    height: '36px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: removing ? 'wait' : 'pointer',
    fontSize: '0.85rem',
    fontWeight: 800,
    flexShrink: 0,
    opacity: removing ? 0.65 : 1,
  }

  return (
    <div
      style={{
        position: 'relative',
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'stretch',
        gap: '0.3rem',
      }}
    >
      <button
        type="button"
        onClick={() => onSelect?.(member)}
        title={
          isSelf
            ? `${member.name} (current tree)`
            : `Select ${member.name} to edit, delete, or open their tree`
        }
        style={{
          background: isSelf ? '#163706' : '#ffffff',
          color: isSelf ? '#ffffff' : '#163706',
          border: selected
            ? '2px solid #34611d'
            : isSelf
              ? '2px solid #163706'
              : '1px solid #b8caab',
          borderRadius: '12px',
          padding: '0.5rem 0.85rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.55rem',
          minWidth: '130px',
          boxShadow: selected
            ? '0 0 0 3px rgba(52, 97, 29, 0.25)'
            : '0 2px 5px rgba(0,0,0,0.05)',
          cursor: 'pointer',
          font: 'inherit',
          textAlign: 'left',
        }}
      >
        {member.photoUrl ? (
          <img
            src={member.photoUrl}
            alt=""
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '50%',
              objectFit: 'cover',
              border: '1px solid #7e9c6b',
            }}
          />
        ) : (
          <div
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '50%',
              background: isSelf ? '#ffffff' : '#5c6456',
              color: isSelf ? '#163706' : '#ffffff',
              fontWeight: 700,
              fontSize: '0.78rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            {initials}
          </div>
        )}

        <div style={{ textAlign: 'left', minWidth: 0 }}>
          <strong
            style={{
              display: 'block',
              fontSize: '0.78rem',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {member.name}
            {!isSelf && !member.claimed ? (
              <span style={{ fontWeight: 600, opacity: 0.75 }}> · Unclaimed</span>
            ) : null}
          </strong>
          <span
            style={{
              fontSize: '0.68rem',
              color: isSelf ? '#d4e8c8' : '#5c6456',
              fontWeight: 600,
              display: 'block',
            }}
          >
            {isSelf ? (canEdit ? 'Building profile' : 'Tree Owner') : member.relationship}
          </span>
        </div>
      </button>

      {canEdit ? (
        <div style={{ display: 'flex', gap: '0.3rem', justifyContent: 'center' }}>
          <button
            type="button"
            title={`Edit ${member.name.replace(/\s*\(Self\)\s*$/i, '')}`}
            aria-label={`Edit ${member.name}`}
            disabled={removing}
            onClick={(e) => {
              e.stopPropagation()
              onEdit?.(member)
            }}
            style={{
              ...pillActionStyle,
              background: '#e8f0e3',
              color: '#163706',
              border: '1px solid #c9dcb8',
            }}
          >
            ✎
          </button>
          <button
            type="button"
            title={`Delete ${member.name.replace(/\s*\(Self\)\s*$/i, '')}`}
            aria-label={`Delete ${member.name}`}
            disabled={removing}
            onClick={(e) => {
              e.stopPropagation()
              onRemove?.(member)
            }}
            style={{
              ...pillActionStyle,
              background: '#fff5f5',
              color: '#991b1b',
              border: '1px solid #fecaca',
            }}
          >
            {removing ? '…' : '✕'}
          </button>
        </div>
      ) : null}
    </div>
  )
}

const fieldLabelStyle: CSSProperties = {
  display: 'block',
  fontSize: '0.78rem',
  fontWeight: 700,
  color: '#163706',
  marginBottom: '0.25rem',
}

const fieldInputStyle: CSSProperties = {
  width: '100%',
  padding: '0.55rem 0.75rem',
  borderRadius: '8px',
  border: '1px solid #c8d2c2',
  fontSize: '0.85rem',
  background: '#fff',
  boxSizing: 'border-box',
}

const sectionTitleStyle: CSSProperties = {
  margin: '0 0 0.55rem',
  fontSize: '0.82rem',
  fontWeight: 800,
  color: '#163706',
  letterSpacing: '0.01em',
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10)
}

type AdminParentOption = { id: string; label: string }

function normalizeAdminGender(value: string | null | undefined): 'male' | 'female' | 'other' | null {
  const g = String(value ?? '')
    .trim()
    .toLowerCase()
  if (g === 'male' || g === 'm' || g === 'man') return 'male'
  if (g === 'female' || g === 'f' || g === 'woman') return 'female'
  if (g === 'other') return 'other'
  return null
}

/** Parent pick lists for admin add-child / add-sibling (mirrors user-app ParentSelectFields). */
function adminParentPickOptions(
  role: AddRoleType,
  members: AdminTreeMember[],
): { fathers: AdminParentOption[]; mothers: AdminParentOption[] } {
  const self = members.find((m) => m.isSelf)
  const selfGender = normalizeAdminGender(self?.gender)
  const selfOption: AdminParentOption | null = self
    ? {
        id: self.id.startsWith('inviter-') ? 'self' : self.id,
        label: `${self.name.replace(/\s*\(Self\)\s*$/i, '')} (focus)`,
      }
    : null

  if (role === 'child') {
    const spouses = members.filter((m) => !m.isSelf && m.rawRole === 'spouse')
    const fathers: AdminParentOption[] = []
    const mothers: AdminParentOption[] = []
    if (selfOption && (selfGender === 'male' || !selfGender)) fathers.push(selfOption)
    if (selfOption && (selfGender === 'female' || !selfGender)) mothers.push(selfOption)
    for (const spouse of spouses) {
      const g =
        normalizeAdminGender(spouse.gender) ||
        (selfGender === 'male' ? 'female' : selfGender === 'female' ? 'male' : null)
      const opt = { id: spouse.id, label: spouse.name }
      if (g === 'male' || !g) fathers.push(opt)
      if (g === 'female' || !g) mothers.push(opt)
    }
    return { fathers, mothers }
  }

  if (role === 'sibling') {
    const parents = members.filter(
      (m) =>
        !m.isSelf &&
        (m.rawRole === 'parent' || m.rawRole === 'father' || m.rawRole === 'mother'),
    )
    const fathers: AdminParentOption[] = []
    const mothers: AdminParentOption[] = []
    for (const parent of parents) {
      const opt = { id: parent.id, label: parent.name }
      if (parent.parentSlot === 'father' || normalizeAdminGender(parent.gender) === 'male') {
        fathers.push(opt)
      } else if (
        parent.parentSlot === 'mother' ||
        normalizeAdminGender(parent.gender) === 'female'
      ) {
        mothers.push(opt)
      } else {
        fathers.push(opt)
        mothers.push(opt)
      }
    }
    return { fathers, mothers }
  }

  return { fathers: [], mothers: [] }
}

/** Keeps a hydrated shared-parent id selectable when the pick list doesn't include it. */
function withExistingParentOption(
  options: AdminParentOption[],
  selectedId: string,
  members: AdminTreeMember[],
): AdminParentOption[] {
  const id = selectedId.replace(/__as_mother$/, '').trim()
  if (!id || options.some((o) => o.id === id)) return options
  const match = members.find((m) => m.id === id)
  const label = match
    ? match.name.replace(/\s*\(Self\)\s*$/i, '')
    : id === 'self'
      ? 'Tree owner'
      : 'Linked parent (existing)'
  return [...options, { id, label }]
}

type ConnectionGroup = { label: string; names: string[] }

function isParentRole(role: string): boolean {
  return role === 'parent' || role === 'father' || role === 'mother'
}

/**
 * Read-only summary of who `editing` is already connected to (parents / spouse / siblings /
 * children). `members` is the tree the edit happens in; `focusName` is that tree's focus person.
 */
function describeExistingConnections(
  editing: AdminTreeMember,
  members: AdminTreeMember[],
  focusName: string,
): ConnectionGroup[] {
  const clean = (m: AdminTreeMember) => m.name.replace(/\s*\(Self\)\s*$/i, '')
  const groups: ConnectionGroup[] = []
  const push = (label: string, people: Array<AdminTreeMember | string | undefined | null>) => {
    const names = Array.from(
      new Set(
        people
          .map((p) => (typeof p === 'string' ? p : p ? clean(p) : ''))
          .filter((n) => n.trim().length > 0),
      ),
    )
    if (!names.length) return
    const existing = groups.find((g) => g.label === label)
    if (existing) {
      existing.names = Array.from(new Set([...existing.names, ...names]))
    } else {
      groups.push({ label, names })
    }
  }

  const self = members.find((m) => m.isSelf)
  const others = members.filter((m) => !m.isSelf && m.id !== editing.id)
  const role = editing.rawRole
  const sharesParent = (m: AdminTreeMember) => {
    const ids = [m.sharedFatherMemberId, m.sharedMotherMemberId].filter(Boolean)
    return ids.length === 0 || ids.includes(editing.id)
  }

  // Editing the view's own focus person: list everything linked to them.
  if (self && self.id === editing.id) {
    push('Parents', others.filter((m) => isParentRole(m.rawRole)))
    push('Spouse', others.filter((m) => m.rawRole === 'spouse'))
    push('Siblings', others.filter((m) => m.rawRole === 'sibling'))
    push('Children', others.filter((m) => m.rawRole === 'child'))
    push('Grandparents', others.filter((m) => m.rawRole === 'grandparent'))
    return groups
  }

  const focus = self ? clean(self) : focusName
  push('Connected to', [`${editing.relationship} of ${focus}`])

  if (role === 'child' || role === 'sibling') {
    const parentIds = [editing.sharedFatherMemberId, editing.sharedMotherMemberId]
    push(
      'Parents',
      parentIds
        .filter((id): id is string => Boolean(id))
        .map((id) => members.find((m) => m.id === id) ?? (id === self?.id ? self : null)),
    )
  } else if (isParentRole(role)) {
    push('Spouse', others.filter((m) => isParentRole(m.rawRole)))
    push('Children', [focus, ...others.filter((m) => m.rawRole === 'sibling' && sharesParent(m))])
  } else if (role === 'spouse') {
    push('Spouse', [focus])
    push('Children', others.filter((m) => m.rawRole === 'child' && sharesParent(m)))
  } else if (role === 'grandparent' || role === 'great-grandparent') {
    push(
      'Children',
      others.filter(
        (m) =>
          isParentRole(m.rawRole) &&
          ((editing.lineageSide === 'paternal' && (m.parentSlot === 'father' || m.rawRole === 'father')) ||
            (editing.lineageSide === 'maternal' && (m.parentSlot === 'mother' || m.rawRole === 'mother'))),
      ),
    )
    push(
      'Spouse',
      others.filter(
        (m) => m.rawRole === 'grandparent' && m.lineageSide === editing.lineageSide && m.id !== editing.id,
      ),
    )
  }

  // Anyone who lists this person as a shared parent.
  push(
    'Children',
    others.filter(
      (m) =>
        (m.rawRole === 'child' || m.rawRole === 'sibling') &&
        (m.sharedFatherMemberId === editing.id || m.sharedMotherMemberId === editing.id),
    ),
  )
  return groups
}

/* Modal for Admin to Add / Edit Relative for the focused person */
function AddRelativeModal({
  role,
  focusName,
  treeOwnerUid,
  builtForMemberId,
  treeMembers = [],
  connectionMembers,
  editingMember = null,
  onClose,
  onCreated,
}: {
  role: AddRoleType
  focusName: string
  treeOwnerUid: string
  builtForMemberId: string | null
  treeMembers?: AdminTreeMember[]
  /** Members used for the read-only "Existing connections" summary (defaults to treeMembers). */
  connectionMembers?: AdminTreeMember[]
  editingMember?: AdminTreeMember | null
  onClose: () => void
  onCreated: () => void
}) {
  const isEdit = Boolean(editingMember)

  const splitName = (full: string) => {
    const parts = full.trim().split(/\s+/).filter(Boolean)
    if (parts.length === 0) return { first: '', middle: '', last: '' }
    if (parts.length === 1) return { first: parts[0], middle: '', last: '' }
    if (parts.length === 2) return { first: parts[0], middle: '', last: parts[1] }
    return { first: parts[0], middle: parts.slice(1, -1).join(' '), last: parts[parts.length - 1] }
  }

  const initialNames = editingMember
    ? {
        first: editingMember.firstName?.trim() || splitName(editingMember.name).first,
        middle: editingMember.middleName?.trim() || splitName(editingMember.name).middle,
        last: editingMember.lastName?.trim() || splitName(editingMember.name).last,
      }
    : { first: '', middle: '', last: '' }

  const parentOptions = useMemo(
    () => adminParentPickOptions(role, treeMembers),
    [role, treeMembers],
  )

  const [firstName, setFirstName] = useState(initialNames.first)
  const [middleName, setMiddleName] = useState(initialNames.middle)
  const [lastName, setLastName] = useState(initialNames.last)
  const [dob, setDob] = useState(editingMember?.dateOfBirth || '')
  const [dateOfDeath, setDateOfDeath] = useState(editingMember?.dateOfDeath || '')
  const [gender, setGender] = useState(editingMember?.gender || '')
  const [status, setStatus] = useState<'living' | 'deceased'>(
    editingMember?.memberStatus === 'deceased' ? 'deceased' : 'living',
  )
  const [phone, setPhone] = useState(editingMember?.phone || '')
  const [email, setEmail] = useState(editingMember?.email || '')
  const [bio, setBio] = useState(editingMember?.bio || '')
  const [occupation, setOccupation] = useState(editingMember?.occupation || '')
  const [educationLevel, setEducationLevel] = useState(editingMember?.educationLevel || '')
  const [maritalStatus, setMaritalStatus] = useState(editingMember?.maritalStatus || '')
  const [anniversaryDate, setAnniversaryDate] = useState(editingMember?.anniversaryDate || '')
  const [parentSlot, setParentSlot] = useState<'father' | 'mother' | 'unknown'>(
    editingMember?.parentSlot === 'mother' || editingMember?.parentSlot === 'unknown'
      ? editingMember.parentSlot
      : 'father',
  )
  const [parentKind, setParentKind] = useState<'biological' | 'step' | 'adoptive'>(
    editingMember?.parentKind === 'step' || editingMember?.parentKind === 'adoptive'
      ? editingMember.parentKind
      : 'biological',
  )
  const [lineageSide, setLineageSide] = useState<'paternal' | 'maternal'>(
    editingMember?.lineageSide === 'maternal' ? 'maternal' : 'paternal',
  )
  const [siblingRelationship, setSiblingRelationship] = useState(
    editingMember?.siblingRelationship || 'brother',
  )
  const [sharedFatherId, setSharedFatherId] = useState(editingMember?.sharedFatherMemberId ?? '')
  const [sharedMotherId, setSharedMotherId] = useState(editingMember?.sharedMotherMemberId ?? '')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const hasStoredParentLinks = Boolean(
    editingMember?.sharedFatherMemberId || editingMember?.sharedMotherMemberId,
  )
  const autoFilledParentsRef = useRef(false)

  // Pre-select a lone parent option once. Never overwrite hydrated links when editing,
  // and don't re-fill after the admin deliberately clears a select.
  useEffect(() => {
    if (autoFilledParentsRef.current) return
    if (parentOptions.fathers.length === 0 && parentOptions.mothers.length === 0) return
    autoFilledParentsRef.current = true
    if (isEdit && hasStoredParentLinks) return
    if (parentOptions.fathers.length === 1) {
      setSharedFatherId((prev) => prev || parentOptions.fathers[0].id)
    }
    if (parentOptions.mothers.length === 1) {
      setSharedMotherId((prev) => prev || parentOptions.mothers[0].id)
    }
  }, [parentOptions, isEdit, hasStoredParentLinks])

  // Keep hydrated links selectable even when the pick list doesn't contain that person.
  const fatherOptions = useMemo(
    () => withExistingParentOption(parentOptions.fathers, sharedFatherId, treeMembers),
    [parentOptions.fathers, sharedFatherId, treeMembers],
  )
  const motherOptions = useMemo(
    () => withExistingParentOption(parentOptions.mothers, sharedMotherId, treeMembers),
    [parentOptions.mothers, sharedMotherId, treeMembers],
  )

  const existingConnections = useMemo(
    () =>
      editingMember ? describeExistingConnections(editingMember, connectionMembers ?? treeMembers, focusName) : [],
    [editingMember, connectionMembers, treeMembers, focusName],
  )

  const roleTitleMap: Record<AddRoleType, string> = {
    grandparent: 'Grandparent',
    parent: 'Parent',
    sibling: 'Sibling',
    spouse: 'Spouse',
    child: 'Child',
  }

  const today = todayIsoDate()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const name = [firstName.trim(), middleName.trim(), lastName.trim()].filter(Boolean).join(' ')
    if (!name) {
      setError('Please enter a name.')
      return
    }
    if (!gender.trim() && role !== 'parent' && role !== 'sibling') {
      setError('Please select a gender.')
      return
    }

    setSubmitting(true)
    setError(null)

    const payload = {
      treeOwnerUid,
      builtForMemberId,
      role,
      firstName: firstName.trim(),
      middleName: middleName.trim(),
      lastName: lastName.trim(),
      inviteeEmail: email.trim().toLowerCase() || null,
      phone: phone.trim() || null,
      memberStatus: status,
      gender: gender.trim() || null,
      bio: bio.trim() || null,
      dateOfBirth: dob.trim() || null,
      dateOfDeath: status === 'deceased' ? dateOfDeath.trim() || null : null,
      occupation: occupation.trim() || null,
      educationLevel: educationLevel.trim() || null,
      maritalStatus: role === 'spouse' ? maritalStatus.trim() || null : null,
      anniversaryDate: role === 'spouse' ? anniversaryDate.trim() || null : null,
      parentSlot: role === 'parent' || role === 'grandparent' ? parentSlot : null,
      parentKind: role === 'parent' ? parentKind : null,
      lineageSide: role === 'grandparent' ? lineageSide : null,
      siblingRelationship: role === 'sibling' ? siblingRelationship : null,
    } as const

    // Shared parent links only apply to child/sibling. For other roles they are omitted
    // entirely (not null) so incidental edits never wipe existing links.
    const sharedParents =
      role === 'child' || role === 'sibling'
        ? {
            sharedFatherMemberId: sharedFatherId.replace(/__as_mother$/, '').trim() || null,
            sharedMotherMemberId: sharedMotherId.replace(/__as_mother$/, '').trim() || null,
          }
        : {}

    try {
      if (isEdit && editingMember) {
        await adminUpdateFamilyMemberForTree({
          ...payload,
          ...sharedParents,
          token: editingMember.id,
        })
      } else {
        await adminCreateFamilyMemberForTree({ ...payload, ...sharedParents })
      }
      onCreated()
    } catch (err: unknown) {
      console.warn(isEdit ? 'Error updating family member:' : 'Error adding family member:', err)
      setError(
        err instanceof Error
          ? err.message
          : isEdit
            ? 'Failed to update relative.'
            : 'Failed to add relative.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(15, 23, 12, 0.65)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1.5rem',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        style={{
          background: '#ffffff',
          width: '100%',
          maxWidth: '640px',
          maxHeight: '90vh',
          overflow: 'auto',
          borderRadius: '16px',
          padding: '1.5rem',
          boxShadow: '0 20px 40px rgba(0,0,0,0.25)',
          border: '1px solid #c9dcb8',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.85rem' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: '#163706' }}>
              {isEdit
                ? `Edit ${roleTitleMap[role]} profile`
                : `Add ${roleTitleMap[role]} for ${focusName}`}
            </h3>
            <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: '#5c6456', lineHeight: 1.4 }}>
              {isEdit
                ? 'Update this profile’s details and relationship fields. Changes save to the user’s tree.'
                : 'Fill the same details users enter when adding a family member. You can edit or delete later.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: '#e2edd6',
              border: 'none',
              borderRadius: '50%',
              width: '32px',
              height: '32px',
              cursor: 'pointer',
              fontWeight: 700,
              color: '#163706',
              flexShrink: 0,
            }}
          >
            ✕
          </button>
        </div>

        {error ? (
          <div
            style={{
              background: '#fee2e2',
              color: '#991b1b',
              padding: '0.5rem 0.75rem',
              borderRadius: '8px',
              fontSize: '0.8rem',
              marginBottom: '0.85rem',
            }}
          >
            {error}
          </div>
        ) : null}

        {isEdit && existingConnections.length > 0 ? (
          <div
            style={{
              background: '#f3f8ee',
              border: '1px solid #c9dcb8',
              borderRadius: '10px',
              padding: '0.6rem 0.8rem',
              marginBottom: '0.85rem',
            }}
          >
            <h4 style={{ ...sectionTitleStyle, margin: '0 0 0.35rem' }}>Existing connections</h4>
            <ul
              style={{
                margin: 0,
                padding: 0,
                listStyle: 'none',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.2rem',
                fontSize: '0.78rem',
                color: '#2f3a28',
                lineHeight: 1.4,
              }}
            >
              {existingConnections.map((group) => (
                <li key={group.label}>
                  <strong>{group.label}:</strong> {group.names.join(', ')}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
          <section>
            <h4 style={sectionTitleStyle}>1. Personal Information</h4>
            <div className="dt-tree-form-3col">
              <div>
                <label style={fieldLabelStyle}>First Name *</label>
                <input
                  type="text"
                  required
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="Enter first name"
                  style={fieldInputStyle}
                />
              </div>
              <div>
                <label style={fieldLabelStyle}>Middle Name</label>
                <input
                  type="text"
                  value={middleName}
                  onChange={(e) => setMiddleName(e.target.value)}
                  placeholder="Enter middle name"
                  style={fieldInputStyle}
                />
              </div>
              <div>
                <label style={fieldLabelStyle}>Last Name *</label>
                <input
                  type="text"
                  required
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  placeholder="Enter last name"
                  style={fieldInputStyle}
                />
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: status === 'deceased' ? '1fr 1fr 1fr auto' : '1fr 1fr auto',
                gap: '0.65rem',
                marginTop: '0.65rem',
                alignItems: 'end',
              }}
            >
              <div>
                <label style={fieldLabelStyle}>Date of Birth</label>
                <input
                  type="date"
                  value={dob}
                  max={today}
                  onChange={(e) => {
                    const val = e.target.value
                    setDob(val && val > today ? today : val)
                  }}
                  style={fieldInputStyle}
                />
              </div>
              {status === 'deceased' ? (
                <div>
                  <label style={fieldLabelStyle}>Date of Death</label>
                  <input
                    type="date"
                    value={dateOfDeath}
                    min={dob || undefined}
                    max={today}
                    onChange={(e) => {
                      const val = e.target.value
                      setDateOfDeath(val && val > today ? today : val)
                    }}
                    style={fieldInputStyle}
                  />
                </div>
              ) : null}
              <div>
                <label style={fieldLabelStyle}>Gender *</label>
                <select
                  required={role !== 'parent' && role !== 'sibling'}
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  style={fieldInputStyle}
                >
                  <option value="">Select gender</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <fieldset
                style={{
                  margin: 0,
                  border: 'none',
                  padding: '0 0 0.15rem',
                  display: 'flex',
                  gap: '0.75rem',
                  alignItems: 'center',
                  whiteSpace: 'nowrap',
                }}
              >
                <legend className="sr-only">Living status</legend>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.8rem', fontWeight: 700, color: '#163706' }}>
                  <input
                    type="radio"
                    name="admin-member-status"
                    checked={status === 'living'}
                    onChange={() => setStatus('living')}
                  />
                  Living
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.8rem', fontWeight: 700, color: '#163706' }}>
                  <input
                    type="radio"
                    name="admin-member-status"
                    checked={status === 'deceased'}
                    onChange={() => setStatus('deceased')}
                  />
                  Deceased
                </label>
              </fieldset>
            </div>
          </section>

          <section>
            <h4 style={sectionTitleStyle}>2. Relationship details</h4>
            {role === 'child' || role === 'sibling' ? (
              <div style={{ marginBottom: '0.85rem' }}>
                <p style={{ margin: '0 0 0.55rem', fontSize: '0.78rem', color: '#5c6456', lineHeight: 1.4 }}>
                  {role === 'child'
                    ? `Choose which parent(s) this child belongs to under ${focusName}. Required when there are multiple spouses.`
                    : `Choose which shared parent(s) link this sibling to ${focusName} (full / half / step).`}
                </p>
                <div className="dt-tree-form-2col">
                  <div>
                    <label style={fieldLabelStyle}>Father</label>
                    <select
                      value={sharedFatherId}
                      onChange={(e) => setSharedFatherId(e.target.value)}
                      required={role === 'child' && fatherOptions.length > 0}
                      style={fieldInputStyle}
                    >
                      <option value="">Select father</option>
                      {fatherOptions.map((opt) => (
                        <option key={`f-${opt.id}`} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    {fatherOptions.length === 0 ? (
                      <span style={{ display: 'block', marginTop: '0.25rem', fontSize: '0.72rem', color: '#5c6456' }}>
                        {role === 'child'
                          ? 'Set gender on the focus person or add a male spouse first.'
                          : 'Add parents on this tree first to link half/step siblings.'}
                      </span>
                    ) : null}
                  </div>
                  <div>
                    <label style={fieldLabelStyle}>Mother</label>
                    <select
                      value={sharedMotherId}
                      onChange={(e) => setSharedMotherId(e.target.value)}
                      required={role === 'child' && motherOptions.length > 0}
                      style={fieldInputStyle}
                    >
                      <option value="">Select mother</option>
                      {motherOptions.map((opt) => (
                        <option key={`m-${opt.id}`} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    {motherOptions.length === 0 ? (
                      <span style={{ display: 'block', marginTop: '0.25rem', fontSize: '0.72rem', color: '#5c6456' }}>
                        {role === 'child'
                          ? 'Set gender on the focus person or add a female spouse first.'
                          : 'Add parents on this tree first to link half/step siblings.'}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}
            {role === 'spouse' ? (
              <div className="dt-tree-form-2col">
                <div>
                  <label style={fieldLabelStyle}>Marital Status</label>
                  <select
                    value={maritalStatus}
                    onChange={(e) => setMaritalStatus(e.target.value)}
                    style={fieldInputStyle}
                  >
                    <option value="">Select marital status</option>
                    <option value="married">Married</option>
                    <option value="partner">Partner</option>
                  </select>
                </div>
                <div>
                  <label style={fieldLabelStyle}>Wedding Anniversary Date (Optional)</label>
                  <input
                    type="date"
                    value={anniversaryDate}
                    max={today}
                    onChange={(e) => setAnniversaryDate(e.target.value)}
                    style={fieldInputStyle}
                  />
                </div>
              </div>
            ) : null}

            {role === 'parent' ? (
              <div className="dt-tree-form-2col">
                <div>
                  <label style={fieldLabelStyle}>Parent Type</label>
                  <select
                    value={parentKind}
                    onChange={(e) => setParentKind(e.target.value as 'biological' | 'step' | 'adoptive')}
                    style={fieldInputStyle}
                  >
                    <option value="biological">Biological</option>
                    <option value="step">Step</option>
                    <option value="adoptive">Adoptive</option>
                  </select>
                </div>
                <div>
                  <label style={fieldLabelStyle}>Relationship</label>
                  <select
                    value={parentSlot}
                    onChange={(e) => {
                      const next = e.target.value as 'father' | 'mother' | 'unknown'
                      setParentSlot(next)
                      if (next === 'father') setGender('male')
                      if (next === 'mother') setGender('female')
                    }}
                    style={fieldInputStyle}
                  >
                    <option value="father">Father</option>
                    <option value="mother">Mother</option>
                    <option value="unknown">Unknown / Not Known</option>
                  </select>
                </div>
              </div>
            ) : null}

            {role === 'grandparent' ? (
              <div className="dt-tree-form-2col">
                <div>
                  <label style={fieldLabelStyle}>Lineage Side</label>
                  <select
                    value={lineageSide}
                    onChange={(e) => setLineageSide(e.target.value as 'paternal' | 'maternal')}
                    style={fieldInputStyle}
                  >
                    <option value="paternal">Paternal</option>
                    <option value="maternal">Maternal</option>
                  </select>
                </div>
                <div>
                  <label style={fieldLabelStyle}>Relationship Slot</label>
                  <select
                    value={parentSlot === 'unknown' ? 'father' : parentSlot}
                    onChange={(e) => {
                      const next = e.target.value as 'father' | 'mother'
                      setParentSlot(next)
                      setGender(next === 'father' ? 'male' : 'female')
                    }}
                    style={fieldInputStyle}
                  >
                    <option value="father">Grandfather</option>
                    <option value="mother">Grandmother</option>
                  </select>
                </div>
              </div>
            ) : null}

            {role === 'sibling' ? (
              <div>
                <label style={fieldLabelStyle}>Relationship Type</label>
                <select
                  value={siblingRelationship}
                  onChange={(e) => {
                    const next = e.target.value
                    setSiblingRelationship(next)
                    if (next.includes('brother')) setGender('male')
                    else if (next.includes('sister')) setGender('female')
                  }}
                  style={fieldInputStyle}
                >
                  <option value="brother">Brother</option>
                  <option value="sister">Sister</option>
                  <option value="half-brother">Half-brother</option>
                  <option value="half-sister">Half-sister</option>
                  <option value="step-brother">Step-brother</option>
                  <option value="step-sister">Step-sister</option>
                  <option value="sibling">Other</option>
                </select>
              </div>
            ) : null}

            {role === 'child' ? (
              <p style={{ margin: 0, fontSize: '0.78rem', color: '#5c6456' }}>
                This person will be added as a child of {focusName}.
              </p>
            ) : null}
          </section>

          <section>
            <h4 style={sectionTitleStyle}>
              3. Contact Information {status === 'living' ? '' : '(Optional)'}
            </h4>
            <div className="dt-tree-form-2col">
              <div>
                <label style={fieldLabelStyle}>Phone Number</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Enter phone number"
                  style={fieldInputStyle}
                />
              </div>
              <div>
                <label style={fieldLabelStyle}>Email Address (Optional)</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="relative@example.com"
                  style={fieldInputStyle}
                />
              </div>
            </div>
          </section>

          <section>
            <h4 style={sectionTitleStyle}>4. Additional Information (Optional)</h4>
            <div className="dt-tree-form-2col">
              <div>
                <label style={fieldLabelStyle}>Occupation</label>
                <select
                  value={occupation}
                  onChange={(e) => setOccupation(e.target.value)}
                  style={fieldInputStyle}
                >
                  <option value="">Select occupation</option>
                  <option value="professional">Professional</option>
                  <option value="student">Student</option>
                  <option value="retired">Retired</option>
                </select>
              </div>
              <div>
                <label style={fieldLabelStyle}>Education Level</label>
                <select
                  value={educationLevel}
                  onChange={(e) => setEducationLevel(e.target.value)}
                  style={fieldInputStyle}
                >
                  <option value="">Select education level</option>
                  <option value="secondary">Secondary</option>
                  <option value="bachelors">Bachelor&apos;s</option>
                  <option value="masters">Master&apos;s</option>
                </select>
              </div>
            </div>
          </section>

          <section>
            <h4 style={sectionTitleStyle}>5. About this person (Optional)</h4>
            <label style={fieldLabelStyle}>Short bio</label>
            <textarea
              rows={3}
              maxLength={280}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="A few words about this person — where they live, what they love, or their role in the family."
              style={{ ...fieldInputStyle, resize: 'vertical', minHeight: '4.5rem' }}
            />
            <span style={{ display: 'block', marginTop: '0.25rem', fontSize: '0.72rem', color: '#5c6456' }}>
              {bio.length} / 280 characters
            </span>
          </section>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.25rem' }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '0.55rem 1rem',
                borderRadius: '8px',
                border: '1px solid #c8d2c2',
                background: '#fff',
                color: '#163706',
                fontWeight: 700,
                fontSize: '0.82rem',
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              style={{
                padding: '0.55rem 1.2rem',
                borderRadius: '8px',
                border: 'none',
                background: '#163706',
                color: '#fff',
                fontWeight: 700,
                fontSize: '0.82rem',
                cursor: submitting ? 'wait' : 'pointer',
                opacity: submitting ? 0.7 : 1,
              }}
            >
              {submitting
                ? isEdit
                  ? 'Saving…'
                  : 'Adding…'
                : isEdit
                  ? 'Save changes'
                  : `Add ${roleTitleMap[role]}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
