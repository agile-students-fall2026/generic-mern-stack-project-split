import { randomBytes } from 'node:crypto'
import mongoose from 'mongoose'

// a long random code for a guest's personal return link (#180). 12 random
// bytes are 16 url-safe characters, so two guests never get the same one
export function newReturnToken() {
  return randomBytes(12).toString('base64url')
}

// someone in one event. It lives inside the Event, so its id is only used
// within that event. Guests have no account, so their user is null
export const ParticipantSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  role: {
    type: String,
    enum: ['organizer', 'member'],
    default: 'member',
    required: true,
    // the organizer always signs in with an account
    validate: {
      validator: function (role) {
        return role !== 'organizer' || Boolean(this.user)
      },
      message: 'The organizer needs an account.',
    },
  },
  // a calendar day like "2026-10-10", kept as text like the event's dates
  joinedAt: {
    type: String,
    default: () => new Date().toISOString().slice(0, 10),
  },
  // only guests get a return link; people with an account sign in instead
  // Old guest links continue to work after duplicate entries are merged.
  returnTokenAliases: { type: [String], default: [] },
  returnToken: {
    type: String,
    default: function () {
      return this.user ? undefined : newReturnToken()
    },
  },
})

// the shape the front-end reads. The return token is left out: it works like a
// password for that guest, so only routes that mean to share it add it
ParticipantSchema.set('toJSON', {
  transform: (doc, ret) => ({
    id: ret._id.toString(),
    name: ret.name,
    userId: ret.user ? ret.user.toString() : null,
    role: ret.role,
    joinedAt: ret.joinedAt,
  }),
})
