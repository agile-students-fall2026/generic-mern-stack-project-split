import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'

import Event from '../models/Event.js'
import User from '../models/User.js'

use(chaiHttp)

describe('GET /api/invites/:code', () => {
  it('returns the event and organizer for a valid invite', async () => {
    const res = await request.execute(app).get('/api/invites/lis-9K2D')

    expect(res).to.have.status(200)

    expect(res.body).to.have.property('eventName', 'Lisbon trip')

    expect(res.body).to.have.property('organizerName', 'Alex')
  })

  it('returns 404 for an unknown invite', async () => {
    const res = await request.execute(app).get('/api/invites/not-a-real-code')

    expect(res).to.have.status(404)
    expect(res.body).to.have.property('error')
  })
})

describe('POST /api/invites/:code/join', () => {
  it('returns the participant and return token for the invited event', async () => {
    const res = await request
      .execute(app)
      .post('/api/invites/por-4F7P/join')
      .send({
        name: ' Test Guest ',
      })

    expect(res).to.have.status(201)

    expect(res.body).to.have.property('name', 'Test Guest')

    expect(res.body).to.have.property('eventId', 'evt_7hq2xm')

    expect(res.body).to.have.property('returnToken', 'maya-7Q2K')
  })

  it('returns 400 without a name', async () => {
    const res = await request
      .execute(app)
      .post('/api/invites/por-4F7P/join')
      .send({})

    expect(res).to.have.status(400)

    expect(res.body).to.have.property('error')
  })

  it('returns 404 for an unknown invite', async () => {
    const res = await request
      .execute(app)
      .post('/api/invites/not-a-real-code/join')
      .send({
        name: 'Test Guest',
      })

    expect(res).to.have.status(404)

    expect(res.body).to.have.property('error')
  })
})

describe('Invitations for saved events', () => {
  let openEvent

  before(async () => {
    const organizer = await User.create({
      email: 'invite-organizer@example.com',
      name: 'Casey',
      password: 'test-password',
    })

    openEvent = await Event.create({
      name: 'Saved picnic',
      organizer: organizer._id,
      inviteCode: 'saved-picnic-192',
    })

    await Event.create({
      name: 'Closed picnic',
      organizer: organizer._id,
      inviteCode: 'closed-picnic-192',
      status: 'closed',
    })
  })

  it('returns only the invitation details for the matching saved event', async () => {
    const res = await request.execute(app).get('/api/invites/saved-picnic-192')

    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal({
      code: 'saved-picnic-192',
      eventId: openEvent.id,
      eventName: 'Saved picnic',
      organizerName: 'Casey',
    })
  })

  it('rejects both looking up and joining a closed event', async () => {
    const path = '/api/invites/closed-picnic-192'
    const lookup = await request.execute(app).get(path)
    const join = await request
      .execute(app)
      .post(path + '/join')
      .send({ name: 'Guest' })

    expect(lookup).to.have.status(409)
    expect(join).to.have.status(409)
  })

  it('rejects a guest name that is too long', async () => {
    const res = await request
      .execute(app)
      .post('/api/invites/saved-picnic-192/join')
      .send({ name: 'x'.repeat(51) })

    expect(res).to.have.status(400)
  })

  it('saves the guest and returns their saved ID and return token', async () => {
    const res = await request
      .execute(app)
      .post('/api/invites/saved-picnic-192/join')
      .send({ name: '  Maya Guest  ' })

    expect(res).to.have.status(201)

    expect(res.body).to.include({
      eventId: openEvent.id,
      name: 'Maya Guest',
      userId: null,
      role: 'member',
    })

    expect(res.body.returnToken).to.be.a('string').that.is.not.empty

    const savedEvent = await Event.findById(openEvent.id)
    const savedGuest = savedEvent.participants.id(res.body.id)

    expect(savedEvent.participants).to.have.lengthOf(1)
    expect(savedGuest.name).to.equal('Maya Guest')
    expect(savedGuest.returnToken).to.equal(res.body.returnToken)
  })
})
