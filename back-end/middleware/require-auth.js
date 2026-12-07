import passport from 'passport'

// passport's own 401 reply is plain text, and routes reply with JSON errors
export default function requireAuth(req, res, next) {
  passport.authenticate('jwt', { session: false }, (error, user) => {
    if (error) return next(error)
    if (!user) return res.status(401).json({ error: 'Sign in to continue.' })
    req.user = user
    next()
  })(req, res, next)
}
