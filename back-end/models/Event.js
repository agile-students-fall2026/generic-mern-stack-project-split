import mongoose from 'mongoose'
import { ParticipantSchema } from './Participant.js'

const EventSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  organizer: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  inviteCode: { type: String, required: true, unique: true },
  status: {
    type: String,
    enum: ['active', 'closed'],
    default: 'active',
    required: true,
  },
  // calendar days like "2026-10-10", kept as text so no time zone shifts them
  startDate: { type: String, default: null },
  endDate: { type: String, default: null },
  closedAt: { type: Date, default: null },
  // everyone in the event, organizer included (#180)
  participants: { type: [ParticipantSchema], default: [] },
})

// finding an event by a guest's return token should not scan every event.
// Not unique: events without guests would clash, and tokens are random enough
EventSchema.index({ 'participants.returnToken': 1 })
EventSchema.index({ 'participants.returnTokenAliases': 1 })

// the event and the guest a return link belongs to, or null if no one has it
EventSchema.statics.findByReturnToken = async function (token) {
  if (typeof token !== 'string' || token === '') return null
  const event = await this.findOne({
    $or: [
      { 'participants.returnToken': token },
      { 'participants.returnTokenAliases': token },
    ],
  })
  if (!event) return null
  const participant = event.participants.find(
    person =>
      person.returnToken === token || person.returnTokenAliases.includes(token),
  )
  return { event, participant }
}

// the shape the front-end reads; routes add participantCount and totalCents
EventSchema.set('toJSON', {
  transform: (doc, ret) => ({
    id: ret._id.toString(),
    name: ret.name,
    status: ret.status,
    organizerId: ret.organizer.toString(),
    startDate: ret.startDate,
    endDate: ret.endDate,
    closedAt: ret.closedAt,
    inviteCode: ret.inviteCode,
  }),
})

export default mongoose.model('Event', EventSchema)
