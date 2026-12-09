import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import SettlementPayment from '../models/SettlementPayment.js'
import User from '../models/User.js'

use(chaiHttp)

describe('POST /api/events/:eventId/payments/confirm (saved)', () => {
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

  // the saved record for a payment, as a plain object
  async function stored(payerId, recipientId) {
    const payment = await SettlementPayment.findOne({
      eventId: lisbon._id,
      payerId,
      recipientId,
    }).lean()
    return (
      payment && { status: payment.status, amountCents: payment.amountCents }
    )
  }

  // every account these tests make uses this domain, so cleanup only removes them
  beforeEach(async () => {
    ;[alex, maya, sam, stranger] = await Promise.all(
      ['alex', 'maya', 'sam', 'stranger'].map(name =>
        User.create({
          email: `${name}@confirm.test`,
          password: 'correct horse',
        }),
      ),
    )
    lisbon = await Event.create({
      name: 'Lisbon trip',
      organizer: alex._id,
      inviteCode: 'lis-CONFIRM',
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
      inviteCode: 'por-CONFIRM',
      participants: [
        { name: 'Stranger', user: stranger._id, role: 'organizer' },
      ],
    })
    // Alex paid $90 for all three, so Maya and Sam each owe Alex $30
    await Receipt.create(receipt(lisbon, alexId, [alexId, mayaId, samId], 9000))
    // Maya says she paid; Sam has not yet
    await SettlementPayment.create({
      eventId: lisbon._id,
      payerId: mayaId,
      recipientId: alexId,
      amountCents: 3000,
      status: 'pending',
    })
    await SettlementPayment.create({
      eventId: lisbon._id,
      payerId: samId,
      recipientId: alexId,
      amountCents: 3000,
      status: 'unpaid',
    })
  })

  afterEach(async () => {
    const events = await Event.find({ inviteCode: /-CONFIRM$/ })
    const eventIds = events.map(event => event._id)
    await SettlementPayment.deleteMany({ eventId: { $in: eventIds } })
    await Receipt.deleteMany({ eventId: { $in: eventIds } })
    await Event.deleteMany({ inviteCode: /-CONFIRM$/ })
    await User.deleteMany({ email: /@confirm\.test$/ })
  })

  function confirm(eventId, body, user) {
    const req = request
      .execute(app)
      .post(`/api/events/${eventId}/payments/confirm`)
    if (user) req.set('Authorization', `JWT ${user.generateJWT()}`)
    return req.send(body)
  }

  const mayaToAlex = () => ({
    fromId: mayaId.toString(),
    toId: alexId.toString(),
  })

  it('lets the recipient confirm a pending payment', async () => {
    const res = await confirm(lisbon.id, mayaToAlex(), alex)

    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal({
      ...mayaToAlex(),
      amountCents: 3000,
      status: 'confirmed',
    })
    expect(await stored(mayaId, alexId)).to.deep.equal({
      status: 'confirmed',
      amountCents: 3000,
    })
  })

  it('shows the payment as confirmed after a reload', async () => {
    await confirm(lisbon.id, mayaToAlex(), alex)
    const res = await request
      .execute(app)
      .get(`/api/events/${lisbon.id}/settlement`)
      .set('Authorization', `JWT ${alex.generateJWT()}`)
    const statusOf = transfer => `${transfer.fromId} ${transfer.status}`

    expect(res.body.all.map(statusOf)).to.deep.equal([
      `${mayaId} confirmed`,
      `${samId} unpaid`,
    ])
  })

  it('works from the fewest transfers plan too', async () => {
    const res = await confirm(
      lisbon.id,
      { ...mayaToAlex(), plan: 'fewest' },
      alex,
    )

    expect(res).to.have.status(200)
    expect((await stored(mayaId, alexId)).status).to.equal('confirmed')
  })

  it('does not let the payer confirm their own payment', async () => {
    const res = await confirm(lisbon.id, mayaToAlex(), maya)

    expect(res).to.have.status(403)
    expect(res.body.error).to.equal(
      'Only the person receiving this payment can confirm it.',
    )
    expect((await stored(mayaId, alexId)).status).to.equal('pending')
  })

  it('does not let someone else in the event confirm it', async () => {
    const res = await confirm(lisbon.id, mayaToAlex(), sam)

    expect(res).to.have.status(403)
    expect((await stored(mayaId, alexId)).status).to.equal('pending')
  })

  it('refuses an unpaid payment and leaves it unpaid', async () => {
    const res = await confirm(
      lisbon.id,
      { fromId: samId.toString(), toId: alexId.toString() },
      alex,
    )

    expect(res).to.have.status(409)
    expect(res.body.error).to.equal(
      'Only a payment marked as paid can be confirmed.',
    )
    expect((await stored(samId, alexId)).status).to.equal('unpaid')
  })

  it('refuses to confirm the same payment twice', async () => {
    await confirm(lisbon.id, mayaToAlex(), alex)
    const res = await confirm(lisbon.id, mayaToAlex(), alex)

    expect(res).to.have.status(409)
    expect((await stored(mayaId, alexId)).status).to.equal('confirmed')
  })

  it('refuses a payment with no saved record, and saves nothing', async () => {
    await SettlementPayment.deleteMany({ eventId: lisbon._id })
    const res = await confirm(lisbon.id, mayaToAlex(), alex)

    expect(res).to.have.status(409)
    expect(await stored(mayaId, alexId)).to.equal(null)
  })

  it('refuses a record for an old amount after new receipts', async () => {
    // Maya now owes $35, so the pending $30 record no longer matches
    await Receipt.create(receipt(lisbon, alexId, [mayaId], 500))
    const res = await confirm(lisbon.id, mayaToAlex(), alex)

    expect(res).to.have.status(409)
    expect((await stored(mayaId, alexId)).status).to.equal('pending')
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
      const res = await confirm(lisbon.id, filled, alex)

      expect(res).to.have.status(404)
      expect(res.body.error).to.equal('Payment not found.')
      expect((await stored(mayaId, alexId)).status).to.equal('pending')
    })
  }

  it('responds with 404 for an event the user isn’t in', async () => {
    const res = await confirm(porto.id, mayaToAlex(), stranger)
    const other = await confirm(lisbon.id, mayaToAlex(), stranger)

    expect(res).to.have.status(404)
    expect(other).to.have.status(404)
    expect(other.body.error).to.equal('Event not found.')
    expect((await stored(mayaId, alexId)).status).to.equal('pending')
  })

  it('responds with 401 when no one is signed in', async () => {
    const res = await confirm(lisbon.id, mayaToAlex())

    expect(res).to.have.status(401)
    expect((await stored(mayaId, alexId)).status).to.equal('pending')
  })
})