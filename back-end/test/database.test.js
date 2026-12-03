import { expect } from 'chai'
import mongoose from 'mongoose'
import { connectDatabase } from '../config/database.js'
import { connectTestDatabase } from './hooks/database.js'

async function errorFrom(promise) {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected a rejection')
}

describe('connectDatabase', () => {
  const savedUri = process.env.MONGODB_URI

  // the root hook connected to the test database, and mongoose has one default connection
  before(() => mongoose.disconnect())
  after(() => connectTestDatabase())

  afterEach(() => {
    if (savedUri === undefined) delete process.env.MONGODB_URI
    else process.env.MONGODB_URI = savedUri
  })

  it('fails clearly when MONGODB_URI is not set', async () => {
    delete process.env.MONGODB_URI
    const error = await errorFrom(connectDatabase())
    expect(error.message).to.equal('MONGODB_URI is not set')
  })

  it('fails when the database cannot be reached', async () => {
    // nothing listens on port 1, so server selection gives up after the timeout
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/split-test'
    const error = await errorFrom(
      connectDatabase({ serverSelectionTimeoutMS: 200 }),
    )
    expect(error.name).to.equal('MongooseServerSelectionError')
    expect(error.message).to.include('127.0.0.1:1')
  })
})

describe('connectTestDatabase', () => {
  before(() => mongoose.disconnect())
  after(() => connectTestDatabase())

  it('refuses a database whose name does not end in -test before connecting', async () => {
    // nothing listens on port 1, so only a check made before connecting gives this error
    const error = await errorFrom(
      connectTestDatabase('mongodb://127.0.0.1:1/split'),
    )
    expect(error.message).to.equal(
      'MONGODB_TEST_URI must name a database ending in -test',
    )
    expect(mongoose.connection.readyState).to.equal(
      mongoose.STATES.disconnected,
    )
  })
})
