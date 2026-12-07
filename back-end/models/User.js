import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'

const UserSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true,
  },
  name: { type: String, trim: true },
  // holds the bcrypt hash once saved
  password: { type: String, required: true },
})

// hash the password only when it is new or changed, never a hash twice
UserSchema.pre('save', async function () {
  if (!this.isModified('password')) return
  this.password = await bcrypt.hash(this.password, 10)
})

UserSchema.methods.validPassword = function (password) {
  return bcrypt.compare(password, this.password)
}

UserSchema.methods.generateJWT = function () {
  return jwt.sign({ id: this.id }, process.env.JWT_SECRET, {
    expiresIn: `${process.env.JWT_EXP_DAYS}d`,
  })
}

// replies never include the password hash
UserSchema.set('toJSON', {
  transform: (doc, ret) => ({
    id: ret._id.toString(),
    email: ret.email,
    name: ret.name,
  }),
})

export default mongoose.model('User', UserSchema)
