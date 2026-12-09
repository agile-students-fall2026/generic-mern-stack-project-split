import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'
import Event from '../models/Event.js'
import User from '../models/User.js'

use(chaiHttp)

describe('POST /api/events/:eventId/participants/:participantId/rename (saved)', () => {
  let alex, maya, stranger, lisbon, porto, sam, jordan

  // every account these tests make uses this domain, so cleanup only removes them
  beforeEach(async () => {
    ;[alex, maya, stranger] = await Promise.all(
      ['alex', 'maya', 'stranger'].map(name =>
        User.create({
          email: `${name}@rename.test`,
          password: 'correct horse',
        }),
      ),
    )
    lisbon = await Event.create({
      name: 'Lisbon trip',
      organizer: alex._id,
      inviteCode: 'lis-RENAME',
      participants: [
        { name: 'Alex', user: alex._id, role: 'organizer' },
        { name: 'Maya', user: maya._id },
        { name: 'Sam' },
      ],
    })
    porto = await Event.create({
      name: 'Porto weekend',
      organizer: stranger._id,
      inviteCode: 'por-RENAME',
      participants: [
        { name: 'Stranger', user: stranger._id, role: 'organizer' },
        { name: 'Jordan' },
      ],
    })
    sam = lisbon.participants[2]
    jordan = porto.participants[1]
  })

  afterEach(async () => {
    await Event.deleteMany({ inviteCode: /-RENAME$/ })
    await User.deleteMany({ email: /@rename\.test$/ })
  })

  function rename(eventId, participantId, body, user) {
    const req = request
      .execute(app)
      .post(`/api/events/${eventId}/participants/${participantId}/rename`)
    if (user) req.set('Authorization', `JWT ${user.generateJWT()}`)
    return body === undefined ? req : req.send(body)
  }

  // what the People screen loads after a refresh
  async function peopleAfterRefresh(user = alex) {
    const res = await request
      .execute(app)
      .get(`/api/events/${lisbon.id}/participants`)
      .set('Authorization', `JWT ${user.generateJWT()}`)
    return res.body.participants
  }

  it('replies with the participant under the new name', async () => {
    const res = await rename(lisbon.id, sam.id, { name: 'Sam Kim' }, alex)

    expect(res).to.have.status(200)
    expect(res).to.be.json
    expect(res.body).to.deep.equal({
      id: sam.id,
      name: 'Sam Kim',
      userId: null,
      role: 'member',
      joinedAt: sam.joinedAt,
    })
  })

  it('keeps the new name after a refresh', async () => {
    await rename(lisbon.id, sam.id, { name: 'Sam Kim' }, alex)
    const people = await peopleAfterRefresh()

    expect(people.map(person => person.name)).to.deep.equal([
      'Alex',
      'Maya',
      'Sam Kim',
    ])
  })

  it('saves the trimmed name', async () => {
    await rename(lisbon.id, sam.id, { name: '  Sam Kim  ' }, alex)
    const saved = await Event.findById(lisbon.id)

    expect(saved.participants.id(sam.id).name).to.equal('Sam Kim')
  })

  it('changes only the name of the intended participant', async () => {
    await rename(lisbon.id, sam.id, { name: 'Sam Kim' }, alex)
    const saved = await Event.findById(lisbon.id)
    const savedSam = saved.participants.id(sam.id)

    expect(saved.participants[1].name).to.equal('Maya')
    expect(savedSam.role).to.equal('member')
    // the guest's return link still works
    expect(savedSam.returnToken).to.equal(sam.returnToken)
  })

  it('can rename a participant who has an account', async () => {
    await rename(
      lisbon.id,
      lisbon.participants[1].id,
      { name: 'Maya L.' },
      alex,
    )
    const people = await peopleAfterRefresh(maya)

    expect(people[1].name).to.equal('Maya L.')
  })

  for (const [label, body, message] of [
    ['is empty', { name: '' }, 'Enter a name.'],
    ['is only spaces', { name: '   ' }, 'Enter a name.'],
    ['is missing', {}, 'Enter a name.'],
    ['is not text', { name: 42 }, 'Enter a name.'],
    ['is not sent', undefined, 'Enter a name.'],
    [
      'is over 50 characters',
      { name: 'S'.repeat(51) },
      'Name must be at most 50 characters.',
    ],
  ]) {
    it(`responds with 400 and saves nothing when the name ${label}`, async () => {
      const res = await rename(lisbon.id, sam.id, body, alex)
      const people = await peopleAfterRefresh()

      expect(res).to.have.status(400)
      expect(res.body.error).to.equal(message)
      expect(people[2].name).to.equal('Sam')
    })
  }

  it('accepts a name of exactly 50 characters', async () => {
    const res = await rename(lisbon.id, sam.id, { name: 'S'.repeat(50) }, alex)

    expect(res).to.have.status(200)
  })

  it('responds with 403 when a participant who is not the organizer renames', async () => {
    const res = await rename(lisbon.id, sam.id, { name: 'Sam Kim' }, maya)
    const people = await peopleAfterRefresh()

    expect(res).to.have.status(403)
    expect(res.body.error).to.equal('Only the organizer can rename people.')
    expect(people[2].name).to.equal('Sam')
  })

  it('responds with 404 for an event the user is not in', async () => {
    const res = await rename(porto.id, jordan.id, { name: 'J' }, alex)
    const saved = await Event.findById(porto.id)

    expect(res).to.have.status(404)
    expect(res.body.error).to.equal('Event not found.')
    expect(saved.participants[1].name).to.equal('Jordan')
  })

  it('responds with 404 for a participant from another event', async () => {
    const res = await rename(lisbon.id, jordan.id, { name: 'J' }, alex)
    const saved = await Event.findById(porto.id)

    expect(res).to.have.status(404)
    expect(res.body.error).to.equal('Participant not found.')
    expect(saved.participants[1].name).to.equal('Jordan')
  })

  it('responds with 404 for a participant id that is not a MongoDB id', async () => {
    const res = await rename(lisbon.id, 'p_sam', { name: 'Sam Kim' }, alex)

    expect(res).to.have.status(404)
    expect(res.body.error).to.equal('Participant not found.')
  })

  it('responds with 401 without a sign in token', async () => {
    const res = await rename(lisbon.id, sam.id, { name: 'Sam Kim' })

    expect(res).to.have.status(401)
    expect(res.body.error).to.equal('Sign in to continue.')
  })
})