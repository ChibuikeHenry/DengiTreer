import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import FamilyLibraryTaggedPhotos from '../components/FamilyLibraryTaggedPhotos'
import ProfileAvatar from '../components/ProfileAvatar'
import { useAuth } from '../context/AuthContext'
import { formatBioForDisplay } from '../lib/bio'
import { getOrCreateDirectChat, pendingPeerId } from '../lib/chat'
import {
  avatarGenderToneForMember,
  buildTreeAvatarViewer,
  memberRelationshipLabel,
  resolveSharedParentMembers,
  subscribeTreeMembers,
  treeMemberRoleLabel,
  type TreeMember,
} from '../lib/familyTreeMembers'
import { formatDisplayDate } from '../lib/lifeDates'
import { getCallableErrorMessage } from '../lib/invitations'
import { memberPrivacyScopeLabel } from '../lib/memberPrivacy'
import { isClaimedTreeMember } from '../lib/profileClaim'
import { exploreTreeHref, resolveExploreAccess } from '../lib/treeExplore'
import {
  fetchUserProfile,
  hasActivePremium,
  profileFullName,
  resolveUserProfileForForm,
  type UserProfile,
} from '../lib/userProfile'

function FieldIcon({ children }: { children: ReactNode }) {
  return <span className="claimed-field-icon" aria-hidden="true">{children}</span>
}

export default function ClaimedMemberProfilePage() {
  const { memberId } = useParams<{ memberId: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const { user } = useAuth()
  const treeOwnerUid =
    (location.state as { treeOwnerUid?: string } | null)?.treeOwnerUid?.trim() ||
    user?.uid ||
    null
  const [_removing] = useState(false)
  const [_removeError] = useState('')
  const [members, setMembers] = useState<TreeMember[]>([])
  const [membersReady, setMembersReady] = useState(false)
  const [membersError, setMembersError] = useState('')
  const [viewerName, setViewerName] = useState('')
  const [viewerInvitedByUid, setViewerInvitedByUid] = useState<string | null>(null)
  const [viewerGender, setViewerGender] = useState<string | null>(null)
  const [viewerPhotoURL, setViewerPhotoURL] = useState<string | null>(null)
  const [viewerPosition, setViewerPosition] = useState<string | null>(null)
  const [viewerPremium, setViewerPremium] = useState<boolean | null>(null)
  const [canExplore, setCanExplore] = useState(false)
  const [exploreRootUid, setExploreRootUid] = useState<string | null>(null)
  const [exploreFocusMemberId, setExploreFocusMemberId] = useState<string | null>(null)
  const [treeOwnerProfile, setTreeOwnerProfile] = useState<UserProfile | null>(null)
  const [startingChat, setStartingChat] = useState(false)
  const [chatError, setChatError] = useState('')

  useEffect(() => {
    if (!treeOwnerUid) {
      setMembers([])
      setMembersReady(true)
      return
    }
    setMembersReady(false)
    setMembersError('')
    return subscribeTreeMembers(
      treeOwnerUid,
      (next) => {
        setMembers(next)
        setMembersReady(true)
      },
      (err) => {
        setMembersError(err.message)
        setMembersReady(true)
      },
    )
  }, [treeOwnerUid])

  useEffect(() => {
    if (!treeOwnerUid) {
      setTreeOwnerProfile(null)
      return
    }
    let cancelled = false
    void fetchUserProfile(treeOwnerUid).then((profile) => {
      if (!cancelled) setTreeOwnerProfile(profile)
    })
    return () => {
      cancelled = true
    }
  }, [treeOwnerUid])

  useEffect(() => {
    if (!user) return
    let cancelled = false
    ;(async () => {
      const profile = await resolveUserProfileForForm(user)
      if (cancelled) return
      setViewerName(profileFullName(profile) || user.displayName?.trim() || 'You')
      setViewerInvitedByUid(profile.invitedByUid?.trim() || null)
      setViewerGender(profile.gender?.trim() || null)
      setViewerPhotoURL(user.photoURL ?? profile.photoURL ?? null)
      setViewerPosition(profile.familyRole ?? null)
      setViewerPremium(hasActivePremium(profile))
    })()
    return () => {
      cancelled = true
    }
  }, [user])

  const member = useMemo(() => {
    if (!memberId) return null
    const id = decodeURIComponent(memberId)
    return (
      members.find((m) => m.id === id || m.joinedUid === id || m.id === memberId) ?? null
    )
  }, [members, memberId])

  const avatarViewer = useMemo(
    () =>
      buildTreeAvatarViewer({
        uid: user?.uid ?? null,
        gender: viewerGender,
        photoURL: viewerPhotoURL,
        displayName: viewerName,
        positionLabel: viewerPosition,
      }),
    [user?.uid, viewerGender, viewerPhotoURL, viewerName, viewerPosition],
  )

  useEffect(() => {
    if (!member || !user?.uid) {
      setCanExplore(false)
      setExploreRootUid(null)
      setExploreFocusMemberId(null)
      return
    }
    let cancelled = false
    void resolveExploreAccess(user.uid, member, viewerInvitedByUid, {
      treeHostUid: treeOwnerUid || viewerInvitedByUid || user.uid,
    }).then((result) => {
      if (cancelled) return
      setCanExplore(result.allowed)
      setExploreRootUid(result.rootUid)
      setExploreFocusMemberId(result.focusMemberId ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [member, user?.uid, viewerInvitedByUid, treeOwnerUid])

  if (!member) {
    return (
      <div className="claimed-member-page">
        <Link to="/home/tree" className="claimed-back">
          ← Back to Family Tree
        </Link>
        {!membersReady ? (
          <p className="claimed-loading">Loading profile…</p>
        ) : (
          <>
            <p className="claimed-loading">
              {membersError
                ? `Could not load this profile: ${membersError}`
                : 'This person is not on the tree anymore, or the link is outdated.'}
            </p>
            <Link to="/home/tree" className="mf-btn-outline-wide mf-link-btn" style={{ marginTop: '1rem' }}>
              Return to Family Tree
            </Link>
          </>
        )}
      </div>
    )
  }

  const roleLabel =
    memberRelationshipLabel(member) ?? treeMemberRoleLabel(member)
  const { father, mother } = resolveSharedParentMembers(member, members, treeOwnerProfile)
  const dob = formatDisplayDate(member.dateOfBirth)
  const bio = formatBioForDisplay(member.bio)
  const genderTone = avatarGenderToneForMember(member, avatarViewer)
  const claimed = isClaimedTreeMember(member)
  const peerUid = member.joinedUid?.trim() || pendingPeerId(member.id)
  const canChat = Boolean(
    peerUid &&
      user?.uid &&
      peerUid !== user.uid &&
      !member.id.startsWith('inviter-') &&
      member.chatEnabled !== false,
  )

  async function handleStartChat() {
    if (!user?.uid || !peerUid || !member || startingChat) return
    const peerName = member.displayName
    setChatError('')
    setStartingChat(true)
    try {
      const chatId = await getOrCreateDirectChat({
        myUid: user.uid,
        peerUid,
        myName: viewerName,
        peerName,
        inviteToken: member.id,
      })
      navigate(`/home/chat/${encodeURIComponent(chatId)}`)
    } catch (err) {
      setChatError(getCallableErrorMessage(err))
    } finally {
      setStartingChat(false)
    }
  }

  /* async function handleRemoveFromTree() {
    if (!member || _removing) return
    const confirmed = window.confirm(
      `Remove ${member.displayName} from your tree?\n\nTheir DengiTree account is not deleted. You can invite them again afterward.`,
    )
    if (!confirmed) return
    setRemoveError('')
    setRemoving(true)
    try {
      await removeFamilyMemberFromTree(member.id)
      navigate('/home/tree')
    } catch (err) {
      setRemoveError(getCallableErrorMessage(err))
    } finally {
      setRemoving(false)
    }
  } */

  return (
    <div className="claimed-member-page">
      <div className="claimed-member-top">
        <Link to="/home/tree" className="claimed-back">
          ← Back to Family Tree
        </Link>
        <span className="claimed-account-badge">
          {claimed ? 'Claimed Account' : 'Family member profile'}
        </span>
      </div>

      <div className="claimed-member-grid">
        <section className="claimed-card claimed-card-profile">
          <ProfileAvatar
            photoURL={member.photoURL}
            name={member.displayName}
            gender={member.gender}
            genderTone={genderTone}
            size="lg"
            className="claimed-profile-avatar"
          />
          <h1>{member.displayName}</h1>
          <p className="claimed-role">{roleLabel}</p>
          <span className="claimed-privacy-pill">
            {memberPrivacyScopeLabel(member.privacy)}
          </span>

          <ul className="claimed-facts">
            <li>
              <FieldIcon>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="4" width="18" height="18" rx="2" />
                  <path d="M16 2v4M8 2v4M3 10h18" />
                </svg>
              </FieldIcon>
              <span>
                <strong>Date of Birth</strong>
                {dob ?? 'Not shared'}
              </span>
            </li>
            <li>
              <FieldIcon>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M4 4h16v16H4z" />
                  <path d="m22 6-10 7L2 6" />
                </svg>
              </FieldIcon>
              <span>
                <strong>Email Address</strong>
                {member.inviteeEmail ?? 'Not shared'}
              </span>
            </li>
            <li>
              <FieldIcon>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" />
                  <path d="M12 7v5l3 3" />
                </svg>
              </FieldIcon>
              <span>
                <strong>Living Status</strong>
                {member.memberStatus === 'deceased' ? 'Deceased' : 'Alive'}
              </span>
            </li>
          </ul>

        </section>

        <section className="claimed-card claimed-card-about">
          <h2>About {member.displayName}</h2>
          <div className="claimed-about-box">
            <p>{bio}</p>
          </div>
          {canChat || (canExplore && exploreRootUid) ? (
            <div className="claimed-about-actions">
              {canChat ? (
                <button
                  type="button"
                  className="claimed-chat-btn"
                  disabled={startingChat}
                  onClick={() => void handleStartChat()}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                  </svg>
                  {startingChat ? 'Opening…' : 'Chat'}
                </button>
              ) : null}
              {canExplore && exploreRootUid && viewerPremium ? (
                <Link
                  to={exploreTreeHref(exploreRootUid, exploreFocusMemberId)}
                  className="claimed-explore-btn"
                >
                  Explore Family Tree
                </Link>
              ) : null}
              {canExplore && exploreRootUid && viewerPremium === false ? (
                <span className="claimed-explore-locked">
                  <button
                    type="button"
                    className="claimed-explore-btn is-locked"
                    disabled
                    aria-disabled="true"
                    title="Explore Family Tree is a Premium feature"
                  >
                    Explore Family Tree
                  </button>
                  <Link to="/home/premium" className="claimed-premium-label">
                    Premium feature
                  </Link>
                </span>
              ) : null}
            </div>
          ) : null}
          {chatError ? (
            <p className="modal-form-error" role="alert">
              {chatError}
            </p>
          ) : null}
        </section>
      </div>

      <section className="claimed-card claimed-card-relations">
        <div className="claimed-relation-col">
          <h3>Father</h3>
          {father ? (
            isClaimedTreeMember(father) ? (
              <Link to={`/home/member/${father.id}`} className="claimed-relation-person">
                <ProfileAvatar
                  photoURL={father.photoURL}
                  name={father.displayName}
                  gender={father.gender}
                  genderTone={avatarGenderToneForMember(father, avatarViewer)}
                  size="sm"
                />
                <span>{father.displayName}</span>
              </Link>
            ) : (
              <div className="claimed-relation-person claimed-relation-static">
                <ProfileAvatar
                  photoURL={father.photoURL}
                  name={father.displayName}
                  gender={father.gender}
                  genderTone={avatarGenderToneForMember(father, avatarViewer)}
                  size="sm"
                />
                <span>{father.displayName}</span>
              </div>
            )
          ) : (
            <p className="claimed-relation-empty">Not linked</p>
          )}
        </div>
        <div className="claimed-relation-col">
          <h3>Mother</h3>
          {mother ? (
            isClaimedTreeMember(mother) ? (
              <Link to={`/home/member/${mother.id}`} className="claimed-relation-person">
                <ProfileAvatar
                  photoURL={mother.photoURL}
                  name={mother.displayName}
                  gender={mother.gender}
                  genderTone={avatarGenderToneForMember(mother, avatarViewer)}
                  size="sm"
                />
                <span>{mother.displayName}</span>
              </Link>
            ) : (
              <div className="claimed-relation-person claimed-relation-static">
                <ProfileAvatar
                  photoURL={mother.photoURL}
                  name={mother.displayName}
                  gender={mother.gender}
                  genderTone={avatarGenderToneForMember(mother, avatarViewer)}
                  size="sm"
                />
                <span>{mother.displayName}</span>
              </div>
            )
          ) : (
            <p className="claimed-relation-empty">Not linked</p>
          )}
        </div>
        <div className="claimed-relation-col">
          <h3>Added by</h3>
          <div className="claimed-relation-person claimed-relation-static">
            <ProfileAvatar photoURL={null} name={viewerName} size="sm" gender={viewerGender} />
            <span>
              {viewerName}
              {viewerPosition ? ` [${viewerPosition}]` : ''}
            </span>
          </div>
        </div>
      </section>

      {treeOwnerUid && member ? (
        <FamilyLibraryTaggedPhotos
          ownerUid={treeOwnerUid}
          memberId={member.id}
          memberFirstName={member.displayName.split(/\s+/)[0] ?? member.displayName}
          memberDisplayName={member.displayName}
          emptyHint={`No photos tagged with ${member.displayName.split(/\s+/)[0] ?? member.displayName} yet. Tag them from My library.`}
          allowSelfUntag={Boolean(user?.uid && member.joinedUid === user.uid)}
          viewerUid={user?.uid ?? null}
          showLibraryLink
        />
      ) : null}

      {/* {member.inviterCanRemove ? (
        <section className="claimed-card claimed-card-remove">
          <h2>Remove from your tree</h2>
          <p className="claimed-readonly-note">
            Remove this person from your family tree. Their login and account stay on DengiTree.
          </p>
          {removeError ? (
            <p className="modal-form-error" role="alert">
              {removeError}
            </p>
          ) : null}
          <button
            type="button"
            className="btn-tree-remove"
            disabled={removing}
            onClick={() => void handleRemoveFromTree()}
          >
            {removing ? 'Removing…' : 'Remove from tree'}
          </button>
        </section>
      ) : null} */}
    </div>
  )
}
