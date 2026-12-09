import mongoose from 'mongoose'

const SettlementPaymentSchema = new mongoose.Schema({
  eventId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Event',
    required: true,
    index: true,
  },

  payerId: {
    type: mongoose.Schema.Types.ObjectId,
    required: true,
  },
  recipientId: {
    type: mongoose.Schema.Types.ObjectId,
    required: true,
  },
  amountCents: {
    type: Number,
    required: true,
    min: 1,
    validate: Number.isSafeInteger,
  },
  status: {
    type: String,
    required: true,
    enum: ['unpaid', 'pending', 'confirmed'],
    default: 'unpaid',
  },
})

export default mongoose.model('SettlementPayment', SettlementPaymentSchema)
