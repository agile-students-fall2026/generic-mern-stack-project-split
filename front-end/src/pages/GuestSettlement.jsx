import { useEffect, useState } from 'react'
import { backend } from '../api.js'
import ConfirmDialog from '../components/ConfirmDialog.jsx'

function GuestSettlement({ eventId, returnToken }) {
  const [settlement, setSettlement] = useState(null)
  const [confirming, setConfirming] = useState(null)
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
        setSettlement(response.data)
      } catch {
        setError('Could not load your payments. Refresh to try again.')
      }
    }

    loadPayments()
  }, [path, returnToken])

  async function updatePayment(action, body) {
    setSaving(true)
    setError('')

    try {
      const headers = { 'X-Guest-Return-Token': returnToken }
      await backend.post(path + action, body, { headers })
      const response = await backend.get(path, { headers })
      setSettlement(response.data)
    } catch {
      setError('Refresh to check the latest payment status.')
    } finally {
      setConfirming(null)
      setSaving(false)
    }
  }

  if (error) return <p role="alert">{error}</p>
  if (!settlement) return <p>Loading payments…</p>

  const { payments, incoming = [], closed } = settlement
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
            onClick={() =>
              updatePayment('/mark-paid', {
                toId: payment.toId,
                amountCents: payment.amountCents,
              })
            }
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
      {rows.length === 0 && incoming.length === 0 && <p>No payments.</p>}
      {payments.some(payment => payment.status === 'unpaid') && !closed && (
        <p>Pay outside Split before marking a payment as paid.</p>
      )}
      <ul>{rows}</ul>
      {incoming.length > 0 && (
        <h3 className="mt-4 font-bold">Payments to you</h3>
      )}
      <ul>
        {incoming.map(payment => (
          <li key={payment.fromId} className="mb-3">
            <p>
              From {payment.payerName} · $
              {(payment.amountCents / 100).toFixed(2)}
            </p>
            {payment.status === 'unpaid' && <p>Not paid yet</p>}
            {payment.status === 'confirmed' && <p>Confirmed</p>}
            {payment.status === 'pending' && <p>Marked as paid</p>}
            {!closed && payment.status === 'pending' && (
              <button
                type="button"
                className="underline"
                disabled={saving}
                onClick={() => setConfirming(payment)}
              >
                Confirm received
              </button>
            )}
          </li>
        ))}
      </ul>
      {confirming && (
        <ConfirmDialog
          title="Confirm payment"
          description={`Have you received $${(confirming.amountCents / 100).toFixed(2)} from ${confirming.payerName}?`}
          confirmLabel={saving ? 'Confirming…' : 'Confirm'}
          busy={saving}
          onClose={() => setConfirming(null)}
          onConfirm={() =>
            updatePayment('/confirm', {
              fromId: confirming.fromId,
              amountCents: confirming.amountCents,
            })
          }
        />
      )}
    </section>
  )
}

export default GuestSettlement
