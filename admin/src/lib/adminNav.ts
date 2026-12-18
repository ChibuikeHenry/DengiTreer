import type { AdminPermission } from './adminPermissions'
import {
  IconBroadcast,
  IconCalendar,
  IconFolder,
  IconMail,
  IconOverview,
  IconPlusSquare,
  IconSettings,
  IconShield,
  IconTree,
  IconUserPlus,
  IconUsers,
} from '../components/AdminNavIcons'

export type AdminNavItem = {
  to: string
  label: string
  icon: typeof IconOverview
  permission: AdminPermission | null
}

export const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  { to: '/dashboard', label: 'Overview', icon: IconOverview, permission: null },
  { to: '/users', label: 'User Management', icon: IconUsers, permission: 'manage_users' },
  { to: '/family-trees', label: 'Family Trees', icon: IconTree, permission: 'manage_trees' },
  { to: '/add-user', label: 'Add User', icon: IconUserPlus, permission: 'create_accounts' },
  {
    to: '/create-family-tree',
    label: 'Create Family Tree',
    icon: IconPlusSquare,
    permission: 'create_family_trees',
  },
  {
    to: '/profile-claims',
    label: 'Profile Claims',
    icon: IconShield,
    permission: 'manage_claims',
  },
  {
    to: '/invitations',
    label: 'Invitations',
    icon: IconMail,
    permission: 'manage_invitations',
  },
  { to: '/concessions', label: 'Concession Review', icon: IconCalendar, permission: null },
  { to: '/finance', label: 'Finance', icon: IconFolder, permission: null },
  { to: '/broadcast', label: 'Broadcast Chat', icon: IconBroadcast, permission: null },
  { to: '/support-tickets', label: 'Support Tickets', icon: IconMail, permission: null },
  { to: '/privacy', label: 'Privacy & Safety', icon: IconFolder, permission: 'manage_privacy' },
  { to: '/settings', label: 'Settings', icon: IconSettings, permission: null },
]
