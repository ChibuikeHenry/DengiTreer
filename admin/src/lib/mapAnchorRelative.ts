import type { AdminTreeMember } from './useUserFamilyTree'

export type AddRoleType = 'grandparent' | 'parent' | 'sibling' | 'spouse' | 'child'

export type MappedTreeInvite = {
  /** Whose tree receives the familyMembers / invitations write. */
  treeOwnerUid: string
  role: 'spouse' | 'parent' | 'grandparent' | 'great-grandparent' | 'child' | 'sibling' | 'member'
  parentSlot?: 'father' | 'mother' | null
  parentKind?: 'biological' | 'step' | 'adoptive' | null
  lineageSide?: 'paternal' | 'maternal' | null
  sharedFatherMemberId?: string | null
  sharedMotherMemberId?: string | null
  /** Prefer focusing the UI on a claimed person's tree after select. */
  preferFocusUid?: string | null
}

function normalizeAnchorRole(anchor: AdminTreeMember): string {
  const raw = (anchor.rawRole || '').toLowerCase().trim()
  if (raw === 'father' || raw === 'mother') return 'parent'
  return raw || 'member'
}

function lineageFromParentSlot(
  slot: 'father' | 'mother' | 'unknown' | null | undefined,
): 'paternal' | 'maternal' | null {
  if (slot === 'father') return 'paternal'
  if (slot === 'mother') return 'maternal'
  return null
}

/**
 * Map "add {addRole} for {anchor}" into a write against a concrete tree owner.
 * - Self / no anchor → write on the request owner's tree with the chosen role.
 * - Claimed anchor → write on that person's own tree (continuous expansion).
 * - Unclaimed anchor → remap into the request owner's tree so it still appears.
 */
export function mapAddRelativeForAnchor(options: {
  requestOwnerUid: string
  anchor: AdminTreeMember | null
  addRole: AddRoleType
  parentSlot: 'father' | 'mother'
}): MappedTreeInvite | { error: string } {
  const { requestOwnerUid, anchor, addRole, parentSlot } = options

  if (!anchor || anchor.isSelf) {
    return {
      treeOwnerUid: requestOwnerUid,
      role: addRole,
      parentSlot: addRole === 'parent' || addRole === 'grandparent' ? parentSlot : null,
      parentKind: addRole === 'parent' ? 'biological' : null,
      lineageSide: addRole === 'grandparent' ? 'paternal' : null,
    }
  }

  // Claimed profiles get their own expandable tree.
  if (anchor.claimed && anchor.targetTreeUid) {
    return {
      treeOwnerUid: anchor.targetTreeUid,
      role: addRole,
      parentSlot: addRole === 'parent' || addRole === 'grandparent' ? parentSlot : null,
      parentKind: addRole === 'parent' ? 'biological' : null,
      lineageSide: addRole === 'grandparent' ? 'paternal' : null,
      preferFocusUid: anchor.targetTreeUid,
    }
  }

  const anchorRole = normalizeAnchorRole(anchor)
  const side = lineageFromParentSlot(anchor.parentSlot)

  if (anchorRole === 'parent') {
    if (addRole === 'parent' || addRole === 'grandparent') {
      return {
        treeOwnerUid: requestOwnerUid,
        role: addRole === 'grandparent' ? 'great-grandparent' : 'grandparent',
        parentSlot,
        lineageSide: side,
      }
    }
    if (addRole === 'spouse') {
      const opposite: 'father' | 'mother' =
        anchor.parentSlot === 'father' ? 'mother' : anchor.parentSlot === 'mother' ? 'father' : parentSlot
      return {
        treeOwnerUid: requestOwnerUid,
        role: 'parent',
        parentSlot: opposite,
        parentKind: 'biological',
      }
    }
    if (addRole === 'child' || addRole === 'sibling') {
      return {
        treeOwnerUid: requestOwnerUid,
        role: 'sibling',
        sharedFatherMemberId: anchor.parentSlot === 'father' ? anchor.id : null,
        sharedMotherMemberId: anchor.parentSlot === 'mother' ? anchor.id : null,
      }
    }
  }

  if (anchorRole === 'grandparent') {
    if (addRole === 'parent' || addRole === 'grandparent') {
      return {
        treeOwnerUid: requestOwnerUid,
        role: 'great-grandparent',
        parentSlot,
        lineageSide: anchor.lineageSide ?? side,
      }
    }
    if (addRole === 'spouse') {
      return {
        treeOwnerUid: requestOwnerUid,
        role: 'grandparent',
        parentSlot:
          anchor.parentSlot === 'father'
            ? 'mother'
            : anchor.parentSlot === 'mother'
              ? 'father'
              : parentSlot,
        lineageSide: anchor.lineageSide ?? side,
      }
    }
    if (addRole === 'child') {
      return {
        treeOwnerUid: requestOwnerUid,
        role: 'parent',
        parentSlot: parentSlot,
        parentKind: 'biological',
      }
    }
  }

  if (anchorRole === 'sibling') {
    if (addRole === 'parent') {
      return {
        treeOwnerUid: requestOwnerUid,
        role: 'parent',
        parentSlot,
        parentKind: 'biological',
      }
    }
    if (addRole === 'sibling') {
      return {
        treeOwnerUid: requestOwnerUid,
        role: 'sibling',
      }
    }
    if (addRole === 'spouse') {
      return {
        error:
          'Spouse of a sibling isn’t shown on the owner tree yet. If they claim their profile, open their tree to add a spouse.',
      }
    }
    if (addRole === 'child') {
      return {
        error:
          'Child of a sibling isn’t shown on the owner tree yet. If they claim their profile, open their tree to add children.',
      }
    }
  }

  if (anchorRole === 'spouse') {
    if (addRole === 'child') {
      return {
        treeOwnerUid: requestOwnerUid,
        role: 'child',
      }
    }
    if (addRole === 'parent') {
      return {
        treeOwnerUid: requestOwnerUid,
        role: 'parent',
        parentSlot,
        parentKind: 'step',
      }
    }
    if (addRole === 'sibling') {
      return {
        error:
          'Sibling of a spouse isn’t shown on the owner tree yet. Open their claimed tree to expand further.',
      }
    }
  }

  if (anchorRole === 'child') {
    if (addRole === 'spouse') {
      return {
        error:
          'Spouse of a child isn’t shown on the owner tree yet. If they claim their profile, open their tree to add a spouse.',
      }
    }
    if (addRole === 'child') {
      return {
        error:
          'Grandchild isn’t a supported owner-tree role yet. If the child claims their profile, open their tree to add children.',
      }
    }
    if (addRole === 'parent') {
      // Other parent of the child → owner's spouse (best-effort).
      return {
        treeOwnerUid: requestOwnerUid,
        role: 'spouse',
      }
    }
  }

  return {
    error: `Cannot add a ${addRole} for this person on the current tree. Select a claimed profile to expand their own tree.`,
  }
}
