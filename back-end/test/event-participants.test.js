import { expect } from 'chai'
import mongoose from 'mongoose'
import Event from '../models/Event.js'

describe('Event participants', () => {
  const organizer = new mongoose.Types.ObjectId()

  before(() => Event.init())
  afterEach(() => Event.deleteMany({ organizer }))

  function createEvent(participants, inviteCode = 'ppl-TEST') {
    return Event.create({
      name: 'Lisbon trip',
      organizer,
      inviteCode,
      participants,
    })
  }

  it('saves participants with the event and reads them back', async () => {
    const event = await createEvent([
      { name: 'Alex', user: organizer, role: 'organizer' },
      { name: '  Maya ' },
    ])
    const found = await Event.findById(event._id)

    expect(found.participants).to.have.lengthOf(2)
    expect(found.participants[0].role).to.equal('organizer')
    expect(found.participants[1].name).to.equal('Maya')
    expect(found.participants[1].role).to.equal('member')
  })

  it('starts a new event with no participants', async () => {
    const event = await createEvent(undefined)

    expect(event.participants).to.deep.equal([])
  })

  it('gives each guest a different return token', async () => {
    const event = await createEvent([{ name: 'Maya' }, { name: 'Sam' }])
    const [maya, sam] = event.participants

    expect(maya.returnToken).to.be.a('string').with.lengthOf(16)
    expect(sam.returnToken).to.not.equal(maya.returnToken)
  })

  it('gives no return token to someone with an account', async () => {
    const event = await createEvent([
      { name: 'Alex', user: organizer, role: 'organizer' },
    ])

    expect(event.participants[0].returnToken).to.equal(undefined)
  })

  it('keeps the same return token after saving and reading again', async () => {
    const event = await createEvent([{ name: 'Maya' }])
    const token = event.participants[0].returnToken
    const found = await Event.findById(event._id)

    expect(found.participants[0].returnToken).to.equal(token)
  })

  it('records the day someone joined', async () => {
    const event = await createEvent([{ name: 'Maya' }])

    expect(event.participants[0].joinedAt).to.match(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('requires a name', async () => {
    const error = await createEvent([{ name: '  ' }]).catch(error => error)

    expect(error.name).to.equal('ValidationError')
    expect(error.errors).to.have.property('participants.0.name')
  })

  it('rejects an unknown role', async () => {
    const error = await createEvent([{ name: 'Maya', role: 'admin' }]).catch(
      error => error,
    )

    expect(error.name).to.equal('ValidationError')
    expect(error.errors).to.have.property('participants.0.role')
  })

  it('rejects an organizer without an account', async () => {
    const error = await createEvent([
      { name: 'Alex', role: 'organizer' },
    ]).catch(error => error)

    expect(error.errors['participants.0.role'].message).to.equal(
      'The organizer needs an account.',
    )
  })

  it('gives participant JSON in the shape the front-end reads', async () => {
    const event = await createEvent([
      { name: 'Alex', user: organizer, role: 'organizer' },
      { name: 'Maya' },
    ])
    const [alex, maya] = event.participants

    expect(JSON.parse(JSON.stringify(event.participants))).to.deep.equal([
      {
        id: alex.id,
        name: 'Alex',
        userId: organizer.toString(),
        role: 'organizer',
        joinedAt: alex.joinedAt,
      },
      {
        id: maya.id,
        name: 'Maya',
        userId: null,
        role: 'member',
        joinedAt: maya.joinedAt,
      },
    ])
  })

  it('leaves participants out of the event JSON, as before', async () => {
    const event = await createEvent([{ name: 'Maya' }])

    expect(JSON.parse(JSON.stringify(event))).to.not.have.property(
      'participants',
    )
  })

  it('finds the event and guest for a return token', async () => {
    const event = await createEvent([{ name: 'Maya' }, { name: 'Sam' }])
    const sam = event.participants[1]

    const found = await Event.findByReturnToken(sam.returnToken)

    expect(found.event.id).to.equal(event.id)
    expect(found.participant.id).to.equal(sam.id)
    expect(found.participant.name).to.equal('Sam')
  })

  it('finds the right event when several events have guests', async () => {
    await createEvent([{ name: 'Maya' }], 'ppl-ONE')
    const other = await createEvent([{ name: 'Jordan' }], 'ppl-TWO')

    const found = await Event.findByReturnToken(
      other.participants[0].returnToken,
    )

    expect(found.event.id).to.equal(other.id)
    expect(found.participant.name).to.equal('Jordan')
  })

  for (const token of ['no-such-token', '', undefined]) {
    it(`finds nothing for the token ${JSON.stringify(token)}`, async () => {
      await createEvent([{ name: 'Maya' }])

      expect(await Event.findByReturnToken(token)).to.equal(null)
    })
  }
})