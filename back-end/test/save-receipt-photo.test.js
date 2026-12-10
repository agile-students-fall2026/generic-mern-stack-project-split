import { readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import mongoose from 'mongoose'
import app from '../app.js'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import User from '../models/User.js'
import { uploadsDir } from '../routes/events.js'
import { connectTestDatabase } from './hooks/database.js'

use(chaiHttp)

// the smallest valid PNG: one transparent pixel
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

// every file in the uploads folder, which may not exist yet
function uploadedFiles() {
  return readdir(uploadsDir).catch(() => [])
}

// #202: a photo uploaded for an event saved in MongoDB is linked to that
// event and saved with its receipt, while the image itself stays on disk
describe('Receipt photos for a saved event', () => {
  // one server for every request, so each photo address has the same host
  let agent
  let owner, other, ownerToken, event, second, closed
  const missing = new mongoose.Types.ObjectId().toString()

  function upload(eventId, token, file = png, name = 'receipt.png') {
    const req = agent
      .post(`/api/events/${eventId}/receipts/photo`)
      .attach('photo', file, name)
    return token ? req.set('Authorization', `JWT ${token}`) : req
  }

  async function uploadPhoto(eventId = event.id) {
    const res = await upload(eventId, ownerToken)
    expect(res, 'upload').to.have.status(201)
    return res.body.photoUrl
  }

  function saveReceipt(receipt, eventId = event.id) {
    return agent
      .post(`/api/events/${eventId}/receipts`)
      .set('Authorization', `JWT ${ownerToken}`)
      .send(receipt)
  }

  // the photo on the server, at the path a receipt keeps
  async function expectServed(photoPath) {
    const res = await agent.get(photoPath).buffer()
    expect(res).to.have.status(200)
    expect(res).to.have.header('content-type', 'image/png')
    expect(res.body.equals(png)).to.equal(true)
  }

  function readReceipts() {
    return agent
      .get(`/api/events/${event.id}/receipts`)
      .set('Authorization', `JWT ${ownerToken}`)
  }

  function equalReceipt(photoUrl) {
    const [alex, maya] = event.participants.map(person => person.id)
    return {
      merchant: 'Pingo Doce',
      date: '2026-12-09',
      totalCents: 1001,
      payerId: alex,
      split: 'equal',
      photoUrl,
      shares: [
        { participantId: alex, amountCents: 501 },
        { participantId: maya, amountCents: 500 },
      ],
    }
  }

  before(async () => {
    agent = request.agent(app)
    owner = await User.create({
      email: 'owner@receipt-photo.test',
      password: 'test-password',
    })
    other = await User.create({
      email: 'other@receipt-photo.test',
      password: 'test-password',
    })
    ownerToken = owner.generateJWT()
    const people = [
      { name: 'Alex', role: 'organizer', user: owner._id },
      { name: 'Maya', role: 'member' },
    ]
    event = await Event.create({
      name: 'Lisbon trip',
      organizer: owner._id,
      inviteCode: 'receipt-photo-test',
      participants: people,
    })
    second = await Event.create({
      name: 'Porto trip',
      organizer: owner._id,
      inviteCode: 'receipt-photo-second-test',
      participants: people,
    })
    closed = await Event.create({
      name: 'Cabin weekend',
      organizer: owner._id,
      inviteCode: 'receipt-photo-closed-test',
      status: 'closed',
      closedAt: new Date(),
      participants: people,
    })
  })

  // uploads land in the real uploads folder, so remove what these tests add
  after(async () => {
    agent.close()
    const events = [event, second, closed]
    // a photo for any of these events, even one written by mistake
    const ids = events.map(item => item.id).concat(missing)
    for (const name of await uploadedFiles()) {
      if (ids.some(id => name.startsWith(id))) {
        await rm(path.join(uploadsDir, name))
      }
    }
    const eventIds = events.map(item => item._id)
    await Receipt.deleteMany({ eventId: { $in: eventIds } })
    await Event.deleteMany({ _id: { $in: eventIds } })
    await User.deleteMany({ _id: { $in: [owner._id, other._id] } })
  })

  it('responds with 401 without a token and stores nothing', async () => {
    const files = await uploadedFiles()
    const res = await upload(event.id)
    expect(res).to.have.status(401)
    expect(await uploadedFiles()).to.have.members(files)
  })

  it('responds with 404 for an event that does not exist', async () => {
    const files = await uploadedFiles()
    const res = await upload(missing, ownerToken)
    expect(res).to.have.status(404)
    expect(res.body).to.deep.equal({ error: 'Event not found.' })
    expect(await uploadedFiles()).to.have.members(files)
  })

  it('responds with 404 for someone who may not add receipts', async () => {
    const files = await uploadedFiles()
    const res = await upload(event.id, other.generateJWT())
    expect(res).to.have.status(404)
    expect(res.body).to.deep.equal({ error: 'Event not found.' })
    expect(await uploadedFiles()).to.have.members(files)
  })

  it('responds with 409 for a closed event and stores nothing', async () => {
    const files = await uploadedFiles()
    const res = await upload(closed.id, ownerToken)
    expect(res).to.have.status(409)
    expect(res.body).to.deep.equal({ error: 'This event is closed.' })
    expect(await uploadedFiles()).to.have.members(files)
  })

  it('responds with 400 for a file that is not an image', async () => {
    const files = await uploadedFiles()
    const res = await upload(
      event.id,
      ownerToken,
      Buffer.from('<script>'),
      'receipt.html',
    )
    expect(res).to.have.status(400)
    expect(res.body.error).to.be.a('string').that.is.not.empty
    expect(await uploadedFiles()).to.have.members(files)
  })

  it('stores the photo and serves it from /uploads', async () => {
    const photoUrl = await uploadPhoto()
    const { pathname } = new URL(photoUrl)
    expect(pathname).to.match(
      new RegExp(`^/uploads/${event.id}-[0-9a-f-]{36}\\.png$`),
    )
    await expectServed(pathname)
  })

  it('keeps the photo with a saved receipt after the app restarts', async () => {
    const photoUrl = await uploadPhoto()
    const saved = await saveReceipt(equalReceipt(photoUrl))
    expect(saved).to.have.status(201)
    // only the path is kept, so no host is stored or trusted
    expect(saved.body.photoUrl).to.equal(new URL(photoUrl).pathname)

    const before = await readReceipts()
    expect(before.body.find(item => item.id === saved.body.id)).to.deep.equal(
      saved.body,
    )

    // drop the connection and open a new one, like a server restart
    await mongoose.disconnect()
    await connectTestDatabase()

    const after = await readReceipts()
    expect(after).to.have.status(200)
    expect(after.body.find(item => item.id === saved.body.id)).to.deep.equal(
      saved.body,
    )
    await expectServed(saved.body.photoUrl)
  })

  it('stores only the link to the photo, not the image', async () => {
    const photoUrl = await uploadPhoto()
    const saved = await saveReceipt(equalReceipt(photoUrl))
    const stored = await Receipt.collection.findOne({
      _id: new mongoose.Types.ObjectId(saved.body.id),
    })
    expect(Object.keys(stored)).to.have.members([
      '_id',
      'eventId',
      'merchant',
      'date',
      'totalCents',
      'payerId',
      'split',
      'shares',
      'photoUrl',
      '__v',
    ])
    expect(stored.photoUrl).to.equal(new URL(photoUrl).pathname)
    expect(stored.photoUrl.length).to.be.below(200)
  })

  it('keeps the photo with a percent-split receipt', async () => {
    const photoUrl = await uploadPhoto()
    const [alex, maya] = event.participants.map(person => person.id)
    const saved = await saveReceipt({
      merchant: 'Time Out Market',
      date: '2026-12-10',
      totalCents: 1000,
      payerId: maya,
      split: 'percent',
      photoUrl,
      shares: [
        { participantId: alex, percent: 60, amountCents: 600 },
        { participantId: maya, percent: 40, amountCents: 400 },
      ],
    })
    const { pathname } = new URL(photoUrl)
    expect(saved).to.have.status(201)
    expect(saved.body.photoUrl).to.equal(pathname)
    expect((await Receipt.findById(saved.body.id)).photoUrl).to.equal(pathname)
    await expectServed(pathname)
  })

  it('keeps only the path when the photo address names another host', async () => {
    const { pathname } = new URL(await uploadPhoto())
    const foreign = `http://images.example.test${pathname}`
    const saved = await saveReceipt(equalReceipt(foreign)).set(
      'Host',
      'images.example.test',
    )
    expect(saved).to.have.status(201)
    expect(saved.body.photoUrl).to.equal(pathname)

    const list = await readReceipts()
    const stored = await Receipt.collection.findOne({
      _id: new mongoose.Types.ObjectId(saved.body.id),
    })
    expect(list.body.find(item => item.id === saved.body.id).photoUrl).to.equal(
      pathname,
    )
    expect(stored.photoUrl).to.equal(pathname)
  })

  it('refuses a photo that was not uploaded for this event', async () => {
    const photoUrl = await uploadPhoto()
    const otherEventPhoto = await uploadPhoto(second.id)
    const { origin } = new URL(photoUrl)
    const name = path.basename(photoUrl)
    const refused = [
      otherEventPhoto,
      // the right shape for this event, but never uploaded
      `${origin}/uploads/${event.id}-12345678-1234-4123-8123-123456789abc.png`,
      `${origin}/uploads/${event.id}-made-up.png`,
      `${origin}/uploads/${event.id}-${name.slice(25, -4)}.exe`,
      `${origin}/uploads/../uploads/${name}`,
      `${origin}/uploads/${name}/../../app.js`,
      `${origin}/uploads/${event.id}/../${name}`,
      `${photoUrl}?size=large`,
      `${photoUrl}#photo`,
      'data:image/png;base64,' + png.toString('base64'),
      42,
    ]
    const count = await Receipt.countDocuments({ eventId: event._id })
    for (const url of refused) {
      const res = await saveReceipt(equalReceipt(url))
      expect(res, String(url)).to.have.status(400)
      expect(res.body.error).to.be.a('string').that.is.not.empty
    }
    expect(await Receipt.countDocuments({ eventId: event._id })).to.equal(count)
  })

  it('still saves a receipt without a photo', async () => {
    const res = await saveReceipt(equalReceipt(null))
    expect(res).to.have.status(201)
    expect(res.body.photoUrl).to.equal(null)

    const receipt = equalReceipt()
    delete receipt.photoUrl
    const omitted = await saveReceipt(receipt)
    expect(omitted).to.have.status(201)
    expect(omitted.body.photoUrl).to.equal(null)
  })
})
