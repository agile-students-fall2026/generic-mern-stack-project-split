import Receipt from '../models/Receipt.js'

// The standard Settle up plan (#205). For each pair of people, add up what one
// owes the other across every receipt, then net the two directions into one
// payment. Each person's payments in and out add up to their balance from
// services/balances.js, so paying them all settles the event.
export function standardTransfers(participantIds, receipts) {
  const known = new Set(participantIds.map(id => id.toString()))
  function check(participantId) {
    const id = participantId.toString()
    if (!known.has(id)) {
      throw new Error('Receipt references a participant outside this event.')
    }
    return id
  }

  // one entry per pair, kept in the direction the pair was first seen
  const pairs = new Map()
  for (const receipt of receipts) {
    const payerId = check(receipt.payerId)
    for (const share of receipt.shares) {
      const fromId = check(share.participantId)
      // the payer's own share is already paid
      if (fromId === payerId) continue

      const reverse = pairs.get(`${payerId} ${fromId}`)
      const pair = reverse ?? pairs.get(`${fromId} ${payerId}`)
      if (pair) {
        pair.amountCents += reverse ? -share.amountCents : share.amountCents
      } else {
        pairs.set(`${fromId} ${payerId}`, {
          fromId,
          toId: payerId,
          amountCents: share.amountCents,
        })
      }
    }
  }

  const transfers = []
  for (const { fromId, toId, amountCents } of pairs.values()) {
    if (!Number.isSafeInteger(amountCents)) {
      throw new RangeError('Balance exceeds the safe integer-cent range.')
    }
    // a negative total means the payment goes the other way
    if (amountCents > 0) {
      transfers.push({ fromId, toId, amountCents, status: 'unpaid' })
    } else if (amountCents < 0) {
      transfers.push({
        fromId: toId,
        toId: fromId,
        amountCents: -amountCents,
        status: 'unpaid',
      })
    }
  }
  return transfers
}

// Internal service: pass an event already loaded and authorized by the route.
// Payments are not saved yet (#207, #208), so every transfer is unpaid.
export async function getEventSettlement(event) {
  const receipts = await Receipt.find({ eventId: event._id })
    .sort({ date: 1, _id: 1 })
    .lean()
  const participantIds = event.participants.map(person => person._id)
  return { all: standardTransfers(participantIds, receipts) }
}