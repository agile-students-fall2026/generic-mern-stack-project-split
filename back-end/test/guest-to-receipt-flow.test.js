import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import mongoose from 'mongoose'
import app from '../app.js'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import User from '../models/User.js'
import { connectTestDatabase } from './hooks/database.js'

use(chaiHttp)

// #214: the whole guest journey through the real routes, the way the app uses
// them. An organizer signs up and makes an event, a guest joins with the
// invite code, the organizer saves a receipt that includes the guest, and then
// everything is read back, including after the database connection restarts.
describe('Guest to receipt persistence flow', () => {
  // every account these tests make uses this domain, so cleanup only removes them
  const email = name => `${name}@guest-flow.test`

  let organizerToken, event, inviteCode

  function api(method, path, token) {
    const req = request.execute(app)[method](path)
    return token ? req.set('Authorization', `JWT ${token}`) : req
  }

  async function signUp(name) {
    const res = await api('post', '/api/auth/register').send({
      email: email(name),
      password: 'correct horse battery',
    })
    expect(res, 'register').to.have.status(201)
    return res.body.token
  }

  async function joinAsGuest(name, code = inviteCode) {
    return api('post', `/api/invites/${code}/join`).send({ name })
  }

  // an equal split of totalCents between the people named, paid by the first
  function equalReceipt(merchant, payer, sharers, totalCents) {
    const base = Math.floor(totalCents / sharers.length)
    let left = totalCents - base * sharers.length
    return {
      merchant,
      date: '2026-12-01',
      totalCents,
      payerId: payer,
      split: 'equal',
      shares: sharers.map(participantId => {
        const extra = left > 0 ? 1 : 0
        left -= extra
        return { participantId, amountCents: base + extra }
      }),
    }
  }

  beforeEach(async () => {
    organizerToken = await signUp('alex')
    const created = await api('post', '/api/events', organizerToken).send({
      name: 'Lisbon trip',
    })
    expect(created, 'create event').to.have.status(201)
    event = created.body
    inviteCode = event.inviteCode
  })

  afterEach(async () => {
    const users = await User.find({ email: /@guest-flow\.test$/ })
    const events = await Event.find({
      organizer: { $in: users.map(user => user._id) },
    })
    await Receipt.deleteMany({
      eventId: { $in: events.map(item => item._id) },
    })
    await Event.deleteMany({ _id: { $in: events.map(item => item._id) } })
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } })
  })

  it('saves a guest who joins and their share of a new receipt', async () => {
    // the guest opens the invite link
    const invite = await api('get', `/api/invites/${inviteCode}`)
    expect(invite).to.have.status(200)
    expect(invite.body.eventId).to.equal(event.id)

    // the guest joins with only a name
    const joined = await joinAsGuest('Sam')
    expect(joined).to.have.status(201)
    expect(joined.body).to.include({
      name: 'Sam',
      role: 'member',
      userId: null,
      eventId: event.id,
    })
    expect(joined.body.returnToken).to.be.a('string').that.is.not.empty
    const samId = joined.body.id

    // the organizer adds a receipt that includes the guest
    const people = await api(
      'get',
      `/api/events/${event.id}/participants`,
      organizerToken,
    )
    const alexId = people.body.participants[0].id
    const saved = await api(
      'post',
      `/api/events/${event.id}/receipts`,
      organizerToken,
    ).send(equalReceipt('Time Out Market', alexId, [alexId, samId], 6000))
    expect(saved, 'save receipt').to.have.status(201)

    // read back from the database, not from the replies above
    const stored = await Event.findById(event.id)
    const storedSam = stored.participants.id(samId)
    expect(storedSam.name).to.equal('Sam')
    expect(storedSam.user).to.equal(null)
    expect(storedSam.returnToken).to.equal(joined.body.returnToken)

    const receipts = await Receipt.find({ eventId: event.id })
    expect(receipts).to.have.length(1)
    expect(
      receipts[0].shares.map(share => [
        share.participantId.toString(),
        share.amountCents,
      ]),
    ).to.deep.equal([
      [alexId, 3000],
      [samId, 3000],
    ])
  })

  it('still has the guest, receipt and plan after the app restarts', async () => {
    const joined = await joinAsGuest('Sam')
    const samId = joined.body.id
    const people = await api(
      'get',
      `/api/events/${event.id}/participants`,
      organizerToken,
    )
    const alexId = people.body.participants[0].id
    await api('post', `/api/events/${event.id}/receipts`, organizerToken).send(
      equalReceipt('Time Out Market', alexId, [alexId, samId], 6000),
    )

    // drop the connection and open a new one, like a server restart
    await mongoose.disconnect()
    await connectTestDatabase()

    // the guest comes back later with their return link
    const back = await api(
      'get',
      `/api/return-links/${joined.body.returnToken}`,
    )
    expect(back).to.have.status(200)
    expect(back.body).to.deep.equal({
      eventId: event.id,
      eventName: 'Lisbon trip',
      participantId: samId,
      participantName: 'Sam',
    })

    // the organizer's screens still show the guest and the receipt
    const peopleAfter = await api(
      'get',
      `/api/events/${event.id}/participants`,
      organizerToken,
    )
    expect(peopleAfter.body.participants.map(person => person.id)).to.include(
      samId,
    )

    const receipts = await api(
      'get',
      `/api/events/${event.id}/receipts`,
      organizerToken,
    )
    expect(receipts.body.map(receipt => receipt.merchant)).to.deep.equal([
      'Time Out Market',
    ])

    // and Settle up asks the guest to pay their half
    const plan = await api(
      'get',
      `/api/events/${event.id}/settlement`,
      organizerToken,
    )
    expect(plan.body.all).to.deep.equal([
      { fromId: samId, toId: alexId, amountCents: 3000, status: 'unpaid' },
    ])
  })

  it('keeps two guests with the same name apart', async () => {
    const first = await joinAsGuest('Sam')
    const second = await joinAsGuest('Sam')

    expect(first.body.id).not.to.equal(second.body.id)
    expect(first.body.returnToken).not.to.equal(second.body.returnToken)

    const back = await api(
      'get',
      `/api/return-links/${second.body.returnToken}`,
    )
    expect(back.body.participantId).to.equal(second.body.id)

    const stored = await Event.findById(event.id)
    expect(stored.participants.map(person => person.name)).to.deep.equal([
      'alex',
      'Sam',
      'Sam',
    ])
  })

  it('shows the guest’s new name on their return link after a rename', async () => {
    const joined = await joinAsGuest('Sam')
    await api(
      'post',
      `/api/events/${event.id}/participants/${joined.body.id}/rename`,
      organizerToken,
    ).send({ name: 'Sam Kim' })

    const back = await api(
      'get',
      `/api/return-links/${joined.body.returnToken}`,
    )
    expect(back.body.participantName).to.equal('Sam Kim')
  })

  it('does not save a receipt that names a guest from another event', async () => {
    // a second organizer's event, with its own guest
    const otherToken = await signUp('priya')
    const other = await api('post', '/api/events', otherToken).send({
      name: 'Porto weekend',
    })
    const outsider = await joinAsGuest('Jordan', other.body.inviteCode)

    const people = await api(
      'get',
      `/api/events/${event.id}/participants`,
      organizerToken,
    )
    const alexId = people.body.participants[0].id
    const res = await api(
      'post',
      `/api/events/${event.id}/receipts`,
      organizerToken,
    ).send(equalReceipt('Dinner', alexId, [alexId, outsider.body.id], 6000))

    expect(res).to.have.status(400)
    expect(await Receipt.countDocuments({ eventId: event.id })).to.equal(0)
  })

  it('does not let a guest join a closed event, and saves no one', async () => {
    await Event.updateOne(
      { _id: event.id },
      { status: 'closed', closedAt: '2026-12-01' },
    )
    const res = await joinAsGuest('Sam')

    expect(res).to.have.status(409)
    expect(res.body.error).to.equal('This event is closed.')
    const stored = await Event.findById(event.id)
    expect(stored.participants).to.have.length(1)
  })

  it('does not save a receipt for a closed event', async () => {
    const joined = await joinAsGuest('Sam')
    const people = await api(
      'get',
      `/api/events/${event.id}/participants`,
      organizerToken,
    )
    const alexId = people.body.participants[0].id
    await Event.updateOne(
      { _id: event.id },
      { status: 'closed', closedAt: '2026-12-01' },
    )

    const res = await api(
      'post',
      `/api/events/${event.id}/receipts`,
      organizerToken,
    ).send(equalReceipt('Dinner', alexId, [alexId, joined.body.id], 6000))

    expect(res).to.have.status(409)
    expect(await Receipt.countDocuments({ eventId: event.id })).to.equal(0)
  })

  it('does not find a return link that was never given out', async () => {
    await joinAsGuest('Sam')
    const res = await api('get', '/api/return-links/not-a-real-token')

    expect(res).to.have.status(404)
    expect(res.body.error).to.equal('Return link not found.')
  })
})
