package service

import "encoding/json"

// Codes of the notices the server writes itself. The app shows a known code in
// the reader's language; everyone else reads the English text of the comment.
const (
	NoticeReturnsHeld           = "returns_held"
	NoticeRunNotStarted         = "run_not_started"
	NoticeChecksFailed          = "checks_failed"
	NoticeInvocationDenied      = "invocation_denied"
	NoticeMentionsDenied        = "mentions_denied"
	NoticeRuntimeAccessDenied   = "runtime_access_denied"
	NoticeRuntimeProfileMissing = "runtime_profile_missing"
	NoticeRuntimeRepair         = "runtime_repair"
	NoticeRuntimeReinstall      = "runtime_reinstall"
	NoticeMergedBeforePerson    = "merged_before_person"
)

// CommentNotice says which notice a system comment is, and with what.
type CommentNotice struct {
	Code   string         `json:"code"`
	Values map[string]any `json:"values,omitempty"`
}

// JSON is the column value. A notice that cannot be encoded is left out: the
// English text still says it.
func (n CommentNotice) JSON() []byte {
	if n.Code == "" {
		return nil
	}
	raw, err := json.Marshal(n)
	if err != nil {
		return nil
	}
	return raw
}
