import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import AdminSidebar from './AdminSidebar'
import AdminTopBar from './AdminTopBar'
import '../admin-platform.css'

export default function AdminLayout() {
  const [navOpen, setNavOpen] = useState(false)
  const location = useLocation()

  useEffect(() => {
    setNavOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!navOpen) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [navOpen])

  return (
    <div className={`dt-admin${navOpen ? ' is-nav-open' : ''}`}>
      <AdminSidebar mobileOpen={navOpen} onNavigate={() => setNavOpen(false)} />
      <div className="dt-admin-body">
        <AdminTopBar navOpen={navOpen} onOpenNav={() => setNavOpen((open) => !open)} />
        <div className="dt-page-wrap">
          <Outlet />
        </div>
      </div>
    </div>
  )
}
