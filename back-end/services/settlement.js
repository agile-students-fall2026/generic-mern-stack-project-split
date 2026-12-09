import Receipt from '../models/Receipt.js'
import SettlementPayment from '../models/SettlementPayment.js'
import { calculateBalances } from './balances.js'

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

// The fewest transfers plan (#206), from each person's balance alone: the
// person who owes the most pays the person who is owed the most, as much as
// they can, until everyone is even. It never needs more payments than there
// are people minus one.
export function fewestTransfers(balances) {
  // who owes (negative balance) and who is owed (positive), largest first;
  // ties keep the event's order of people
  const byLargest = (a, b) => b.cents - a.cents
  const owes = balances
    .filter(balance => balance.netCents < 0)
    .map(balance => ({ id: balance.participantId, cents: -balance.netCents }))
    .sort(byLargest)
  const owed = balances
    .filter(balance => balance.netCents > 0)
    .map(balance => ({ id: balance.participantId, cents: balance.netCents }))
    .sort(byLargest)

  const transfers = []
  while (owes.length > 0 && owed.length > 0) {
    const from = owes[0]
    const to = owed[0]
    const amountCents = Math.min(from.cents, to.cents)
    transfers.push({
      fromId: from.id,
      toId: to.id,
      amountCents,
      status: 'unpaid',
    })
    from.cents -= amountCents
    to.cents -= amountCents
    // drop whoever is now even, and keep the rest largest first
    if (from.cents === 0) owes.shift()
    if (to.cents === 0) owed.shift()
    owes.sort(byLargest)
    owed.sort(byLargest)
  }
  return transfers
}

// Each saved payment record (#182) gives the status of the transfer with the
// same payer, recipient and amount. A transfer with no record is unpaid. If new
// receipts change the amount, the old record no longer matches, so the new
// amount starts unpaid.
export function withSavedStatus(transfers, payments) {
  return transfers.map(transfer => {
    const payment = payments.find(
      saved =>
        saved.payerId.toString() === transfer.fromId &&
        saved.recipientId.toString() === transfer.toId &&
        saved.amountCents === transfer.amountCents,
    )
    return payment ? { ...transfer, status: payment.status } : transfer
  })
}

// Internal service: pass an event already loaded and authorized by the route.
export async function getEventSettlement(event) {
  const [receipts, payments] = await Promise.all([
    Receipt.find({ eventId: event._id }).sort({ date: 1, _id: 1 }).lean(),
    SettlementPayment.find({ eventId: event._id }).lean(),
  ])
  const participantIds = event.participants.map(person => person._id)
  return {
    all: withSavedStatus(standardTransfers(participantIds, receipts), payments),
    fewest: withSavedStatus(
      fewestTransfers(calculateBalances(participantIds, receipts)),
      payments,
    ),
  }
}