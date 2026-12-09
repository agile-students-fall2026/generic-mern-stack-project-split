import { Router } from 'express'
import User from '../models/User.js'

const router = Router()

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const passwordMin = 8
const passwordMax = 72

router.post('/sign-in', async (req, res) => {
  const body = req.body

  if (!body) {
    return res.status(400).json({ error: 'Enter your email and password.' })
  }

  const email = body.email
  const password = body.password

  if (typeof email !== 'string' || email.trim() === '') {
    return res.status(400).json({ error: 'Enter your email.' })
  }

  if (typeof password !== 'string' || password.trim() === '') {
    return res.status(400).json({ error: 'Enter your password.' })
  }

  try {
    const account = await User.findOne({ email: email.trim().toLowerCase() })

    if (!account) {
      return res.status(401).json({ error: 'Incorrect email or password.' })
    }

    const passwordMatches = await account.validPassword(password)

    if (!passwordMatches) {
      return res.status(401).json({ error: 'Incorrect email or password.' })
    }

    const token = account.generateJWT()
    return res.status(200).json({ token })
  } catch {
    return res.status(500).json({ error: 'Could not sign in. Try again.' })
  }
})

router.post('/sign-out', (req, res) => {
  res.status(200).json({ success: true })
})

// creates an account in MongoDB and signs it in (#184). The reply is { token },
// the same field sign-in replies with, so the front-end stores it one way
router.post('/register', async (req, res) => {
  const body = req.body

  if (!body) {
    res.status(400).json({ error: 'Enter your email and password.' })
    return
  }

  const email = body.email
  const password = body.password

  if (typeof email !== 'string' || email.trim() === '') {
    res.status(400).json({ error: 'Enter your email.' })
    return
  }

  if (typeof password !== 'string' || password.trim() === '') {
    res.status(400).json({ error: 'Enter your password.' })
    return
  }

  if (!emailPattern.test(email.trim()) || email.trim().length > 254) {
    res.status(400).json({ error: 'Enter a valid email address.' })
    return
  }

  if (password.length < passwordMin) {
    res.status(400).json({
      error: `Password must be at least ${passwordMin} characters.`,
    })
    return
  }

  if (Buffer.byteLength(password) > passwordMax) {
    res.status(400).json({
      error: `Password must be at most ${passwordMax} characters.`,
    })
    return
  }

  const inUse = { error: 'An account with this email already exists.' }
  // the User model stores emails trimmed and in lowercase, so look them up that way
  if (await User.exists({ email: email.trim().toLowerCase() })) {
    res.status(409).json(inUse)
    return
  }

  try {
    // the User model hashes the password before saving it
    const user = await User.create({ email, password })
    res.status(201).json({ token: user.generateJWT() })
  } catch (error) {
    // 11000: someone registered the same email at the same moment
    if (error.code === 11000) {
      res.status(409).json(inUse)
      return
    }
    throw error
  }
})

export default router
