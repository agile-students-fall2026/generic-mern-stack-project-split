import mongoose from 'mongoose'

// read the mongodb connection string after the server loads .env.
// never log this value: it can contain database credentials.
export function getMongoUri() {
  const uri = process.env.MONGODB_URI
  if (!uri) {
    throw new Error('MONGODB_URI is not set')
  }
  return uri
}

export async function connectDatabase(options) {
  await mongoose.connect(getMongoUri(), options)
}
