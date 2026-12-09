import { useContext, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { backend } from '../api.js'
import CreatedEventsContext from '../CreatedEventsContext.js'
import Layout from '../components/Layout.jsx'
import Button from '../components/Button.jsx'
import SectionLabel from '../components/SectionLabel.jsx'
import ListRow from '../components/ListRow.jsx'
import Sheet from '../components/Sheet.jsx'

const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
})
// Mock dates are plain YYYY-MM-DD, which JavaScript reads as UTC midnight
const shortDate = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

function eventSubtitle(event) {
  const people = event.participantCount === 1 ? 'person' : 'people'
  // a new event has no dates until its first receipt
  if (event.status === 'active' && !event.startDate) {
    return `${event.participantCount} ${people}`
  }
  const dates =
    event.status === 'closed'
      ? `Closed ${shortDate.format(new Date(event.closedAt))}`
      : shortDate
          .formatRange(new Date(event.startDate), new Date(event.endDate))
          // same month: "Oct 10–14", not "Oct 10 – 14"
          .replace(/(\d)\s–\s(\d)/, '$1–$2')
  return `${dates} · ${event.participantCount} ${people}`
}

function renderEventList(events, emptyText) {
  if (events.length === 0) {
    return <p className="mt-3.5 text-body text-muted">{emptyText}</p>
  }
  return (
    <ul>
      {events.map(event => (
        <ListRow
          key={event.id}
          title={event.name}
          subtitle={eventSubtitle(event)}
          right={money.format(event.totalCents / 100)}
          to={`/events/${event.id}`}
        />
      ))}
    </ul>
  )
}

function MyEvents() {
  const [events, setEvents] = useState([])
  const { createdEvents } = useContext(CreatedEventsContext)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const [user, setUser] = useState(null)
  const [accountOpen, setAccountOpen] = useState(false)

  const [accountLoading, setAccountLoading] = useState(true)
  const [accountError, setAccountError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')

  // the signed in account, for "Signed in as" in the Account menu
  useEffect(() => {
    let ignore = false

    backend
      .get('/api/user')
      .then(response => {
        if (!ignore) {
          setUser(response.data)
          setAccountLoading(false)
        }
      })
      .catch(() => {
        if (!ignore) {
          setAccountError('Could not load your account.')
          setAccountLoading(false)
        }
      })

    return () => {
      ignore = true
    }
  }, [])

  function signOut() {
    setSignOutError('')
    setSigningOut(true)

    backend
      .post('/api/auth/sign-out')
      .then(() => {
        localStorage.removeItem('splitToken')
        navigate('/sign-in', { replace: true })
      })
      .catch(() => {
        setSignOutError('can not sign out. try again please.')
        setSigningOut(false)
      })
  }

  useEffect(() => {
    let ignore = false
    const token = localStorage.getItem('splitToken')

    const headers = {}

    if (token) {
      headers.Authorization = 'JWT ' + token
    }

    backend
      .get('/api/events', { headers })
      .then(response => {
        if (!ignore) setEvents(response.data)
      })
      .catch(error => {
        if (ignore) return

        if (error.response && error.response.status === 401) {
          localStorage.removeItem('splitToken')
          navigate('/sign-in', { replace: true })
          return
        }

        setError('Could not load your events.')
      })
      .finally(() => {
        if (!ignore) setLoaded(true)
      })
    return () => {
      ignore = true
    }
  }, [navigate])

  return (
    <Layout
      title="My events"
      right={
        <button
          type="button"
          className="py-2"
          onClick={() => setAccountOpen(true)}
        >
          Account
        </button>
      }
    >
      <h1 className="sr-only">My events</h1>
      <Button to="/events/new">Create event</Button>
      {!loaded ? (
        <p role="status" className="mt-4 text-body text-muted">
          Loading events…
        </p>
      ) : error ? (
        <p role="alert" className="mt-4 text-body font-semibold">
          {error}
        </p>
      ) : (
        <>
          <SectionLabel>Active</SectionLabel>
          {renderEventList(
            [...createdEvents, ...events].filter(
              event => event.status === 'active',
            ),
            'No active events.',
          )}
          <SectionLabel>Past</SectionLabel>
          {renderEventList(
            events.filter(event => event.status === 'closed'),
            'No past events yet.',
          )}
        </>
      )}
      {accountOpen && (
        <Sheet
          title="Account"
          description={user ? `Signed in as ${user.email}` : undefined}
          onClose={() => setAccountOpen(false)}
        >
          {accountLoading && <p role="status">Loading account…</p>}
          {accountError && <p role="alert">{accountError}</p>}
          {signOutError && <p role="alert">{signOutError}</p>}
          <Button variant="outline" onClick={signOut} disabled={signingOut}>
            Sign out
          </Button>
        </Sheet>
      )}
    </Layout>
  )
}

export default MyEvents
