import { Router } from 'express'
import requireAuth from '../middleware/require-auth.js'
import user from '../mock/user.json' with { type: 'json' }

const router = Router()

router.get('/', (req, res) => {
  res.json(user)
})

router.get('/me', requireAuth, (req, res) => {
  res.json({ email: req.user.email })
})

export default router
