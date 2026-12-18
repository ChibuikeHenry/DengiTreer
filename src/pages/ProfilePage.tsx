import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { updateProfile } from 'firebase/auth'
import LoadingSpinner from '../components/LoadingSpinner'
import ProfileAvatar from '../components/ProfileAvatar'
import {
  ContactFields,
  MemberBioField,
  OccupationEducationFields,
  ParentSelectFields,
  PersonalInfoFields,
} from '../components/familyFormFields'
import {
  MEMBER_PRIVACY_OPTIONS,
  parseMemberPrivacy,
  type MemberPrivacy,
} from '../lib/memberPrivacy'
import { useAuth } from '../context/AuthContext'
import { usePhotoPicker } from '../hooks/usePhotoPicker'
import FamilyLibraryTaggedPhotos from '../components/FamilyLibraryTaggedPhotos'
import { FAMILY_LIBRARY_SELF_TAG } from '../lib/familyLibrary'
import { subscribeTreeMembers } from '../lib/familyTreeMembers'
import { uploadProfilePhoto } from '../lib/profilePhoto'
import { resolveUserProfileForForm, saveUserProfile } from '../lib/userProfile'

export default function ProfilePage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const photo = usePhotoPicker()
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [savedMessage, setSavedMessage] = useState('')

  const [firstName, setFirstName] = useState('')
  const [middleName, setMiddleName] = useState('')
  const [lastName, setLastName] = useState('')
  const [title, setTitle] = useState('')
  const [dob, setDob] = useState('')
  const [gender, setGender] = useState('')
  const [status, setStatus] = useState<'living' | 'deceased'>('living')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [photoURL, setPhotoURL] = useState<string | null>(null)
  const [bio, setBio] = useState('')
  const [profilePrivacy, setProfilePrivacy] = useState<MemberPrivacy>('family_members')
  const [chatEnabled, setChatEnabled] = useState(true)
  const [fatherId, setFatherId] = useState('')
  const [motherId, setMotherId] = useState('')
  const [invitedByUid, setInvitedByUid] = useState<string | null>(null)
  const [taggedMemberId, setTaggedMemberId] = useState<string | null>(null)
  const [photoLibraryOwnerUid, setPhotoLibraryOwnerUid] = useState<string | null>(null)

  useEffect(() => {
    if (!user) return

    let cancelled = false
    setLoading(true)
    setFormError('')
    setSavedMessage('')

    ;(async () => {
      const profile = await resolveUserProfileForForm(user)
      if (cancelled) return
      setFirstName(profile.firstName)
      setMiddleName(profile.middleName)
      setLastName(profile.lastName)
      setTitle(profile.title?.trim() || '')
      setEmail(profile.email || user.email?.trim() || '')
      setPhone(profile.phone ?? '')
      setGender(profile.gender ?? '')
      setDob(profile.dateOfBirth ?? '')
      setPhotoURL(user.photoURL ?? profile.photoURL ?? null)
      setBio(profile.bio ?? '')
      setProfilePrivacy(
        parseMemberPrivacy(profile.profilePrivacy ?? profile.defaultMemberPrivacy),
      )
      setChatEnabled(profile.chatEnabled !== false)
      setFatherId(profile.treeFatherMemberId ?? '')
      setMotherId(profile.treeMotherMemberId ?? '')
      const inviter = profile.invitedByUid?.trim() || null
      setInvitedByUid(inviter)
      if (inviter) {
        // Wait for this user's member/invite id on the inviter's tree — never use __self__.
        setPhotoLibraryOwnerUid(inviter)
        setTaggedMemberId(null)
      } else {
        setPhotoLibraryOwnerUid(user.uid)
        setTaggedMemberId(FAMILY_LIBRARY_SELF_TAG)
      }
      setLoading(false)
    })()

    return () => {
      cancelled = true
    }
  }, [user])

  useEffect(() => {
    if (!user?.uid || !invitedByUid) return
    return subscribeTreeMembers(invitedByUid, (members) => {
      const mine = members.find((m) => m.joinedUid === user.uid)
      setTaggedMemberId(mine?.id ?? null)
    })
  }, [user?.uid, invitedByUid])

  const displayName =
    [firstName, middleName, lastName].map((p) => p.trim()).filter(Boolean).join(' ') ||
    user?.displayName?.trim() ||
    'Your profile'

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!user) return

    setFormError('')
    setSavedMessage('')
    setSubmitting(true)

    try {
      let nextPhotoURL = photoURL ?? user.photoURL ?? undefined
      if (photo.file) {
        nextPhotoURL = await uploadProfilePhoto(user.uid, photo.file)
      }

      const displayNameSave = [firstName, middleName, lastName]
        .map((part) => part.trim())
        .filter(Boolean)
        .join(' ')

      await updateProfile(user, {
        ...(displayNameSave ? { displayName: displayNameSave } : {}),
        ...(nextPhotoURL ? { photoURL: nextPhotoURL } : {}),
      })

      await saveUserProfile(user.uid, {
        firstName: firstName.trim(),
        middleName: middleName.trim(),
        lastName: lastName.trim(),
        title: title.trim(),
        email: email.trim(),
        phone: phone.trim(),
        photoURL: nextPhotoURL,
        gender: gender.trim(),
        dateOfBirth: dob.trim(),
        bio: bio.trim(),
        profilePrivacy,
        chatEnabled,
        treeFatherMemberId: fatherId,
        treeMotherMemberId: motherId,
      })

      if (nextPhotoURL) setPhotoURL(nextPhotoURL)
      photo.reset()
      setSavedMessage('Profile saved.')
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not save your profile. Try again.'
      if (message.includes('storage/unauthorized') || message.includes('403')) {
        setFormError('Could not upload photo. Check Storage rules or try again without a photo.')
      } else {
        setFormError(message)
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="home profile-page">
      <header className="profile-head profile-head-with-back">
        <button
          type="button"
          className="ft-back"
          aria-label="Go back"
          onClick={() => navigate(-1)}
        >
          ←
        </button>
        <div>
          <h1>Profile</h1>
          <p>Update your name, photo, and contact details. This is your account on DengiTree.</p>
        </div>
      </header>

      <form
        className="home-card profile-card"
        onSubmit={handleSubmit}
        aria-busy={submitting}
      >
        {submitting ? (
          <div className="profile-saving-overlay" aria-live="polite">
            <LoadingSpinner size="lg" label="Saving profile" />
            <strong>Saving your profile…</strong>
            <span>Uploading photo and updating your details</span>
          </div>
        ) : null}

        <div className="profile-hero">
          <ProfileAvatar
            photoURL={photo.previewUrl ?? photoURL}
            name={displayName}
            size="lg"
            gender={gender}
            className="profile-hero-avatar"
          />
          <div>
            <strong>{displayName}</strong>
            <span className="profile-hero-email">{email || user?.email}</span>
          </div>
        </div>

        {loading ? (
          <div className="profile-loading-block">
            <LoadingSpinner size="lg" label="Loading profile" />
            <p>Loading your profile…</p>
          </div>
        ) : (
          <>
            <section className="profile-section">
              <h2>Personal information</h2>
              <PersonalInfoFields
                namePrefix="profile"
                firstName={firstName}
                middleName={middleName}
                lastName={lastName}
                title={title}
                dob={dob}
                gender={gender}
                status={status}
                onFirstName={setFirstName}
                onMiddleName={setMiddleName}
                onLastName={setLastName}
                onTitle={setTitle}
                onDob={setDob}
                onGender={setGender}
                onStatus={setStatus}
              />
            </section>

            <section className="profile-section">
              <h2>Your parents on the family tree</h2>
              <p className="field-hint">
                Choose who is your father and mother on your tree. To add new parent records, go
                to{' '}
                <Link to="/home/tree">Family Tree</Link> and use Add Parent.
              </p>
              <ParentSelectFields
                active={!loading}
                mode="sibling"
                fatherId={fatherId}
                motherId={motherId}
                onFatherId={setFatherId}
                onMotherId={setMotherId}
                emptyFathersHint="No fathers on your tree yet. Add a parent on the Family Tree page, then select them here."
                emptyMothersHint="No mothers on your tree yet. Add a parent on the Family Tree page, then select them here."
              />
            </section>

            <section className="profile-section">
              <h2>Contact, photo &amp; visibility</h2>
              <div className="profile-contact-chat-grid">
                <div>
                  <ContactFields
                    phone={phone}
                    email={email}
                    onPhone={setPhone}
                    onEmail={setEmail}
                    emailReadOnly
                    photoPreviewUrl={photo.previewUrl ?? photoURL}
                    onPhotoSelect={photo.selectFile}
                    photoError={photo.error}
                  />
                  <p className="field-hint">
                    Email comes from your sign-in account and can&apos;t be changed here.
                  </p>
                </div>
                <aside className="profile-chat-status-card">
                  <div className="profile-chat-status-head">
                    <span>Chat Status</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={chatEnabled}
                      aria-label="Chat Status"
                      className={`user-settings-switch${chatEnabled ? ' is-on' : ''}`}
                      onClick={() => setChatEnabled((prev) => !prev)}
                    >
                      <span className="user-settings-switch-knob" />
                    </button>
                  </div>
                  <p>
                    {chatEnabled
                      ? 'Chat is enabled. You can send and receive messages with family on DengiTree.'
                      : 'Chat is disabled. You cannot send or receive messages until you turn Chat Status back on.'}
                  </p>
                </aside>
              </div>
            </section>

            <section className="profile-section">
              <h2>Bio &amp; tree visibility</h2>
              <MemberBioField bio={bio} onBioChange={setBio} idPrefix="profile" />
              <label className="field">
                <span>Who can view your information on the family tree?</span>
                <select
                  value={profilePrivacy}
                  onChange={(e) =>
                    setProfilePrivacy(e.target.value as MemberPrivacy)
                  }
                >
                  {MEMBER_PRIVACY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </section>

            <section className="profile-section">
              <h2>Additional information (optional)</h2>
              <OccupationEducationFields />
            </section>
          </>
        )}

        {formError ? (
          <p className="modal-form-error" role="alert">
            {formError}
          </p>
        ) : null}
        {savedMessage ? (
          <p className="profile-saved" role="status">
            {savedMessage}
          </p>
        ) : null}

        <div className="profile-actions">
          <Link
            to="/home"
            className={`profile-cancel${submitting ? ' profile-cancel-disabled' : ''}`}
            aria-disabled={submitting}
            onClick={(e) => submitting && e.preventDefault()}
          >
            Back to Home
          </Link>
          <button
            type="submit"
            className="btn-auth-primary profile-save"
            disabled={loading || submitting}
          >
            {submitting ? (
              <>
                <LoadingSpinner size="sm" label="Saving profile" />
                Saving…
              </>
            ) : (
              'Save profile'
            )}
          </button>
        </div>
      </form>

      {photoLibraryOwnerUid && taggedMemberId ? (
        <FamilyLibraryTaggedPhotos
          ownerUid={photoLibraryOwnerUid}
          memberId={taggedMemberId}
          memberFirstName={firstName.trim() || displayName.split(/\s+/)[0]}
          memberDisplayName={displayName.trim() || firstName.trim() || 'You'}
          heading="Photos of me"
          emptyHint="Photos tagged with you appear here. Open your photo library to add and tag more."
          allowSelfUntag
          viewerUid={user?.uid ?? null}
          showLibraryLink
        />
      ) : invitedByUid && !taggedMemberId && !loading ? (
        <section className="claimed-card family-library-profile-section">
          <div className="family-library-profile-head">
            <h2>Photos of me</h2>
          </div>
          <p className="family-library-muted">
            Photos tagged with you on the family tree will appear here once your profile is linked.
          </p>
        </section>
      ) : null}
    </div>
  )
}
