package handler

import (
	"encoding/base64"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

// The paged form of GET /api/chat/sessions. A caller asks for it with `limit`,
// `cursor`, `q` (title search) or `agent_id`; without them the route keeps
// answering the whole list as a plain array, which is what older clients read.

const (
	chatSessionPageDefault = 50
	chatSessionPageMax     = 200
)

// Ranks of the paged order: what needs the reader comes in the first page.
const (
	chatRankPinned = iota
	chatRankWaiting
	chatRankUnread
	chatRankRest
)

// ChatSessionPageResponse is one page of discussions.
type ChatSessionPageResponse struct {
	Sessions   []ChatSessionResponse `json:"sessions"`
	NextCursor *string               `json:"next_cursor"`
}

type chatSessionKey struct {
	rank int
	at   int64
	id   string
}

type chatSessionPage struct {
	limit   int
	after   *chatSessionKey
	search  string
	agentID string
}

func chatActivityAt(lastMessage, updated pgtype.Timestamptz) time.Time {
	if lastMessage.Valid {
		return lastMessage.Time
	}
	return updated.Time
}

// parseChatSessionPage returns nil when the request asks for the whole list. It
// writes the error response itself when a parameter is invalid.
func parseChatSessionPage(w http.ResponseWriter, r *http.Request) (*chatSessionPage, bool) {
	query := r.URL.Query()
	if !query.Has("limit") && !query.Has("cursor") && !query.Has("q") && !query.Has("agent_id") {
		return nil, true
	}
	page := &chatSessionPage{limit: chatSessionPageDefault, search: strings.ToLower(strings.TrimSpace(query.Get("q")))}
	if raw := query.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			writeError(w, http.StatusBadRequest, "limit must be a positive number")
			return nil, false
		}
		page.limit = min(n, chatSessionPageMax)
	}
	if raw := query.Get("agent_id"); raw != "" {
		id, ok := parseUUIDOrBadRequest(w, raw, "agent_id")
		if !ok {
			return nil, false
		}
		page.agentID = uuidToString(id)
	}
	if raw := query.Get("cursor"); raw != "" {
		key, ok := decodeChatCursor(raw)
		if !ok {
			writeError(w, http.StatusBadRequest, "invalid cursor")
			return nil, false
		}
		page.after = &key
	}
	return page, true
}

func chatSessionSortKey(s ChatSessionResponse) chatSessionKey {
	switch {
	case s.Pinned:
		return chatSessionKey{chatRankPinned, s.pinnedAt.UnixMicro(), s.ID}
	case s.WaitsForYou:
		return chatSessionKey{chatRankWaiting, s.activityAt.UnixMicro(), s.ID}
	case s.UnreadCount > 0:
		return chatSessionKey{chatRankUnread, s.activityAt.UnixMicro(), s.ID}
	default:
		return chatSessionKey{chatRankRest, s.activityAt.UnixMicro(), s.ID}
	}
}

// compareChatKeys orders by rank, then newest first, then ID so that two
// discussions written in the same instant still have one order.
func compareChatKeys(a, b chatSessionKey) int {
	switch {
	case a.rank != b.rank:
		return a.rank - b.rank
	case a.at > b.at:
		return -1
	case a.at < b.at:
		return 1
	default:
		return strings.Compare(b.id, a.id)
	}
}

// filters are the page's search and agent as query parameters, so the database
// skips the discussions they rule out before reading their messages.
func (p *chatSessionPage) filters() (title pgtype.Text, agent pgtype.UUID) {
	if p.search != "" {
		title = pgtype.Text{String: p.search, Valid: true}
	}
	if p.agentID != "" {
		agent = parseUUID(p.agentID)
	}
	return title, agent
}

// cut filters and orders the caller's visible discussions and returns the page
// after the cursor, with the cursor of the next one.
func (p *chatSessionPage) cut(sessions []ChatSessionResponse, status string) ([]ChatSessionResponse, *string) {
	kept := make([]ChatSessionResponse, 0, len(sessions))
	for _, s := range sessions {
		if status == "archived" && s.Status != "archived" {
			continue
		}
		if p.agentID != "" && s.AgentID != p.agentID {
			continue
		}
		if p.search != "" && !strings.Contains(strings.ToLower(s.Title), p.search) {
			continue
		}
		if p.after != nil && compareChatKeys(chatSessionSortKey(s), *p.after) <= 0 {
			continue
		}
		kept = append(kept, s)
	}
	slices.SortFunc(kept, func(a, b ChatSessionResponse) int {
		return compareChatKeys(chatSessionSortKey(a), chatSessionSortKey(b))
	})
	if len(kept) <= p.limit {
		return kept, nil
	}
	kept = kept[:p.limit]
	next := encodeChatCursor(chatSessionSortKey(kept[len(kept)-1]))
	return kept, &next
}

func encodeChatCursor(key chatSessionKey) string {
	raw := strconv.Itoa(key.rank) + "|" + strconv.FormatInt(key.at, 10) + "|" + key.id
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

func decodeChatCursor(cursor string) (chatSessionKey, bool) {
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return chatSessionKey{}, false
	}
	parts := strings.Split(string(raw), "|")
	if len(parts) != 3 {
		return chatSessionKey{}, false
	}
	rank, err := strconv.Atoi(parts[0])
	if err != nil {
		return chatSessionKey{}, false
	}
	at, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil {
		return chatSessionKey{}, false
	}
	return chatSessionKey{rank, at, parts[2]}, true
}
