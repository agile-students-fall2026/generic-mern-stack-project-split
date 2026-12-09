import { expect } from 'chai'
import lisbon from '../mock/events/evt_lisbon.json' with { type: 'json' }
import cabin from '../mock/events/evt_cabin.json' with { type: 'json' }
import { calculateBalances } from '../services/balances.js'
import { standardTransfers } from '../services/settlement.js'

// sort so two lists of transfers compare without caring about order
function sorted(transfers) {
  return transfers
    .map(({ fromId, toId, amountCents }) => `${fromId} ${toId} ${amountCents}`)
    .sort()
}

function idsOf(event) {
  return event.participants.map(person => person.id)
}

describe('Standard settlement calculation', () => {
  for (const event of [lisbon, cabin]) {
    it(`matches the mock Settle up list for ${event.name}`, () => {
      const transfers = standardTransfers(idsOf(event), event.receipts)

      expect(sorted(transfers)).to.deep.equal(sorted(event.settlement.all))
    })

    it(`settles every balance for ${event.name}`, () => {
      const transfers = standardTransfers(idsOf(event), event.receipts)
      const balances = calculateBalances(idsOf(event), event.receipts)

      // what each person receives minus what they pay is their balance
      for (const balance of balances) {
        let net = 0
        for (const transfer of transfers) {
          if (transfer.toId === balance.participantId)
            net += transfer.amountCents
          if (transfer.fromId === balance.participantId)
            net -= transfer.amountCents
        }
        expect(net).to.equal(balance.netCents)
      }
    })
  }

  it('nets two people who paid for each other into one payment', () => {
    const receipts = [
      {
        payerId: 'alice',
        shares: [
          { participantId: 'alice', amountCents: 500 },
          { participantId: 'bob', amountCents: 500 },
        ],
      },
      {
        payerId: 'bob',
        shares: [
          { participantId: 'alice', amountCents: 800 },
          { participantId: 'bob', amountCents: 800 },
        ],
      },
    ]

    expect(standardTransfers(['alice', 'bob'], receipts)).to.deep.equal([
      { fromId: 'alice', toId: 'bob', amountCents: 300, status: 'unpaid' },
    ])
  })

  it('leaves out a pair who are already even', () => {
    const receipts = [
      {
        payerId: 'alice',
        shares: [{ participantId: 'bob', amountCents: 500 }],
      },
      {
        payerId: 'bob',
        shares: [{ participantId: 'alice', amountCents: 500 }],
      },
    ]

    expect(standardTransfers(['alice', 'bob'], receipts)).to.deep.equal([])
  })

  it('has no transfers when there are no receipts', () => {
    expect(standardTransfers(['alice', 'bob'], [])).to.deep.equal([])
  })

  it('never asks the payer to pay themselves', () => {
    const receipts = [
      {
        payerId: 'alice',
        shares: [{ participantId: 'alice', amountCents: 1000 }],
      },
    ]

    expect(standardTransfers(['alice'], receipts)).to.deep.equal([])
  })

  it('rejects a receipt that names someone outside the event', () => {
    const receipts = [
      {
        payerId: 'alice',
        shares: [{ participantId: 'mallory', amountCents: 500 }],
      },
    ]

    expect(() => standardTransfers(['alice', 'bob'], receipts)).to.throw(
      'Receipt references a participant outside this event.',
    )
  })
})