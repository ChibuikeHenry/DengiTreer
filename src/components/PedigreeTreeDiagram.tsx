import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import { Link } from 'react-router-dom'
import TreePersonDetails from './TreePersonDetails'
import { profileFirstName } from '../lib/userProfile'
import {
  avatarGenderToneForMember,
  buildTreeAvatarViewer,
  normalizeTreeMemberGender,
  treeMemberForAvatarDisplay,
  treeMemberRoleLabel,
  type TreeAvatarViewerContext,
  type TreeMember,
} from '../lib/familyTreeMembers'
import type { AvatarGenderTone } from './ProfileAvatar'
import { formatLifeYearsLine } from '../lib/lifeDates'
import type { MemberPrivacy } from '../lib/memberPrivacy'
import { isClaimedTreeMember } from '../lib/profileClaim'
import { PED, PED_LINE_COLOR, buildLinePaths, buildPedigreeLayout } from '../lib/pedigreeLayout'
import { renderTreePng } from '../lib/exportTreeImage'
import type { DashboardContext } from '../pages/HomePage'
import './pedigree-tree.css'

const FIT_MIN = 0.22
const USER_ZOOM_MIN = 0.5
const USER_ZOOM_MAX = 4
const USER_ZOOM_STEP = 0.25

export type PedigreeTreeHandle = {
  /** render the tree to a PNG image */
  exportPng: (caption?: string) => Promise<Blob>
  zoomIn: () => void
  zoomOut: () => void
  zoomReset: () => void
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n))
}

function touchDistance(a: Touch, b: Touch) {
  const dx = a.clientX - b.clientX
  const dy = a.clientY - b.clientY
  return Math.hypot(dx, dy)
}

function roleLine(roleText: string, memberStatus: 'living' | 'deceased'): string {
  return memberStatus === 'deceased' ? `${roleText} (Deceased)` : roleText
}

function PedigreeMemberNode({
  member,
  viewer,
  onSelectMember,
  exploreHint = false,
  allowMemberEdit = true,
}: {
  member: TreeMember
  viewer: TreeAvatarViewerContext | null
  onSelectMember?: (member: TreeMember) => void
  exploreHint?: boolean
  allowMemberEdit?: boolean
}) {
  const yearsLabel = formatLifeYearsLine(
    member.dateOfBirth,
    member.dateOfDeath,
    member.memberStatus,
  )

  const isClickable = Boolean(onSelectMember)
  const displayMember = treeMemberForAvatarDisplay(member, viewer)

  return (
    <div
      className="ped-person"
      onClick={() => onSelectMember?.(member)}
      style={isClickable ? { cursor: 'pointer' } : undefined}
      title={
        allowMemberEdit && member.inviterCanEdit
          ? 'Click to edit member details'
          : exploreHint && (member.joinedUid || member.id.startsWith('inviter-'))
            ? 'Click to explore their family tree'
            : isClaimedTreeMember(member)
              ? 'Click to view claimed profile'
              : undefined
      }
      role={isClickable ? 'button' : undefined}
      tabIndex={isClickable ? 0 : undefined}
      onKeyDown={
        isClickable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onSelectMember?.(member)
              }
            }
          : undefined
      }
    >
      <TreePersonDetails
        photoURL={member.photoURL}
        displayName={member.displayName}
        nameLabel={member.displayName}
        bio=""
        privacy={member.privacy}
        variant="pedigree"
        roleLabel={roleLine(treeMemberRoleLabel(member), member.memberStatus)}
        yearsLabel={yearsLabel}
        avatarGenderTone={avatarGenderToneForMember(member, viewer)}
        avatarGender={displayMember.gender}
      />
    </div>
  )
}

function AddCircle({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="ped-add" onClick={onClick}>
      <span className="ped-add-ring" aria-hidden="true">
        +
      </span>
      <span className="ped-add-label">{label}</span>
    </button>
  )
}

export default function PedigreeTreeDiagram({
  members,
  openModal,
  selfPhotoURL,
  selfName,
  selfHasProfileName,
  selfBio,
  selfPrivacy,
  selfDateOfBirth,
  selfPositionLabel = null,
  selfGender = null,
  viewerUid = null,
  onSelectMember,
  allowAdds = true,
  centerProfileHref = '/home/profile',
  centerRoleLabel,
  exploreHint = false,
  allowMemberEdit = true,
  centerSelfMemberIds = [],
  centerFatherMemberId = null,
  centerMotherMemberId = null,
  maxScale = 1,
  handleRef,
  showZoomControls = true,
}: {
  members: TreeMember[]
  openModal: DashboardContext['openModal']
  selfPhotoURL: string | null
  selfName: string
  selfHasProfileName: boolean
  selfBio: string
  selfPrivacy: MemberPrivacy
  selfDateOfBirth: string | null
  selfPositionLabel?: string | null
  selfGender?: string | null
  viewerUid?: string | null
  onSelectMember?: (member: TreeMember) => void
  allowAdds?: boolean
  centerProfileHref?: string | null
  centerRoleLabel?: string
  exploreHint?: boolean
  allowMemberEdit?: boolean
  centerSelfMemberIds?: string[]
  /** the centre person's own father / mother (profile links to a parent on the tree) */
  centerFatherMemberId?: string | null
  centerMotherMemberId?: string | null
  /** how far the diagram may be enlarged when there is spare room (full view uses > 1) */
  maxScale?: number
  handleRef?: Ref<PedigreeTreeHandle>
  showZoomControls?: boolean
}) {
  // Lines that leave from under a person must start right below their real text, so the
  // rendered height of every person (avatar + labels) is measured and fed back to the layout.
  const [labelHeights, setLabelHeights] = useState<Record<string, number>>({})
  const layout = useMemo(
    () =>
      buildPedigreeLayout({
        members,
        allowAdds,
        centerSelfMemberIds,
        selfFatherMemberId: centerFatherMemberId,
        selfMotherMemberId: centerMotherMemberId,
        labelHeights,
      }),
    [members, allowAdds, centerSelfMemberIds, centerFatherMemberId, centerMotherMemberId, labelHeights],
  )

  const linePaths = useMemo(() => buildLinePaths(layout.segs), [layout])

  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const [wrapSize, setWrapSize] = useState({ w: 0, h: 0 })
  const [userZoom, setUserZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const userZoomRef = useRef(1)
  const panRef = useRef({ x: 0, y: 0 })
  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)

  useEffect(() => {
    userZoomRef.current = userZoom
  }, [userZoom])
  useEffect(() => {
    panRef.current = pan
  }, [pan])

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => setWrapSize({ w: el.clientWidth, h: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const fitScale = useMemo(() => {
    if (wrapSize.w <= 0 || wrapSize.h <= 0) return 1
    const byW = wrapSize.w / layout.width
    const byH = wrapSize.h / layout.height
    // Prefer fitting width on phones; still avoid overflowing height too badly.
    const fit = Math.min(byW, byH * 1.15)
    return clamp(fit, FIT_MIN, maxScale)
  }, [wrapSize.w, wrapSize.h, layout.width, layout.height, maxScale])

  const scale = fitScale * userZoom

  const zoomIn = useCallback(() => {
    setUserZoom((z) => clamp(z + USER_ZOOM_STEP, USER_ZOOM_MIN, USER_ZOOM_MAX))
  }, [])
  const zoomOut = useCallback(() => {
    setUserZoom((z) => clamp(z - USER_ZOOM_STEP, USER_ZOOM_MIN, USER_ZOOM_MAX))
  }, [])
  const zoomReset = useCallback(() => {
    setUserZoom(1)
    setPan({ x: 0, y: 0 })
  }, [])

  // Center the tree once per major layout / viewport change (not on every label remeasure).
  const layoutKey = `${Math.round(layout.width)}:${members.length}:${Math.round(wrapSize.w)}x${Math.round(wrapSize.h)}`
  const lastCenteredKey = useRef('')
  useLayoutEffect(() => {
    if (wrapSize.w <= 0 || wrapSize.h <= 0) return
    if (lastCenteredKey.current === layoutKey) return
    lastCenteredKey.current = layoutKey
    const stageW = layout.width * fitScale
    const stageH = layout.height * fitScale
    setUserZoom(1)
    setPan({
      x: Math.max(0, (wrapSize.w - stageW) / 2),
      y: Math.max(12, Math.min((wrapSize.h - stageH) / 5, wrapSize.h * 0.12)),
    })
  }, [layoutKey, fitScale, layout.width, layout.height, wrapSize.w, wrapSize.h, members.length])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const measure = () => {
      const next: Record<string, number> = {}
      canvas.querySelectorAll<HTMLElement>('[data-ped-person]').forEach((el) => {
        const person = el.firstElementChild as HTMLElement | null
        if (person) next[el.dataset.pedPerson as string] = Math.ceil(person.offsetHeight)
      })
      setLabelHeights((prev) => {
        const keys = Object.keys(next)
        const same =
          keys.length === Object.keys(prev).length && keys.every((k) => prev[k] === next[k])
        return same ? prev : next
      })
    }
    measure()
    void document.fonts?.ready.then(measure)
  }, [layout, selfName, selfDateOfBirth, selfHasProfileName, centerRoleLabel])

  useImperativeHandle(
    handleRef,
    () => ({
      zoomIn,
      zoomOut,
      zoomReset,
      exportPng: (caption) => {
        if (!canvasRef.current) return Promise.reject(new Error('Tree is not ready yet.'))
        const exportLayout = allowAdds
          ? buildPedigreeLayout({
              members,
              allowAdds: false,
              centerSelfMemberIds,
              selfFatherMemberId: centerFatherMemberId,
              selfMotherMemberId: centerMotherMemberId,
              labelHeights,
            })
          : layout
        const photoUrls: Record<string, string | null> = { self: selfPhotoURL }
        for (const member of members) {
          if (member.photoURL) photoUrls[member.id] = member.photoURL
        }
        return renderTreePng(canvasRef.current, exportLayout, caption, photoUrls)
      },
    }),
    [
      layout,
      allowAdds,
      members,
      centerSelfMemberIds,
      centerFatherMemberId,
      centerMotherMemberId,
      labelHeights,
      selfPhotoURL,
      zoomIn,
      zoomOut,
      zoomReset,
    ],
  )

  // Pinch-to-zoom (native touch).
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        pinchRef.current = {
          startDist: touchDistance(event.touches[0], event.touches[1]),
          startZoom: userZoomRef.current,
        }
        dragRef.current = null
      }
    }
    const onTouchMove = (event: TouchEvent) => {
      const pinch = pinchRef.current
      if (!pinch || event.touches.length !== 2) return
      event.preventDefault()
      const dist = touchDistance(event.touches[0], event.touches[1])
      if (pinch.startDist <= 0) return
      setUserZoom(
        clamp(pinch.startZoom * (dist / pinch.startDist), USER_ZOOM_MIN, USER_ZOOM_MAX),
      )
    }
    const onTouchEnd = () => {
      if (!pinchRef.current) return
      pinchRef.current = null
    }

    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd)
    el.addEventListener('touchcancel', onTouchEnd)
    return () => {
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [])

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'touch' && event.isPrimary === false) return
    if (pinchRef.current) return
    // Don't steal clicks from buttons / links / people.
    const target = event.target as HTMLElement | null
    if (target?.closest('button, a, [role="button"], input, textarea')) return
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: panRef.current.x,
      originY: panRef.current.y,
      moved: false,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (Math.hypot(dx, dy) > 4) drag.moved = true
    setPan({ x: drag.originX + dx, y: drag.originY + dy })
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      /* already released */
    }
  }

  function onWheel(event: ReactWheelEvent<HTMLDivElement>) {
    if (!(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    const delta = event.deltaY > 0 ? -USER_ZOOM_STEP / 2 : USER_ZOOM_STEP / 2
    setUserZoom((z) => clamp(z + delta, USER_ZOOM_MIN, USER_ZOOM_MAX))
  }

  const selfDisplayName = selfName.trim() || 'You'
  const selfNameLabel = selfHasProfileName
    ? profileFirstName(selfDisplayName, 'You')
    : 'YOU'
  const selfYears = formatLifeYearsLine(selfDateOfBirth, null, 'living')
  const selfNormalizedGender = normalizeTreeMemberGender(selfGender)
  const selfAvatarTone: AvatarGenderTone =
    selfNormalizedGender === 'female'
      ? 'female'
      : selfNormalizedGender === 'male'
        ? 'male'
        : selfPositionLabel && /\b(mother|wife|grandmother|sister|daughter)\b/i.test(selfPositionLabel)
          ? 'female'
          : selfPositionLabel && /\b(father|husband|grandfather|brother|son)\b/i.test(selfPositionLabel)
            ? 'male'
            : 'you'

  const viewer = buildTreeAvatarViewer({
    uid: viewerUid,
    gender: selfGender,
    photoURL: selfPhotoURL,
    displayName: selfDisplayName,
    positionLabel: selfPositionLabel,
  })

  const selfDetails = (
    <TreePersonDetails
      photoURL={selfPhotoURL}
      displayName={selfDisplayName}
      nameLabel={selfHasProfileName ? selfDisplayName : selfNameLabel}
      bio={selfBio}
      privacy={selfPrivacy}
      avatarClassName={selfAvatarTone === 'you' ? 'tree-person-avatar-you' : undefined}
      variant="pedigree"
      roleLabel={
        centerRoleLabel
          ? roleLine(centerRoleLabel, 'living')
          : centerProfileHref
            ? roleLine('You', 'living')
            : undefined
      }
      yearsLabel={selfHasProfileName ? selfYears : null}
      youBadge={Boolean(centerProfileHref) && !selfHasProfileName && !selfPhotoURL && !centerRoleLabel}
      avatarGenderTone={selfAvatarTone}
      avatarGender={selfGender}
    />
  )

  const stageStyle: CSSProperties & Record<string, string | number> = {
    width: layout.width * scale,
    height: layout.height * scale,
    transform: `translate(${pan.x}px, ${pan.y}px)`,
    '--ped-av': `${PED.av}px`,
    '--ped-node-h': `${PED.nodeH}px`,
    '--ped-link': PED_LINE_COLOR,
    '--ped-link-w': `${PED.line}px`,
  }

  const zoomPercent = Math.round(userZoom * 100)

  return (
    <div
      className="pedigree-tree"
      ref={wrapRef}
      role="group"
      aria-label="Family tree diagram"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={onWheel}
    >
      {showZoomControls ? (
        <div className="ped-zoom-controls" role="toolbar" aria-label="Tree zoom">
          <button type="button" className="ped-zoom-btn" onClick={zoomOut} aria-label="Zoom out">
            −
          </button>
          <button
            type="button"
            className="ped-zoom-label"
            onClick={zoomReset}
            aria-label="Reset zoom"
            title="Reset zoom"
          >
            {zoomPercent}%
          </button>
          <button type="button" className="ped-zoom-btn" onClick={zoomIn} aria-label="Zoom in">
            +
          </button>
        </div>
      ) : null}

      <p className="ped-zoom-hint">Pinch or use + / − to zoom · drag to move</p>

      <div className="ped-stage" style={stageStyle}>
        <div
          ref={canvasRef}
          className="ped-canvas"
          style={{
            width: layout.width,
            height: layout.height,
            transform: `scale(${scale})`,
          }}
        >
          <svg
            className="ped-lines"
            width={layout.width}
            height={layout.height}
            aria-hidden="true"
          >
            {linePaths.solid ? (
              <path d={linePaths.solid} strokeLinecap="round" strokeLinejoin="round" />
            ) : null}
            {linePaths.dashed ? (
              <path d={linePaths.dashed} strokeLinecap="round" strokeLinejoin="round" />
            ) : null}
          </svg>

          {layout.nodes.map((node) => (
            <div
              key={node.key}
              className="ped-node"
              data-ped-person={
                node.kind === 'member' ? node.member.id : node.kind === 'self' ? 'self' : undefined
              }
              style={{ left: node.x - PED.nodeW / 2, top: node.y, width: PED.nodeW }}
            >
              {node.kind === 'member' ? (
                <PedigreeMemberNode
                  member={node.member}
                  viewer={viewer}
                  onSelectMember={onSelectMember}
                  exploreHint={exploreHint}
                  allowMemberEdit={allowMemberEdit}
                />
              ) : node.kind === 'add' ? (
                <AddCircle label={node.label} onClick={() => openModal(node.modal)} />
              ) : centerProfileHref ? (
                <Link to={centerProfileHref} className="ped-person ped-person-self">
                  {selfDetails}
                </Link>
              ) : (
                <div className="ped-person ped-person-self">{selfDetails}</div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
