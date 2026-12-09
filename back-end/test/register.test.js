import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import jwt from 'jsonwebtoken'
import app from '../app.js'
import User from '../models/User.js'

use(chaiHttp)

function register(body) {
  return request.execute(app).post('/api/auth/register').send(body)
}

// every account these tests make uses this domain, so cleanup only removes them
const valid = { email: 'jamie@register.test', password: 'correct horse' }

describe('POST /api/auth/register', () => {
  // the unique email index must exist before the duplicate tests
  before(() => User.init())
  afterEach(() => User.deleteMany({ email: /@register\.test$/ }))

  it('responds with 201 and a token for the new account', async () => {
    const res = await register(valid)

    expect(res).to.have.status(201)
    expect(res).to.be.json
    expect(res.body).to.have.all.keys('token')

    const user = await User.findOne({ email: valid.email })
    const payload = jwt.verify(res.body.token, process.env.JWT_SECRET)
    expect(payload.id).to.equal(user.id)
  })

  it('saves the account with a hash instead of the password', async () => {
    await register(valid)
    const user = await User.findOne({ email: valid.email })

    expect(user.password).to.not.equal(valid.password)
    expect(await user.validPassword(valid.password)).to.equal(true)
  })

  it('saves the email trimmed and in lowercase', async () => {
    await register({ ...valid, email: '  Jamie@Register.TEST  ' })

    expect(await User.countDocuments({ email: valid.email })).to.equal(1)
  })

  it('never sends the password back', async () => {
    const res = await register(valid)

    expect(JSON.stringify(res.body)).to.not.include(valid.password)
  })

  it('responds with 409 when the email is already in use', async () => {
    await register(valid)
    const res = await register(valid)

    expect(res).to.have.status(409)
    expect(res.body.error).to.equal(
      'An account with this email already exists.',
    )
    expect(await User.countDocuments({ email: valid.email })).to.equal(1)
  })

  it('treats the email the same whatever its capital letters', async () => {
    await register(valid)
    const res = await register({ ...valid, email: 'JAMIE@register.test' })

    expect(res).to.have.status(409)
  })

  it('responds with 400 when no body is sent', async () => {
    const res = await request.execute(app).post('/api/auth/register')

    expect(res).to.have.status(400)
    expect(res.body.error).to.equal('Enter your email and password.')
  })

  for (const [label, body] of [
    ['is missing', { password: 'correct horse' }],
    ['is empty', { email: '', password: 'correct horse' }],
    ['is only spaces', { email: '   ', password: 'correct horse' }],
    ['is not text', { email: 42, password: 'correct horse' }],
  ]) {
    it(`responds with 400 when the email ${label}`, async () => {
      const res = await register(body)

      expect(res).to.have.status(400)
      expect(res.body.error).to.equal('Enter your email.')
    })
  }

  for (const [label, body] of [
    ['is missing', { email: 'jamie@register.test' }],
    ['is empty', { email: 'jamie@register.test', password: '' }],
    ['is only spaces', { email: 'jamie@register.test', password: '   ' }],
  ]) {
    it(`responds with 400 when the password ${label}`, async () => {
      const res = await register(body)

      expect(res).to.have.status(400)
      expect(res.body.error).to.equal('Enter your password.')
      expect(await User.countDocuments({ email: /@register\.test$/ })).to.equal(
        0,
      )
    })
  }
})