import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'

import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import User from '../models/User.js'

use(chaiHttp)

describe('Save a percentage-split receipt', () => {
  it('rejects shares below 100% and saves the computed cents for a valid split', async () => {
    const owner = await User.create({
      email: 'percent-receipt-owner@example.com',
      password: 'test-password',
    })

    const event = await Event.create({
      name: 'Dinner',
      organizer: owner._id,
      inviteCode: 'percent-split-route-test',
      participants: [
        { name: 'Alex', role: 'organizer', user: owner._id },
        { name: 'Maya', role: 'member' },
      ],
    })

    const path = '/api/events/' + event.id + '/receipts'
    const authorization = 'JWT ' + owner.generateJWT()

    const receipt = {
      merchant: 'Dinner',
      date: '2026-12-09',
      totalCents: 1001,
      payerId: event.participants[0].id,
      split: 'percent',
      shares: [
        {
          participantId: event.participants[0].id,
          percent: 60,
          amountCents: 600,
        },
        {
          participantId: event.participants[1].id,
          percent: 30,
          amountCents: 401,
        },
      ],
    }

    const bad = await request
      .execute(app)
      .post(path)
      .set('Authorization', authorization)
      .send(receipt)
    expect(bad).to.have.status(400)

    expect(await Receipt.countDocuments({ eventId: event._id })).to.equal(0)

    receipt.shares[1].percent = 40

    const good = await request
      .execute(app)
      .post(path)
      .set('Authorization', authorization)
      .send(receipt)
    expect(good).to.have.status(201)

    const saved = await Receipt.findById(good.body.id)

    expect(saved.split).to.equal('percent')
    expect(saved.totalCents).to.equal(1001)

    expect(saved.shares[0].percent).to.equal(60)
    expect(saved.shares[1].percent).to.equal(40)

    expect(saved.shares[0].amountCents).to.equal(601)
    expect(saved.shares[1].amountCents).to.equal(400)
  })
})
