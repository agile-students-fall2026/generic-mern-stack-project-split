import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import SettlementPayment from '../models/SettlementPayment.js'
import User from '../models/User.js'

use(chaiHttp)

describe('Guest payment confirmation', () => {
  let organizer, event, alex, maya, sam, path

  beforeEach(async () => {
    organizer = await User.create({
      email: 'alex@guest-confirm.test',
      password: 'correct horse',
    })
    event = await Event.create({
      name: 'Dinner',
      organizer: organizer._id,
      inviteCode: 'guest-confirm',
      participants: [
        { name: 'Alex', user: organizer._id, role: 'organizer' },
        { name: 'Maya' },
        { name: 'Sam' },
      ],
    })
    ;[alex, maya, sam] = event.participants
    path = `/api/events/${event.id}`
    // Maya is a guest who paid $60 for herself and Alex.
    await Receipt.create({
      eventId: event._id,
      merchant: 'Dinner',
      date: '2026-12-01',
      totalCents: 6000,
      payerId: maya._id,
      split: 'equal',
      shares: [alex, maya].map(person => ({
        participantId: person._id,
        amountCents: 3000,
      })),
    })
  })

  afterEach(async () => {
    await SettlementPayment.deleteMany({ eventId: event._id })
    await Receipt.deleteMany({ eventId: event._id })
    await Event.deleteOne({ _id: event._id })
    await User.deleteOne({ _id: organizer._id })
  })

  function asOrganizer(action) {
    return request
      .execute(app)
      .post(path + action)
      .set('Authorization', `JWT ${organizer.generateJWT()}`)
  }

  function markPaid() {
    return asOrganizer('/payments/mark-paid').send({
      fromId: alex.id,
      toId: maya.id,
      amountCents: 3000,
    })
  }

  function view(guest) {
    return request
      .execute(app)
      .get(path + '/guest-settlement')
      .set('X-Guest-Return-Token', guest.returnToken)
  }

  function confirm(guest, amountCents = 3000) {
    return request
      .execute(app)
      .post(path + '/guest-settlement/confirm')
      .set('X-Guest-Return-Token', guest.returnToken)
      .send({ fromId: alex.id, amountCents })
  }

  it('lets the guest confirm once and the organizer close after confirmation', async () => {
    expect(await markPaid()).to.have.status(200)
    const res = await view(maya)
    expect(res.body.incoming).to.deep.equal([
      {
        fromId: alex.id,
        payerName: 'Alex',
        amountCents: 3000,
        status: 'pending',
      },
    ])
    expect(await asOrganizer('/close')).to.have.status(409)
    expect(await confirm(maya)).to.have.status(200)
    expect(await confirm(maya)).to.have.status(409)
    expect((await view(maya)).body.incoming[0].status).to.equal('confirmed')
    expect(await asOrganizer('/close')).to.have.status(200)
  })

  it('keeps the payment private and rejects an unrelated or invalid guest link', async () => {
    await markPaid()
    expect((await view(sam)).body.incoming).to.deep.equal([])
    expect(await confirm(sam)).to.have.status(404)
    expect(await confirm({ returnToken: 'invalid' })).to.have.status(404)
    expect((await view(maya)).body.incoming[0].status).to.equal('pending')
  })

  it('rejects unpaid, changed and closed payments without confirming them', async () => {
    expect(await confirm(maya)).to.have.status(409)
    await markPaid()
    expect(await confirm(maya, 2500)).to.have.status(409)
    await Event.updateOne({ _id: event._id }, { status: 'closed' })
    expect(await confirm(maya)).to.have.status(409)
    expect((await view(maya)).body.incoming[0].status).to.equal('pending')
  })
})
