import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import mongoose from 'mongoose'
import { connectDatabase } from './config/database.js'
import lisbon from './mock/events/evt_lisbon.json' with { type: 'json' }
import cabin from './mock/events/evt_cabin.json' with { type: 'json' }
import Event from './models/Event.js'
import Receipt from './models/Receipt.js'
import User from './models/User.js'

// the same demo organizer and events as the mock data. Running it again
// updates the events in place, keyed by invite code. An existing account with
// the demo email keeps its name and password
export async function seedDemo(password) {
  const alex =
    (await User.findOne({ email: 'alex@example.com' })) ??
    (await User.create({ email: 'alex@example.com', name: 'Alex', password }))

  for (const event of [lisbon, cabin]) {
    await Event.updateOne(
      { organizer: alex._id, inviteCode: event.inviteCode },
      {
        name: event.name,
        status: event.status,
        startDate: event.startDate,
        endDate: event.endDate,
        closedAt: event.closedAt,
      },
      { upsert: true, runValidators: true },
    )

    // the same people as the mock data (#195). Only added while the event has
    // none, so running the seed again keeps everyone's return token
    const saved = await Event.findOne({
      organizer: alex._id,
      inviteCode: event.inviteCode,
    })
    if (saved.participants.length === 0) {
      saved.participants = event.participants.map(person => ({
        name: person.name,
        user: person.role === 'organizer' ? alex._id : null,
        role: person.role,
        joinedAt: person.joinedAt,
      }))
      await saved.save()
    }

    // the same receipts as the mock data (#201). Only added while the event
    // has none, so running the seed again never makes copies
    if (!(await Receipt.exists({ eventId: saved._id }))) {
      // the mock data names people by ids like p_maya; find the saved person
      // with the same name
      const savedIdOf = {}
      for (const person of event.participants) {
        savedIdOf[person.id] = saved.participants.find(
          savedPerson => savedPerson.name === person.name,
        )._id
      }
      await Receipt.create(
        event.receipts.map(receipt => ({
          eventId: saved._id,
          merchant: receipt.merchant,
          date: receipt.date,
          totalCents: receipt.totalCents,
          payerId: savedIdOf[receipt.payerId],
          split: receipt.split,
          photoUrl: receipt.photoUrl,
          shares: receipt.shares.map(share => ({
            participantId: savedIdOf[share.participantId],
            amountCents: share.amountCents,
            percent: share.percent,
          })),
        })),
      )
    }
  }
}

// only run when started with `npm run seed`, not when a test imports it
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  dotenv.config({ quiet: true })
  try {
    await connectDatabase()
    await seedDemo(process.env.SEED_PASSWORD || 'split-demo')
    console.log(
      'Seeded the demo organizer alex@example.com and 2 events with their people and receipts',
    )
  } catch (error) {
    console.error(`Could not seed the database: ${error.message}`)
    process.exitCode = 1
  } finally {
    await mongoose.disconnect()
  }
}