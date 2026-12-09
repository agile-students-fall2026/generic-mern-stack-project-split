import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import mongoose from 'mongoose'
import app from '../app.js'
import User from '../models/User.js'
import Event from '../models/Event.js'
import Receipt from '../models/Receipt.js'
import SettlementPayment from '../models/SettlementPayment.js'

use(chaiHttp)

describe('Persistent participant merges', () => {
  let user, stranger, event, source, target, organizer
  let receiptData, paymentData

  before(async () => {
    await Event.init()
    await Receipt.init()
    await SettlementPayment.init()
  })
  beforeEach(async () => {
    user = await User.create({
      email: 'owner@merge.test',
      password: 'test-password',
    })
    stranger = await User.create({
      email: 'other@merge.test',
      password: 'test-password',
    })
    event = await Event.create({
      name: 'Merge test',
      organizer: user._id,
      inviteCode: 'merge-TEST',
      participants: [
        { name: 'Owner', user: user._id, role: 'organizer' },
        { name: 'Sam' },
        { name: 'Sam K.' },
      ],
    })
    ;[organizer, target, source] = event.participants

    receiptData = {
      eventId: event._id,
      merchant: 'Dinner',
      date: '2026-12-09',
      payerId: source._id,
      totalCents: 1001,
      split: 'equal',
      shares: [
        { participantId: source._id, amountCents: 501 },
        { participantId: target._id, amountCents: 500 },
      ],
    }
    paymentData = {
      eventId: event._id,
      payerId: source._id,
      recipientId: organizer._id,
      amountCents: 500,
    }
  })
  afterEach(async () => {
    await Receipt.deleteMany({
      eventId: { $in: [event._id, receiptData.eventId] },
    })
    await SettlementPayment.deleteMany({
      eventId: { $in: [event._id, paymentData.eventId] },
    })
    await Event.deleteMany({ inviteCode: 'merge-TEST' })
    await User.deleteMany({ email: /@merge\.test$/ })
  })

  function merge(
    body = { sourceId: source.id, targetId: target.id },
    account = user,
  ) {
    const req = request
      .execute(app)
      .post(`/api/events/${event.id}/participants/merge`)
    if (account) req.set('Authorization', `JWT ${account.generateJWT()}`)
    return req.send(body)
  }

  for (const split of ['equal', 'percent']) {
    it(`persists a merge with ${split} shares and preserves the total`, async () => {
      receiptData.split = split
      if (split === 'percent') {
        receiptData.shares[0].percent = 50
        receiptData.shares[1].percent = 50
      }
      const receipt = await Receipt.create(receiptData)
      const res = await merge()
      expect(res).to.have.status(200)
      expect(res.body.participants.map(person => person.id)).to.deep.equal([
        organizer.id,
        target.id,
      ])
      const saved = await Receipt.findById(receipt._id)
      expect(saved.payerId.toString()).to.equal(target.id)
      expect(saved.totalCents).to.equal(1001)
      expect(saved.shares).to.have.lengthOf(1)
      expect(saved.shares[0].participantId.toString()).to.equal(target.id)
      expect(saved.shares[0].amountCents).to.equal(1001)
      expect(saved.shares[0].percent).to.equal(split === 'percent' ? 100 : null)
      const people = await request
        .execute(app)
        .get(`/api/events/${event.id}/participants`)
        .set('Authorization', `JWT ${user.generateJWT()}`)
      expect(people).to.have.status(200)
      expect(people.body.participants).to.deep.equal(res.body.participants)
      expect(
        res.body.balances.find(item => item.participantId === target.id),
      ).to.deep.equal({
        participantId: target.id,
        paidCents: 1001,
        shareCents: 1001,
        netCents: 0,
      })
      const second = await merge()
      expect(second).to.have.status(404)
    })
  }

  it('reassigns a share when the target was not on the receipt', async () => {
    const receipt = await Receipt.create(receiptData)
    receipt.shares[1].participantId = organizer._id
    await receipt.save()
    expect(await merge()).to.have.status(200)
    const saved = await Receipt.findById(receipt._id)
    expect(
      saved.shares.map(share => share.participantId.toString()),
    ).to.deep.equal([target.id, organizer.id])
    expect(saved.shares.map(share => share.amountCents)).to.deep.equal([
      501, 500,
    ])
  })

  it('preserves payment ids, amounts and all statuses, including internal transfers', async () => {
    const payments = []
    for (const status of ['unpaid', 'pending', 'confirmed']) {
      paymentData.status = status
      payments.push(await SettlementPayment.create(paymentData))
    }
    // One incoming record also becomes an internal transfer after the merge.
    payments[2].payerId = target._id
    payments[2].recipientId = source._id
    await payments[2].save()
    expect(await merge()).to.have.status(200)
    expect(
      await SettlementPayment.countDocuments({ eventId: event._id }),
    ).to.equal(3)
    for (const payment of payments) {
      const saved = await SettlementPayment.findById(payment._id)
      expect(saved.amountCents).to.equal(payment.amountCents)
      expect(saved.status).to.equal(payment.status)
      expect(saved.payerId.toString()).to.equal(
        payment.payerId.equals(source._id)
          ? target.id
          : payment.payerId.toString(),
      )
      expect(saved.recipientId.toString()).to.equal(
        payment.recipientId.equals(source._id)
          ? target.id
          : payment.recipientId.toString(),
      )
    }
  })

  it('keeps old guest links working through repeated merges and hides all tokens', async () => {
    const tokens = [source.returnToken, target.returnToken]
    const res = await merge()
    expect(res).to.have.status(200)
    for (const token of tokens) {
      expect((await Event.findByReturnToken(token)).participant.id).to.equal(
        target.id,
      )
      expect(JSON.stringify(res.body)).not.to.include(token)
    }
    expect(
      await merge({ sourceId: target.id, targetId: organizer.id }),
    ).to.have.status(200)
    for (const token of tokens) {
      expect((await Event.findByReturnToken(token)).participant.id).to.equal(
        organizer.id,
      )
    }
  })

  it('does not change receipts or payments belonging to another event', async () => {
    const otherEventId = new mongoose.Types.ObjectId()
    receiptData.eventId = otherEventId
    paymentData.eventId = otherEventId
    // Reuse the IDs deliberately: updates must still filter by eventId.
    const receipt = await Receipt.create(receiptData)
    const payment = await SettlementPayment.create(paymentData)
    expect(await merge()).to.have.status(200)
    const savedReceipt = await Receipt.findById(receipt._id)
    const savedPayment = await SettlementPayment.findById(payment._id)
    expect(savedReceipt.payerId.toString()).to.equal(source.id)
    expect(savedPayment.payerId.toString()).to.equal(source.id)
  })

  it('requires authentication and organizer ownership', async () => {
    expect(await merge(undefined, null)).to.have.status(401)
    expect(await merge(undefined, stranger)).to.have.status(404)
    source.user = stranger._id
    await event.save()
    expect(await merge(undefined, stranger)).to.have.status(404)
    expect((await Event.findById(event._id)).participants).to.have.lengthOf(3)
  })

  it('rejects invalid ids, missing participants, self merges and removing the organizer', async () => {
    expect(await merge({ sourceId: {}, targetId: target.id })).to.have.status(
      400,
    )
    expect(
      await merge({
        sourceId: new mongoose.Types.ObjectId().toString(),
        targetId: target.id,
      }),
    ).to.have.status(404)
    expect(
      await merge({ sourceId: target.id, targetId: target.id }),
    ).to.have.status(400)
    expect(
      await merge({ sourceId: organizer.id, targetId: target.id }),
    ).to.have.status(400)
    expect((await Event.findById(event._id)).participants).to.have.lengthOf(3)
  })

  it('rejects closed events without changing receipts', async () => {
    const receipt = await Receipt.create(receiptData)
    event.status = 'closed'
    await event.save()
    expect(await merge()).to.have.status(409)
    expect((await Receipt.findById(receipt._id)).payerId.toString()).to.equal(
      source.id,
    )
  })

  it('preserves an account link and rejects merging different accounts', async () => {
    source.user = stranger._id
    await event.save()
    expect(
      await merge({ sourceId: source.id, targetId: organizer.id }),
    ).to.have.status(400)
    expect(await merge()).to.have.status(200)
    const found = await Event.findById(event._id)
    expect(found.participants.id(target.id).user.toString()).to.equal(
      stranger.id,
    )
  })

  it('rolls back receipts and payments if saving the event fails', async () => {
    const receipt = await Receipt.create(receiptData)
    const payment = await SettlementPayment.create(paymentData)
    // Simulate invalid legacy event data, bypassing model validation deliberately.
    await Event.collection.updateOne({ _id: event._id }, { $set: { name: '' } })
    expect(await merge()).to.have.status(409)
    expect((await Receipt.findById(receipt._id)).payerId.toString()).to.equal(
      source.id,
    )
    expect(
      (await SettlementPayment.findById(payment._id)).payerId.toString(),
    ).to.equal(source.id)
    expect((await Event.findById(event._id)).participants).to.have.lengthOf(3)
  })
})
