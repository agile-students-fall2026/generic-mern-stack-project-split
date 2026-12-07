import 'dotenv/config'
import app from './app.js'
import { connectDatabase } from './config/database.js'

const port = process.env.PORT || 3000

try {
  await connectDatabase()
  console.log('Connected to MongoDB')
} catch {
  // driver messages can quote parts of the uri, such as the username
  console.error('Could not connect to MongoDB. Check MONGODB_URI in .env.')
  process.exit(1)
}

app.listen(port, error => {
  // Express 5 passes listen errors (for example EADDRINUSE) here instead of throwing them
  if (error) throw error
  console.log(`Server running on http://localhost:${port}`)
})
