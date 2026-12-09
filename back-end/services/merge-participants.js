import mongoose from 'mongoose'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import SettlementPayment from '../models/SettlementPayment.js'
import { calculateBalances } from './balances.js'

function reject(status, message) {
  const error = new Error(message)
  error.status = status
  throw error
}

export async function mergeParticipants(eventId, userId, sourceId, targetId) {
  // Either all three collections change, or none do. Atlas supports transactions.
  return mongoose.connection.transaction(async session => {
    const event = await Event.findById(eventId).session(session)
    if (!event || !event.organizer.equals(userId)) {
      reject(404, 'Event not found.')
    }
    if (event.status === 'closed') reject(409, 'This event is closed.')
    const source = event.participants.id(sourceId)
    const target = event.participants.id(targetId)
    if (!source || !target) reject(404, 'Participant not found.')
    if (source.id === target.id)
      reject(400, 'Choose two different participants.')
    if (source.role === 'organizer')
      reject(400, 'Cannot merge away the organizer.')
    if (source.user && target.user && !source.user.equals(target.user)) {
      reject(400, 'Cannot merge participants linked to different accounts.')
    }

    const receipts = await Receipt.find({ eventId }).session(session)
    for (const receipt of receipts) {
      let changed = false
      if (receipt.payerId.equals(source._id)) {
        receipt.payerId = target._id
        changed = true
      }
      const sourceShare = receipt.shares.find(share =>
        share.participantId.equals(source._id),
      )
      if (sourceShare) {
        const targetShare = receipt.shares.find(share =>
          share.participantId.equals(target._id),
        )
        if (targetShare) {
          targetShare.amountCents += sourceShare.amountCents
          if (receipt.split === 'percent')
            targetShare.percent += sourceShare.percent
          receipt.shares = receipt.shares.filter(
            share => !share.participantId.equals(source._id),
          )
        } else {
          sourceShare.participantId = target._id
        }
        changed = true
      }
      // save() runs the Receipt model's complete amount/share validation.
      if (changed) await receipt.save({ session })
    }

    // Keep historical records, even when both ends now refer to the same person.
    // Merging identities must not invent payments or change confirmation status.
    await SettlementPayment.updateMany(
      { eventId, payerId: source._id },
      { $set: { payerId: target._id } },
      { session, runValidators: true },
    )
    await SettlementPayment.updateMany(
      { eventId, recipientId: source._id },
      { $set: { recipientId: target._id } },
      { session, runValidators: true },
    )

    if (!target.user && source.user) target.user = source.user
    target.returnTokenAliases = [
      ...new Set([
        ...target.returnTokenAliases,
        ...source.returnTokenAliases,
        ...(source.returnToken ? [source.returnToken] : []),
      ]),
    ]
    event.participants = event.participants.filter(
      person => person.id !== source.id,
    )
    await event.save({ session })
    const balances = calculateBalances(
      event.participants.map(person => person._id),
      receipts,
    )
    return {
      participants: event.participants.map(person => person.toJSON()),
      balances,
    }
  })
}
