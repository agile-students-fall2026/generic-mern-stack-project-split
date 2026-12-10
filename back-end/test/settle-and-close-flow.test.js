import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import mongoose from 'mongoose'
import app from '../app.js'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import SettlementPayment from '../models/SettlementPayment.js'
import User from '../models/User.js'
import { connectTestDatabase } from './hooks/database.js'

use(chaiHttp)

// #215: settling up and closing a saved event through the real routes, then
// reading it all back after the database connection restarts. Alex organizes,
// Maya is a second signed-in member, and Maya owes Alex half of one receipt.
describe('Settle and close persistence flow', () => {
  // every account these tests make uses this domain, so cleanup only removes them
  const email = name => `${name}@settle-flow.test`

  let alexToken, mayaToken, event, alexId, mayaId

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

  // an equal split of totalCents between the people named
  function equalReceipt(merchant, payer, sharers, totalCents) {
    return {
      merchant,
      date: '2026-12-01',
      totalCents,
      payerId: payer,
      split: 'equal',
      shares: sharers.map(participantId => ({
        participantId,
        amountCents: totalCents / sharers.length,
      })),
    }
  }

  const mayaToAlex = () => ({ fromId: mayaId, toId: alexId })

  function markPaid(token) {
    return api(
      'post',
      `/api/events/${event.id}/payments/mark-paid`,
      token,
    ).send(mayaToAlex())
  }

  function confirm(token) {
    return api('post', `/api/events/${event.id}/payments/confirm`, token).send(
      mayaToAlex(),
    )
  }

  function close(token) {
    return api('post', `/api/events/${event.id}/close`, token)
  }

  // drop the connection and open a new one, like a server restart
  async function restart() {
    await mongoose.disconnect()
    await connectTestDatabase()
  }

  beforeEach(async () => {
    alexToken = await signUp('alex')
    mayaToken = await signUp('maya')
    const created = await api('post', '/api/events', alexToken).send({
      name: 'Lisbon trip',
    })
    expect(created, 'create event').to.have.status(201)
    event = created.body

    const joined = await api(
      'post',
      `/api/invites/${event.inviteCode}/join`,
    ).send({ name: 'Maya' })
    expect(joined, 'join').to.have.status(201)
    mayaId = joined.body.id
    // no route links an account to a participant yet, so link Maya's here
    const maya = await User.findOne({ email: email('maya') })
    await Event.updateOne(
      { _id: event.id, 'participants._id': mayaId },
      { $set: { 'participants.$.user': maya._id } },
    )

    const people = await api(
      'get',
      `/api/events/${event.id}/participants`,
      alexToken,
    )
    alexId = people.body.participants[0].id

    // Alex paid $60 for both, so Maya owes Alex $30
    const saved = await api(
      'post',
      `/api/events/${event.id}/receipts`,
      alexToken,
    ).send(equalReceipt('Time Out Market', alexId, [alexId, mayaId], 6000))
    expect(saved, 'save receipt').to.have.status(201)
  })

  afterEach(async () => {
    const users = await User.find({ email: /@settle-flow\.test$/ })
    const events = await Event.find({
      organizer: { $in: users.map(user => user._id) },
    })
    const eventIds = events.map(item => item._id)
    await SettlementPayment.deleteMany({ eventId: { $in: eventIds } })
    await Receipt.deleteMany({ eventId: { $in: eventIds } })
    await Event.deleteMany({ _id: { $in: eventIds } })
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } })
  })

  it('keeps a settled and closed event closed after the app restarts', async () => {
    expect(await markPaid(mayaToken), 'mark paid').to.have.status(200)
    expect(await confirm(alexToken), 'confirm').to.have.status(200)
    const closed = await close(alexToken)
    expect(closed, 'close').to.have.status(200)
    expect(closed.body.status).to.equal('closed')
    const closedAt = closed.body.closedAt
    // a real time, so the checks after the restart cannot pass on an empty one
    expect(new Date(closedAt).toISOString()).to.equal(closedAt)

    await restart()

    // Settle up still shows the payment as settled
    const plan = await api(
      'get',
      `/api/events/${event.id}/settlement`,
      alexToken,
    )
    expect(plan).to.have.status(200)
    expect(plan.body.all).to.deep.equal([
      { ...mayaToAlex(), amountCents: 3000, status: 'confirmed' },
    ])

    // the event is still closed, with the time it was closed
    const details = await api('get', `/api/events/${event.id}`, mayaToken)
    expect(details).to.have.status(200)
    expect(details.body).to.include({ status: 'closed', closedAt })

    // My Events lists it as a past event, with its people and total
    const list = await api('get', '/api/events', alexToken)
    expect(list).to.have.status(200)
    expect(list.body).to.deep.equal([
      {
        id: event.id,
        name: 'Lisbon trip',
        status: 'closed',
        startDate: null,
        endDate: null,
        closedAt,
        participantCount: 2,
        totalCents: 6000,
      },
    ])

    // its receipts are still there
    const receipts = await api(
      'get',
      `/api/events/${event.id}/receipts`,
      alexToken,
    )
    expect(receipts).to.have.status(200)
    expect(receipts.body.map(receipt => receipt.merchant)).to.deep.equal([
      'Time Out Market',
    ])

    // and nothing more can change in it
    const closedError = { error: 'This event is closed.' }
    const again = await markPaid(mayaToken)
    expect(again).to.have.status(409)
    expect(again.body).to.deep.equal(closedError)
    const confirmAgain = await confirm(alexToken)
    expect(confirmAgain).to.have.status(409)
    expect(confirmAgain.body).to.deep.equal(closedError)
    const newReceipt = await api(
      'post',
      `/api/events/${event.id}/receipts`,
      alexToken,
    ).send(equalReceipt('Dinner', alexId, [alexId, mayaId], 4000))
    expect(newReceipt).to.have.status(409)
    expect(newReceipt.body).to.deep.equal(closedError)
    expect(await Receipt.countDocuments({ eventId: event.id })).to.equal(1)
  })

  it('does not close while a payment is pending, also after a restart', async () => {
    expect(await markPaid(mayaToken), 'mark paid').to.have.status(200)
    const res = await close(alexToken)

    expect(res).to.have.status(409)
    expect(res.body.error).to.equal(
      'All payments must be confirmed before closing this event.',
    )

    await restart()

    const details = await api('get', `/api/events/${event.id}`, alexToken)
    expect(details.body.status).to.equal('active')
    expect(details.body.closedAt).to.equal(null)
    const plan = await api(
      'get',
      `/api/events/${event.id}/settlement`,
      alexToken,
    )
    expect(plan.body.all).to.deep.equal([
      { ...mayaToAlex(), amountCents: 3000, status: 'pending' },
    ])
  })
})
