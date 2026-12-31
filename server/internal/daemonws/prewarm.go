package daemonws

import (
	"encoding/json"
	"log/slog"

	"github.com/oklog/ulid/v2"

	"github.com/multica-ai/multica/server/internal/realtime"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// The prewarm hint asks a runtime's daemon to start an agent process ahead of a
// conversation's next message. Like every hint it is best effort: when it is
// lost the turn launches its process as usual.

func prewarmFrame(runtimeID, chatSessionID string, idleSeconds int) ([]byte, error) {
	return json.Marshal(protocol.Message{
		Type: protocol.EventDaemonPrewarm,
		Payload: mustMarshalRaw(protocol.PrewarmPayload{
			RuntimeID:     runtimeID,
			ChatSessionID: chatSessionID,
			IdleSeconds:   idleSeconds,
		}),
	})
}

// NotifyPrewarm sends the hint to the daemon that owns runtimeID.
func (h *Hub) NotifyPrewarm(runtimeID, chatSessionID string, idleSeconds int) {
	if h == nil || runtimeID == "" || chatSessionID == "" {
		return
	}
	if frame, err := prewarmFrame(runtimeID, chatSessionID, idleSeconds); err == nil {
		h.notifyFrame(runtimeID, frame, "")
	}
}

// NotifyPrewarm also publishes the hint for the other API nodes.
func (n *RelayNotifier) NotifyPrewarm(runtimeID, chatSessionID string, idleSeconds int) {
	if runtimeID == "" || chatSessionID == "" {
		return
	}
	frame, err := prewarmFrame(runtimeID, chatSessionID, idleSeconds)
	if err != nil {
		return
	}
	eventID := ulid.Make().String()
	if n.local != nil {
		n.local.notifyFrame(runtimeID, frame, eventID)
	}
	if n.relay == nil {
		return
	}
	if err := n.relay.PublishWithID(realtime.ScopeDaemonRuntime, chatSessionID, "", frame, eventID); err != nil {
		slog.Warn("daemon websocket prewarm publish failed", "error", err, "runtime_id", runtimeID)
	}
}
