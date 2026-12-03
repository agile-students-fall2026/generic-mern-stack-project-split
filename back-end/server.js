import 'dotenv/config'
import app from './app.js'
import { connectDatabase } from './config/database.js'

const port = process.env.PORT || 3000

try {
  await connectDatabase()
  console.log('Connected to MongoDB')
} catch (error) {
  // the error names the problem (for example a wrong password) but not the uri
  console.error(`Could not connect to MongoDB: ${error.message}`)
  process.exit(1)
}

app.listen(port, error => {
  // Express 5 passes listen errors (for example EADDRINUSE) here instead of throwing them
  if (error) throw error
  console.log(`Server running on http://localhost:${port}`)
})
