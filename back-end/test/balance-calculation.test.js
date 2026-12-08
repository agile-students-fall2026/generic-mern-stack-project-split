import { expect } from 'chai'
import mongoose from 'mongoose'
import Receipt from '../models/Receipt.js'
import { calculateBalances, getReceiptBalances } from '../services/balances.js'

describe('Balance calculation', () => {
  let receipts

  beforeEach(() => {
    receipts = [
      {
        payerId: 'alice',
        totalCents: 1001,
        split: 'equal',
        shares: [
          { participantId: 'alice', amountCents: 501 },
          { participantId: 'bob', amountCents: 500 },
        ],
      },
    ]
  })

  it('keeps the remainder cent and returns the existing balance fields', () => {
    expect(calculateBalances(receipts)).to.deep.equal([
      {
        participantId: 'alice',
        paidCents: 1001,
        shareCents: 501,
        netCents: 500,
      },
      { participantId: 'bob', paidCents: 0, shareCents: 500, netCents: -500 },
    ])
  })

  it('adds multiple receipts, including a payer who does not consume', () => {
    receipts.push({
      payerId: 'bob',
      totalCents: 200,
      shares: [{ participantId: 'alice', amountCents: 200 }],
    })
    const balances = calculateBalances(receipts)
    expect(balances).to.deep.equal([
      {
        participantId: 'alice',
        paidCents: 1001,
        shareCents: 701,
        netCents: 300,
      },
      { participantId: 'bob', paidCents: 200, shareCents: 500, netCents: -300 },
    ])
    expect(
      balances.reduce((total, balance) => total + balance.netCents, 0),
    ).to.equal(0)
  })

  it('uses saved percentage amounts without rounding them again', () => {
    receipts[0].split = 'percent'
    receipts[0].shares[0].percent = 50
    receipts[0].shares[1].percent = 50
    expect(
      calculateBalances(receipts).map(balance => balance.shareCents),
    ).to.deep.equal([501, 500])
  })

  it('returns no balances when there are no receipts yet', () => {
    expect(calculateBalances([])).to.deep.equal([])
  })

  it('rejects accumulated amounts beyond safe integer precision', () => {
    receipts[0].totalCents = Number.MAX_SAFE_INTEGER
    receipts[0].shares = [
      { participantId: 'alice', amountCents: Number.MAX_SAFE_INTEGER },
    ]
    receipts.push({
      payerId: 'alice',
      totalCents: 1,
      shares: [{ participantId: 'alice', amountCents: 1 }],
    })
    expect(() => calculateBalances(receipts)).to.throw(RangeError)
  })
})

describe('Balances from persisted receipts', () => {
  const eventId = new mongoose.Types.ObjectId()
  const otherEventId = new mongoose.Types.ObjectId()
  const alice = new mongoose.Types.ObjectId()
  const bob = new mongoose.Types.ObjectId()
  let data

  beforeEach(() => {
    data = {
      eventId,
      merchant: 'Dinner',
      date: '2026-12-08',
      payerId: alice,
      totalCents: 1001,
      split: 'equal',
      shares: [
        { participantId: alice, amountCents: 501 },
        { participantId: bob, amountCents: 500 },
      ],
    }
  })
  afterEach(() =>
    Receipt.deleteMany({ eventId: { $in: [eventId, otherEventId] } }),
  )

  it('reads saved receipts and excludes receipts from other events', async () => {
    await Receipt.create(data)
    data.eventId = otherEventId
    await Receipt.create(data)
    expect(await getReceiptBalances(eventId)).to.deep.equal([
      {
        participantId: alice.toString(),
        paidCents: 1001,
        shareCents: 501,
        netCents: 500,
      },
      {
        participantId: bob.toString(),
        paidCents: 0,
        shareCents: 500,
        netCents: -500,
      },
    ])
  })

  it('recalculates after a saved receipt changes', async () => {
    const receipt = await Receipt.create(data)
    await getReceiptBalances(eventId)
    receipt.payerId = bob
    await receipt.save()
    const balances = await getReceiptBalances(eventId)
    expect(
      balances.find(balance => balance.participantId === alice.toString())
        .netCents,
    ).to.equal(-501)
    expect(
      balances.find(balance => balance.participantId === bob.toString())
        .netCents,
    ).to.equal(501)
  })

  it('returns an empty list for an event with no saved receipts', async () => {
    expect(await getReceiptBalances(eventId)).to.deep.equal([])
  })
})
