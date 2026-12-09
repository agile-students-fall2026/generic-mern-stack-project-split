import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import SettlementPayment from '../models/SettlementPayment.js'
import User from '../models/User.js'
import created from '../mock/events/evt_7hq2xm.json' with { type: 'json' }
import lisbon from '../mock/events/evt_lisbon.json' with { type: 'json' }
import cabin from '../mock/events/evt_cabin.json' with { type: 'json' }

process.env.NODE_ENV = 'test'
use(chaiHttp)

function close(eventId) {
  return request.execute(app).post(`/api/events/${eventId}/close`)
}

describe('POST /api/events/:eventId/close', () => {
  // the event list needs a signed-in organizer
  let user
  let token

  before(async () => {
    user = await User.create({
      email: 'sam@close-event.test',
      password: 'correct horse',
    })
    token = user.generateJWT()
    // so the list compared before and after closing is not empty
    await Event.create({
      name: 'Ski trip',
      organizer: user._id,
      inviteCode: 'ski-TEST',
    })
  })

  after(async () => {
    await Event.deleteMany({ organizer: user._id })
    await User.deleteOne({ _id: user._id })
  })

  it('closes an active event without requiring a request body', async () => {
    const before = Date.now()
    const res = await close(created.id)
    const after = Date.now()

    expect(res).to.have.status(200)
    expect(res).to.be.json
    expect(res.body).to.deep.equal({
      ...created,
      status: 'closed',
      closedAt: res.body.closedAt,
    })
    expect(res.body.closedAt).to.be.a('string')
    const closedAt = Date.parse(res.body.closedAt)
    expect(closedAt).to.be.within(before, after)
    expect(new Date(closedAt).toISOString()).to.equal(res.body.closedAt)
  })

  it('preserves receipts, balances and settlement records in the mock response', async () => {
    const before = structuredClone(lisbon)
    const res = await close(lisbon.id)

    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal({
      ...before,
      status: 'closed',
      closedAt: res.body.closedAt,
    })
    expect(res.body.closedAt).to.be.a('string')
    expect(lisbon).to.deep.equal(before)
  })

  it('keeps the original closing date of an already closed event', async () => {
    const res = await close(cabin.id)

    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal(cabin)
  })

  it('returns 404 and a JSON error for an unknown event', async () => {
    const res = await close('evt_missing')

    expect(res).to.have.status(404)
    expect(res).to.be.json
    expect(res.body).to.deep.equal({ error: 'Event not found.' })
  })

  it('does not persist a mock closure in the event details', async () => {
    const before = structuredClone(created)
    const listBefore = await request
      .execute(app)
      .get('/api/events')
      .set('Authorization', `JWT ${token}`)
    const closed = await close(created.id)
    const details = await request.execute(app).get(`/api/events/${created.id}`)
    const listAfter = await request
      .execute(app)
      .get('/api/events')
      .set('Authorization', `JWT ${token}`)

    expect(closed).to.have.status(200)
    expect(details).to.have.status(200)
    expect(details.body).to.deep.equal(before)
    expect(created).to.deep.equal(before)
    expect(listBefore).to.have.status(200)
    expect(listAfter).to.have.status(200)
    expect(listBefore.body).to.have.length(1)
    expect(listAfter.body).to.deep.equal(listBefore.body)
  })

  it('allows repeated mock close requests without changing the source event', async () => {
    const before = structuredClone(created)
    const first = await close(created.id)
    const second = await close(created.id)

    for (const res of [first, second]) {
      expect(res).to.have.status(200)
      expect(res.body.status).to.equal('closed')
      expect(res.body.id).to.equal(created.id)
      expect(Number.isNaN(Date.parse(res.body.closedAt))).to.equal(false)
    }
    expect(created).to.deep.equal(before)
  })
})

describe('Closing an event saved in MongoDB', () => {
  let organizer, member, event, receipt, payment

  before(async () => {
    organizer = await User.create({
      email: 'organizer@persist-close.test',
      password: 'correct horse',
    })
    member = await User.create({
      email: 'member@persist-close.test',
      password: 'correct horse',
    })
  })

  beforeEach(async () => {
    event = await Event.create({
      name: 'Dinner',
      organizer: organizer._id,
      inviteCode: 'din-CLOSE',
      participants: [
        { name: 'Alex', role: 'organizer', user: organizer._id },
        { name: 'Sam', user: member._id },
      ],
    })
    const [alex, sam] = event.participants
    receipt = {
      eventId: event.id,
      merchant: 'Dinner',
      date: '2026-12-09',
      totalCents: 1000,
      payerId: alex.id,
      split: 'equal',
      shares: [alex, sam].map(person => ({
        participantId: person.id,
        amountCents: 500,
      })),
    }
    payment = {
      eventId: event.id,
      payerId: sam.id,
      recipientId: alex.id,
      amountCents: 500,
    }
  })

  afterEach(async () => {
    await SettlementPayment.deleteMany({ eventId: event.id })
    await Receipt.deleteMany({ eventId: event.id })
    await Event.deleteOne({ _id: event.id })
  })

  after(async () => {
    await User.deleteMany({ email: /@persist-close\.test$/ })
  })

  function post(path, user = organizer) {
    return request
      .execute(app)
      .post(`/api/events/${event.id}/${path}`)
      .set('Authorization', `JWT ${user.generateJWT()}`)
  }

  it('requires an authenticated organizer', async () => {
    expect(await close(event.id)).to.have.status(401)
    expect(await post('close', member)).to.have.status(403)
  })

  it('refuses both unpaid and pending transfers', async () => {
    await Receipt.create(receipt)
    // No payment document exists for an unpaid transfer.
    expect(await post('close')).to.have.status(409)
    await SettlementPayment.create({ ...payment, status: 'pending' })
    expect(await post('close')).to.have.status(409)
    expect(await Event.findById(event.id)).to.include({
      status: 'active',
      closedAt: null,
    })
  })

  it('closes a settled event and keeps its receipts and payments read-only', async () => {
    await Receipt.create(receipt)
    await SettlementPayment.create({ ...payment, status: 'confirmed' })

    const closed = await post('close')
    expect(closed).to.have.status(200)
    expect(closed.body.status).to.equal('closed')
    expect(closed.body.closedAt).to.be.a('string')

    const reloaded = await request
      .execute(app)
      .get(`/api/events/${event.id}/participants`)
      .set('Authorization', `JWT ${organizer.generateJWT()}`)
    expect(reloaded.body).to.include({
      status: 'closed',
      closedAt: closed.body.closedAt,
    })

    expect(await post('receipts').send(receipt)).to.have.status(409)
    expect(await Receipt.countDocuments({ eventId: event.id })).to.equal(1)
    const confirm = await post('payments/confirm').send({
      fromId: payment.payerId,
      toId: payment.recipientId,
    })
    expect(confirm).to.have.status(409)
    expect(confirm.body.error).to.equal('This event is closed.')
  })

  it('closes an event without transfers and keeps its first closing date', async () => {
    const first = await post('close')
    const second = await post('close')
    expect(first).to.have.status(200)
    expect(second).to.have.status(200)
    expect(second.body.closedAt).to.equal(first.body.closedAt)
  })

  it('does not close over an unpaid receipt submitted at the same time', async () => {
    const [closed, added] = await Promise.all([
      post('close'),
      post('receipts').send(receipt),
    ])
    // If close wins, the receipt is rejected. If the receipt wins, it must
    // count towards settlement before the close can go through.
    expect([closed.status, added.status]).to.be.deep.oneOf([
      [200, 409],
      [409, 201],
    ])
  })
})
