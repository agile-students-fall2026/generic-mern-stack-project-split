// how pm2 runs the Split API on the Droplet (#313). From the repo root:
//   pm2 start deploy/ecosystem.config.cjs && pm2 save
const path = require('node:path')

module.exports = {
  apps: [
    {
      name: 'split-api',
      // pm2 starts the API in back-end, so it finds back-end/.env
      cwd: path.join(__dirname, '..', 'back-end'),
      script: 'server.js',
      // the API reads its secrets from back-end/.env, which is never committed
      env: { NODE_ENV: 'production' },
      // restart instead of running out of memory on the small Droplet
      max_memory_restart: '300M',
    },
  ],
}
