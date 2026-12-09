import { expect } from 'chai'
import mongoose from 'mongoose'
import Receipt from '../models/Receipt.js'
import Event from '../models/Event.js'
import { calculateBalances, getEventBalances } from '../services/balances.js'

describe('Balance calculation', () => {
  let receipts
  const participantIds = ['alice', 'bob']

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
    expect(calculateBalances(participantIds, receipts)).to.deep.equal([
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
    const balances = calculateBalances(participantIds, receipts)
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
      calculateBalances(participantIds, receipts).map(
        balance => balance.shareCents,
      ),
    ).to.deep.equal([501, 500])
  })

  it('returns zero balances for every participant without receipts', () => {
    expect(calculateBalances(participantIds, [])).to.deep.equal([
      { participantId: 'alice', paidCents: 0, shareCents: 0, netCents: 0 },
      { participantId: 'bob', paidCents: 0, shareCents: 0, netCents: 0 },
    ])
    expect(calculateBalances([], [])).to.deep.equal([])
  })

  it('includes a participant who has no payments or shares', () => {
    const balances = calculateBalances(['alice', 'bob', 'charlie'], receipts)
    expect(balances).to.have.lengthOf(3)
    expect(balances[2]).to.deep.equal({
      participantId: 'charlie',
      paidCents: 0,
      shareCents: 0,
      netCents: 0,
    })
  })

  it('rejects a payer outside the event', () => {
    receipts[0].payerId = 'outsider'
    expect(() => calculateBalances(participantIds, receipts)).to.throw(
      'outside this event',
    )
  })

  it('rejects a share belonging to someone outside the event', () => {
    receipts[0].shares[1].participantId = 'outsider'
    expect(() => calculateBalances(participantIds, receipts)).to.throw(
      'outside this event',
    )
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
    expect(() => calculateBalances(participantIds, receipts)).to.throw(
      RangeError,
    )
  })
})

describe('Balances from persisted receipts', () => {
  const organizer = new mongoose.Types.ObjectId()
  let event
  let otherEvent
  let alice
  let bob
  let data

  beforeEach(async () => {
    event = await Event.create({
      name: 'Balance test',
      organizer,
      inviteCode: 'balance-ONE',
      participants: [
        { name: 'Alice', user: organizer, role: 'organizer' },
        { name: 'Bob' },
        { name: 'Charlie' },
      ],
    })
    otherEvent = await Event.create({
      name: 'Other balance test',
      organizer,
      inviteCode: 'balance-TWO',
      participants: [{ name: 'Other guest' }],
    })
    alice = event.participants[0]._id
    bob = event.participants[1]._id
    data = {
      eventId: event._id,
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
  afterEach(async () => {
    const events = await Event.find({ organizer })
    await Receipt.deleteMany({ eventId: { $in: events.map(item => item._id) } })
    await Event.deleteMany({ organizer })
  })

  it('reads saved receipts and excludes receipts from other events', async () => {
    await Receipt.create(data)
    data.eventId = otherEvent._id
    data.payerId = otherEvent.participants[0]._id
    data.shares = [{ participantId: data.payerId, amountCents: 1001 }]
    await Receipt.create(data)
    expect(
      await getEventBalances(await Event.findById(event._id)),
    ).to.deep.equal([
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
      {
        participantId: event.participants[2].id,
        paidCents: 0,
        shareCents: 0,
        netCents: 0,
      },
    ])
  })

  it('recalculates after a saved receipt changes', async () => {
    const receipt = await Receipt.create(data)
    await getEventBalances(await Event.findById(event._id))
    receipt.payerId = bob
    await receipt.save()
    const balances = await getEventBalances(await Event.findById(event._id))
    expect(
      balances.find(balance => balance.participantId === alice.toString())
        .netCents,
    ).to.equal(-501)
    expect(
      balances.find(balance => balance.participantId === bob.toString())
        .netCents,
    ).to.equal(501)
  })

  it('returns all saved participants with zero balances before any expense', async () => {
    const found = await Event.findById(event._id)
    expect(await getEventBalances(found)).to.deep.equal(
      found.participants.map(person => ({
        participantId: person.id,
        paidCents: 0,
        shareCents: 0,
        netCents: 0,
      })),
    )
  })

  it('rejects a stored receipt that references another event participant', async () => {
    data.payerId = otherEvent.participants[0]._id
    await Receipt.create(data)
    const error = await getEventBalances(event).catch(error => error)
    expect(error).to.be.an.instanceOf(Error)
    expect(error.message).to.include('outside this event')
  })
})
