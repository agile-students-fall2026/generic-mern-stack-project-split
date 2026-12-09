import { expect } from 'chai'
import Event from '../models/Event.js'
import User from '../models/User.js'
import { seedDemo } from '../seed.js'

describe('seedDemo', () => {
  // the seed upserts by these unique keys, so their indexes must exist
  before(() => Promise.all([User.init(), Event.init()]))

  afterEach(async () => {
    const alex = await User.findOne({ email: 'alex@example.com' })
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