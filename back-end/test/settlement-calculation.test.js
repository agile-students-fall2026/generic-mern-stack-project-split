import { expect } from 'chai'
import lisbon from '../mock/events/evt_lisbon.json' with { type: 'json' }
import cabin from '../mock/events/evt_cabin.json' with { type: 'json' }
import { calculateBalances } from '../services/balances.js'
import {
  fewestTransfers,
  standardTransfers,
  withSavedStatus,
} from '../services/settlement.js'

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

describe('Fewest transfers calculation', () => {
  // what each person receives minus what they pay
  function netOf(transfers, participantId) {
    let net = 0
    for (const transfer of transfers) {
      if (transfer.toId === participantId) net += transfer.amountCents
      if (transfer.fromId === participantId) net -= transfer.amountCents
    }
    return net
  }

  for (const event of [lisbon, cabin]) {
    const balances = calculateBalances(idsOf(event), event.receipts)

    it(`matches the mock fewest transfers plan for ${event.name}`, () => {
      expect(
        fewestTransfers(balances).map(({ fromId, toId, amountCents }) => ({
          fromId,
          toId,
          amountCents,
        })),
      ).to.deep.equal(
        event.settlement.fewest.map(({ fromId, toId, amountCents }) => ({
          fromId,
          toId,
          amountCents,
        })),
      )
    })

    it(`settles every balance for ${event.name}`, () => {
      const transfers = fewestTransfers(balances)

      for (const balance of balances) {
        expect(netOf(transfers, balance.participantId)).to.equal(
          balance.netCents,
        )
      }
    })

    it(`needs no more payments than the standard plan for ${event.name}`, () => {
      const fewest = fewestTransfers(balances)
      const all = standardTransfers(idsOf(event), event.receipts)

      expect(fewest.length).to.be.at.most(all.length)
      expect(fewest.length).to.be.at.most(event.participants.length - 1)
    })
  }

  it('lets one payment settle a chain of debts', () => {
    // Alice owes Bob $10 and Bob owes Carol $10, so Alice pays Carol
    const balances = [
      { participantId: 'alice', netCents: -1000 },
      { participantId: 'bob', netCents: 0 },
      { participantId: 'carol', netCents: 1000 },
    ]

    expect(fewestTransfers(balances)).to.deep.equal([
      { fromId: 'alice', toId: 'carol', amountCents: 1000, status: 'unpaid' },
    ])
  })

  it('splits one large debt between two people who are owed', () => {
    const balances = [
      { participantId: 'alice', netCents: 700 },
      { participantId: 'bob', netCents: 300 },
      { participantId: 'carol', netCents: -1000 },
    ]

    expect(fewestTransfers(balances)).to.deep.equal([
      { fromId: 'carol', toId: 'alice', amountCents: 700, status: 'unpaid' },
      { fromId: 'carol', toId: 'bob', amountCents: 300, status: 'unpaid' },
    ])
  })

  it('has no transfers when everyone is even', () => {
    const balances = [
      { participantId: 'alice', netCents: 0 },
      { participantId: 'bob', netCents: 0 },
    ]

    expect(fewestTransfers(balances)).to.deep.equal([])
    expect(fewestTransfers([])).to.deep.equal([])
  })
})

describe('Saved payment status', () => {
  const transfers = [
    { fromId: 'maya', toId: 'alex', amountCents: 3000, status: 'unpaid' },
    { fromId: 'sam', toId: 'alex', amountCents: 3000, status: 'unpaid' },
  ]

  it('uses the status of the matching saved record', () => {
    const payments = [
      {
        payerId: 'maya',
        recipientId: 'alex',
        amountCents: 3000,
        status: 'pending',
      },
    ]

    expect(
      withSavedStatus(transfers, payments).map(item => item.status),
    ).to.deep.equal(['pending', 'unpaid'])
  })

  it('ignores a record for a different amount or direction', () => {
    const payments = [
      {
        payerId: 'maya',
        recipientId: 'alex',
        amountCents: 2500,
        status: 'confirmed',
      },
      {
        payerId: 'alex',
        recipientId: 'sam',
        amountCents: 3000,
        status: 'confirmed',
      },
    ]

    expect(
      withSavedStatus(transfers, payments).map(item => item.status),
    ).to.deep.equal(['unpaid', 'unpaid'])
  })
})