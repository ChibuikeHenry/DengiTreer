import { useEffect, useMemo, useState } from 'react'
import { collection, onSnapshot, orderBy, query, limit } from 'firebase/firestore'
import AdminPageToolbar from '../components/AdminPageToolbar'
import { db } from '../firebase'
import { useRealConcessionRequests, useRealUsers } from '../lib/adminDataService'

type PaymentRow = {
  id: string
  uid: string
  email: string
  planId: string
  amountKobo: number
  status: string
  kind: 'premium' | 'concession'
  createdAtMs: number
  createdLabel: string
}

function formatNaira(kobo: number) {
  const naira = Math.round(kobo) / 100
  return `₦${naira.toLocaleString('en-NG', { maximumFractionDigits: 0 })}`
}

function formatWhen(ms: number) {
  if (!ms) return '—'
  return new Date(ms).toLocaleString()
}

export default function FinancePage() {
  const { requests: concessions, loading: concessionsLoading } = useRealConcessionRequests()
  const { users } = useRealUsers()
  const [payments, setPayments] = useState<PaymentRow[]>([])
  const [loadingPayments, setLoadingPayments] = useState(true)
  const [error, setError] = useState('')

  const userNameByUid = useMemo(() => {
    const map = new Map<string, string>()
    for (const user of users) {
      map.set(user.id, user.name)
    }
    return map
  }, [users])

  useEffect(() => {
    const q = query(collection(db, 'premiumPayments'), orderBy('createdAt', 'desc'), limit(200))
    return onSnapshot(
      q,
      (snap) => {
        setPayments(
          snap.docs.map((docSnap) => {
            const data = docSnap.data()
            const createdAt = data.createdAt
            const createdAtMs = createdAt?.toMillis ? createdAt.toMillis() : 0
            return {
              id: docSnap.id,
              uid: String(data.uid ?? ''),
              email: String(data.email ?? ''),
              planId: String(data.planId ?? 'premium'),
              amountKobo: Number(data.amountKobo) || 0,
              status: String(data.status ?? 'pending'),
              kind: 'premium' as const,
              createdAtMs,
              createdLabel: formatWhen(createdAtMs),
            }
          }),
        )
        setLoadingPayments(false)
        setError('')
      },
      (err) => {
        setError(err.message || 'Could not load premium payments.')
        setLoadingPayments(false)
      },
    )
  }, [])

  const successfulPayments = useMemo(
    () => payments.filter((p) => p.status === 'success'),
    [payments],
  )
  const revenueKobo = useMemo(
    () => successfulPayments.reduce((sum, row) => sum + row.amountKobo, 0),
    [successfulPayments],
  )
  const approvedConcessions = useMemo(
    () => concessions.filter((c) => c.status === 'approved'),
    [concessions],
  )
  const pendingConcessions = useMemo(
    () => concessions.filter((c) => c.status === 'pending'),
    [concessions],
  )
  // Estimate forgone revenue vs monthly plan (₦1,000 / 30 days).
  const MONTHLY_NAIRA = 1000
  const DAILY_RATE_KOBO = Math.round((MONTHLY_NAIRA / 30) * 100)
  const concessionLossKobo = useMemo(
    () =>
      approvedConcessions.reduce((sum, row) => {
        const days = row.concessionDays ?? 0
        return sum + days * DAILY_RATE_KOBO
      }, 0),
    [approvedConcessions, DAILY_RATE_KOBO],
  )

  const loading = loadingPayments || concessionsLoading

  return (
    <>
      <AdminPageToolbar
        title="Finance"
        subtitle="Track premium revenue and concession grants (non-paid access)."
        backTo="/dashboard"
      />

      <section
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))',
          gap: '0.85rem',
          marginBottom: '1.25rem',
        }}
      >
        <div className="dt-table-panel" style={{ padding: '1rem 1.1rem' }}>
          <p style={{ margin: 0, color: '#5c6456', fontSize: '0.82rem' }}>Premium revenue</p>
          <strong style={{ fontSize: '1.45rem' }}>{formatNaira(revenueKobo)}</strong>
        </div>
        <div className="dt-table-panel" style={{ padding: '1rem 1.1rem' }}>
          <p style={{ margin: 0, color: '#5c6456', fontSize: '0.82rem' }}>Successful payments</p>
          <strong style={{ fontSize: '1.45rem' }}>{successfulPayments.length}</strong>
        </div>
        <div className="dt-table-panel" style={{ padding: '1rem 1.1rem' }}>
          <p style={{ margin: 0, color: '#5c6456', fontSize: '0.82rem' }}>Approved concessions</p>
          <strong style={{ fontSize: '1.45rem' }}>{approvedConcessions.length}</strong>
          <p style={{ margin: '0.25rem 0 0', color: '#8a5a00', fontSize: '0.78rem' }}>
            {pendingConcessions.length} pending review
          </p>
        </div>
        <div className="dt-table-panel" style={{ padding: '1rem 1.1rem' }}>
          <p style={{ margin: 0, color: '#5c6456', fontSize: '0.82rem' }}>Est. concession loss</p>
          <strong style={{ fontSize: '1.45rem', color: '#9a3412' }}>
            {formatNaira(concessionLossKobo)}
          </strong>
          <p style={{ margin: '0.25rem 0 0', color: '#68775f', fontSize: '0.78rem' }}>
            Based on ₦{MONTHLY_NAIRA.toLocaleString('en-NG')}/mo daily rate
          </p>
        </div>
      </section>

      {error ? <p className="dt-settings-error">{error}</p> : null}

      <section className="dt-table-panel" style={{ marginBottom: '1.25rem' }}>
        <div className="dt-table-panel-head">
          <h2>Premium payments</h2>
          <p>Latest Paystack premium checkouts (successful amounts count toward revenue).</p>
        </div>
        <div className="dt-table-scroll">
          <table className="dt-data-table">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Plan</th>
                <th scope="col">Amount</th>
                <th scope="col">Status</th>
                <th scope="col">User</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="dt-empty-cell" style={{ textAlign: 'center', padding: '2rem' }}>
                    Loading finance data…
                  </td>
                </tr>
              ) : payments.length === 0 ? (
                <tr>
                  <td colSpan={5} className="dt-empty-cell" style={{ textAlign: 'center', padding: '2rem' }}>
                    No premium payments yet.
                  </td>
                </tr>
              ) : (
                payments.map((row) => (
                  <tr key={row.id}>
                    <td>{row.createdLabel}</td>
                    <td>{row.planId}</td>
                    <td>{formatNaira(row.amountKobo)}</td>
                    <td>{row.status}</td>
                    <td>
                      <strong>
                        {userNameByUid.get(row.uid) || row.email || '—'}
                      </strong>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="dt-table-panel">
        <div className="dt-table-panel-head">
          <h2>Concession grants</h2>
          <p>Approved free/discounted premium access (tracked as losses against paid revenue).</p>
        </div>
        <div className="dt-table-scroll">
          <table className="dt-data-table">
            <thead>
              <tr>
                <th scope="col">Submitted</th>
                <th scope="col">Requester</th>
                <th scope="col">Reason</th>
                <th scope="col">Duration</th>
                <th scope="col">Est. loss</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {concessions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="dt-empty-cell" style={{ textAlign: 'center', padding: '2rem' }}>
                    No concession requests yet.
                  </td>
                </tr>
              ) : (
                concessions.slice(0, 100).map((row) => {
                  const lossKobo =
                    row.status === 'approved' && row.concessionDays
                      ? row.concessionDays * DAILY_RATE_KOBO
                      : 0
                  return (
                  <tr key={row.id}>
                    <td>{row.submitted}</td>
                    <td>
                      <strong>{row.email || '—'}</strong>
                    </td>
                    <td>{row.reasonLabel}</td>
                    <td>{row.concessionDurationLabel || '—'}</td>
                    <td>{lossKobo ? formatNaira(lossKobo) : '—'}</td>
                    <td>{row.status}</td>
                  </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}
