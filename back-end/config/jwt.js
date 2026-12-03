import { ExtractJwt, Strategy as JwtStrategy } from 'passport-jwt'
import User from '../models/User.js'

// the front-end sends "Authorization: JWT <token>". passport-jwt rejects bad
// signatures and expired tokens before this looks the user up
const jwtStrategy = new JwtStrategy(
  {
    jwtFromRequest: ExtractJwt.fromAuthHeaderWithScheme('jwt'),
    secretOrKey: process.env.JWT_SECRET,
  },
  (payload, done) => {
    // a deleted user's token stops working
    User.findById(payload.id).then(user => done(null, user || false), done)
  },
)

export default jwtStrategy
