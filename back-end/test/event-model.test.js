import { expect } from 'chai'
import mongoose from 'mongoose'
import Event from '../models/Event.js'

describe('Event model', () => {
  const organizer = new mongoose.Types.ObjectId()

  // the unique invite code index must exist before the duplicate test
  before(() => Event.init())
  afterEach(() => Event.deleteMany({ organizer }))

  it('saves a new event and reads it back', async () => {
    const event = await Event.create({
      name: '  Porto weekend ',
      organizer,
      inviteCode: 'por-TEST',
      startDate: '2026-11-06',
      endDate: '2026-11-08',
    })
    const found = await Event.findById(event._id)
    expect(found.name).to.equal('Porto weekend')
    expect(found.organizer.toString()).to.equal(organizer.toString())
    expect(found.inviteCode).to.equal('por-TEST')
    expect(found.status).to.equal('active')
    expect(found.closedAt).to.equal(null)
  })

  it('requires a name, an organizer, and an invite code', async () => {
    const error = await Event.create({}).catch(error => error)
    expect(error.name).to.equal('ValidationError')
    expect(error.errors).to.have.keys('name', 'organizer', 'inviteCode')
  })

  for (const status of ['archived', null]) {
    it(`rejects the status ${status}`, async () => {
      const error = await Event.create({
        name: 'Porto weekend',
        organizer,
        inviteCode: 'por-TEST',
        status,
      }).catch(error => error)
      expect(error.name).to.equal('ValidationError')
      expect(error.errors).to.have.keys('status')
    })
  }

  it('rejects an invite code that another event uses', async () => {
    await Event.create({ name: 'Porto', organizer, inviteCode: 'por-TEST' })
    const error = await Event.create({
      name: 'Porto again',
      organizer,
      inviteCode: 'por-TEST',
    }).catch(error => error)
    // 11000 is MongoDB's duplicate key error
    expect(error.code).to.equal(11000)
  })

  it('gives JSON in the shape the front-end reads', async () => {
    const closedAt = new Date('2026-09-22T12:00:00.000Z')
    const event = await Event.create({
      name: 'Hudson Valley cabin',
      organizer,
      inviteCode: 'hud-TEST',
      status: 'closed',
      startDate: '2026-09-18',
      endDate: '2026-09-20',
      closedAt,
    })
    expect(JSON.parse(JSON.stringify(event))).to.deep.equal({
      id: event.id,
      name: 'Hudson Valley cabin',
      status: 'closed',
      organizerId: organizer.toString(),
      startDate: '2026-09-18',
      endDate: '2026-09-20',
      closedAt: '2026-09-22T12:00:00.000Z',
      inviteCode: 'hud-TEST',
    })
  })
})
