import { expect } from 'chai'
import mongoose from 'mongoose'
import Receipt from '../models/Receipt.js'
import Event from '../models/Event.js'

const eventId = new mongoose.Types.ObjectId()
const payerId = new mongoose.Types.ObjectId()
const guestId = new mongoose.Types.ObjectId()

let data

// Start each test with a fresh, valid receipt.
beforeEach(() => {
  data = {
    eventId,
    merchant: '  Dinner ',
    date: '2026-12-07',
    totalCents: 1001,
    payerId,
    split: 'equal',
    shares: [
      { participantId: payerId, amountCents: 501 },
      { participantId: guestId, amountCents: 500 },
    ],
  }
})

describe('Receipt model validation', () => {
  it('keeps a remainder cent and allows an equal split with no photo', async () => {
    const receipt = new Receipt(data)
    await receipt.validate()
    expect(receipt.merchant).to.equal('Dinner')
    expect(receipt.photoUrl).to.equal(null)
    expect(receipt.shares.map(share => share.amountCents)).to.deep.equal([
      501, 500,
    ])
    expect(receipt.shares[0]._id).to.equal(undefined)
  })

  it('requires the receipt fields', async () => {
    const error = await new Receipt({}).validate().catch(error => error)
    expect(error.name).to.equal('ValidationError')
    expect(error.errors).to.have.keys(
      'eventId',
      'merchant',
      'date',
      'totalCents',
      'payerId',
      'split',
      'shares',
    )
  })

  it('rejects nonpositive total', async () => {
    data.totalCents = 0
    const error = await new Receipt(data).validate().catch(error => error)
    expect(error.errors).to.have.property('totalCents')
  })

  it('rejects fractional cents', async () => {
    data.totalCents = 1001.5
    const error = await new Receipt(data).validate().catch(error => error)
    expect(error.errors).to.have.property('totalCents')
  })

  it('rejects unsafe total', async () => {
    data.totalCents = Number.MAX_SAFE_INTEGER + 1
    const error = await new Receipt(data).validate().catch(error => error)
    expect(error.errors).to.have.property('totalCents')
  })

  it('rejects invalid date', async () => {
    data.date = '2026-02-30'
    const error = await new Receipt(data).validate().catch(error => error)
    expect(error.errors).to.have.property('date')
  })

  it('rejects unknown split', async () => {
    data.split = 'custom'
    const error = await new Receipt(data).validate().catch(error => error)
    expect(error.errors).to.have.property('split')
  })

  it('rejects empty shares', async () => {
    data.shares = []
    const error = await new Receipt(data).validate().catch(error => error)
    expect(error.errors).to.have.property('shares')
  })

  it('rejects wrong share total', async () => {
    data.totalCents = 1000
    const error = await new Receipt(data).validate().catch(error => error)
    expect(error.errors).to.have.property('shares')
  })

  it('rejects missing percentages', async () => {
    data.split = 'percent'
    const error = await new Receipt(data).validate().catch(error => error)
    expect(error.errors).to.have.property('shares')
  })

  it('rejects duplicate participants', async () => {
    data.shares[1].participantId = payerId
    const error = await new Receipt(data).validate().catch(error => error)
    expect(error.errors).to.have.property('shares')
  })

  it('requires percentage shares to total 100', async () => {
    data.split = 'percent'
    data.shares[0].percent = 40
    data.shares[1].percent = 40
    const error = await new Receipt(data).validate().catch(error => error)
    expect(error.errors).to.have.property('shares')
  })

  it('serializes IDs and shares in the existing API shape', async () => {
    const receipt = new Receipt(data)
    await receipt.validate()
    expect(JSON.parse(JSON.stringify(receipt))).to.deep.equal({
      id: receipt.id,
      eventId: eventId.toString(),
      merchant: 'Dinner',
      date: '2026-12-07',
      totalCents: 1001,
      payerId: payerId.toString(),
      split: 'equal',
      photoUrl: null,
      shares: [
        { participantId: payerId.toString(), amountCents: 501, percent: null },
        { participantId: guestId.toString(), amountCents: 500, percent: null },
      ],
    })
  })
})

describe('Receipt model persistence', () => {
  let event
  let other
  const organizer = new mongoose.Types.ObjectId()

  before(async () => {
    await Receipt.init()
    ;[event, other] = await Event.create([
      { name: 'Receipt test', organizer, inviteCode: 'receipt-model-ONE' },
      {
        name: 'Other receipt test',
        organizer,
        inviteCode: 'receipt-model-TWO',
      },
    ])
  })
  afterEach(() =>
    Receipt.deleteMany({ eventId: { $in: [event._id, other._id] } }),
  )
  after(() => Event.deleteMany({ organizer }))

  it('saves an equal receipt and reads its amounts and photo location back', async () => {
    data.eventId = event._id
    data.photoUrl = '/uploads/receipt.jpg'
    const saved = await Receipt.create(data)
    const found = await Receipt.findById(saved._id)
    expect(found.toJSON()).to.deep.equal(saved.toJSON())
    expect(found.photoUrl).to.equal('/uploads/receipt.jpg')
    expect(found.totalCents).to.equal(1001)
  })

  it('persists percentage shares without recalculating the remainder', async () => {
    data.eventId = event._id
    data.split = 'percent'
    data.shares[0].percent = 50
    data.shares[1].percent = 50
    const saved = await Receipt.create(data)
    const found = await Receipt.findById(saved._id)
    expect(found.toJSON()).to.deep.equal(saved.toJSON())
  })

  it('queries receipts for only the requested event', async () => {
    data.eventId = event._id
    const first = await Receipt.create(data)
    data.eventId = other._id
    await Receipt.create(data)
    const receipts = await Receipt.find({ eventId: event._id })
    expect(receipts.map(receipt => receipt.id)).to.deep.equal([first.id])
  })

  it('rejects an inconsistent save and leaves the stored receipt unchanged', async () => {
    data.eventId = event._id
    const saved = await Receipt.create(data)
    saved.totalCents = 999
    const error = await saved.save().catch(error => error)
    expect(error?.name).to.equal('ValidationError')
    const found = await Receipt.findById(saved._id)
    expect(found.totalCents).to.equal(1001)
  })
})
