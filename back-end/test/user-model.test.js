import { expect } from 'chai'
import jwt from 'jsonwebtoken'
import User from '../models/User.js'

describe('User model', () => {
  // the unique email index must exist before the duplicate test
  before(() => User.init())
  afterEach(() => User.deleteMany({ email: /@user-model\.test$/ }))

  it('saves a user with a normalized email and reads it back', async () => {
    const user = await User.create({
      email: '  Sam@User-Model.TEST ',
      name: 'Sam',
      password: 'correct horse',
    })
    const found = await User.findById(user._id)
    expect(found.email).to.equal('sam@user-model.test')
    expect(found.name).to.equal('Sam')
  })

  it('stores a hash instead of the password', async () => {
    const user = await User.create({
      email: 'sam@user-model.test',
      password: 'correct horse',
    })
    const found = await User.findById(user._id)
    expect(found.password)
      .to.be.a('string')
      .that.does.not.equal('correct horse')
    expect(await found.validPassword('correct horse')).to.equal(true)
    expect(await found.validPassword('wrong horse')).to.equal(false)
  })

  it('requires an email and a password', async () => {
    const error = await User.create({ name: 'Sam' }).catch(error => error)
    expect(error.name).to.equal('ValidationError')
    expect(error.errors).to.have.keys('email', 'password')
  })

  it('rejects an email that is already used, in any case', async () => {
    await User.create({ email: 'sam@user-model.test', password: 'one' })
    const error = await User.create({
      email: 'SAM@user-model.test',
      password: 'two',
    }).catch(error => error)
    // 11000 is MongoDB's duplicate key error
    expect(error.code).to.equal(11000)
  })

  it('leaves the password hash out of JSON', async () => {
    const user = await User.create({
      email: 'sam@user-model.test',
      name: 'Sam',
      password: 'correct horse',
    })
    expect(user.toJSON()).to.deep.equal({
      id: user._id.toString(),
      email: 'sam@user-model.test',
      name: 'Sam',
    })
  })

  it('signs a token with its id that expires after JWT_EXP_DAYS days', async () => {
    const user = await User.create({
      email: 'sam@user-model.test',
      password: 'correct horse',
    })
    const payload = jwt.verify(user.generateJWT(), process.env.JWT_SECRET)
    expect(payload.id).to.equal(user.id)
    expect(payload.exp - payload.iat).to.equal(
      Number(process.env.JWT_EXP_DAYS) * 24 * 60 * 60,
    )
  })
})
