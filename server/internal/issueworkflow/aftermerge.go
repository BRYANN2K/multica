package issueworkflow

import (
	"strings"

	"github.com/multica-ai/multica/server/internal/issuestatus"
)

// AfterMerge says where a task goes once its pull requests are merged. Empty
// keys leave it to the workspace's own setting.
type AfterMerge struct {
	// MergedStatusKey is the step every merged task enters.
	MergedStatusKey string `json:"merged_status_key,omitempty"`
	// ReleasedStatusKey is the step for a merge into the branch its project
	// publishes from. It comes before the other one.
	ReleasedStatusKey string `json:"released_status_key,omitempty"`
}

// AfterMergeInput is what a write asks of AfterMerge. A nil field keeps what is
// stored; an empty value clears it.
type AfterMergeInput struct {
	MergedStatusKey   *string
	ReleasedStatusKey *string
}

// acceptsMerged reports whether a merge may put a task on the status: work
// that is merged neither waits to start nor is given up.
func acceptsMerged(key string) bool {
	switch key {
	case issuestatus.Backlog, issuestatus.Todo, issuestatus.Blocked, issuestatus.Cancelled:
		return false
	}
	return true
}

func mergeAfterMerge(def Definition, prev AfterMerge, in AfterMergeInput) (AfterMerge, error) {
	pick := func(old string, given *string) (string, error) {
		if given == nil {
			if !def.Has(old) {
				return "", nil
			}
			return old, nil
		}
		key := strings.TrimSpace(*given)
		switch {
		case key == "":
			return "", nil
		case !def.Has(key):
			return "", invalid("a merge cannot move tasks to %q, which is not a status of this workflow", key)
		case !acceptsMerged(key):
			return "", invalid("a merge cannot move tasks to %q", key)
		}
		return key, nil
	}
	var out AfterMerge
	var err error
	if out.MergedStatusKey, err = pick(prev.MergedStatusKey, in.MergedStatusKey); err != nil {
		return AfterMerge{}, err
	}
	out.ReleasedStatusKey, err = pick(prev.ReleasedStatusKey, in.ReleasedStatusKey)
	return out, err
}

// AfterMergeTarget is the step a merge moves a task to, or "" when the
// workflow does not say.
func (d Definition) AfterMergeTarget(released bool) string {
	if released && d.ReleasedStatusKey != "" {
		return d.ReleasedStatusKey
	}
	return d.MergedStatusKey
}

// PastMerge reports whether a task on status already is where merges lead, or
// further: a pull request merged from there must not send it back.
func (d Definition) PastMerge(status string) bool {
	if !acceptsMerged(status) {
		return false
	}
	at := d.index(status)
	for _, key := range []string{d.MergedStatusKey, d.ReleasedStatusKey} {
		if i := d.index(key); i >= 0 && at >= i {
			return true
		}
	}
	return false
}

// MergedSteps lists the steps of PastMerge: work that is merged and that no
// other task has to wait for any more.
func (d Definition) MergedSteps() []string {
	keys := []string{}
	for _, s := range d.Steps {
		if d.PastMerge(s.StatusKey) {
			keys = append(keys, s.StatusKey)
		}
	}
	return keys
}
