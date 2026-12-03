import { expect } from 'chai'
import { connectDatabase } from '../config/database.js'

describe('connectDatabase', () => {
  const savedUri = process.env.MONGODB_URI

  afterEach(() => {
    if (savedUri === undefined) delete process.env.MONGODB_URI
    else process.env.MONGODB_URI = savedUri
  })

  async function connectError(options) {
    try {
      await connectDatabase(options)
    } catch (error) {
      return error
    }
    throw new Error('expected connectDatabase to fail')
  }

  it('fails clearly when MONGODB_URI is not set', async () => {
    delete process.env.MONGODB_URI
    const error = await connectError()
    expect(error.message).to.equal('MONGODB_URI is not set')
  })

  it('fails when the database cannot be reached', async () => {
    // nothing listens on port 1, so server selection gives up after the timeout
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/split-test'
    const error = await connectError({ serverSelectionTimeoutMS: 200 })
    expect(error.name).to.equal('MongooseServerSelectionError')
    expect(error.message).to.include('127.0.0.1:1')
  })
})
