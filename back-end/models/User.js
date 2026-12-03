import bcrypt from 'bcryptjs'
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

// replies never include the password hash
UserSchema.set('toJSON', {
  transform: (doc, ret) => ({
    id: ret._id.toString(),
    email: ret.email,
    name: ret.name,
  }),
})

export default mongoose.model('User', UserSchema)
