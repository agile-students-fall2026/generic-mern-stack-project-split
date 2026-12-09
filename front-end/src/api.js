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

// sign in and register keep the token under this key; routes that need an
// account reply 401 without it
backend.interceptors.request.use(config => {
  const token = localStorage.getItem('splitToken')
  if (token) config.headers.Authorization = `JWT ${token}`
  return config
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

// the account id inside the sign in token, so a saved event's screen knows
// which person is you (#208). It only decides which buttons to show; the back
// end checks the token itself before saving anything
export function signedInUserId() {
  const token = localStorage.getItem('splitToken')
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(payload)).id ?? null
  } catch {
    return null
  }
}

// a saved event with its people (#195), its receipts (#201) and both Settle up
// plans (#205, #206). Balances are not shown from saved receipts yet, so they
// start empty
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
    settlement: settlementResponse.data,
  }
}

export function getEventDetails(eventId) {
  return backend.get('/api/events/' + encodeURIComponent(eventId), {
    headers: authHeaders(),
  })
}

export default api
