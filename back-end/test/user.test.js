import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app from '../app.js'

import User from '../models/User.js'

use(chaiHttp)

describe('GET /api/user', () => {
  it('returns the mock current user', async () => {
    const res = await request.execute(app).get('/api/user')

    expect(res).to.have.status(200)
    expect(res).to.be.json
    expect(res.body).to.have.property('id')
    expect(res.body).to.have.property('name')
    expect(res.body).to.have.property('email')
  })
})

describe('GET /api/user/me', () => {
  it('requires sign-in', async () => {
    const res = await request.execute(app).get('/api/user/me')
    expect(res).to.have.status(401)
  })

  it('returns only the signed-in account email', async () => {
    const account = await User.create({
      email: 'account-menu@example.com',
      password: 'test-password',
    })

    const res = await request
      .execute(app)
      .get('/api/user/me')
      .set('Authorization', 'JWT ' + account.generateJWT())

    expect(res).to.have.status(200)
    expect(res.body).to.deep.equal({ email: account.email })
  })
})
