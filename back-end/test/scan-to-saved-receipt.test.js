import { readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import mongoose from 'mongoose'
import app from '../app.js'
import scan from '../mock/scan-receipt.json' with { type: 'json' }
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

// #203: the Add receipt screen's photo flow for an event saved in MongoDB,
// through the same routes it calls. The photo is uploaded, the same photo is
// scanned, and the details the person confirms are saved with the photo
describe('Scan to saved receipt flow', () => {
  // one server for every request, so each photo address has the same host
  let agent
  let owner, token, event, alex, maya

  function api(method, url) {
    return agent[method](url).set('Authorization', `JWT ${token}`)
  }

  // what the screen does after "Use a photo": upload, then scan the same file
  async function uploadAndScan(filename) {
    const upload = await api(
      'post',
      `/api/events/${event.id}/receipts/photo`,
    ).attach('photo', png, filename)
    expect(upload, 'upload').to.have.status(201)
    const scanned = await api('post', '/api/receipts/scan').attach(
      'photo',
      png,
      filename,
    )
    expect(scanned, 'scan').to.have.status(200)
    return { photoUrl: upload.body.photoUrl, scanned: scanned.body }
  }

  // the form the person confirms: an equal split between Alex and Maya
  function confirmReceipt(merchant, totalCents, photoUrl) {
    return api('post', `/api/events/${event.id}/receipts`).send({
      merchant,
      date: '2026-12-09',
      totalCents,
      payerId: alex,
      split: 'equal',
      photoUrl,
      shares: [
        { participantId: alex, amountCents: Math.ceil(totalCents / 2) },
        { participantId: maya, amountCents: Math.floor(totalCents / 2) },
      ],
    })
  }

  // the receipt as the event's receipt list gives it back, before and after
  // the connection is dropped and reopened, like a server restart
  async function expectSaved(id, expected) {
    for (const restart of [false, true]) {
      if (restart) {
        await mongoose.disconnect()
        await connectTestDatabase()
      }
      const list = await api('get', `/api/events/${event.id}/receipts`)
      expect(list).to.have.status(200)
      const receipt = list.body.find(item => item.id === id)
      expect(receipt, `after restart: ${restart}`).to.deep.include(expected)
    }
  }

  before(async () => {
    agent = request.agent(app)
    owner = await User.create({
      email: 'owner@scan-saved-receipt.test',
      password: 'test-password',
    })
    token = owner.generateJWT()
    event = await Event.create({
      name: 'Lisbon trip',
      organizer: owner._id,
      inviteCode: 'scan-saved-receipt-test',
      participants: [
        { name: 'Alex', role: 'organizer', user: owner._id },
        { name: 'Maya', role: 'member' },
      ],
    })
    ;[alex, maya] = event.participants.map(person => person.id)
  })

  // uploads land in the real uploads folder, so remove what these tests add
  after(async () => {
    agent.close()
    const names = await readdir(uploadsDir).catch(() => [])
    for (const name of names.filter(item => item.startsWith(event.id))) {
      await rm(path.join(uploadsDir, name))
    }
    await Receipt.deleteMany({ eventId: event._id })
    await Event.deleteMany({ _id: event._id })
    await User.deleteMany({ _id: owner._id })
  })

  it('saves the scanned merchant and total with the photo', async () => {
    const { photoUrl, scanned } = await uploadAndScan('receipt.png')
    // the scan reply is the mock's, unchanged
    expect(scanned).to.deep.equal({
      merchant: scan.read.merchant,
      totalCents: scan.read.totalCents,
    })

    const saved = await confirmReceipt(
      scanned.merchant,
      scanned.totalCents,
      photoUrl,
    )
    expect(saved).to.have.status(201)

    await expectSaved(saved.body.id, {
      merchant: 'Pingo Doce',
      totalCents: 3600,
      // the receipt keeps the photo's path on this server
      photoUrl: new URL(photoUrl).pathname,
      shares: [
        { participantId: alex, amountCents: 1800, percent: null },
        { participantId: maya, amountCents: 1800, percent: null },
      ],
    })
  })

  it('saves the amount the person corrected instead of the scanned one', async () => {
    const { photoUrl, scanned } = await uploadAndScan('receipt.png')
    expect(scanned.totalCents).to.equal(3600)

    const saved = await confirmReceipt(scanned.merchant, 3651, photoUrl)
    expect(saved).to.have.status(201)

    await expectSaved(saved.body.id, {
      merchant: 'Pingo Doce',
      totalCents: 3651,
      photoUrl: new URL(photoUrl).pathname,
      shares: [
        { participantId: alex, amountCents: 1826, percent: null },
        { participantId: maya, amountCents: 1825, percent: null },
      ],
    })
  })

  it('keeps the photo when it cannot be read and the person types the details', async () => {
    const { photoUrl, scanned } = await uploadAndScan('blurry-receipt.png')
    expect(scanned).to.deep.equal({
      merchant: scan.failed.merchant,
      totalCents: scan.failed.totalCents,
    })

    const saved = await confirmReceipt('Time Out Market', 2400, photoUrl)
    expect(saved).to.have.status(201)

    await expectSaved(saved.body.id, {
      merchant: 'Time Out Market',
      totalCents: 2400,
      photoUrl: new URL(photoUrl).pathname,
      shares: [
        { participantId: alex, amountCents: 1200, percent: null },
        { participantId: maya, amountCents: 1200, percent: null },
      ],
    })
  })
})
