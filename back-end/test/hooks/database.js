import dotenv from 'dotenv'
import mongoose from 'mongoose'

// app.js turns off request logging in tests
process.env.NODE_ENV = 'test'
// tests sign tokens with a test-only secret unless the shell sets one
process.env.JWT_SECRET ??= 'split-test-secret'
process.env.JWT_EXP_DAYS ??= '7'

// tests take only MONGODB_TEST_URI from .env, never MONGODB_URI, so they
// cannot reach the team's Atlas data
const dotenvValues = {}
dotenv.config({ processEnv: dotenvValues, quiet: true })

export async function connectTestDatabase(
  uri = process.env.MONGODB_TEST_URI ||
    dotenvValues.MONGODB_TEST_URI ||
    'mongodb://127.0.0.1:27017/split-test',
) {
  // the tests drop this database when they finish, so check its name before
  // connecting. the driver parses the uri here without opening a connection
  const name = new mongoose.mongo.MongoClient(uri).db().databaseName
  if (!name.endsWith('-test')) {
    throw new Error('MONGODB_TEST_URI must name a database ending in -test')
  }
  // fail before mocha's 2 second hook timeout, with the real reason
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 1500 })
}

export const mochaHooks = {
  beforeAll: () => connectTestDatabase(),
  async afterAll() {
    const { readyState, name } = mongoose.connection
    // check the name again: a test may have left another connection open
    if (readyState === mongoose.STATES.connected && name.endsWith('-test')) {
      await mongoose.connection.dropDatabase()
    }
    await mongoose.disconnect()
  },
}
