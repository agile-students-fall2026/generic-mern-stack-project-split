import { randomInt, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { Router } from 'express'
import { body, validationResult } from 'express-validator'
import multer from 'multer'
import mongoose from 'mongoose'
import requireAuth from '../middleware/require-auth.js'
import Event from '../models/Event.js'
import { mergeParticipants } from '../services/merge-participants.js'
import Receipt from '../models/Receipt.js'
import SettlementPayment from '../models/SettlementPayment.js'
import { calculateBalances } from '../services/balances.js'
import { getEventSettlement } from '../services/settlement.js'
import { saveEqualSplitReceipt } from '../services/saveEqualSplitReceipt.js'

import lisbon from '../mock/events/evt_lisbon.json' with { type: 'json' }
import cabin from '../mock/events/evt_cabin.json' with { type: 'json' }
import created from '../mock/events/evt_7hq2xm.json' with { type: 'json' }
import settling from '../mock/events/evt_lisbon_settling.json' with { type: 'json' }

import returnLinks from '../mock/return-links.json' with { type: 'json' }

const router = Router()

// receipt photos are stored here, and app.js serves them at /uploads
export const uploadsDir = path.join(import.meta.dirname, '../uploads')

// the stored file gets its extension from this list, never from the name the client sent
const photoTypes = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
}

const uploadPhoto = multer({
  storage: multer.diskStorage({
    destination: uploadsDir,
    // a saved event's photos start with its id, so a receipt can only attach
    // a photo uploaded for its own event
    filename: (req, file, cb) => {
      const eventId = req.params.eventId
      const prefix = isDatabaseId(eventId) ? eventId.toLowerCase() + '-' : ''
      cb(null, prefix + randomUUID() + photoTypes[file.mimetype])
    },
  }),
  fileFilter: (req, file, cb) =>
    cb(null, Object.hasOwn(photoTypes, file.mimetype)),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
}).single('photo')

// the rows My Events shows: each event with how many people are in it and
// what its receipts add up to
async function toListItems(events) {
  const totals = await Receipt.aggregate([
    { $match: { eventId: { $in: events.map(event => event._id) } } },
    { $group: { _id: '$eventId', totalCents: { $sum: '$totalCents' } } },
  ])
  const totalOf = new Map(
    totals.map(total => [total._id.toString(), total.totalCents]),
  )
  return events.map(event => {
    const { id, name, status, startDate, endDate, closedAt } = event.toJSON()
    return {
      id,
      name,
      status,
      startDate,
      endDate,
      closedAt,
      participantCount: event.participants.length,
      totalCents: totalOf.get(id) ?? 0,
    }
  })
}

router.get('/', requireAuth, async (req, res) => {
  // closed events first, newest closing first; active ones have no closedAt
  const events = await Event.find({ organizer: req.user._id }).sort({
    closedAt: -1,
    _id: -1,
  })
  res.json(await toListItems(events))
})

// left out: 0, O, 1, and I, which are easy to misread
const inviteCharacters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

// like "por-4F7P": three letters of the event name and four random characters
function makeInviteCode(name) {
  const letters = name
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
  let code = letters.slice(0, 3).padEnd(3, 'x') + '-'
  for (let i = 0; i < 4; i++) {
    code += inviteCharacters[randomInt(inviteCharacters.length)]
  }
  return code
}

router.post(
  '/',
  requireAuth,
  // isString runs first, because trim would turn a number into text
  body('name', 'Enter a name for your event.')
    .isString()
    .bail()
    .trim()
    .notEmpty()
    .bail()
    .isLength({ max: 100 })
    .withMessage('Use 100 characters or fewer for the event name.'),
  async (req, res) => {
    const errors = validationResult(req)
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: errors.array()[0].msg })
    }
    const name = req.body.name
    for (let attempt = 1; ; attempt++) {
      try {
        const event = await Event.create({
          name,
          organizer: req.user._id,
          inviteCode: makeInviteCode(name),
          // the organizer is the first person in the event. Register does not
          // ask for a name yet, so the start of the email stands in for it
          participants: [
            {
              name: req.user.name || req.user.email.split('@')[0],
              user: req.user._id,
              role: 'organizer',
            },
          ],
        })
        return res.status(201).json({
          ...event.toJSON(),
          participantCount: event.participants.length,
          totalCents: 0,
        })
      } catch (error) {
        // another event drew the same code, so draw again, a few times at most
        if (error.code !== 11000 || !error.keyPattern?.inviteCode) throw error
        if (attempt === 5) throw error
      }
    }
  },
)

const eventDetails = [lisbon, cabin, created, settling]

function requireAuthForSavedEvent(req, res, next) {
  if (mongoose.isValidObjectId(req.params.eventId)) {
    return requireAuth(req, res, next)
  }

  next()
}

router.get('/:eventId', requireAuthForSavedEvent, async (req, res) => {
  const eventId = req.params.eventId
  const notFound = { error: 'Event not found.' }

  if (!mongoose.isValidObjectId(eventId)) {
    for (const event of eventDetails) {
      if (event.id === eventId) {
        return res.json(event)
      }
    }

    return res.status(404).json(notFound)
  }

  const event = await Event.findById(eventId)
  if (!event) {
    return res.status(404).json(notFound)
  }

  const userId = req.user._id
  let canView = event.organizer.equals(userId)

  for (const person of event.participants) {
    if (person.user && person.user.equals(userId)) {
      canView = true
      break
    }
  }

  if (!canView) {
    return res.status(404).json(notFound)
  }

  const receipts = await Receipt.find({ eventId: event._id })
  const participantIds = event.participants.map(person => person._id)

  return res.json({
    ...event.toJSON(),
    participants: event.participants.map(person => person.toJSON()),
    receipts,
    balances: calculateBalances(participantIds, receipts),
    settlement: { all: [], fewest: [] },
    settlementReady: false,
  })
})

// a MongoDB id is 24 hex characters; mock ids look like evt_lisbon
function isDatabaseId(id) {
  return mongoose.isObjectIdOrHexString(id)
}

// A receipt write and a close request for the same event must not overlap.
const eventWrites = new Map()
function serializeEventWrite(handler) {
  return async (req, res) => {
    const { eventId } = req.params
    if (!isDatabaseId(eventId)) return handler(req, res)

    const key = eventId.toLowerCase()
    const previous = eventWrites.get(key) ?? Promise.resolve()
    const result = previous.then(() => handler(req, res))
    const finished = result.catch(() => {})
    eventWrites.set(key, finished)
    try {
      return await result
    } finally {
      if (eventWrites.get(key) === finished) eventWrites.delete(key)
    }
  }
}

// the organizer, or a participant linked to the user's account
function isMember(event, userId) {
  return (
    event.organizer.equals(userId) ||
    event.participants.some(person => person.user?.equals(userId))
  )
}

// the new name from a rename request, or the error to show (#196)
function checkName(body) {
  // req.body is undefined when the request has no JSON body
  const name = body?.name
  if (typeof name !== 'string' || !name.trim()) {
    return { error: 'Enter a name.' }
  }
  if (name.trim().length > 50) {
    return { error: 'Name must be at most 50 characters.' }
  }
  return { name: name.trim() }
}

// the People screen for an event saved in MongoDB (#195). Only someone in the
// event (its organizer, or a participant linked to their account) gets the
// list; for anyone else the event does not exist, so other events stay hidden
router.get('/:eventId/participants', requireAuth, async (req, res) => {
  const notFound = { error: 'Event not found.' }
  if (!isDatabaseId(req.params.eventId)) {
    return res.status(404).json(notFound)
  }
  const event = await Event.findById(req.params.eventId)
  if (!event || !isMember(event, req.user._id)) {
    return res.status(404).json(notFound)
  }
  // participant JSON leaves out each guest's return token
  res.json({
    ...event.toJSON(),
    participants: event.participants,
    viewerIsOrganizer: event.organizer.equals(req.user._id),
    viewerParticipantId:
      event.participants.find(person => person.user?.equals(req.user._id))
        ?.id ?? null,
  })
})

// the receipt list for an event saved in MongoDB (#201). Like the People
// screen, only someone in the event gets it, and only this event's receipts
router.get('/:eventId/receipts', requireAuth, async (req, res) => {
  const notFound = { error: 'Event not found.' }
  if (!isDatabaseId(req.params.eventId)) {
    return res.status(404).json(notFound)
  }
  const event = await Event.findById(req.params.eventId)
  if (!event || !isMember(event, req.user._id)) {
    return res.status(404).json(notFound)
  }
  // oldest first, like the mock data; receipts on the same day stay in the
  // order they were added
  const receipts = await Receipt.find({ eventId: event._id }).sort({
    date: 1,
    _id: 1,
  })
  res.json(receipts)
})

// the standard Settle up plan for an event saved in MongoDB, worked out from
// its saved receipts (#205). Like the other saved event routes, only someone
// in the event gets it
router.get('/:eventId/settlement', requireAuth, async (req, res) => {
  const notFound = { error: 'Event not found.' }
  if (!isDatabaseId(req.params.eventId)) {
    return res.status(404).json(notFound)
  }
  const event = await Event.findById(req.params.eventId)
  if (!event || !isMember(event, req.user._id)) {
    return res.status(404).json(notFound)
  }
  res.json(await getEventSettlement(event))
})

// Saved events use the standard settlement plan shown when an event is closed.
router.post(
  '/:eventId/close',
  (req, res, next) =>
    isDatabaseId(req.params.eventId) ? next() : next('route'),
  requireAuth,
  serializeEventWrite(async (req, res) => {
    const event = await Event.findById(req.params.eventId)
    if (!event || !isMember(event, req.user._id)) {
      return res.status(404).json({ error: 'Event not found.' })
    }
    if (!event.organizer.equals(req.user._id)) {
      return res
        .status(403)
        .json({ error: 'Only the organizer can close this event.' })
    }
    if (event.status === 'closed') return res.json(event)

    const { all } = await getEventSettlement(event)
    if (all.some(transfer => transfer.status !== 'confirmed')) {
      return res.status(409).json({
        error: 'All payments must be confirmed before closing this event.',
      })
    }

    const closed = await Event.findOneAndUpdate(
      { _id: event._id, status: 'active' },
      { $set: { status: 'closed', closedAt: new Date() } },
      { returnDocument: 'after' },
    )
    const saved = closed ?? (await Event.findById(event._id))
    if (!saved) return res.status(404).json({ error: 'Event not found.' })
    res.json(saved)
  }),
)

// Mock events still rely on the front end to check eligibility.
// Return a closed copy without changing the shared event or settlement data.
router.post('/:eventId/close', (req, res) => {
  const event = eventDetails.find(item => item.id === req.params.eventId)
  if (!event) {
    return res.status(404).json({ error: 'Event not found.' })
  }

  res.json({
    ...event,
    status: 'closed',
    closedAt: event.closedAt ?? new Date().toISOString(),
  })
})

// Database events use persistent merges; legacy demo ids keep their mock route.
router.post(
  '/:eventId/participants/merge',
  (req, res, next) => {
    if (!mongoose.isObjectIdOrHexString(req.params.eventId))
      return next('route')
    requireAuth(req, res, next)
  },
  async (req, res, next) => {
    const { sourceId, targetId } = req.body ?? {}
    if (
      typeof sourceId !== 'string' ||
      typeof targetId !== 'string' ||
      !mongoose.isObjectIdOrHexString(sourceId) ||
      !mongoose.isObjectIdOrHexString(targetId)
    ) {
      return res
        .status(400)
        .json({ error: 'Provide valid sourceId and targetId.' })
    }
    try {
      const result = await mergeParticipants(
        req.params.eventId,
        req.user._id,
        sourceId,
        targetId,
      )
      res.json(result)
    } catch (error) {
      if (error.status)
        return res.status(error.status).json({ error: error.message })
      if (error.name === 'ValidationError' || error instanceof RangeError) {
        return res
          .status(409)
          .json({ error: 'The stored amounts cannot be merged consistently.' })
      }
      next(error)
    }
  },
)

router.post('/:eventId/participants/merge', (req, res) => {
  const event = eventDetails.find(item => item.id === req.params.eventId)
  if (!event) {
    return res.status(404).json({ error: 'Event not found.' })
  }

  const { sourceId, targetId } = req.body ?? {}
  if (
    typeof sourceId !== 'string' ||
    !sourceId.trim() ||
    typeof targetId !== 'string' ||
    !targetId.trim()
  ) {
    return res.status(400).json({ error: 'Provide sourceId and targetId.' })
  }

  const source = event.participants.find(item => item.id === sourceId)
  const target = event.participants.find(item => item.id === targetId)
  if (!source || !target) {
    return res.status(404).json({ error: 'Participant not found.' })
  }
  if (sourceId === targetId) {
    return res.status(400).json({ error: 'Choose two different participants.' })
  }
  if (source.role === 'organizer') {
    return res.status(400).json({ error: 'Cannot merge away the organizer.' })
  }

  // Return the remaining participants without changing the shared mock data.
  // Receipt reassignment and persistence belong to the database stage.
  const participants = event.participants.filter(item => item.id !== sourceId)
  res.json({ participants })
})

// the person paying in an event saved in MongoDB says they paid, and the
// payment is saved as pending until the recipient confirms it (#207). Mock ids
// skip to the next route below
router.post(
  '/:eventId/payments/mark-paid',
  (req, res, next) =>
    isDatabaseId(req.params.eventId) ? next() : next('route'),
  requireAuth,
  serializeEventWrite(async (req, res) => {
    const event = await Event.findById(req.params.eventId)
    if (!event || !isMember(event, req.user._id)) {
      return res.status(404).json({ error: 'Event not found.' })
    }
    if (event.status === 'closed') {
      return res.status(409).json({ error: 'This event is closed.' })
    }

    // the payment must be in the plan the person is looking at
    const { fromId, toId, plan = 'all', amountCents } = req.body ?? {}
    const settlement = await getEventSettlement(event)
    const transfer =
      (plan === 'all' || plan === 'fewest') &&
      settlement[plan].find(
        item => item.fromId === fromId && item.toId === toId,
      )
    if (!transfer) {
      return res.status(404).json({ error: 'Payment not found.' })
    }
    // a receipt added while the person was deciding changes what they owe,
    // and they are saying they paid the amount they saw
    if (amountCents !== undefined && amountCents !== transfer.amountCents) {
      return res.status(409).json({
        error: 'This payment changed. Reload to see the new amount.',
      })
    }

    // only the person the money comes from can say they paid
    const payer = event.participants.id(transfer.fromId)
    if (!payer.user?.equals(req.user._id)) {
      return res.status(403).json({
        error: 'Only the person making this payment can mark it paid.',
      })
    }

    // unpaid to pending is the only change allowed. serializeEventWrite runs
    // one write per event at a time, so two requests cannot both save a record
    if (transfer.status !== 'unpaid') {
      return res
        .status(409)
        .json({ error: 'This payment is already marked paid.' })
    }
    await SettlementPayment.findOneAndUpdate(
      {
        eventId: event._id,
        payerId: transfer.fromId,
        recipientId: transfer.toId,
        amountCents: transfer.amountCents,
      },
      { $set: { status: 'pending' } },
      { upsert: true },
    )
    res.json({ ...transfer, status: 'pending' })
  }),
)

router.post('/:eventId/payments/mark-paid', (req, res) => {
  const event = eventDetails.find(item => item.id === req.params.eventId)
  if (!event) {
    return res.status(404).json({ error: 'Event not found.' })
  }
  // the same two people can owe different amounts in the two plans
  const { fromId, toId, plan = 'all' } = req.body ?? {}
  const transfer =
    Object.hasOwn(event.settlement, plan) &&
    event.settlement[plan].find(
      item => item.fromId === fromId && item.toId === toId,
    )
  if (!transfer) {
    return res.status(404).json({ error: 'Payment not found.' })
  }
  if (transfer.status !== 'unpaid') {
    return res
      .status(409)
      .json({ error: 'This payment is already marked paid.' })
  }
  res.json({ ...transfer, status: 'pending' })
})

// Both account and guest routes verify the recipient before saving.
async function confirmPendingPayment(event, transfer, res) {
  // Match the pending state in the write so only one confirmation can succeed.
  const payment = await SettlementPayment.findOneAndUpdate(
    {
      eventId: event._id,
      payerId: transfer.fromId,
      recipientId: transfer.toId,
      amountCents: transfer.amountCents,
      status: 'pending',
    },
    { $set: { status: 'confirmed' } },
    { returnDocument: 'after' },
  )
  if (!payment) {
    return res
      .status(409)
      .json({ error: 'Only a payment marked as paid can be confirmed.' })
  }
  res.json({ ...transfer, status: payment.status })
}

// the person receiving a payment in an event saved in MongoDB confirms that
// the money arrived, and the confirmation is saved (#208). Mock ids skip to
// the next route below. Every check runs before anything is saved, so a
// refused request leaves the stored payment as it was
router.post(
  '/:eventId/payments/confirm',
  (req, res, next) =>
    isDatabaseId(req.params.eventId) ? next() : next('route'),
  requireAuth,
  serializeEventWrite(async (req, res) => {
    const event = await Event.findById(req.params.eventId)
    if (!event || !isMember(event, req.user._id)) {
      return res.status(404).json({ error: 'Event not found.' })
    }
    if (event.status === 'closed') {
      return res.status(409).json({ error: 'This event is closed.' })
    }

    // the payment must be in the plan the person is looking at
    const { fromId, toId, plan = 'all' } = req.body ?? {}
    const settlement = await getEventSettlement(event)
    const transfer =
      Object.hasOwn(settlement, plan) &&
      settlement[plan].find(
        item => item.fromId === fromId && item.toId === toId,
      )
    if (!transfer) {
      return res.status(404).json({ error: 'Payment not found.' })
    }

    // only the person the money goes to can say it arrived
    const recipient = event.participants.id(transfer.toId)
    if (!recipient.user?.equals(req.user._id)) {
      return res.status(403).json({
        error: 'Only the person receiving this payment can confirm it.',
      })
    }

    return confirmPendingPayment(event, transfer, res)
  }),
)

// the mock version of confirming a payment (#138): replies with the new state
// and saves nothing
router.post('/:eventId/payments/confirm', (req, res) => {
  const event = eventDetails.find(item => item.id === req.params.eventId)
  if (!event) {
    return res.status(404).json({ error: 'Event not found.' })
  }
  // fromId pays and toId receives; plan picks the all or fewest transfers list
  const { fromId, toId, plan = 'all' } = req.body ?? {}
  const transfer =
    Object.hasOwn(event.settlement, plan) &&
    event.settlement[plan].find(
      item => item.fromId === fromId && item.toId === toId,
    )
  if (!transfer) {
    return res.status(404).json({ error: 'Payment not found.' })
  }
  // only a payment the payer marked as paid can be confirmed, and only once
  if (transfer.status !== 'pending') {
    return res
      .status(409)
      .json({ error: 'Only a payment marked as paid can be confirmed.' })
  }
  res.json({ ...transfer, status: 'confirmed' })
})

function requireAuthForSavedReceipt(req, res, next) {
  if (mongoose.isObjectIdOrHexString(req.params.eventId)) {
    return requireAuth(req, res, next)
  }
  next()
}

router.post(
  '/:eventId/receipts',
  requireAuthForSavedReceipt,
  serializeEventWrite(async (req, res) => {
    const eventId = req.params.eventId
    const isSavedEvent = mongoose.isObjectIdOrHexString(eventId)
    let event = null

    if (isSavedEvent) {
      event = await Event.findOne({
        _id: eventId,
        organizer: req.user._id,
      })
    } else {
      for (const item of eventDetails) {
        if (item.id === eventId) {
          event = item
          break
        }
      }
    }

    if (!event) {
      return res.status(404).json({ error: 'Event not found.' })
    }

    if (isSavedEvent && event.status === 'closed') {
      return res.status(409).json({ error: 'This event is closed.' })
    }

    const receipt = req.body
    if (!receipt) {
      return res.status(400).json({ error: 'Enter a positive total in cents.' })
    }

    const totalCents = receipt.totalCents
    if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
      return res.status(400).json({ error: 'Enter a positive total in cents.' })
    }

    let payerFound = false
    for (const person of event.participants) {
      if (person.id === receipt.payerId) {
        payerFound = true
      }
    }

    if (!payerFound) {
      return res.status(400).json({ error: 'Choose a participant who paid.' })
    }

    const shares = receipt.shares
    if (!Array.isArray(shares) || shares.length === 0) {
      return res.status(400).json({ error: 'Choose at least one participant.' })
    }

    let split = 'equal'
    if (receipt.split === 'percent') {
      split = 'percent'
    }

    let sum = 0
    let percentSum = 0

    for (const share of shares) {
      if (!share) {
        return res
          .status(400)
          .json({ error: 'Enter valid share amounts in cents.' })
      }

      let participantFound = false
      for (const person of event.participants) {
        if (person.id === share.participantId) {
          participantFound = true
          break
        }
      }

      if (!participantFound) {
        return res
          .status(400)
          .json({ error: 'Choose a participant from this event.' })
      }

      const amountCents = share.amountCents
      if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
        return res
          .status(400)
          .json({ error: 'Enter valid share amounts in cents.' })
      }

      sum = sum + amountCents

      if (split === 'percent') {
        const percent = share.percent
        if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
          return res
            .status(400)
            .json({ error: 'Enter a percentage from 0 to 100.' })
        }

        percentSum = percentSum + percent
      }
    }

    if (split === 'percent') {
      if (percentSum < 99.999999 || percentSum > 100.000001) {
        return res
          .status(400)
          .json({ error: 'Percentages must add up to 100.' })
      }
    }

    if (sum !== totalCents) {
      return res.status(400).json({ error: 'Shares must add up to the total.' })
    }

    if (isSavedEvent) {
      if (receipt.split !== 'equal' && receipt.split !== 'percent') {
        return res.status(400).json({
          error: 'Only manually entered receipts can be saved right now.',
        })
      }

      let photoPath = null
      if (receipt.photoUrl != null) {
        photoPath = eventPhotoPath(event, receipt.photoUrl)
        if (!photoPath) {
          return res
            .status(400)
            .json({ error: 'Attach a photo uploaded for this event.' })
        }
      }

      if (split === 'equal') {
        const baseShare = Math.floor(totalCents / shares.length)
        for (const share of shares) {
          if (
            share.amountCents !== baseShare &&
            share.amountCents !== baseShare + 1
          ) {
            return res
              .status(400)
              .json({ error: 'Shares must be split equally.' })
          }
        }
      }

      try {
        if (split === 'percent') {
          const savedShares = []
          let totalUnits = 0
          let assignedCents = 0

          for (const share of shares) {
            const units = Math.round(share.percent * 100)
            if (Math.abs(share.percent - units / 100) > 0.000001) {
              return res.status(400).json({
                error: 'Use at most two decimal places for percentages.',
              })
            }

            const amountCents =
              Math.floor(totalCents / 10000) * units +
              Math.floor(((totalCents % 10000) * units) / 10000)

            totalUnits = totalUnits + units
            assignedCents = assignedCents + amountCents
            savedShares.push({
              participantId: share.participantId,
              percent: units / 100,
              amountCents: amountCents,
            })
          }

          if (totalUnits !== 10000) {
            return res
              .status(400)
              .json({ error: 'Percentages must add up to 100.' })
          }

          let remaining = totalCents - assignedCents
          for (const share of savedShares) {
            if (remaining > 0 && share.percent > 0) {
              share.amountCents = share.amountCents + 1
              remaining = remaining - 1
            }
          }

          if (remaining !== 0) {
            return res
              .status(400)
              .json({ error: 'Shares must add up to the total.' })
          }

          const saved = await Receipt.create({
            eventId: event._id,
            merchant: receipt.merchant,
            date: receipt.date,
            totalCents: totalCents,
            payerId: receipt.payerId,
            split: 'percent',
            shares: savedShares,
            photoUrl: photoPath,
          })
          return res.status(201).json(saved)
        }

        const saved = await saveEqualSplitReceipt(event, {
          ...receipt,
          photoUrl: photoPath,
        })
        return res.status(201).json(saved)
      } catch (error) {
        if (error.name === 'ValidationError') {
          return res.status(400).json({ error: 'Enter valid receipt details.' })
        }
        throw error
      }
    }

    const mockReceipt = lisbon.receipts[0]
    let photoUrl = mockReceipt.photoUrl
    if (receipt.photoUrl !== undefined) {
      photoUrl = receipt.photoUrl
    }

    res.status(201).json({
      ...mockReceipt,
      id: randomUUID(),
      eventId: eventId,
      merchant: receipt.merchant,
      date: receipt.date,
      totalCents: totalCents,
      payerId: receipt.payerId,
      split: split,
      photoUrl: photoUrl,
      shares: shares,
    })
  }),
)

// the organizer renames someone in an event saved in MongoDB, and the new
// name is saved (#196). Mock ids skip to the next route below
router.post(
  '/:eventId/participants/:participantId/rename',
  (req, res, next) =>
    isDatabaseId(req.params.eventId) ? next() : next('route'),
  requireAuth,
  async (req, res) => {
    const event = await Event.findById(req.params.eventId)
    // someone outside the event can't tell that it exists
    if (!event || !isMember(event, req.user._id)) {
      return res.status(404).json({ error: 'Event not found.' })
    }
    if (!event.organizer.equals(req.user._id)) {
      return res
        .status(403)
        .json({ error: 'Only the organizer can rename people.' })
    }
    // .id() finds a person in this event only, so another event's people are safe
    const participant = isDatabaseId(req.params.participantId)
      ? event.participants.id(req.params.participantId)
      : null
    if (!participant) {
      return res.status(404).json({ error: 'Participant not found.' })
    }
    const { name, error } = checkName(req.body)
    if (error) {
      return res.status(400).json({ error })
    }
    participant.name = name
    await event.save()
    res.json(participant)
  },
)

// the organizer renames someone in a mock event (#129). Like the payment
// routes, it replies with the new state and saves nothing
router.post('/:eventId/participants/:participantId/rename', (req, res) => {
  const event = eventDetails.find(item => item.id === req.params.eventId)
  if (!event) {
    return res.status(404).json({ error: 'Event not found.' })
  }
  const participant = event.participants.find(
    person => person.id === req.params.participantId,
  )
  if (!participant) {
    return res.status(404).json({ error: 'Participant not found.' })
  }
  const { name, error } = checkName(req.body)
  if (error) {
    return res.status(400).json({ error })
  }
  res.json({ ...participant, name })
})

// the path to store for a photo address the upload replied with, or null to
// refuse it. Its host is ignored, so a receipt never keeps or trusts one; the
// file must be one uploadPhoto stored for this event
function eventPhotoPath(event, photoUrl) {
  const url =
    typeof photoUrl === 'string' && URL.canParse(photoUrl)
      ? new URL(photoUrl)
      : null
  // anything the parser would change, like .. or a query, was not the reply
  if (!url || photoUrl !== url.origin + url.pathname) return null
  const name = new RegExp(
    `^/uploads/(${event.id}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|png|webp|gif))$`,
  ).exec(url.pathname)?.[1]
  return name && existsSync(path.join(uploadsDir, name)) ? url.pathname : null
}

function sendPhoto(req, res, next) {
  // called here and not as middleware, so a photo that is too large gets a JSON reply
  uploadPhoto(req, res, error => {
    if (error && !(error instanceof multer.MulterError)) return next(error)
    if (error || !req.file) {
      return res
        .status(400)
        .json({ error: 'Send one JPEG, PNG, WebP, or GIF photo up to 10 MB.' })
    }
    const host = `${req.protocol}://${req.get('host')}`
    res.status(201).json({ photoUrl: `${host}/uploads/${req.file.filename}` })
  })
}

// a photo for a receipt in an event saved in MongoDB (#202). The same people
// who may save a receipt there may upload its photo, and they are checked
// before anything is written to disk. Mock ids skip to the next route below
router.post(
  '/:eventId/receipts/photo',
  (req, res, next) =>
    isDatabaseId(req.params.eventId) ? next() : next('route'),
  requireAuth,
  async (req, res, next) => {
    const event = await Event.findOne({
      _id: req.params.eventId,
      organizer: req.user._id,
    })
    if (!event) {
      return res.status(404).json({ error: 'Event not found.' })
    }
    if (event.status === 'closed') {
      return res.status(409).json({ error: 'This event is closed.' })
    }
    sendPhoto(req, res, next)
  },
)

router.post('/:eventId/receipts/photo', (req, res, next) => {
  if (!eventDetails.some(item => item.id === req.params.eventId)) {
    return res.status(404).json({ error: 'Event not found.' })
  }
  sendPhoto(req, res, next)
})

router.get('/:eventId/participants/:participantId/return-link', (req, res) => {
  const eventId = req.params.eventId
  const participantId = req.params.participantId

  for (let i = 0; i < returnLinks.length; i++) {
    const link = returnLinks[i]

    if (link.eventId === eventId && link.participantId === participantId) {
      res.json(link)
      return
    }
  }

  res.status(404).json({ error: 'Return link not found.' })
})

function findSettlementGuest(event, token) {
  if (!event || !token) return null

  for (const person of event.participants) {
    if (person.user || person.role !== 'member') continue
    if (person.returnToken === token) return person
    if (person.returnTokenAliases.includes(token)) return person
  }

  return null
}

router.get('/:eventId/guest-settlement', async (req, res) => {
  res.set('Cache-Control', 'no-store')

  if (!isDatabaseId(req.params.eventId)) {
    return res.status(404).json({ error: 'Event not found.' })
  }

  const event = await Event.findById(req.params.eventId)
  const guest = findSettlementGuest(event, req.get('X-Guest-Return-Token'))
  if (!guest) {
    return res.status(404).json({ error: 'Event not found.' })
  }

  const settlement = await getEventSettlement(event)
  const payments = []
  const incoming = []

  for (const transfer of settlement.all) {
    if (transfer.fromId === guest.id) {
      const recipient = event.participants.id(transfer.toId)
      payments.push({
        toId: transfer.toId,
        recipientName: recipient.name,
        amountCents: transfer.amountCents,
        status: transfer.status,
      })
    } else if (transfer.toId === guest.id) {
      const payer = event.participants.id(transfer.fromId)
      incoming.push({
        fromId: transfer.fromId,
        payerName: payer.name,
        amountCents: transfer.amountCents,
        status: transfer.status,
      })
    }
  }

  return res.json({ closed: event.status === 'closed', payments, incoming })
})

router.post(
  '/:eventId/guest-settlement/confirm',
  serializeEventWrite(async (req, res) => {
    res.set('Cache-Control', 'no-store')
    if (!isDatabaseId(req.params.eventId)) {
      return res.status(404).json({ error: 'Event not found.' })
    }

    const event = await Event.findById(req.params.eventId)
    const guest = findSettlementGuest(event, req.get('X-Guest-Return-Token'))
    if (!guest) {
      return res.status(404).json({ error: 'Event not found.' })
    }
    if (event.status === 'closed') {
      return res.status(409).json({ error: 'This event is closed.' })
    }

    const { fromId, amountCents } = req.body ?? {}
    const settlement = await getEventSettlement(event)
    const transfer = settlement.all.find(
      item => item.fromId === fromId && item.toId === guest.id,
    )
    if (!transfer) {
      return res.status(404).json({ error: 'Payment not found.' })
    }
    if (amountCents !== transfer.amountCents) {
      return res
        .status(409)
        .json({ error: 'This amount changed. Reload and try again.' })
    }
    return confirmPendingPayment(event, transfer, res)
  }),
)

router.post(
  '/:eventId/guest-settlement/mark-paid',
  serializeEventWrite(async (req, res) => {
    res.set('Cache-Control', 'no-store')

    if (!isDatabaseId(req.params.eventId)) {
      return res.status(404).json({ error: 'Event not found.' })
    }

    const event = await Event.findById(req.params.eventId)
    const guest = findSettlementGuest(event, req.get('X-Guest-Return-Token'))
    if (!guest) {
      return res.status(404).json({ error: 'Event not found.' })
    }
    if (event.status === 'closed') {
      return res.status(409).json({ error: 'This event is closed.' })
    }

    const { toId, amountCents } = req.body || {}
    const settlement = await getEventSettlement(event)

    for (const transfer of settlement.all) {
      if (transfer.fromId !== guest.id || transfer.toId !== toId) continue

      if (amountCents !== transfer.amountCents) {
        return res
          .status(409)
          .json({ error: 'This amount changed. Reload and try again.' })
      }
      if (transfer.status !== 'unpaid') {
        return res
          .status(409)
          .json({ error: 'This payment is already marked paid.' })
      }

      await SettlementPayment.findOneAndUpdate(
        {
          eventId: event._id,
          payerId: guest.id,
          recipientId: toId,
          amountCents: transfer.amountCents,
        },
        { $set: { status: 'pending' } },
        { upsert: true },
      )

      return res.json({ status: 'pending' })
    }

    return res.status(404).json({ error: 'Payment not found.' })
  }),
)

export default router
