import mongoose from 'mongoose'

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
})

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
