import Receipt from '../models/Receipt.js'

// Receipts have already passed model validation. Still guard accumulated totals:
// several individually safe amounts can exceed JavaScript's integer precision.
function addCents(total, amount) {
  const result = total + amount
  if (!Number.isSafeInteger(result)) {
    throw new RangeError('Balance exceeds the safe integer-cent range.')
  }
  return result
}

export function calculateBalances(participantIds, receipts) {
  const balances = new Map()

  for (const participantId of participantIds) {
    const id = participantId.toString()
    balances.set(id, {
      participantId: id,
      paidCents: 0,
      shareCents: 0,
      netCents: 0,
    })
  }

  function balanceFor(participantId) {
    const balance = balances.get(participantId.toString())
    if (!balance) {
      throw new Error('Receipt references a participant outside this event.')
    }
    return balance
  }

  for (const receipt of receipts) {
    const payer = balanceFor(receipt.payerId)
    payer.paidCents = addCents(payer.paidCents, receipt.totalCents)

    // Use the saved cents, including any remainder; do not recalculate percentages.
    for (const share of receipt.shares) {
      const participant = balanceFor(share.participantId)
      participant.shareCents = addCents(
        participant.shareCents,
        share.amountCents,
      )
    }
  }

  for (const balance of balances.values()) {
    balance.netCents = balance.paidCents - balance.shareCents
  }
  return [...balances.values()]
}

// Internal service: pass an event already loaded and authorized by the route.
// Use participant IDs, not account IDs: guests do not have user accounts.
export async function getEventBalances(event) {
  const receipts = await Receipt.find({ eventId: event._id }).lean()
  const participantIds = event.participants.map(person => person._id)
  return calculateBalances(participantIds, receipts)
}
