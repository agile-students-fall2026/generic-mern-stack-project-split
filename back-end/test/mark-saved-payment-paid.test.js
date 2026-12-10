import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import SettlementPayment from '../models/SettlementPayment.js'
import User from '../models/User.js'

use(chaiHttp)

describe('POST /api/events/:eventId/payments/mark-paid (saved)', () => {
  let alex, maya, sam, stranger, lisbon, porto
  let alexId, mayaId, samId

  // a receipt paid by one person and split equally between the others named
  function receipt(event, payerId, sharerIds, totalCents) {
    return {
      eventId: event._id,
      merchant: 'Dinner',
      date: '2026-10-10',
      totalCents,
      payerId,
      split: 'equal',
      shares: sharerIds.map(participantId => ({
        participantId,
        amountCents: totalCents / sharerIds.length,
      })),
    }
  }

  // every saved record for a payment, as plain objects
  async function stored(payerId, recipientId) {
    const payments = await SettlementPayment.find({
      eventId: lisbon._id,
      payerId,
      recipientId,
    }).lean()
    return payments.map(payment => ({
      status: payment.status,
      amountCents: payment.amountCents,
    }))
  }

  // every account these tests make uses this domain, so cleanup only removes them
  beforeEach(async () => {
    ;[alex, maya, sam, stranger] = await Promise.all(
      ['alex', 'maya', 'sam', 'stranger'].map(name =>
        User.create({
          email: `${name}@mark-paid.test`,
          password: 'correct horse',
        }),
      ),
    )
    lisbon = await Event.create({
      name: 'Lisbon trip',
      organizer: alex._id,
      inviteCode: 'lis-MARKPAID',
      participants: [
        { name: 'Alex', user: alex._id, role: 'organizer' },
        { name: 'Maya', user: maya._id },
        { name: 'Sam', user: sam._id },
      ],
    })
    ;[alexId, mayaId, samId] = lisbon.participants.map(person => person._id)
    porto = await Event.create({
      name: 'Porto weekend',
      organizer: stranger._id,
      inviteCode: 'por-MARKPAID',
      participants: [
        { name: 'Stranger', user: stranger._id, role: 'organizer' },
      ],
    })
    // Alex paid $90 for all three, so Maya and Sam each owe Alex $30
    await Receipt.create(receipt(lisbon, alexId, [alexId, mayaId, samId], 9000))
  })

  afterEach(async () => {
    const events = await Event.find({ inviteCode: /-MARKPAID$/ })
    const eventIds = events.map(event => event._id)
    await SettlementPayment.deleteMany({ eventId: { $in: eventIds } })
    await Receipt.deleteMany({ eventId: { $in: eventIds } })
    await Event.deleteMany({ inviteCode: /-MARKPAID$/ })
    await User.deleteMany({ email: /@mark-paid\.test$/ })
  })

  function post(action, eventId, body, user) {
    const req = request
      .execute(app)
      .post(`/api/events/${eventId}/payments/${action}`)
    if (user) req.set('Authorization', `JWT ${user.generateJWT()}`)
    return req.send(body)
  }

  const markPaid = (...args) => post('mark-paid', ...args)

  const mayaToAlex = () => ({
    fromId: mayaId.toString(),
    toId: alexId.toString(),
  })

  it('lets the payer mark an unpaid payment as paid', async () => {
    const res = await markPaid(lisbon.id, mayaToAlex(), maya)

    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal({
      ...mayaToAlex(),
      amountCents: 3000,
      status: 'pending',
    })
    expect(await stored(mayaId, alexId)).to.deep.equal([
      { status: 'pending', amountCents: 3000 },
    ])
  })

  it('shows the payment as pending after a reload', async () => {
    await markPaid(lisbon.id, mayaToAlex(), maya)
    const res = await request
      .execute(app)
      .get(`/api/events/${lisbon.id}/settlement`)
      .set('Authorization', `JWT ${maya.generateJWT()}`)
    const statusOf = transfer => `${transfer.fromId} ${transfer.status}`

    expect(res).to.have.status(200)
    expect(res.body.all.map(statusOf)).to.deep.equal([
      `${mayaId} pending`,
      `${samId} unpaid`,
    ])
  })

  it('refuses a plan that is not one of the two plans', async () => {
    for (const plan of [['all'], { toString: 1 }, 7]) {
      const res = await markPaid(lisbon.id, { ...mayaToAlex(), plan }, maya)

      expect(res).to.have.status(404)
      expect(res.body.error).to.equal('Payment not found.')
    }
    expect(await stored(mayaId, alexId)).to.deep.equal([])
  })

  it('refuses when the amount is not the one the payer saw', async () => {
    const res = await markPaid(
      lisbon.id,
      { ...mayaToAlex(), amountCents: 2500 },
      maya,
    )

    expect(res).to.have.status(409)
    expect(res.body.error).to.equal(
      'This payment changed. Reload to see the new amount.',
    )
    expect(await stored(mayaId, alexId)).to.deep.equal([])

    const same = await markPaid(
      lisbon.id,
      { ...mayaToAlex(), amountCents: 3000 },
      maya,
    )
    expect(same).to.have.status(200)
  })

  it('refuses to mark the same payment twice', async () => {
    await markPaid(lisbon.id, mayaToAlex(), maya)
    const res = await markPaid(lisbon.id, mayaToAlex(), maya)

    expect(res).to.have.status(409)
    expect(res.body.error).to.equal('This payment is already marked paid.')
    expect(await stored(mayaId, alexId)).to.deep.equal([
      { status: 'pending', amountCents: 3000 },
    ])
  })

  it('saves one record when two requests arrive together', async () => {
    const replies = await Promise.all([
      markPaid(lisbon.id, mayaToAlex(), maya),
      markPaid(lisbon.id, mayaToAlex(), maya),
    ])

    expect(replies.map(res => res.status).sort()).to.deep.equal([200, 409])
    expect(await stored(mayaId, alexId)).to.have.length(1)
  })

  it('refuses a confirmed payment and leaves it confirmed', async () => {
    await SettlementPayment.create({
      eventId: lisbon._id,
      payerId: mayaId,
      recipientId: alexId,
      amountCents: 3000,
      status: 'confirmed',
    })
    const res = await markPaid(lisbon.id, mayaToAlex(), maya)

    expect(res).to.have.status(409)
    expect(await stored(mayaId, alexId)).to.deep.equal([
      { status: 'confirmed', amountCents: 3000 },
    ])
  })

  it('updates an unpaid record instead of adding another', async () => {
    await SettlementPayment.create({
      eventId: lisbon._id,
      payerId: mayaId,
      recipientId: alexId,
      amountCents: 3000,
      status: 'unpaid',
    })
    const res = await markPaid(lisbon.id, mayaToAlex(), maya)

    expect(res).to.have.status(200)
    expect(await stored(mayaId, alexId)).to.deep.equal([
      { status: 'pending', amountCents: 3000 },
    ])
  })

  it('works from the fewest transfers plan too', async () => {
    // Maya paid $30 for Sam, so in the fewest plan Sam pays Alex all $60
    await Receipt.create(receipt(lisbon, mayaId, [samId], 3000))
    const samToAlex = { fromId: samId.toString(), toId: alexId.toString() }
    const res = await markPaid(lisbon.id, { ...samToAlex, plan: 'fewest' }, sam)

    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal({
      ...samToAlex,
      amountCents: 6000,
      status: 'pending',
    })
    expect(await stored(samId, alexId)).to.deep.equal([
      { status: 'pending', amountCents: 6000 },
    ])
  })

  it('lets the recipient confirm a payment marked paid here', async () => {
    await markPaid(lisbon.id, mayaToAlex(), maya)
    const res = await post('confirm', lisbon.id, mayaToAlex(), alex)

    expect(res).to.have.status(200)
    expect(res.body.status).to.equal('confirmed')
    expect(await stored(mayaId, alexId)).to.deep.equal([
      { status: 'confirmed', amountCents: 3000 },
    ])
  })

  it('does not let the recipient mark the payment paid', async () => {
    const res = await markPaid(lisbon.id, mayaToAlex(), alex)

    expect(res).to.have.status(403)
    expect(res.body.error).to.equal(
      'Only the person making this payment can mark it paid.',
    )
    expect(await stored(mayaId, alexId)).to.deep.equal([])
  })

  it('does not let someone else in the event mark it paid', async () => {
    const res = await markPaid(lisbon.id, mayaToAlex(), sam)

    expect(res).to.have.status(403)
    expect(await stored(mayaId, alexId)).to.deep.equal([])
  })

  it('responds with 409 for a closed event', async () => {
    await Event.updateOne(
      { _id: lisbon._id },
      { $set: { status: 'closed', closedAt: new Date() } },
    )
    const res = await markPaid(lisbon.id, mayaToAlex(), maya)

    expect(res).to.have.status(409)
    expect(res.body.error).to.equal('This event is closed.')
    expect(await stored(mayaId, alexId)).to.deep.equal([])
  })

  for (const [label, body] of [
    ['the payment is not in the plan', { fromId: 'x', toId: 'y' }],
    ['the direction is reversed', { fromId: 'ALEX', toId: 'MAYA' }],
    ['the plan does not exist', { plan: 'other' }],
    ['the body is empty', {}],
  ]) {
    it(`responds with 404 when ${label}`, async () => {
      const filled = { ...body }
      if (filled.fromId === 'ALEX') filled.fromId = alexId.toString()
      if (filled.toId === 'MAYA') filled.toId = mayaId.toString()
      if (body.plan) Object.assign(filled, mayaToAlex())
      const res = await markPaid(lisbon.id, filled, maya)

      expect(res).to.have.status(404)
      expect(res.body.error).to.equal('Payment not found.')
      expect(await stored(mayaId, alexId)).to.deep.equal([])
    })
  }

  it('responds with 404 for an event the user isn’t in', async () => {
    const res = await markPaid(porto.id, mayaToAlex(), maya)
    const other = await markPaid(lisbon.id, mayaToAlex(), stranger)

    expect(res).to.have.status(404)
    expect(other).to.have.status(404)
    expect(other.body.error).to.equal('Event not found.')
    expect(await stored(mayaId, alexId)).to.deep.equal([])
  })

  it('responds with 401 when no one is signed in', async () => {
    const res = await markPaid(lisbon.id, mayaToAlex())

    expect(res).to.have.status(401)
    expect(await stored(mayaId, alexId)).to.deep.equal([])
  })
})
