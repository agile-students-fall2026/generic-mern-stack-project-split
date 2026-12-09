import { Router } from 'express'
import Event from '../models/Event.js'
import returnLinks from '../mock/return-links.json' with { type: 'json' }

const router = Router()

router.get('/:token', async (req, res) => {
  const token = req.params.token
  res.set('Cache-Control', 'no-store')

  const match = await Event.findByReturnToken(token)
  if (match && match.participant) {
    if (match.participant.user) {
      return res.status(404).json({ error: 'Return link not found.' })
    }
    return res.json({
      eventId: match.event.id,
      eventName: match.event.name,
      participantId: match.participant.id,
      participantName: match.participant.name,
    })
  }

  for (const link of returnLinks) {
    if (link.token === token) {
      return res.json(link)
    }
  }

  return res.status(404).json({ error: 'Return link not found.' })
})

export default router
