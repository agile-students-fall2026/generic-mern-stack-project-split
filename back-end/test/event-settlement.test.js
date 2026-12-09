import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import User from '../models/User.js'

use(chaiHttp)

describe('GET /api/events/:eventId/settlement', () => {
  let alex, maya, stranger, lisbon, porto
  let alexId, mayaId, samId

  // a receipt paid by one person and split equally between the others named
  function receipt(event, payerId, sharerIds, totalCents, date = '2026-10-10') {
    return {
      eventId: event._id,
      merchant: 'Dinner',
      date,
      totalCents,
      payerId,
      split: 'equal',
      shares: sharerIds.map(participantId => ({
        participantId,
        amountCents: totalCents / sharerIds.length,
      })),
    }
  }

  // every account these tests make uses this domain, so cleanup only removes them
  beforeEach(async () => {
    ;[alex, maya, stranger] = await Promise.all(
      ['alex', 'maya', 'stranger'].map(name =>
        User.create({
          email: `${name}@settlement.test`,
          password: 'correct horse',
        }),
      ),
    )
    lisbon = await Event.create({
      name: 'Lisbon trip',
      organizer: alex._id,
      inviteCode: 'lis-SETTLE',
      participants: [
        { name: 'Alex', user: alex._id, role: 'organizer' },
        { name: 'Maya', user: maya._id },
        { name: 'Sam' },
      ],
    })
    ;[alexId, mayaId, samId] = lisbon.participants.map(person => person._id)
    porto = await Event.create({
      name: 'Porto weekend',
      organizer: stranger._id,
      inviteCode: 'por-SETTLE',
      participants: [
        { name: 'Stranger', user: stranger._id, role: 'organizer' },
        { name: 'Jordan' },
      ],
    })
    // Alex paid $90 for all three; Maya paid $30 for herself and Alex
    await Receipt.create(receipt(lisbon, alexId, [alexId, mayaId, samId], 9000))
    await Receipt.create(receipt(lisbon, mayaId, [alexId, mayaId], 3000))
    const [strangerId, jordanId] = porto.participants.map(person => person._id)
    await Receipt.create(
      receipt(porto, strangerId, [strangerId, jordanId], 4000),
    )
  })

  afterEach(async () => {
    const events = await Event.find({ inviteCode: /-SETTLE$/ })
    await Receipt.deleteMany({
      eventId: { $in: events.map(event => event._id) },
    })
    await Event.deleteMany({ inviteCode: /-SETTLE$/ })
    await User.deleteMany({ email: /@settlement\.test$/ })
  })

  function getSettlement(eventId, user) {
    const req = request.execute(app).get(`/api/events/${eventId}/settlement`)
    return user ? req.set('Authorization', `JWT ${user.generateJWT()}`) : req
  }

  it('gives the organizer both plans', async () => {
    const res = await getSettlement(lisbon.id, alex)

    expect(res).to.have.status(200)
    expect(res).to.be.json
    // Maya owes Alex $30 and Alex owes Maya $15, so Maya pays Alex $15
    expect(res.body).to.deep.equal({
      all: [
        {
          fromId: mayaId.toString(),
          toId: alexId.toString(),
          amountCents: 1500,
          status: 'unpaid',
        },
        {
          fromId: samId.toString(),
          toId: alexId.toString(),
          amountCents: 3000,
          status: 'unpaid',
        },
      ],
      // Alex is owed $45 overall, so Sam ($30) and Maya ($15) both pay Alex
      fewest: [
        {
          fromId: samId.toString(),
          toId: alexId.toString(),
          amountCents: 3000,
          status: 'unpaid',
        },
        {
          fromId: mayaId.toString(),
          toId: alexId.toString(),
          amountCents: 1500,
          status: 'unpaid',
        },
      ],
    })
  })

  it('includes a newly saved receipt after a reload', async () => {
    await Receipt.create(receipt(lisbon, samId, [mayaId, samId], 2000))
    const res = await getSettlement(lisbon.id, alex)
    const mayaToSam = res.body.all.find(
      transfer =>
        transfer.fromId === mayaId.toString() &&
        transfer.toId === samId.toString(),
    )

    expect(mayaToSam.amountCents).to.equal(1000)
  })

  it('updates the fewest transfers plan after a new receipt', async () => {
    // Sam paid $45 for Alex, which evens Alex and Sam out
    await Receipt.create(receipt(lisbon, samId, [alexId], 4500))
    const res = await getSettlement(lisbon.id, alex)

    expect(res.body.fewest).to.deep.equal([
      {
        fromId: mayaId.toString(),
        toId: samId.toString(),
        amountCents: 1500,
        status: 'unpaid',
      },
    ])
  })

  it('lets a participant with an account see the plan too', async () => {
    const res = await getSettlement(lisbon.id, maya)

    expect(res).to.have.status(200)
    expect(res.body.all).to.have.length(2)
  })

  it('only uses this event’s receipts', async () => {
    const res = await getSettlement(lisbon.id, alex)
    const lisbonIds = lisbon.participants.map(person => person.id)

    for (const transfer of res.body.all) {
      expect(lisbonIds).to.include(transfer.fromId)
      expect(lisbonIds).to.include(transfer.toId)
    }
  })

  it('gives an empty plan for an event with no receipts yet', async () => {
    await Receipt.deleteMany({ eventId: lisbon._id })
    const res = await getSettlement(lisbon.id, alex)

    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal({ all: [], fewest: [] })
  })

  it('responds with 404 for an event the user isn’t in', async () => {
    const res = await getSettlement(porto.id, alex)

    expect(res).to.have.status(404)
    expect(res.body).to.deep.equal({ error: 'Event not found.' })
  })

  it('responds with 404 for an id that is not a database id', async () => {
    const res = await getSettlement('evt_lisbon', alex)

    expect(res).to.have.status(404)
    expect(res.body.error).to.equal('Event not found.')
  })

  it('responds with 401 when no one is signed in', async () => {
    const res = await getSettlement(lisbon.id)

    expect(res).to.have.status(401)
    expect(res.body.error).to.equal('Sign in to continue.')
  })
})