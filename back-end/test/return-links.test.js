import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'

import mongoose from 'mongoose'
import Event from '../models/Event.js'

use(chaiHttp)

describe('GET /api/return-links/:token', () => {
  it('returns the event and participant for a valid token', async () => {
    const res = await request.execute(app).get('/api/return-links/maya-7Q2K')

    expect(res).to.have.status(200)
    expect(res.body).to.have.property('eventId', 'evt_lisbon')
    expect(res.body).to.have.property('participantId', 'p_maya')
  })

  it('returns 404 for an unknown token', async () => {
    const res = await request
      .execute(app)
      .get('/api/return-links/not-a-real-token')

    expect(res).to.have.status(404)
    expect(res.body).to.have.property('error')
  })
})

describe('GET /api/events/:eventId/participants/:participantId/return-link', () => {
  it('returns the personal link for the matching participant and event', async () => {
    const res = await request
      .execute(app)
      .get('/api/events/evt_lisbon/participants/p_maya/return-link')

    expect(res).to.have.status(200)
    expect(res.body).to.have.property('token', 'maya-7Q2K')
  })

  it('returns 404 when the participant has no link for that event', async () => {
    const res = await request
      .execute(app)
      .get('/api/events/evt_7hq2xm/participants/p_maya/return-link')

    expect(res).to.have.status(404)
    expect(res.body).to.have.property('error')
  })
})

describe('Saved guest return links', () => {
  it('restores the same guest on separate requests without creating a participant', async () => {
    const event = await Event.create({
      name: 'Return link test',
      organizer: new mongoose.Types.ObjectId(),
      inviteCode: 'return-link-db-test',
      participants: [{ name: 'Maya', role: 'member' }],
    })
    const guest = event.participants[0]
    const path = '/api/return-links/' + encodeURIComponent(guest.returnToken)
    const expected = {
      eventId: event.id,
      eventName: 'Return link test',
      participantId: guest.id,
      participantName: 'Maya',
    }

    const first = await request.execute(app).get(path)
    const second = await request.execute(app).get(path)

    expect(first).to.have.status(200)
    expect(second).to.have.status(200)
    expect(first.body).to.deep.equal(expected)
    expect(second.body).to.deep.equal(expected)
    expect(first.headers['cache-control']).to.equal('no-store')

    const saved = await Event.findById(event.id)
    expect(saved.participants).to.have.lengthOf(1)
  })

  it('does not use an old guest link to restore a signed-in account', async () => {
    const organizer = new mongoose.Types.ObjectId()
    await Event.create({
      name: 'Account return link test',
      organizer,
      inviteCode: 'account-return-link-test',
      participants: [
        {
          name: 'Organizer',
          role: 'organizer',
          user: organizer,
          returnTokenAliases: ['old-guest-link-test'],
        },
      ],
    })

    const res = await request
      .execute(app)
      .get('/api/return-links/old-guest-link-test')
    expect(res).to.have.status(404)
  })
})
