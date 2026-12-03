import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import mongoose from 'mongoose'
import { connectDatabase } from './config/database.js'
import lisbon from './mock/events/evt_lisbon.json' with { type: 'json' }
import cabin from './mock/events/evt_cabin.json' with { type: 'json' }
import Event from './models/Event.js'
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
  }
}

// only run when started with `npm run seed`, not when a test imports it
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  dotenv.config({ quiet: true })
  try {
    await connectDatabase()
    await seedDemo(process.env.SEED_PASSWORD || 'split-demo')
    console.log('Seeded the demo organizer alex@example.com and 2 events')
  } catch (error) {
    console.error(`Could not seed the database: ${error.message}`)
    process.exitCode = 1
  } finally {
    await mongoose.disconnect()
  }
}
