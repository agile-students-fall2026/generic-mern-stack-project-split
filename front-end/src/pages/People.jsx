import { useContext, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import EventClosureContext from '../EventClosureContext.js'
import { authHeaders, backend, isDatabaseId, loadSavedEvent } from '../api.js'
import Layout from '../components/Layout.jsx'
import BottomNav from '../components/BottomNav.jsx'
import ListRow from '../components/ListRow.jsx'
import Button from '../components/Button.jsx'
import Sheet from '../components/Sheet.jsx'
import ConfirmDialog from '../components/ConfirmDialog.jsx'
import TextField from '../components/TextField.jsx'

// Turns "2026-10-14" into "Oct 14"
function formatDate(date) {
  return new Date(date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

// The grey line under each name, like "Joined Oct 14 · no receipts"
function getSubtitle(person, receipts, viewerId) {
  if (person.role === 'organizer') {
    return person.id === viewerId ? 'Organizer · you' : 'Organizer'
  }

  // is this person the payer or in the split of any receipt?
  let onAReceipt = false
  for (const receipt of receipts ?? []) {
    if (receipt.payerId === person.id) {
      onAReceipt = true
    }
    for (const share of receipt.shares) {
      if (share.participantId === person.id) {
        onAReceipt = true
      }
    }
  }

  const joined = 'Joined ' + formatDate(person.joinedAt)
  return onAReceipt || receipts == null ? joined : joined + ' · no receipts'
}

// Keep monetary amounts intact: merging identities must not re-split receipts.
function mergeParticipants(event, sourceId, targetId) {
  const source = event.participants.find(person => person.id === sourceId)
  const target = event.participants.find(person => person.id === targetId)
  if (
    !source ||
    !target ||
    sourceId === targetId ||
    source.role === 'organizer'
  ) {
    return event
  }
  const resolveId = id => (id === sourceId ? targetId : id)
  return {
    ...event,
    participants: event.participants.filter(person => person.id !== sourceId),
    receipts: event.receipts.map(receipt => {
      const shares = []
      for (const share of receipt.shares) {
        const participantId = resolveId(share.participantId)
        const existing = shares.find(
          item => item.participantId === participantId,
        )
        if (existing) {
          existing.amountCents += share.amountCents
          if (existing.percent != null && share.percent != null) {
            existing.percent += share.percent
          }
        } else {
          shares.push({ ...share, participantId })
        }
      }
      return { ...receipt, payerId: resolveId(receipt.payerId), shares }
    }),
    balances: event.balances
      .filter(balance => balance.participantId !== sourceId)
      .map(balance => {
        if (balance.participantId !== targetId) return balance
        const sourceBalance = event.balances.find(
          item => item.participantId === sourceId,
        )
        return {
          ...balance,
          paidCents: balance.paidCents + (sourceBalance?.paidCents ?? 0),
          shareCents: balance.shareCents + (sourceBalance?.shareCents ?? 0),
          netCents: balance.netCents + (sourceBalance?.netCents ?? 0),
        }
      }),
    // Preserve individual records and their statuses, including internal transfers.
    // A shared settlement service will need to distinguish history from new plans.
    settlement: Object.fromEntries(
      Object.entries(event.settlement).map(([plan, payments]) => [
        plan,
        payments.map(payment => ({
          ...payment,
          fromId: resolveId(payment.fromId),
          toId: resolveId(payment.toId),
        })),
      ]),
    ),
  }
}

function People() {
  const { eventId } = useParams()
  // Reset page state if navigation changes the event without unmounting the route.
  return <PeopleEvent key={eventId} eventId={eventId} />
}

function PeopleEvent({ eventId }) {
  const navigate = useNavigate()
  // Event data comes from the Express back-end.
  const [event, setEvent] = useState(null)
  const { closedEvents } = useContext(EventClosureContext)
  const closure = closedEvents[eventId]
  const isClosed = Boolean(closure) || event?.status === 'closed'
  const participants = event?.participants ?? []
  const canManage = !isDatabaseId(eventId) || event?.viewerIsOrganizer === true
  const viewerId = isDatabaseId(eventId)
    ? event?.viewerParticipantId
    : participants.find(person => person.role === 'organizer')?.id
  const [error, setError] = useState('')

  // the person whose Options menu is open (null means closed)
  const [selected, setSelected] = useState(null)

  // the rename dialog: is it open, what is typed, and any error
  const [renameOpen, setRenameOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [nameError, setNameError] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [mergeOpen, setMergeOpen] = useState(false)
  const [targetId, setTargetId] = useState('')
  const [confirmMergeOpen, setConfirmMergeOpen] = useState(false)
  const [merging, setMerging] = useState(false)
  const [mergeError, setMergeError] = useState('')
  const [notice, setNotice] = useState('')
  const target = participants.find(person => person.id === targetId)

  // load the event when the page opens
  useEffect(() => {
    let cancelled = false

    // a saved event: its people (#195) and receipts (#201) come from MongoDB,
    // for its members only
    if (isDatabaseId(eventId)) {
      loadSavedEvent(eventId)
        .then(savedEvent => {
          if (!cancelled) setEvent(savedEvent)
        })
        .catch(error => {
          if (cancelled) return
          if (error.response?.status === 401) {
            localStorage.removeItem('splitToken')
            navigate('/sign-in', { replace: true })
            return
          }
          setError('Could not load this event.')
        })
      return () => {
        cancelled = true
      }
    }

    backend
      .get(`/api/events/${encodeURIComponent(eventId)}`)
      .then(response => {
        if (cancelled) return
        setEvent(response.data)
      })
      .catch(() => {
        if (!cancelled) setError('Could not load this event.')
      })
    return () => {
      cancelled = true
    }
  }, [eventId, navigate])

  function openRename() {
    setNewName(selected.name)
    setNameError('')
    setRenameOpen(true)
  }

  function closeRename() {
    setRenameOpen(false)
    setSelected(null)
  }

  // send the new name to the back-end, then show the name from its reply (#130).
  // For a saved event the back end also saves it, so it stays after a refresh (#196)
  function saveRename() {
    if (isClosed || !canManage || savingName) return
    // checked here too, so an empty name doesn't need a trip to the server
    if (newName.trim() === '') {
      setNameError('Enter a name.')
      return
    }
    setSavingName(true)
    setNameError('')
    backend
      .post(
        `/api/events/${encodeURIComponent(eventId)}/participants/${encodeURIComponent(selected.id)}/rename`,
        { name: newName },
        { headers: authHeaders() },
      )
      .then(response => {
        const renamed = response.data
        // make a new list where only the renamed person changes
        setEvent(current => ({
          ...current,
          participants: current.participants.map(person =>
            person.id === renamed.id ? renamed : person,
          ),
        }))
        closeRename()
      })
      .catch(error => {
        // the sign in ran out, so sign in again like when the page loads
        if (error.response?.status === 401) {
          localStorage.removeItem('splitToken')
          navigate('/sign-in', { replace: true })
          return
        }
        // the server explains a 400, 403 or 404; otherwise the request never got there
        setNameError(
          error.response?.data?.error || 'Could not rename. Try again.',
        )
      })
      .finally(() => {
        setSavingName(false)
      })
  }

  function closeMerge() {
    if (merging) return
    setMergeOpen(false)
    setConfirmMergeOpen(false)
    setTargetId('')
    setSelected(null)
    setMergeError('')
  }

  async function saveMerge() {
    if (isClosed || !canManage || merging) return
    if (!selected || !target) return
    setMerging(true)
    setMergeError('')
    try {
      const response = await backend.post(
        `/api/events/${encodeURIComponent(eventId)}/participants/merge`,
        { sourceId: selected.id, targetId: target.id },
        { headers: authHeaders() },
      )
      if (isDatabaseId(eventId)) {
        // Keep the page consistent immediately after the successful write.
        setEvent(current => ({
          ...mergeParticipants(current, selected.id, target.id),
          ...response.data,
        }))
        setNotice(`${selected.name} merged into ${target.name}`)
        setMergeOpen(false)
        setConfirmMergeOpen(false)
        setTargetId('')
        setSelected(null)
        try {
          const savedEvent = await loadSavedEvent(eventId)
          setEvent({ ...savedEvent, balances: response.data.balances })
        } catch (error) {
          // The merge already succeeded. Do not offer to submit it again.
          if (error.response?.status === 401) {
            localStorage.removeItem('splitToken')
            navigate('/sign-in', { replace: true })
          } else {
            setNotice(
              'Participants merged. Could not reload all details; please refresh the page.',
            )
          }
        }
        return
      }
      setEvent(current => {
        const merged = mergeParticipants(current, selected.id, target.id)
        // The mock server does not persist earlier merges. Do not restore people
        // already removed on this page, or overwrite locally renamed names.
        return {
          ...merged,
          participants: response.data.participants
            .filter(person =>
              merged.participants.some(item => item.id === person.id),
            )
            .map(person => ({
              ...person,
              name: merged.participants.find(item => item.id === person.id)
                .name,
            })),
        }
      })
      setNotice(`${selected.name} merged into ${target.name}`)
      setMergeOpen(false)
      setConfirmMergeOpen(false)
      setTargetId('')
      setSelected(null)
    } catch (error) {
      if (error.response?.status === 401) {
        localStorage.removeItem('splitToken')
        navigate('/sign-in', { replace: true })
        return
      }
      setMergeError(
        typeof error.response?.data?.error === 'string'
          ? error.response.data.error
          : 'Could not merge participants. Please try again.',
      )
    } finally {
      setMerging(false)
    }
  }

  const viewer = participants.find(person => person.id === viewerId)

  return (
    <Layout
      title={mergeOpen ? 'Merge' : event ? event.name : 'People'}
      subtitle={!mergeOpen && viewer ? 'You: ' + viewer.name : undefined}
      left={
        mergeOpen ? (
          <button onClick={closeMerge} disabled={merging}>
            Cancel
          </button>
        ) : (
          <Link to="/">Back</Link>
        )
      }
      nav={!mergeOpen && <BottomNav eventId={eventId} />}
    >
      <h1 tabIndex={-1} className="text-heading font-bold">
        {mergeOpen ? `Merge ${selected.name} into…` : 'People'}
      </h1>

      {isClosed && (
        <p className="mt-2 text-body text-muted">Closed · read-only</p>
      )}
      {error && (
        <p role="alert" className="mt-2 font-semibold">
          {error}
        </p>
      )}

      {!event && !error && (
        <p role="status" className="mt-2 text-muted">
          Loading people…
        </p>
      )}

      {!isClosed && mergeOpen && (
        <>
          <p className="mt-2 text-body text-muted">
            Pick the person {selected.name} really is. Their receipts and
            payments will move to that person.
          </p>
          <fieldset className="mt-4" disabled={merging}>
            <legend className="sr-only">Merge into</legend>
            {participants
              .filter(person => person.id !== selected.id)
              .map(person => (
                <label
                  key={person.id}
                  className="flex min-h-16 cursor-pointer items-center gap-3 border-b border-line py-3"
                >
                  <input
                    type="radio"
                    name="merge-target"
                    value={person.id}
                    checked={targetId === person.id}
                    onChange={() => setTargetId(person.id)}
                    className="h-5 w-5 accent-black"
                  />
                  <span>
                    <span className="block font-semibold">{person.name}</span>
                    {person.name.trim().split(/\s+/)[0].toLowerCase() ===
                      selected.name.trim().split(/\s+/)[0].toLowerCase() && (
                      <span className="block text-body text-muted">
                        Same first name
                      </span>
                    )}
                  </span>
                </label>
              ))}
          </fieldset>
          <Button
            className="mt-4 w-full"
            disabled={!target || merging}
            onClick={() => {
              setMergeError('')
              setConfirmMergeOpen(true)
            }}
          >
            Continue
          </Button>
        </>
      )}

      {event && !mergeOpen && (
        <>
          {notice && (
            <p
              role="status"
              className="mt-4 rounded-lg border border-line bg-surface p-3 font-semibold"
            >
              {notice}
            </p>
          )}
          <p className="mt-2 text-body text-muted">
            {participants.length}{' '}
            {participants.length === 1 ? 'person' : 'people'} in this event
          </p>
          <ul className="mt-1">
            {participants.map(person => (
              <ListRow
                key={person.id}
                title={person.name}
                subtitle={getSubtitle(person, event.receipts, viewerId)}
                right={
                  !isClosed &&
                  canManage &&
                  person.role !== 'organizer' && (
                    <Button
                      variant="outline"
                      small
                      onClick={() => {
                        setSelected(person)
                        setNotice('')
                      }}
                    >
                      Options
                    </Button>
                  )
                }
              />
            ))}
          </ul>
        </>
      )}

      {/* Options menu (wireframe 32) */}
      {!isClosed && canManage && selected && !renameOpen && !mergeOpen && (
        <Sheet
          title={selected.name}
          description={getSubtitle(selected, event.receipts, viewerId)}
          onClose={() => setSelected(null)}
        >
          <Button variant="outline" onClick={openRename}>
            Rename
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setTargetId('')
              setMergeOpen(true)
            }}
          >
            Merge into…
          </Button>
        </Sheet>
      )}

      {!isClosed && confirmMergeOpen && target && (
        <ConfirmDialog
          title={`Merge ${selected.name} into ${target.name}?`}
          description={`${selected.name} will be removed. Their receipts and payments move to ${target.name}. This can't be undone.`}
          confirmLabel={merging ? 'Merging…' : 'Merge'}
          busy={merging}
          onConfirm={saveMerge}
          onClose={() => setConfirmMergeOpen(false)}
        >
          {mergeError && (
            <p role="alert" className="font-semibold">
              {mergeError}
            </p>
          )}
          {merging && <p role="status">Merging participants…</p>}
        </ConfirmDialog>
      )}

      {/* Rename dialog (wireframe 33) */}
      {!isClosed && renameOpen && (
        <ConfirmDialog
          title="Rename participant"
          confirmLabel={savingName ? 'Saving…' : 'Save'}
          busy={savingName}
          onConfirm={saveRename}
          onClose={closeRename}
        >
          <TextField
            label="Name"
            value={newName}
            maxLength={50}
            onChange={e => {
              setNewName(e.target.value)
              setNameError('')
            }}
            error={nameError}
          />
        </ConfirmDialog>
      )}
    </Layout>
  )
}

export default People
