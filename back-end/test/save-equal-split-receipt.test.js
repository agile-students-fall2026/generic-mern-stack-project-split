import { expect, use } from 'chai'
import mongoose from 'mongoose'
import Event from '../models/Event.js'

import chaiHttp, { request } from 'chai-http'
import app from '../app.js'
import User from '../models/User.js'

import Receipt from '../models/Receipt.js'
import { saveEqualSplitReceipt } from '../services/saveEqualSplitReceipt.js'

use(chaiHttp)

describe('POST receipts for a saved event', () => {
  it('rejects unauthorized writes and saves the organizer’s equal split', async () => {
    const owner = await User.create({
      email: 'receipt-owner@example.com',
      password: 'test-password',
    })

    const other = await User.create({
      email: 'receipt-other@example.com',
      password: 'test-password',
    })

    const event = await Event.create({
      name: 'Lunch',
      organizer: owner._id,
      inviteCode: 'equal-split-route-test',
      participants: [
        { name: 'Alex', role: 'organizer', user: owner._id },
        { name: 'Maya', role: 'member' },
      ],
    })

    const path = '/api/events/' + event.id + '/receipts'

    const receipt = {
      merchant: 'Lunch',
      date: '2026-12-09',
      totalCents: 1001,
      payerId: event.participants[0].id,
      split: 'equal',
      shares: [
        { participantId: event.participants[0].id, amountCents: 501 },
        { participantId: event.participants[1].id, amountCents: 500 },
      ],
    }

    const unsigned = await request.execute(app).post(path).send(receipt)

    expect(unsigned).to.have.status(401)

    const wrongOwner = await request
      .execute(app)
      .post(path)
      .set('Authorization', 'JWT ' + other.generateJWT())
      .send(receipt)
    expect(wrongOwner).to.have.status(404)

    expect(await Receipt.countDocuments({ eventId: event._id })).to.equal(0)

    const response = await request
      .execute(app)
      .post(path)
      .set('Authorization', 'JWT ' + owner.generateJWT())
      .send(receipt)
    expect(response).to.have.status(201)

    const saved = await Receipt.findById(response.body.id)

    expect(saved.totalCents).to.equal(1001)
    expect(saved.shares[0].amountCents).to.equal(501)
    expect(saved.shares[1].amountCents).to.equal(500)
  })
})

describe('Save an equal-split receipt', () => {
  it('reads back both shares without losing the extra cent', async () => {
    const organizer = new mongoose.Types.ObjectId()

    const event = await Event.create({
      name: 'Dinner',
      organizer,
      inviteCode: 'equal-split-test',
      participants: [
        { name: 'Alex', role: 'organizer', user: organizer },
        { name: 'Maya', role: 'member' },
      ],
    })

    const alex = event.participants[0]._id
    const maya = event.participants[1]._id

    const receipt = await saveEqualSplitReceipt(event, {
      merchant: 'Dinner',
      date: '2026-12-09',
      totalCents: 1001,
      payerId: alex,
      shares: [
        { participantId: alex, amountCents: 501 },
        { participantId: maya, amountCents: 500 },
      ],
    })

    const saved = await Receipt.findById(receipt._id)

    expect(saved.eventId.toString()).to.equal(event._id.toString())
    expect(saved.payerId.toString()).to.equal(alex.toString())
    expect(saved.split).to.equal('equal')
    expect(saved.totalCents).to.equal(1001)
    expect(saved.shares[0].participantId.toString()).to.equal(alex.toString())
    expect(saved.shares[0].amountCents).to.equal(501)
    expect(saved.shares[1].participantId.toString()).to.equal(maya.toString())
    expect(saved.shares[1].amountCents).to.equal(500)
  })
})
