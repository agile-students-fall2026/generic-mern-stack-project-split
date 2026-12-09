import { expect } from 'chai'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import User from '../models/User.js'
import { seedDemo } from '../seed.js'

describe('seedDemo', () => {
  // the seed upserts by these unique keys, so their indexes must exist
  before(() => Promise.all([User.init(), Event.init()]))

  afterEach(async () => {
    const alex = await User.findOne({ email: 'alex@example.com' })
    const events = await Event.find({ organizer: alex._id })
    await Receipt.deleteMany({
      eventId: { $in: events.map(event => event._id) },
    })
    await Event.deleteMany({ organizer: alex._id })
    await User.deleteOne({ _id: alex._id })
  })

  it('adds the demo organizer and events once, however often it runs', async () => {
    await seedDemo('demo password')
    await seedDemo('demo password')

    const users = await User.find({ email: 'alex@example.com' })
    expect(users).to.have.length(1)
    expect(users[0].name).to.equal('Alex')
    expect(await users[0].validPassword('demo password')).to.equal(true)

    const events = await Event.find({ organizer: users[0]._id }).sort('name')
    expect(events.map(event => [event.name, event.status])).to.deep.equal([
      ['Hudson Valley cabin', 'closed'],
      ['Lisbon trip', 'active'],
    ])
  })

  it('adds the people to each demo event once', async () => {
    await seedDemo('demo password')
    const alex = await User.findOne({ email: 'alex@example.com' })
    const before = await Event.findOne({
      organizer: alex._id,
      name: 'Lisbon trip',
    })
    await seedDemo('demo password')
    const after = await Event.findOne({
      organizer: alex._id,
      name: 'Lisbon trip',
    })

    expect(after.participants.map(person => person.name)).to.deep.equal([
      'Alex',
      'Maya',
      'Sam',
      'Jordan',
      'Sam K.',
    ])
    expect(after.participants[0].role).to.equal('organizer')
    expect(after.participants[0].user.equals(alex._id)).to.equal(true)
    // running the seed again keeps everyone's return link working
    expect(after.participants[1].returnToken).to.equal(
      before.participants[1].returnToken,
    )
  })

  it('adds the receipts to each demo event once', async () => {
    await seedDemo('demo password')
    await seedDemo('demo password')
    const alex = await User.findOne({ email: 'alex@example.com' })
    const lisbon = await Event.findOne({
      organizer: alex._id,
      name: 'Lisbon trip',
    })
    const receipts = await Receipt.find({ eventId: lisbon._id }).sort({
      date: 1,
      _id: 1,
    })

    expect(receipts.map(receipt => receipt.merchant)).to.deep.equal([
      'Time Out Market',
      'Uber to Sintra',
      'BA Wine Bar',
      'Pingo Doce',
    ])
    // the payer and shares point at the saved people, not mock ids
    const maya = lisbon.participants.find(person => person.name === 'Maya')
    expect(receipts[1].payerId.equals(maya._id)).to.equal(true)
    const savedIds = lisbon.participants.map(person => person.id)
    for (const receipt of receipts) {
      for (const share of receipt.shares) {
        expect(savedIds).to.include(share.participantId.toString())
      }
    }
  })

  it('leaves an existing account with that email unchanged', async () => {
    await User.create({
      email: 'alex@example.com',
      name: 'Alexandra',
      password: 'my own password',
    })
    await seedDemo('demo password')

    const alex = await User.findOne({ email: 'alex@example.com' })
    expect(alex.name).to.equal('Alexandra')
    expect(await alex.validPassword('my own password')).to.equal(true)
  })
})