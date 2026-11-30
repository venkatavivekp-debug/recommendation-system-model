import { useRef, useState } from 'react'

const ACTION_LABELS = {
  selected: ['Select', 'Selected ✓'],
  save: ['Save', 'Saved ✓'],
  helpful: ['Helpful', 'Helpful ✓'],
  not_interested: ['Not Interested', 'Not Interested'],
}

export default function FeedbackActions({ item, actions, contextType, onFeedback }) {
  const request = useRef(0)
  const [pending, setPending] = useState(null)
  const [complete, setComplete] = useState(null)
  const [error, setError] = useState(null)
  const eventId = item.recommendation?.recommendationEventId || item.id || item.placeId
  const activePending = pending?.eventId === eventId ? pending.action : ''

  const submit = async (action) => {
    const currentRequest = ++request.current
    setPending({ action, eventId })
    setError(null)
    try {
      await onFeedback(item, action, contextType)
      if (currentRequest === request.current) setComplete({ action, eventId })
    } catch (requestError) {
      if (currentRequest === request.current) setError({ eventId, message: requestError?.message || 'Could not save this choice. Please try again.' })
    } finally {
      if (currentRequest === request.current) setPending(null)
    }
  }

  return (
    <div className="feedback-actions">
      <div className="inline-actions">
        {actions.map((action) => {
          const [label, successLabel] = ACTION_LABELS[action]
          return (
            <button
              className={`button button-ghost feedback-${action}`}
              disabled={Boolean(activePending)}
              key={action}
              onClick={() => submit(action)}
              type="button"
            >
              {activePending === action ? 'Updating…' : complete?.action === action && complete.eventId === eventId ? successLabel : label}
            </button>
          )
        })}
      </div>
      {error?.eventId === eventId ? <p className="feedback-error" role="alert">{error.message}</p> : null}
    </div>
  )
}
