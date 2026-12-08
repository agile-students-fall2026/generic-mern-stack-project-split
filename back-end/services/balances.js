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

export function calculateBalances(receipts) {
  const balances = new Map()

  function balanceFor(participantId) {
    const id = participantId.toString()
    if (!balances.has(id)) {
      balances.set(id, {
        participantId: id,
        paidCents: 0,
        shareCents: 0,
        netCents: 0,
      })
    }
    return balances.get(id)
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

// Internal service: the calling route must authorize access to the event first.
// Stage 2 adds zero balances for participants absent from receipts using #180.
export async function getReceiptBalances(eventId) {
  const receipts = await Receipt.find({ eventId }).lean()
  return calculateBalances(receipts)
}
