import { Router } from 'express'
import Event from '../models/Event.js'
import invites from '../mock/invites.json' with { type: 'json' }
import joinEvent from '../mock/join-event.json' with { type: 'json' }

const router = Router()

router.get('/:code', async (req, res) => {
  const code = req.params.code
  const event = await Event.findOne({ inviteCode: code })
    .select('name organizer status')
    .populate('organizer', 'name')

  if (event) {
    if (event.status === 'closed') {
      return res.status(409).json({ error: 'This event is closed.' })
    }

    let organizerName = 'The organizer'
    if (event.organizer && event.organizer.name) {
      organizerName = event.organizer.name
    }

    return res.json({
      code,
      eventId: event.id,
      eventName: event.name,
      organizerName,
    })
  }

  // Keep the old demo links until the saved join flow is ready.
  for (const invite of invites) {
    if (invite.code === code) {
      return res.json(invite)
    }
  }

  return res.status(404).json({ error: 'Invite not found.' })
})

router.post('/:code/join', async (req, res) => {
  const name = req.body?.name

  if (typeof name !== 'string' || name.trim() === '') {
    return res.status(400).json({ error: 'enter your name.' })
  }

  const code = req.params.code
  const event = await Event.findOne({ inviteCode: code }).select('status')

  if (event) {
    if (event.status === 'closed') {
      return res.status(409).json({ error: 'This event is closed.' })
    }

    // Saving a guest for a real event is handled by #193.
    return res.status(501).json({
      error: 'Joining a saved event is not available yet.',
    })
  }

  for (const invite of invites) {
    if (invite.code === code) {
      return res.status(201).json({
        ...joinEvent,
        eventId: invite.eventId,
        name: name.trim(),
      })
    }
  }

  return res.status(404).json({ error: 'Invite not found.' })
})

export default router
