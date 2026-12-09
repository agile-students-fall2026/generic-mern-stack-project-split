import { expect } from 'chai'
import mongoose from 'mongoose'
import SettlementPayment from '../models/SettlementPayment.js'

describe('Settlement payment model', () => {
  const eventId = new mongoose.Types.ObjectId()

  const payerId = new mongoose.Types.ObjectId()

  const recipientId = new mongoose.Types.ObjectId()

  it('saves the payment and keeps the same ID as its status changes', async () => {
    const payment = await SettlementPayment.create({
      eventId,
      payerId,
      recipientId,
      amountCents: 1250,
    })

    let saved = await SettlementPayment.findById(payment._id)

    expect(saved.eventId.toString()).to.equal(eventId.toString())
    expect(saved.payerId.toString()).to.equal(payerId.toString())
    expect(saved.recipientId.toString()).to.equal(recipientId.toString())
    expect(saved.amountCents).to.equal(1250)
    expect(saved.status).to.equal('unpaid')

    saved.status = 'pending'

    await saved.save()
    saved = await SettlementPayment.findById(payment._id)

    expect(saved.status).to.equal('pending')

    saved.status = 'confirmed'

    await saved.save()
    saved = await SettlementPayment.findById(payment._id)
    expect(saved.status).to.equal('confirmed')
  })

  it('rejects fractional cents and unknown statuses', async () => {
    const payment = new SettlementPayment({
      eventId,
      payerId,
      recipientId,
      amountCents: 12.5,
      status: 'done',
    })

    const error = await payment.validate().catch(error => error)

    expect(error.name).to.equal('ValidationError')
    expect(error.errors).to.have.property('amountCents')
    expect(error.errors).to.have.property('status')
  })
})
