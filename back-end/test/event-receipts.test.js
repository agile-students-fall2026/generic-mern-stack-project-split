import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import User from '../models/User.js'

use(chaiHttp)

describe('GET /api/events/:eventId/receipts', () => {
  let alex, maya, stranger, lisbon, porto

  // a receipt split equally between everyone in the event
  function equalReceipt(event, merchant, date, totalCents) {
    const people = event.participants
    const each = totalCents / people.length
    return {
      eventId: event._id,
      merchant,
      date,
      totalCents,
      payerId: people[0]._id,
      split: 'equal',
      shares: people.map(person => ({
        participantId: person._id,
        amountCents: each,
      })),
    }
  }

  // every account these tests make uses this domain, so cleanup only removes them
  beforeEach(async () => {
    ;[alex, maya, stranger] = await Promise.all(
      ['alex', 'maya', 'stranger'].map(name =>
        User.create({
          email: `${name}@receipts.test`,
          password: 'correct horse',
        }),
      ),
    )
    lisbon = await Event.create({
      name: 'Lisbon trip',
      organizer: alex._id,
      inviteCode: 'lis-RECEIPTS',
      participants: [
        { name: 'Alex', user: alex._id, role: 'organizer' },
        { name: 'Maya', user: maya._id },
        { name: 'Sam' },
      ],
    })
    porto = await Event.create({
      name: 'Porto weekend',
      organizer: stranger._id,
      inviteCode: 'por-RECEIPTS',
      participants: [
        { name: 'Stranger', user: stranger._id, role: 'organizer' },
        { name: 'Jordan' },
      ],
    })
    // added out of date order, to check the list is sorted
    await Receipt.create(
      equalReceipt(lisbon, 'Uber to Sintra', '2026-10-11', 6300),
    )
    await Receipt.create(
      equalReceipt(lisbon, 'Time Out Market', '2026-10-10', 12000),
    )
    await Receipt.create(
      equalReceipt(porto, 'Port tasting', '2026-10-10', 4000),
    )
  })

  afterEach(async () => {
    const events = await Event.find({ inviteCode: /-RECEIPTS$/ })
    await Receipt.deleteMany({
      eventId: { $in: events.map(event => event._id) },
    })
    await Event.deleteMany({ inviteCode: /-RECEIPTS$/ })
    await User.deleteMany({ email: /@receipts\.test$/ })
  })

  function getReceipts(eventId, user) {
    const req = request.execute(app).get(`/api/events/${eventId}/receipts`)
    return user ? req.set('Authorization', `JWT ${user.generateJWT()}`) : req
  }

  it('gives the organizer the event’s receipts, oldest first', async () => {
    const res = await getReceipts(lisbon.id, alex)

    expect(res).to.have.status(200)
    expect(res).to.be.json
    expect(res.body.map(receipt => receipt.merchant)).to.deep.equal([
      'Time Out Market',
      'Uber to Sintra',
    ])
  })

  it('gives each receipt in the shape the Receipts screen reads', async () => {
    const res = await getReceipts(lisbon.id, alex)
    const sam = lisbon.participants[2]

    expect(res.body[0]).to.include({
      eventId: lisbon.id,
      merchant: 'Time Out Market',
      date: '2026-10-10',
      totalCents: 12000,
      payerId: lisbon.participants[0].id,
      split: 'equal',
      photoUrl: null,
    })
    expect(res.body[0].id).to.be.a('string')
    expect(res.body[0].shares[2]).to.deep.equal({
      participantId: sam.id,
      amountCents: 4000,
      percent: null,
    })
  })

  it('shows a newly saved receipt after a reload', async () => {
    await Receipt.create(equalReceipt(lisbon, 'Pingo Doce', '2026-10-13', 3000))
    const res = await getReceipts(lisbon.id, alex)

    expect(res.body.map(receipt => receipt.merchant)).to.deep.equal([
      'Time Out Market',
      'Uber to Sintra',
      'Pingo Doce',
    ])
  })

  it('keeps receipts from the same day in the order they were added', async () => {
    await Receipt.create(equalReceipt(lisbon, 'Coffee', '2026-10-11', 300))
    await Receipt.create(equalReceipt(lisbon, 'Lunch', '2026-10-11', 900))
    const res = await getReceipts(lisbon.id, alex)

    expect(res.body.map(receipt => receipt.merchant)).to.deep.equal([
      'Time Out Market',
      'Uber to Sintra',
      'Coffee',
      'Lunch',
    ])
  })

  it('lets a participant with an account see the receipts too', async () => {
    const res = await getReceipts(lisbon.id, maya)

    expect(res).to.have.status(200)
    expect(res.body).to.have.length(2)
  })

  it('never includes another event’s receipts', async () => {
    const res = await getReceipts(lisbon.id, alex)

    expect(res.body.map(receipt => receipt.merchant)).not.to.include(
      'Port tasting',
    )
    for (const receipt of res.body) {
      expect(receipt.eventId).to.equal(lisbon.id)
    }
  })

  it('gives an empty list for an event with no receipts yet', async () => {
    await Receipt.deleteMany({ eventId: lisbon._id })
    const res = await getReceipts(lisbon.id, alex)

    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal([])
  })

  it('responds with 404 for an event the user isn’t in', async () => {
    const res = await getReceipts(porto.id, alex)

    expect(res).to.have.status(404)
    expect(res.body).to.deep.equal({ error: 'Event not found.' })
  })

  it('responds with 404 for an event that does not exist', async () => {
    const res = await getReceipts('aaaaaaaaaaaaaaaaaaaaaaaa', alex)

    expect(res).to.have.status(404)
    expect(res.body.error).to.equal('Event not found.')
  })

  it('responds with 404 for an id that is not a database id', async () => {
    const res = await getReceipts('evt_lisbon', alex)

    expect(res).to.have.status(404)
    expect(res.body.error).to.equal('Event not found.')
  })

  it('responds with 401 when no one is signed in', async () => {
    const res = await getReceipts(lisbon.id)

    expect(res).to.have.status(401)
    expect(res.body.error).to.equal('Sign in to continue.')
  })
})