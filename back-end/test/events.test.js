import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import User from '../models/User.js'

process.env.NODE_ENV = 'test'
use(chaiHttp)

describe('GET /api/events', () => {
  let user
  let other
  let token

  before(async () => {
    user = await User.create({
      email: 'sam@my-events.test',
      password: 'correct horse',
    })
    other = await User.create({
      email: 'kim@my-events.test',
      password: 'correct horse',
    })
    token = user.generateJWT()
    await Event.create({
      name: "Kim's trip",
      organizer: other._id,
      inviteCode: 'kim-TEST',
    })
  })

  after(async () => {
    await Event.deleteMany({ organizer: { $in: [user._id, other._id] } })
    await User.deleteMany({ _id: { $in: [user._id, other._id] } })
  })

  function getEvents() {
    return request
      .execute(app)
      .get('/api/events')
      .set('Authorization', `JWT ${token}`)
  }

  it('responds with 401 without a token', async () => {
    const res = await request.execute(app).get('/api/events')
    expect(res).to.have.status(401)
    expect(res.body.error).to.equal('Sign in to continue.')
  })

  it('returns an event created earlier, with the fields My Events shows', async () => {
    const created = await request
      .execute(app)
      .post('/api/events')
      .set('Authorization', `JWT ${token}`)
      .send({ name: 'Ski trip' })

    const res = await getEvents()
    expect(res).to.have.status(200)
    expect(res).to.be.json
    expect(res.body).to.deep.equal([
      {
        id: created.body.id,
        name: 'Ski trip',
        status: 'active',
        startDate: null,
        endDate: null,
        closedAt: null,
        participantCount: 1,
        totalCents: 0,
      },
    ])
  })

  it('counts the people in an event and adds up its receipts', async () => {
    const event = await Event.create({
      name: 'Lake house',
      organizer: user._id,
      inviteCode: 'lak-TEST',
      participants: [
        { name: 'Sam', user: user._id, role: 'organizer' },
        { name: 'Maya' },
        { name: 'Jordan' },
      ],
    })
    const [sam, maya] = event.participants
    const receipt = {
      eventId: event._id,
      merchant: 'Groceries',
      date: '2026-11-25',
      payerId: sam._id,
      split: 'equal',
    }
    await Receipt.create([
      {
        ...receipt,
        totalCents: 1000,
        shares: [
          { participantId: sam._id, amountCents: 500 },
          { participantId: maya._id, amountCents: 500 },
        ],
      },
      {
        ...receipt,
        totalCents: 250,
        shares: [{ participantId: maya._id, amountCents: 250 }],
      },
    ])

    try {
      const res = await getEvents()
      const listed = res.body.find(item => item.id === event.id)
      expect(listed).to.include({ participantCount: 3, totalCents: 1250 })
    } finally {
      await Receipt.deleteMany({ eventId: event._id })
    }
  })

  it("leaves out another organizer's events", async () => {
    const res = await getEvents()
    expect(res.body.map(event => event.name)).to.not.include("Kim's trip")
  })

  describe('past events', () => {
    before(async () => {
      await Event.create([
        { name: 'Lisbon trip', organizer: user._id, inviteCode: 'lis-TEST' },
        {
          name: 'Hudson Valley cabin',
          organizer: user._id,
          inviteCode: 'hud-TEST',
          status: 'closed',
          closedAt: new Date('2026-09-22T12:00:00.000Z'),
        },
        {
          name: 'Boston weekend',
          organizer: user._id,
          inviteCode: 'bos-TEST',
          status: 'closed',
          closedAt: new Date('2026-10-01T12:00:00.000Z'),
        },
        {
          name: "Kim's cabin",
          organizer: other._id,
          inviteCode: 'kmc-TEST',
          status: 'closed',
          closedAt: new Date('2026-09-25T12:00:00.000Z'),
        },
      ])
    })

    it('lists closed events with their closing time, newest first', async () => {
      const res = await getEvents()
      const past = res.body.filter(event => event.status === 'closed')
      expect(past.map(event => [event.name, event.closedAt])).to.deep.equal([
        ['Boston weekend', '2026-10-01T12:00:00.000Z'],
        ['Hudson Valley cabin', '2026-09-22T12:00:00.000Z'],
      ])
    })

    it('still lists the active events', async () => {
      const res = await getEvents()
      const active = res.body.find(event => event.name === 'Lisbon trip')
      expect(active).to.include({ status: 'active', closedAt: null })
    })

    it("leaves out another organizer's closed events", async () => {
      const res = await getEvents()
      expect(res.body.map(event => event.name)).to.not.include("Kim's cabin")
    })
  })
})

function makeReceipt() {
  return {
    merchant: 'Lunch',
    date: '2026-11-25',
    totalCents: 1000,
    payerId: 'p_alex',
    split: 'equal',
    photoUrl: null,
    shares: [
      { participantId: 'p_alex', amountCents: 500, percent: null },
      { participantId: 'p_maya', amountCents: 500, percent: null },
    ],
  }
}

it('returns 400 when the total is not a positive whole cent amount', async () => {
  const receipt = makeReceipt()
  receipt.totalCents = 1000.5
  const res = await request
    .execute(app)
    .post('/api/events/evt_lisbon/receipts')
    .send(receipt)
  expect(res).to.have.status(400)
})

it('returns 400 when the payer is not in the event', async () => {
  const receipt = makeReceipt()
  receipt.payerId = 'not-a-participant'
  const res = await request
    .execute(app)
    .post('/api/events/evt_lisbon/receipts')
    .send(receipt)
  expect(res).to.have.status(400)
})

it('returns 400 when a share belongs to a participant from another event', async () => {
  const receipt = makeReceipt()
  receipt.shares[1].participantId = 'p_cabin_priya'

  const res = await request
    .execute(app)
    .post('/api/events/evt_lisbon/receipts')
    .send(receipt)

  expect(res).to.have.status(400)
  expect(res.body.error).to.equal('Choose a participant from this event.')
})

it('returns 400 when the total is a string instead of a number', async () => {
  const receipt = makeReceipt()
  receipt.totalCents = '1000'

  const res = await request
    .execute(app)
    .post('/api/events/evt_lisbon/receipts')
    .send(receipt)

  expect(res).to.have.status(400)
})

it('returns 400 when nobody is included', async () => {
  const receipt = makeReceipt()
  receipt.shares = []
  const res = await request
    .execute(app)
    .post('/api/events/evt_lisbon/receipts')
    .send(receipt)
  expect(res).to.have.status(400)
})

it('returns 400 when the shares do not add up to the total', async () => {
  const receipt = makeReceipt()
  receipt.shares[1].amountCents = 499
  const res = await request
    .execute(app)
    .post('/api/events/evt_lisbon/receipts')
    .send(receipt)
  expect(res).to.have.status(400)
})

it('returns 404 when the event does not exist', async () => {
  const res = await request
    .execute(app)
    .post('/api/events/does-not-exist/receipts')
    .send(makeReceipt())
  expect(res).to.have.status(404)
})

describe('POST /api/events', () => {
  let user
  let token

  before(async () => {
    user = await User.create({
      email: 'sam@create-event.test',
      password: 'correct horse',
    })
    token = user.generateJWT()
  })

  after(async () => {
    await Event.deleteMany({ organizer: user._id })
    await User.deleteOne({ _id: user._id })
  })

  function postEvent(body) {
    return request
      .execute(app)
      .post('/api/events')
      .set('Authorization', `JWT ${token}`)
      .send(body)
  }

  it('responds with 401 without a token', async () => {
    const res = await request
      .execute(app)
      .post('/api/events')
      .send({ name: 'Ski trip' })
    expect(res).to.have.status(401)
    expect(res.body.error).to.equal('Sign in to continue.')
  })

  it('saves the event for the organizer and replies with its invite code', async () => {
    const res = await postEvent({ name: '  Ski trip  ' })
    expect(res).to.have.status(201)
    expect(res).to.be.json
    // the name sent, trimmed
    expect(res.body).to.include({
      name: 'Ski trip',
      status: 'active',
      organizerId: user.id,
      participantCount: 1,
      totalCents: 0,
    })
    // three letters of the name and four characters that are easy to read aloud
    expect(res.body.inviteCode).to.match(/^ski-[A-HJ-NP-Z2-9]{4}$/)

    const saved = await Event.findById(res.body.id)
    expect(saved.organizer.toString()).to.equal(user.id)
    expect(saved.inviteCode).to.equal(res.body.inviteCode)
  })

  it('adds the organizer as the first person in the event', async () => {
    const res = await postEvent({ name: 'Ski trip' })
    const saved = await Event.findById(res.body.id)
    expect(saved.participants).to.have.lengthOf(1)
    // an account without a name is shown by the start of its email
    expect(saved.participants[0].name).to.equal('sam')
    expect(saved.participants[0].role).to.equal('organizer')
    expect(saved.participants[0].user.toString()).to.equal(user.id)
  })

  for (const [label, body] of [
    ['is missing', {}],
    ['is blank', { name: '   ' }],
    ['is not text', { name: 42 }],
  ]) {
    it(`responds with 400 when the name ${label}`, async () => {
      const res = await postEvent(body)
      expect(res).to.have.status(400)
      expect(res).to.be.json
      expect(res.body.error).to.equal('Enter a name for your event.')
    })
  }

  it('responds with 400 when the name is too long', async () => {
    const res = await postEvent({ name: 'a'.repeat(101) })
    expect(res).to.have.status(400)
    expect(res.body.error).to.be.a('string').that.is.not.empty
  })

  it('responds with 400 when no body is sent', async () => {
    const res = await request
      .execute(app)
      .post('/api/events')
      .set('Authorization', `JWT ${token}`)
    expect(res).to.have.status(400)
    expect(res.body.error).to.equal('Enter a name for your event.')
  })
})

describe('POST /api/events/evt_lisbon/receipts', () => {
  it('creates a receipt for an equal split', async () => {
    const res = await request
      .execute(app)
      .post('/api/events/evt_lisbon/receipts')
      .send({
        merchant: 'Lunch',
        date: '2026-11-25',
        totalCents: 1000,
        payerId: 'p_alex',
        split: 'equal',
        photoUrl: null,
        shares: [
          { participantId: 'p_alex', amountCents: 500, percent: null },
          { participantId: 'p_maya', amountCents: 500, percent: null },
        ],
      })

    expect(res).to.have.status(201)
    expect(res.body.id).to.be.a('string').that.is.not.empty
    expect(res.body.totalCents).to.equal(1000)
    expect(res.body.split).to.equal('equal')
  })
  it('creates a receipt for a percentage split', async () => {
    const res = await request
      .execute(app)
      .post('/api/events/evt_lisbon/receipts')
      .send({
        merchant: 'Lunch',
        date: '2026-11-25',
        totalCents: 1000,
        payerId: 'p_alex',
        split: 'percent',
        shares: [
          { participantId: 'p_alex', amountCents: 600, percent: 60 },
          { participantId: 'p_maya', amountCents: 400, percent: 40 },
        ],
      })

    expect(res).to.have.status(201)
    expect(res.body.split).to.equal('percent')
    expect(res.body.shares[0].percent).to.equal(60)
  })

  it('rejects a percentage outside 0 to 100', async () => {
    const res = await request
      .execute(app)
      .post('/api/events/evt_lisbon/receipts')
      .send({
        totalCents: 1000,
        payerId: 'p_alex',
        split: 'percent',
        shares: [
          { participantId: 'p_alex', amountCents: 600, percent: 101 },
          { participantId: 'p_maya', amountCents: 400, percent: -1 },
        ],
      })

    expect(res).to.have.status(400)
    expect(res.body.error).to.equal('Enter a percentage from 0 to 100.')
  })

  it('rejects percentages that do not add up to 100', async () => {
    const res = await request
      .execute(app)
      .post('/api/events/evt_lisbon/receipts')
      .send({
        totalCents: 1000,
        payerId: 'p_alex',
        split: 'percent',
        shares: [
          { participantId: 'p_alex', amountCents: 600, percent: 60 },
          { participantId: 'p_maya', amountCents: 400, percent: 30 },
        ],
      })

    expect(res).to.have.status(400)
    expect(res.body.error).to.equal('Percentages must add up to 100.')
  })

  it('rejects percentage shares that do not add up to the receipt total', async () => {
    const res = await request
      .execute(app)
      .post('/api/events/evt_lisbon/receipts')
      .send({
        totalCents: 1000,
        payerId: 'p_alex',
        split: 'percent',
        shares: [
          { participantId: 'p_alex', amountCents: 600, percent: 60 },
          { participantId: 'p_maya', amountCents: 399, percent: 40 },
        ],
      })

    expect(res).to.have.status(400)
    expect(res.body.error).to.equal('Shares must add up to the total.')
  })
})
