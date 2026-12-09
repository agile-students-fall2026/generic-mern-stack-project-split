import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import mongoose from 'mongoose'
import app from '../app.js'
import Event from '../models/Event.js'
import User from '../models/User.js'

use(chaiHttp)

describe('GET /api/events/:eventId/participants', () => {
  let alex, maya, stranger, lisbon, porto

  // every account these tests make uses this domain, so cleanup only removes them
  beforeEach(async () => {
    ;[alex, maya, stranger] = await Promise.all(
      ['alex', 'maya', 'stranger'].map(name =>
        User.create({
          email: `${name}@people.test`,
          password: 'correct horse',
        }),
      ),
    )
    lisbon = await Event.create({
      name: 'Lisbon trip',
      organizer: alex._id,
      inviteCode: 'lis-PEOPLE',
      participants: [
        { name: 'Alex', user: alex._id, role: 'organizer' },
        { name: 'Maya', user: maya._id },
        { name: 'Sam' },
      ],
    })
    // a second event with a guest, which must never show up in Lisbon's list
    porto = await Event.create({
      name: 'Porto weekend',
      organizer: stranger._id,
      inviteCode: 'por-PEOPLE',
      participants: [
        { name: 'Stranger', user: stranger._id, role: 'organizer' },
        { name: 'Jordan' },
      ],
    })
  })

  afterEach(async () => {
    await Event.deleteMany({ inviteCode: /-PEOPLE$/ })
    await User.deleteMany({ email: /@people\.test$/ })
  })

  function getPeople(eventId, user) {
    const req = request.execute(app).get(`/api/events/${eventId}/participants`)
    return user ? req.set('Authorization', `JWT ${user.generateJWT()}`) : req
  }

  it('gives the organizer the event and its people', async () => {
    const res = await getPeople(lisbon.id, alex)

    expect(res).to.have.status(200)
    expect(res).to.be.json
    expect(res.body.id).to.equal(lisbon.id)
    expect(res.body.name).to.equal('Lisbon trip')
    expect(res.body.status).to.equal('active')
    expect(res.body.viewerIsOrganizer).to.equal(true)
    expect(res.body.viewerParticipantId).to.equal(lisbon.participants[0].id)
    expect(res.body.participants.map(person => person.name)).to.deep.equal([
      'Alex',
      'Maya',
      'Sam',
    ])
  })

  it('gives each person in the shape the People screen reads', async () => {
    const res = await getPeople(lisbon.id, alex)
    const sam = lisbon.participants[2]

    expect(res.body.participants[2]).to.deep.equal({
      id: sam.id,
      name: 'Sam',
      userId: null,
      role: 'member',
      joinedAt: sam.joinedAt,
    })
    expect(res.body.participants[0].userId).to.equal(alex.id)
  })

  it('never sends a guest return token', async () => {
    const res = await getPeople(lisbon.id, alex)

    expect(JSON.stringify(res.body)).to.not.include(
      lisbon.participants[2].returnToken,
    )
  })

  it('lets a participant with an account see the list too', async () => {
    const res = await getPeople(lisbon.id, maya)

    expect(res).to.have.status(200)
    expect(res.body.participants).to.have.lengthOf(3)
    expect(res.body.viewerIsOrganizer).to.equal(false)
    expect(res.body.viewerParticipantId).to.equal(lisbon.participants[1].id)
  })

  it("only lists this event's people", async () => {
    const res = await getPeople(lisbon.id, alex)
    const names = res.body.participants.map(person => person.name)

    expect(names).to.not.include('Jordan')
    expect(names).to.not.include('Stranger')
  })

  it("responds with 404 for an event the user isn't in", async () => {
    const res = await getPeople(porto.id, alex)

    expect(res).to.have.status(404)
    expect(res.body).to.deep.equal({ error: 'Event not found.' })
  })

  it('responds with 404 for an event that does not exist', async () => {
    const res = await getPeople(new mongoose.Types.ObjectId(), alex)

    expect(res).to.have.status(404)
    expect(res.body.error).to.equal('Event not found.')
  })

  it('responds with 404 for an id that is not a database id', async () => {
    const res = await getPeople('evt_lisbon', alex)

    expect(res).to.have.status(404)
    expect(res.body.error).to.equal('Event not found.')
  })

  it('responds with 401 when no one is signed in', async () => {
    const res = await getPeople(lisbon.id)

    expect(res).to.have.status(401)
    expect(res.body.error).to.equal('Sign in to continue.')
  })
})
