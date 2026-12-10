import mongoose from 'mongoose'

function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  )
}

const ShareSchema = new mongoose.Schema(
  {
    // Participants are embedded in Event (#180), not standalone User records.
    participantId: { type: mongoose.Schema.Types.ObjectId, required: true },
    amountCents: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    percent: {
      type: Number,
      default: null,
      min: 0,
      max: 100,
      validate: value => value == null || Number.isFinite(value),
    },
  },
  { _id: false },
)

const ReceiptSchema = new mongoose.Schema({
  eventId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Event',
    required: true,
    index: true,
  },
  merchant: { type: String, required: true, trim: true },
  date: { type: String, required: true, validate: isCalendarDate },
  totalCents: {
    type: Number,
    required: true,
    min: 1,
    validate: Number.isSafeInteger,
  },
  payerId: { type: mongoose.Schema.Types.ObjectId, required: true },
  split: { type: String, required: true, enum: ['equal', 'percent'] },
  shares: {
    type: [ShareSchema],
    required: true,
    validate: {
      validator: function (shares) {
        if (!shares?.length) return false
        const ids = new Set()
        let total = 0
        let percent = 0
        for (const share of shares) {
          if (!share?.participantId || !Number.isSafeInteger(share.amountCents))
            return false
          const id = share.participantId.toString()
          if (ids.has(id)) return false
          ids.add(id)
          total += share.amountCents
          if (!Number.isSafeInteger(total)) return false
          if (this.split === 'percent') {
            if (!Number.isFinite(share.percent)) return false
            percent += share.percent
          } else if (share.percent != null) {
            return false
          }
        }
        return (
          total === this.totalCents &&
          (this.split !== 'percent' || Math.abs(percent - 100) < 0.000001)
        )
      },
      message:
        'Use unique participants and shares that add up to the receipt total; percentage shares must total 100%.',
    },
  },
  // Store a file location only. The receipts route checks it was uploaded for this event (#202).
  photoUrl: { type: String, trim: true, default: null },
})

// Cross-field validation needs a complete document: create() or load + save().
// Routes must also validate raw input, event membership, authorization and closure
// before writes (#198); ObjectId fields alone do not enforce those relationships.
ReceiptSchema.set('toJSON', {
  transform: (doc, ret) => ({
    id: ret._id.toString(),
    eventId: ret.eventId.toString(),
    merchant: ret.merchant,
    date: ret.date,
    totalCents: ret.totalCents,
    payerId: ret.payerId.toString(),
    split: ret.split,
    photoUrl: ret.photoUrl,
    shares: ret.shares.map(share => ({
      participantId: share.participantId.toString(),
      amountCents: share.amountCents,
      percent: share.percent,
    })),
  }),
})

export default mongoose.model('Receipt', ReceiptSchema)
