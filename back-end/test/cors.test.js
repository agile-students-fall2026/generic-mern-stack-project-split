import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import app, { allowedOrigins } from '../app.js'

use(chaiHttp)

describe('CORS', () => {
  it('lets the front end call the API from localhost', async () => {
    const res = await request
      .execute(app)
      .get('/api')
      .set('Origin', 'http://localhost:5173')
    expect(res.headers['access-control-allow-origin']).to.equal(
      'http://localhost:5173',
    )
  })

  it('lets the front end call the API from 127.0.0.1', async () => {
    const res = await request
      .execute(app)
      .get('/api')
      .set('Origin', 'http://127.0.0.1:5173')
    expect(res.headers['access-control-allow-origin']).to.equal(
      'http://127.0.0.1:5173',
    )
  })

  it('does not name other sites', async () => {
    const res = await request
      .execute(app)
      .get('/api')
      .set('Origin', 'http://evil.example')
    expect(res.headers['access-control-allow-origin']).to.equal(undefined)
  })

  it('reads one or more addresses from FRONT_END_DOMAIN', () => {
    expect(allowedOrigins('http://localhost:4000')).to.deep.equal([
      'http://localhost:4000',
    ])
    expect(
      allowedOrigins('http://localhost:4000, http://127.0.0.1:4000'),
    ).to.deep.equal(['http://localhost:4000', 'http://127.0.0.1:4000'])
  })
})