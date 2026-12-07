import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import express from 'express'
import jwt from 'jsonwebtoken'
import passport from 'passport'
import jwtStrategy from '../config/jwt.js'
import requireAuth from '../middleware/require-auth.js'
import User from '../models/User.js'

use(chaiHttp)

// a protected route on its own app, registered the way app.js does it
passport.use(jwtStrategy)
const app = express()
app.use(passport.initialize())
app.get('/protected', requireAuth, (req, res) => res.json(req.user))

describe('requireAuth', () => {
  let user

  beforeEach(async () => {
    user = await User.create({
      email: 'sam@require-auth.test',
      name: 'Sam',
      password: 'correct horse',
    })
  })

  afterEach(() => User.deleteMany({ email: /@require-auth\.test$/ }))

  async function getWithToken(token) {
    return request
      .execute(app)
      .get('/protected')
      .set('Authorization', `JWT ${token}`)
  }

  function expectSignInError(res) {
    expect(res).to.have.status(401)
    expect(res).to.be.json
    expect(res.body).to.deep.equal({ error: 'Sign in to continue.' })
  }

  it('responds with 401 when no token is sent', async () => {
    expectSignInError(await request.execute(app).get('/protected'))
  })

  it('responds with 401 for a malformed token', async () => {
    expectSignInError(await getWithToken('not-a-token'))
  })

  it('responds with 401 for a token signed with another secret', async () => {
    const token = jwt.sign({ id: user.id }, 'another secret')
    expectSignInError(await getWithToken(token))
  })

  it('responds with 401 for an expired token', async () => {
    const token = jwt.sign(
      { id: user.id, exp: Math.floor(Date.now() / 1000) - 60 },
      process.env.JWT_SECRET,
    )
    expectSignInError(await getWithToken(token))
  })

  it('responds with 401 when the user no longer exists', async () => {
    const token = user.generateJWT()
    await User.deleteOne({ _id: user._id })
    expectSignInError(await getWithToken(token))
  })

  it('lets a valid token through with the user and no password hash', async () => {
    const res = await getWithToken(user.generateJWT())
    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal({
      id: user.id,
      email: 'sam@require-auth.test',
      name: 'Sam',
    })
  })
})
