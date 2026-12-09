import { useContext, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import EventClosureContext from '../EventClosureContext.js'
import { backend, isDatabaseId, loadSavedEvent } from '../api.js'
import JoinedEventsContext from '../JoinedEventsContext.js'
import Layout from '../components/Layout.jsx'
import BottomNav from '../components/BottomNav.jsx'
import InviteSheet from '../components/InviteSheet.jsx'
import ListRow from '../components/ListRow.jsx'
import Button from '../components/Button.jsx'
import EmptyState from '../components/EmptyState.jsx'
import PersonalLinkSheet from '../components/PersonalLinkSheet.jsx'
import Sheet from '../components/Sheet.jsx'

// Turns 3600 (cents) into "$36.00"
function formatMoney(cents) {
  return (cents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
  })
}

// Turns "2026-10-13" into "Oct 13"
function formatDate(date) {
  return new Date(date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

function EventReceipts() {
  const { eventId } = useParams()
  const { pathname, state, key } = useLocation()
  const navigate = useNavigate()
  const { joinedAs } = useContext(JoinedEventsContext)

  // set by Create event, so a new event opens with the invite sheet
  const invite = state?.invite
  // set by Join event, so a guest sees their return link right away (#45)
  const personalLink = state?.personalLink

  const [loadedEvent, setEvent] = useState(null)
  const { closedEvents } = useContext(EventClosureContext)
  const closure = closedEvents[eventId]
  // Prefer the close response to a subsequent GET of the unchanged mock event.
  const event = closure?.event ?? loadedEvent
  const isClosed = Boolean(closure) || event?.status === 'closed'
  const [user, setUser] = useState(null)
  const [link, setLink] = useState(null)
  const [error, setError] = useState('')

  // is the "Add receipt" menu open (wireframe 13, #49)
  const [addOpen, setAddOpen] = useState(false)

  // which sheet is open: 'menu', 'link', or null (#45)
  const [sheet, setSheet] = useState(null)

  // load the event and the signed in user from the back-end (#119). A saved
  // event's receipts come from MongoDB, so new ones are there after a reload (#201)
  useEffect(() => {
    const loadEvent = isDatabaseId(eventId)
      ? loadSavedEvent(eventId)
      : backend
          .get(`/api/events/${encodeURIComponent(eventId)}`)
          .then(response => response.data)
    Promise.all([loadEvent, backend.get('/api/user')])
      .then(([loadedEvent, userResponse]) => {
        setEvent(loadedEvent)
        setUser(userResponse.data)
      })
      .catch(error => {
        // the sign in ran out, so sign in again
        if (error.response?.status === 401) {
          localStorage.removeItem('splitToken')
          navigate('/sign-in', { replace: true })
          return
        }
        setError('Could not load this event.')
      })
  }, [eventId, navigate])

  // which participant in this event is me: the guest I joined as in this
  // session, otherwise the signed in user
  const joinedId = joinedAs[eventId]

  // only a guest needs a personal return link
  useEffect(() => {
    if (!joinedId) return

    let ignore = false
    const eventPath = '/api/events/' + encodeURIComponent(eventId)
    const participantPath = '/participants/' + encodeURIComponent(joinedId)

    backend
      .get(eventPath + participantPath + '/return-link')
      .then(response => {
        if (ignore) return
        setLink(response.data)
      })
      .catch(() => {
        if (ignore) return
        setLink(null)
      })

    return () => {
      ignore = true
    }
  }, [eventId, joinedId])

  let me = null
  if (event && user) {
    for (const person of event.participants) {
      if (joinedId ? person.id === joinedId : person.userId === user.id) {
        me = person
      }
    }
  }

  let returnLink = null
  if (link && link.eventId === eventId && link.participantId === joinedId) {
    returnLink = link
  }

  // only show a sheet opened on this visit to the page
  let openSheet = ''
  if (sheet && sheet.key === key) {
    openSheet = sheet.name
  }

  function closeSheet() {
    setSheet(null)
    // drop the join or invite state so reload and Back don't reopen a sheet
    if (personalLink || invite) navigate(pathname, { replace: true })
  }

  // a photo was picked: open the form with that photo (#49)
  function photoPicked(changeEvent) {
    const file = changeEvent.target.files[0]
    if (!file) return
    // Add receipt sends the file to the back-end
    navigate(`/events/${eventId}/receipts/new`, { state: { photo: file } })
  }

  // the name of a participant, from their id
  function nameOf(participantId) {
    for (const person of event.participants) {
      if (person.id === participantId) {
        return person.name
      }
    }
    return 'Someone'
  }

  // add up every receipt's total
  let totalCents = 0
  if (event) {
    for (const receipt of event.receipts) {
      totalCents = totalCents + receipt.totalCents
    }
  }

  return (
    <Layout
      title={event ? event.name : 'Receipts'}
      subtitle={me ? 'You: ' + me.name : undefined}
      left={<Link to="/">Back</Link>}
      right={
        returnLink && (
          <button type="button" onClick={() => setSheet({ key, name: 'menu' })}>
            Menu
          </button>
        )
      }
      nav={<BottomNav eventId={eventId} />}
    >
      {isClosed && (
        <span className="mb-3 inline-block rounded-full border-2 px-3 py-1 font-semibold">
          Closed
        </span>
      )}
      <h1 tabIndex={-1} className="text-heading font-bold">
        Receipts
      </h1>

      {isClosed && (
        <p className="mt-2 text-body text-muted">
          Closed {formatDate(closure?.closedAt ?? event.closedAt)} · read-only
        </p>
      )}
      {error && <p className="mt-2 font-semibold">{error}</p>}

      {!event && !error && <p className="mt-2 text-muted">Loading receipts…</p>}

      {/* no receipts yet (wireframe 12) */}
      {event && event.receipts.length === 0 && (
        <EmptyState
          title="No receipts yet"
          description={
            isClosed
              ? 'This closed event has no receipts.'
              : 'Add the first shared expense for ' + event.name + '.'
          }
        >
          {!isClosed && (
            <Button onClick={() => setAddOpen(true)}>Add receipt</Button>
          )}
        </EmptyState>
      )}

      {/* the receipt list (wireframes 20 and 30) */}
      {event && event.receipts.length > 0 && (
        <>
          <p className="mt-2 text-body text-muted">
            {event.receipts.length}{' '}
            {event.receipts.length === 1 ? 'receipt' : 'receipts'} ·{' '}
            {formatMoney(totalCents)} total
          </p>
          {!isClosed && (
            <Button onClick={() => setAddOpen(true)} className="mt-4">
              Add receipt
            </Button>
          )}
          <ul className="mt-1">
            {event.receipts.map(receipt => (
              <ListRow
                key={receipt.id}
                title={receipt.merchant}
                subtitle={
                  'Paid by ' +
                  nameOf(receipt.payerId) +
                  ' · ' +
                  formatDate(receipt.date)
                }
                right={formatMoney(receipt.totalCents)}
                to={`/events/${eventId}/receipts/${receipt.id}`}
              />
            ))}
          </ul>
        </>
      )}

      {addOpen && (
        <Sheet title="Add receipt" onClose={() => setAddOpen(false)}>
          <Button variant="outline" to={`/events/${eventId}/receipts/new`}>
            Enter manually
          </Button>
          <label className="flex h-12 w-full cursor-pointer items-center justify-center rounded-[10px] border-[1.5px] border-ink bg-white px-4 font-semibold text-ink">
            Use a photo
            <input
              type="file"
              accept="image/*"
              onChange={photoPicked}
              className="sr-only"
            />
          </label>
        </Sheet>
      )}

      {invite && !isClosed && (
        <InviteSheet
          eventName={invite.eventName}
          inviteCode={invite.inviteCode}
          onClose={closeSheet}
        />
      )}
      {!invite &&
        returnLink &&
        me &&
        (personalLink || openSheet === 'link') && (
          <PersonalLinkSheet
            participantName={me.name}
            returnToken={returnLink.token}
            onClose={closeSheet}
          />
        )}
      {!invite && !personalLink && openSheet === 'menu' && returnLink && (
        <Sheet title={event.name} onClose={closeSheet}>
          <Button
            variant="outline"
            onClick={() => setSheet({ key, name: 'link' })}
          >
            My return link
          </Button>
        </Sheet>
      )}
    </Layout>
  )
}

export default EventReceipts
