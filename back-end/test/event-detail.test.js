import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'

import mongoose from 'mongoose'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import User from '../models/User.js'

use(chaiHttp)

describe('GET /api/events/:eventId', () => {
  it('returns the details for a known event', async () => {
    const res = await request.execute(app).get('/api/events/evt_lisbon')

    expect(res).to.have.status(200)
    expect(res).to.be.json
    expect(res.body.id).to.equal('evt_lisbon')
    expect(res.body).to.have.property('participants')
    expect(res.body).to.have.property('receipts')
    expect(res.body).to.have.property('balances')
    expect(res.body).to.have.property('settlement')
  })

  it('returns 404 for an unknown event', async () => {
    const res = await request.execute(app).get('/api/events/does-not-exist')

    expect(res).to.have.status(404)
    expect(res).to.be.json
    expect(res.body).to.have.property('error')
  })
})

describe('Saved event details', () => {
  let owner
  let member
  let outsider
  let event

  before(async () => {
    owner = await User.create({
      email: 'owner@event-details.test',
      password: 'test-password',
    })
    member = await User.create({
      email: 'member@event-details.test',
      password: 'test-password',
    })
    outsider = await User.create({
      email: 'outsider@event-details.test',
      password: 'test-password',
    })

    event = await Event.create({
      name: 'Saved dinner',
      organizer: owner._id,
      inviteCode: 'saved-dinner-191',
      participants: [
        { name: 'Alex', role: 'organizer', user: owner._id },
        { name: 'Maya', user: member._id },
        { name: 'Guest' },
      ],
    })

    const alex = event.participants[0]._id
    const maya = event.participants[1]._id
    await Receipt.create({
      eventId: event._id,
      merchant: 'Dinner',
      date: '2026-12-09',
      totalCents: 1000,
      payerId: alex,
      split: 'equal',
      shares: [
        { participantId: alex, amountCents: 500 },
        { participantId: maya, amountCents: 500 },
      ],
    })
  })

  function getEvent(user, id) {
    return request
      .execute(app)
      .get('/api/events/' + id)
      .set('Authorization', 'JWT ' + user.generateJWT())
  }

  it('returns saved participants, receipts, and balances to the organizer', async () => {
    const res = await getEvent(owner, event.id)

    expect(res).to.have.status(200)
    expect(res.body.id).to.equal(event.id)
    expect(res.body.name).to.equal('Saved dinner')
    expect(res.body.participants).to.have.lengthOf(3)
    expect(res.body.participants[2]).not.to.have.property('returnToken')
    expect(res.body.receipts[0].totalCents).to.equal(1000)
    expect(res.body.balances[0].netCents).to.equal(500)
    expect(res.body.settlement).to.deep.equal({ all: [], fewest: [] })
    expect(res.body.settlementReady).to.equal(false)
  })

  it('lets a signed-in event member view the details', async () => {
    const res = await getEvent(member, event.id)
    expect(res).to.have.status(200)
  })

  it('requires sign-in for a saved event', async () => {
    const res = await request.execute(app).get('/api/events/' + event.id)
    expect(res).to.have.status(401)
  })

  it('does not show another organizer the people, receipts, or settlement', async () => {
    for (const page of ['/participants', '/receipts', '/settlement']) {
      const res = await getEvent(outsider, event.id + page)
      expect(res).to.have.status(404)
    }
  })

  it('does not let another organizer close the event', async () => {
    const res = await request
      .execute(app)
      .post('/api/events/' + event.id + '/close')
      .set('Authorization', 'JWT ' + outsider.generateJWT())

    expect(res).to.have.status(404)

    const saved = await Event.findById(event.id)
    expect(saved.status).to.equal('active')
  })

  it('returns 404 for an outsider and for a missing event', async () => {
    const hidden = await getEvent(outsider, event.id)
    const missing = await getEvent(owner, new mongoose.Types.ObjectId())
    expect(hidden).to.have.status(404)
    expect(missing).to.have.status(404)
  })
})
