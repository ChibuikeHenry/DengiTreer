import { NavLink } from 'react-router-dom'
import { useAdminAuth } from '../context/AdminAuthContext'
import { ADMIN_NAV_ITEMS } from '../lib/adminNav'

type AdminSidebarProps = {
  /** When true, sidebar is shown as a mobile drawer overlay. */
  mobileOpen?: boolean
  onNavigate?: () => void
}

export default function AdminSidebar({ mobileOpen = false, onNavigate }: AdminSidebarProps) {
  const { can } = useAdminAuth()

  const nav = (
    <>
      <div className="dt-sidebar-brand">
        <img src="/favicon.svg" alt="" className="dt-sidebar-logo" width={36} height={36} />
        <div>
          <div className="dt-sidebar-name">DengiTree</div>
          <div className="dt-sidebar-tag">Your Family. Your Story. Connected.</div>
        </div>
      </div>
      <nav className="dt-sidebar-nav" aria-label="Admin navigation">
        {ADMIN_NAV_ITEMS.filter((item) => item.permission === null || can(item.permission)).map(
          (item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  isActive ? 'dt-sidebar-link is-active' : 'dt-sidebar-link'
                }
                onClick={() => onNavigate?.()}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </NavLink>
            )
          },
        )}
      </nav>
    </>
  )

  return (
    <>
      {/* Desktop / tablet sidebar */}
      <aside className="dt-sidebar dt-sidebar--desktop">{nav}</aside>

      {/* Mobile drawer */}
      <div
        className={`dt-sidebar-backdrop${mobileOpen ? ' is-open' : ''}`}
        aria-hidden={!mobileOpen}
        onClick={() => onNavigate?.()}
      />
      <aside
        className={`dt-sidebar dt-sidebar--drawer${mobileOpen ? ' is-open' : ''}`}
        aria-hidden={!mobileOpen}
        id="admin-mobile-nav"
      >
        <div className="dt-sidebar-drawer-head">
          <span className="dt-sidebar-drawer-title">Menu</span>
          <button
            type="button"
            className="dt-sidebar-close"
            aria-label="Close navigation"
            onClick={() => onNavigate?.()}
          >
            ✕
          </button>
        </div>
        {nav}
      </aside>
    </>
  )
}
