import Receipt from '../models/Receipt.js'

export function saveEqualSplitReceipt(event, receipt) {
  return Receipt.create({
    eventId: event._id,
    merchant: receipt.merchant,
    date: receipt.date,
    totalCents: receipt.totalCents,
    payerId: receipt.payerId,
    split: 'equal',
    shares: receipt.shares,
    photoUrl: receipt.photoUrl,
  })
}
