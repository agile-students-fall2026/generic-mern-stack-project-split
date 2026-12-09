import axios from 'axios'

// Reads the mock JSON in public/mock, for screens that have not moved to the back-end yet
const api = axios.create({ baseURL: '/mock' })

// Vite answers a missing mock file with index.html, so treat a non-JSON reply as an error
api.interceptors.response.use(response =>
  typeof response.data === 'object'
    ? response
    : Promise.reject(new Error(`No mock data at ${response.config.url}`)),
)

// The Express server. Screens move from `api` to this one at a time.
export const backend = axios.create({
  baseURL: import.meta.env.VITE_BACKEND || 'http://localhost:3000',
})

// events saved in MongoDB have 24 character ids; the mock events have ids
// like evt_lisbon until every screen moves to the database
export function isDatabaseId(eventId) {
  return /^[0-9a-f]{24}$/i.test(eventId)
}

// the sign in header the back end needs for saved events
export function authHeaders() {
  const token = localStorage.getItem('splitToken')
  return token ? { Authorization: 'JWT ' + token } : {}
}

// a saved event with its people (#195), its receipts (#201) and its standard
// Settle up plan (#205). Balances and the fewest transfers plan are not worked
// out from saved receipts yet, so they start empty
export async function loadSavedEvent(eventId) {
  const path = `/api/events/${encodeURIComponent(eventId)}`
  const headers = authHeaders()
  const [eventResponse, receiptsResponse, settlementResponse] =
    await Promise.all([
      backend.get(path + '/participants', { headers }),
      backend.get(path + '/receipts', { headers }),
      backend.get(path + '/settlement', { headers }),
    ])
  return {
    ...eventResponse.data,
    receipts: receiptsResponse.data,
    balances: [],
    settlement: { all: settlementResponse.data.all, fewest: [] },
  }
}

export default api