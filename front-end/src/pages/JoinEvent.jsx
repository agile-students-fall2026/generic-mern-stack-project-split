import { useContext, useEffect, useState } from 'react'

import { useNavigate, useParams } from 'react-router-dom'

import Layout from '../components/Layout.jsx'

import { backend, isDatabaseId } from '../api.js'

import JoinedEventsContext from '../JoinedEventsContext.js'

import './JoinEvent.css'

function JoinEvent() {
  const [lookup, setLookup] = useState(null)

  const [request, setRequest] = useState(null)
  const [reply, setReply] = useState(null)
  const navigate = useNavigate()
  const [submitting, setSubmitting] = useState(false)
  const [message, setMessage] = useState('')
  const { inviteCode } = useParams()
  const busy = submitting && request && request.code === inviteCode
  const { joinedAs, addJoin } = useContext(JoinedEventsContext)

  useEffect(() => {
    let ignore = false
    if (!request || request.code !== inviteCode) return

    const path = '/api/invites/' + encodeURIComponent(request.code) + '/join'

    backend
      .post(path, { name: request.name })
      .then(res => {
        if (ignore) return
        setReply({ code: request.code, participant: res.data })
        setSubmitting(false)
      })
      .catch(() => {
        if (!ignore) {
          setMessage('Could not join this event. Please try again.')
          setSubmitting(false)
        }
      })
    return () => {
      ignore = true
    }
  }, [request, inviteCode])

  useEffect(() => {
    if (reply && reply.code === inviteCode) {
      const participant = reply.participant
      if (isDatabaseId(participant.eventId)) {
        navigate('/r/' + encodeURIComponent(participant.returnToken), {
          replace: true,
        })
        return
      }
      if (joinedAs[participant.eventId] !== participant.id) {
        addJoin(participant)
      } else {
        navigate(`/events/${encodeURIComponent(participant.eventId)}`, {
          state: { personalLink: true },
        })
      }
    }
  }, [reply, inviteCode, joinedAs, addJoin, navigate])

  useEffect(() => {
    let ignore = false
    const path = '/api/invites/' + encodeURIComponent(inviteCode)

    backend
      .get(path)
      .then(res => {
        if (ignore) return
        setLookup({ code: inviteCode, invite: res.data, failed: false })
      })
      .catch(error => {
        if (ignore) return

        let failed = true
        if (error.response && error.response.status === 404) {
          failed = false
        }

        setLookup({ code: inviteCode, invite: null, failed: failed })
      })

    return () => {
      ignore = true
    }
  }, [inviteCode])

  let invite = null
  if (lookup && lookup.code === inviteCode) {
    invite = lookup.invite
  }

  function handleSubmit(event) {
    event.preventDefault()
    const name = event.target.guestName.value.trim()
    if (busy) return

    if (name === '') {
      setMessage('Please enter your name.')
    } else {
      setSubmitting(true)
      setMessage('')
      setRequest({ code: inviteCode, name: name })
    }
  }

  if (!lookup || lookup.code !== inviteCode) {
    return (
      <Layout title="Split">
        <p>Loading invitation...</p>
      </Layout>
    )
  } else if (lookup.failed) {
    return (
      <Layout title="Split">
        <p role="alert">Could not load this invitation. Please try again.</p>
      </Layout>
    )
  } else if (invite === null) {
    return (
      <Layout title="Split">
        <h1 className="text-heading font-bold">This link isn't valid</h1>
        <p>Invalid link.</p>
      </Layout>
    )
  } else {
    return (
      <Layout title="Split">
        <h1 className="text-heading font-bold">Join {invite.eventName}</h1>
        <p>
          {invite.organizerName} invited you to split costs for this trip. No
          account needed.
        </p>
        <form className="join-form" onSubmit={handleSubmit}>
          <label htmlFor="guestName">Your name</label>
          <br />
          <input type="text" name="guestName" id="guestName" />
          <br />
          <input
            className="join-submit"
            type="submit"
            disabled={busy}
            value={busy ? 'Joining...' : 'Join event'}
          />
          <p className="join-error">{message}</p>
        </form>
        <p>Others in the event will see this name.</p>
      </Layout>
    )
  }
}

export default JoinEvent
