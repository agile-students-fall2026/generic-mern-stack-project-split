import cors from 'cors'
import express from 'express'
import morgan from 'morgan'
import passport from 'passport'
import jwtStrategy from './config/jwt.js'
import eventsRouter, { uploadsDir } from './routes/events.js'
import receiptsRouter from './routes/receipts.js'

import userRouter from './routes/user.js'

import authRouter from './routes/auth.js'

import invitesRouter from './routes/invites.js'

import returnLinksRouter from './routes/return-links.js'

const app = express()

// skip runs per request, because the test sets NODE_ENV after importing this module
app.use(
  morgan('dev', {
    skip: req =>
      process.env.NODE_ENV === 'test' ||
      req.path.toLowerCase().startsWith('/api/return-links/'),
  }),
)
// browsers block the front end's requests unless the server names its address.
// localhost and 127.0.0.1 are the same computer but count as different
// addresses, so both are allowed unless FRONT_END_DOMAIN says otherwise
export function allowedOrigins(setting = process.env.FRONT_END_DOMAIN) {
  if (setting) {
    return setting.split(',').map(origin => origin.trim())
  }
  return ['http://localhost:5173', 'http://127.0.0.1:5173']
}
app.use(cors({ origin: allowedOrigins() }))
app.use(express.json())
passport.use(jwtStrategy)
app.use(passport.initialize())

app.get('/api', (req, res) => {
  res.json({ message: 'Split API is running' })
})

app.use('/uploads', express.static(uploadsDir))

app.use('/api/events', eventsRouter)

app.use('/api/receipts', receiptsRouter)

app.use('/api/user', userRouter)

app.use('/api/auth', authRouter)

app.use('/api/invites', invitesRouter)

app.use('/api/return-links', returnLinksRouter)

export default app
