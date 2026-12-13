import { useEffect, useState } from 'react'
import { backend } from '../api.js'

function GuestSettlement({ eventId, returnToken }) {
  const [payments, setPayments] = useState([])
  const [loading, setLoading] = useState(true)
  const [closed, setClosed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const path =
    '/api/events/' + encodeURIComponent(eventId) + '/guest-settlement'

  useEffect(() => {
    async function loadPayments() {
      try {
        const response = await backend.get(path, {
          headers: { 'X-Guest-Return-Token': returnToken },
        })
        setPayments(response.data.payments)
        setClosed(response.data.closed)
      } catch {
        setError('Could not load your payments. Refresh to try again.')
      } finally {
        setLoading(false)
      }
    }

    loadPayments()
  }, [path, returnToken])

  async function markPaid(payment) {
    setSaving(true)
    setError('')

    try {
      await backend.post(
        path + '/mark-paid',
        { toId: payment.toId, amountCents: payment.amountCents },
        { headers: { 'X-Guest-Return-Token': returnToken } },
      )

      const response = await backend.get(path, {
        headers: { 'X-Guest-Return-Token': returnToken },
      })
      setPayments(response.data.payments)
      setClosed(response.data.closed)
    } catch {
      setError('Could not update the payment. Refresh to check its status.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <p>Loading payments…</p>
  if (error && payments.length === 0) return <p role="alert">{error}</p>

  const rows = []
  for (const payment of payments) {
    let status = 'Unpaid'
    if (payment.status === 'pending') status = 'Waiting for confirmation'
    if (payment.status === 'confirmed') status = 'Confirmed'

    rows.push(
      <li key={payment.toId} className="mb-3">
        <p>
          Pay {payment.recipientName} ${(payment.amountCents / 100).toFixed(2)}
        </p>
        <p>{status}</p>
        {!closed && payment.status === 'unpaid' && (
          <button
            type="button"
            className="underline"
            disabled={saving}
            onClick={() => markPaid(payment)}
          >
            Mark as paid
          </button>
        )}
      </li>,
    )
  }

  return (
    <section className="mt-4">
      <h2 className="font-bold">Settle up</h2>
      {closed && <p>This event is closed.</p>}
      {rows.length === 0 && <p>You don’t owe any payments.</p>}
      {rows.length > 0 && (
        <p>Pay outside Split before marking a payment as paid.</p>
      )}
      <ul>{rows}</ul>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}

export default GuestSettlement
