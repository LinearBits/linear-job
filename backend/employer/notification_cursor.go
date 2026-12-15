package employer

type notificationKey struct {
	scope string
	id    int64
}

// notificationCursor tracks one stream's position per scope. An event held for
// quiet hours pins its scope's cursor just before it, so the next poll lists
// it again; later events in that scope still go out, once, remembered in sent
// until the held event is through.
type notificationCursor struct {
	candidateAfter, employerAfter int64
	sent                          map[notificationKey]bool
}

func (c *notificationCursor) take(
	events []NotificationEvent,
	nextCandidate, nextEmployer int64,
	disposition func(NotificationEvent) notificationDisposition,
) (deliver []NotificationEvent, deferred int) {
	c.candidateAfter, c.employerAfter = nextCandidate, nextEmployer
	held := map[string]bool{}
	for _, event := range events {
		key := notificationKey{event.Scope, event.ID}
		if c.sent[key] {
			continue
		}
		switch disposition(event) {
		case notificationSuppress:
			continue
		case notificationDefer:
			deferred++
			if !held[event.Scope] {
				held[event.Scope] = true
				if event.Scope == "employer" {
					c.employerAfter = event.ID - 1
				} else {
					c.candidateAfter = event.ID - 1
				}
			}
			continue
		}
		if held[event.Scope] {
			if c.sent == nil {
				c.sent = map[notificationKey]bool{}
			}
			c.sent[key] = true
		}
		deliver = append(deliver, event)
	}
	for key := range c.sent {
		if !held[key.scope] {
			delete(c.sent, key)
		}
	}
	return deliver, deferred
}
