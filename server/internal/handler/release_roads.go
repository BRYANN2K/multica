package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// The roads a version of a repository can take, as its project's settings say.
// Nothing is read from a branch name: the order, the steps and what may be
// skipped are all written down.

var roadKeyPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,31}$`)

const (
	maxReleaseRoads    = 8
	maxRoadBranches    = 8
	releaseRoadsRefKey = "release_roads"
)

// ReleaseRoadBranch is one branch of a road. The first one is where the work
// gathers; each one after it is a place a version arrives.
type ReleaseRoadBranch struct {
	Branch string `json:"branch"`
	// Name is what people call arriving there, such as "prod". Empty shows the
	// branch.
	Name string `json:"name,omitempty"`
	// Step is the status the version's task takes when it arrives. Empty moves
	// nothing.
	Step     string `json:"step,omitempty"`
	Optional bool   `json:"optional,omitempty"`
}

type ReleaseRoad struct {
	Key  string `json:"key"`
	Name string `json:"name,omitempty"`
	// Advised is the road proposed first. At most one road of a repository.
	Advised bool `json:"advised,omitempty"`
	// LaneKey is the lane a version on this road takes in its workflow.
	LaneKey  string              `json:"lane_key,omitempty"`
	Branches []ReleaseRoadBranch `json:"branches"`
}

func (r ReleaseRoad) first() string { return r.Branches[0].Branch }
func (r ReleaseRoad) last() string  { return r.Branches[len(r.Branches)-1].Branch }

// index is the place of a branch on the road, or -1.
func (r ReleaseRoad) index(branch string) int {
	return slices.IndexFunc(r.Branches, func(b ReleaseRoadBranch) bool { return b.Branch == branch })
}

type releaseRoads []ReleaseRoad

// target reports whether a road leads to the branch.
func (rs releaseRoads) target(branch string) bool {
	return slices.ContainsFunc(rs, func(r ReleaseRoad) bool { return r.index(branch) > 0 })
}

// onRoad reports whether any road goes through the branch.
func (rs releaseRoads) onRoad(branch string) bool {
	return slices.ContainsFunc(rs, func(r ReleaseRoad) bool { return r.index(branch) >= 0 })
}

// promotion reports whether a pull request from head into base carries one
// branch of a road further along it.
func (rs releaseRoads) promotion(head, base string) bool {
	return head != "" && slices.ContainsFunc(rs, func(r ReleaseRoad) bool {
		from, to := r.index(head), r.index(base)
		return from >= 0 && from < to
	})
}

// publishing reports whether the branch is where a road ends and from which no
// road goes on.
func (rs releaseRoads) publishing(branch string) bool {
	ends := false
	for _, r := range rs {
		switch at := r.index(branch); {
		case at < 0:
		case at < len(r.Branches)-1:
			return false
		case at > 0:
			ends = true
		}
	}
	return ends
}

// publishingBranches lists the branches publishing answers for.
func (rs releaseRoads) publishingBranches() []string {
	out := []string{}
	for _, r := range rs {
		if rs.publishing(r.last()) && !slices.Contains(out, r.last()) {
			out = append(out, r.last())
		}
	}
	return out
}

// branches lists every branch of every road.
func (rs releaseRoads) branches() []string {
	out := []string{}
	for _, r := range rs {
		for _, b := range r.Branches {
			if !slices.Contains(out, b.Branch) {
				out = append(out, b.Branch)
			}
		}
	}
	return out
}

func (rs releaseRoads) byKey(key string) (ReleaseRoad, bool) {
	for _, r := range rs {
		if r.Key == key {
			return r, true
		}
	}
	return ReleaseRoad{}, false
}

// advised is the road to propose: the one marked, else the only one.
func (rs releaseRoads) advised() (ReleaseRoad, bool) {
	for _, r := range rs {
		if r.Advised {
			return r, true
		}
	}
	if len(rs) == 1 {
		return rs[0], true
	}
	return ReleaseRoad{}, false
}

// normalizeReleaseRoads trims and checks the shape of roads.
func normalizeReleaseRoads(roads []ReleaseRoad) ([]ReleaseRoad, error) {
	if len(roads) > maxReleaseRoads {
		return nil, fmt.Errorf("a repository names at most %d roads", maxReleaseRoads)
	}
	keys := map[string]bool{}
	advised := 0
	out := make([]ReleaseRoad, 0, len(roads))
	for _, road := range roads {
		road.Key, road.Name, road.LaneKey = strings.TrimSpace(road.Key), strings.TrimSpace(road.Name), strings.TrimSpace(road.LaneKey)
		if !roadKeyPattern.MatchString(road.Key) || keys[road.Key] {
			return nil, fmt.Errorf("road key %q must be unique, 1-32 lowercase letters, digits, - or _", road.Key)
		}
		keys[road.Key] = true
		if utf8.RuneCountInString(road.Name) > issueworkflow.MaxNameRunes {
			return nil, fmt.Errorf("road name must be at most %d characters", issueworkflow.MaxNameRunes)
		}
		if road.LaneKey != "" && !roadKeyPattern.MatchString(road.LaneKey) {
			return nil, fmt.Errorf("road %q: lane_key %q is not a lane key", road.Key, road.LaneKey)
		}
		if road.Advised {
			advised++
		}
		if len(road.Branches) < 2 || len(road.Branches) > maxRoadBranches {
			return nil, fmt.Errorf("road %q needs 2-%d branches: where the work gathers, then where it arrives", road.Key, maxRoadBranches)
		}
		branches := make([]ReleaseRoadBranch, len(road.Branches))
		seen := map[string]bool{}
		for i, b := range road.Branches {
			b.Branch, b.Name, b.Step = strings.TrimSpace(b.Branch), strings.TrimSpace(b.Name), strings.TrimSpace(b.Step)
			if utf8.RuneCountInString(b.Name) > issueworkflow.MaxNameRunes {
				return nil, fmt.Errorf("road %q: a branch's name must be at most %d characters", road.Key, issueworkflow.MaxNameRunes)
			}
			if b.Branch == "" || seen[b.Branch] {
				return nil, fmt.Errorf("road %q: every branch needs a name, once", road.Key)
			}
			seen[b.Branch] = true
			if err := validateGitRef(b.Branch); err != nil {
				return nil, fmt.Errorf("road %q: %w", road.Key, err)
			}
			if i == 0 && (b.Step != "" || b.Optional) {
				return nil, fmt.Errorf("road %q: the first branch is where the work gathers; nothing arrives on it", road.Key)
			}
			if i == len(road.Branches)-1 && b.Optional {
				return nil, fmt.Errorf("road %q: the last branch cannot be optional", road.Key)
			}
			branches[i] = b
		}
		road.Branches = branches
		out = append(out, road)
	}
	if advised > 1 {
		return nil, errors.New("at most one road can be advised")
	}
	return out, nil
}

// checkRoadSettings keeps the release branch and the roads saying the same: a
// release branch beside roads must be one they end on, and is filled in when
// they end on one only, so that what reads the release branch agrees.
func checkRoadSettings(payload *githubRepoRef) error {
	if len(payload.ReleaseRoads) == 0 {
		payload.ReleaseRoads = nil
		return nil
	}
	roads, err := normalizeReleaseRoads(payload.ReleaseRoads)
	if err != nil {
		return err
	}
	payload.ReleaseRoads = roads
	ends := releaseRoads(roads).publishingBranches()
	switch {
	case payload.ReleaseBranch == "" && len(ends) == 1:
		payload.ReleaseBranch = ends[0]
	case payload.ReleaseBranch != "" && !slices.Contains(ends, payload.ReleaseBranch):
		return fmt.Errorf("release branch %q is not where a road ends; the roads of this repository end on %s",
			payload.ReleaseBranch, strings.Join(ends, ", "))
	}
	return nil
}

// keepStoredRoads carries the stored roads into a ref written by a client that
// does not know of them, unless it names another repository.
func keepStoredRoads(next, stored json.RawMessage) json.RawMessage {
	var given, kept map[string]json.RawMessage
	if json.Unmarshal(next, &given) != nil || json.Unmarshal(stored, &kept) != nil || given == nil {
		return next
	}
	if _, named := given[releaseRoadsRefKey]; named {
		return next
	}
	roads, ok := kept[releaseRoadsRefKey]
	if !ok {
		return next
	}
	var a, b githubRepoRef
	if json.Unmarshal(next, &a) != nil || json.Unmarshal(stored, &b) != nil || !strings.EqualFold(repositoryPath(a.URL), repositoryPath(b.URL)) {
		return next
	}
	given[releaseRoadsRefKey] = roads
	out, err := json.Marshal(given)
	if err != nil {
		return next
	}
	return out
}

// sendsRoads reports whether a written ref names roads itself.
func sendsRoads(ref json.RawMessage) bool {
	var given map[string]json.RawMessage
	_ = json.Unmarshal(ref, &given)
	_, named := given[releaseRoadsRefKey]
	return named
}

// requireRoadSteps is checkRoadSteps for a handler.
func (h *Handler) requireRoadSteps(w http.ResponseWriter, r *http.Request, q *db.Queries, project db.Project, ref json.RawMessage) bool {
	message, err := h.checkRoadSteps(r.Context(), q, project.WorkspaceID, project.ID, ref)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to check the release roads")
		return false
	}
	if message != "" {
		writeErrorCode(w, http.StatusBadRequest, "invalid_release_roads", message)
		return false
	}
	return true
}

// checkRoadSteps holds the steps and lanes a client writes to the workflow the
// project's versions follow, so a mistake is said when it is made.
func (h *Handler) checkRoadSteps(ctx context.Context, q *db.Queries, workspaceID, projectID pgtype.UUID, ref json.RawMessage) (string, error) {
	var payload githubRepoRef
	if err := json.Unmarshal(ref, &payload); err != nil || len(payload.ReleaseRoads) == 0 {
		return "", nil
	}
	project, err := q.GetProjectInWorkspace(ctx, db.GetProjectInWorkspaceParams{ID: projectID, WorkspaceID: workspaceID})
	if err != nil {
		return "", err
	}
	def, _, err := issueworkflow.ForIssue(ctx, q, workspaceID, projectID, project.VersionWorkflowID)
	if err != nil || def == nil {
		return "", err
	}
	for _, road := range payload.ReleaseRoads {
		if road.LaneKey != "" && !hasLane(def, road.LaneKey) {
			return fmt.Sprintf("road %q: %q is not a lane of the workflow versions follow", road.Key, road.LaneKey), nil
		}
		for _, b := range road.Branches {
			if b.Step != "" && !def.Has(b.Step) {
				return fmt.Sprintf("road %q: %q is not a status of the workflow versions follow (%s)", road.Key, b.Step, def.Name), nil
			}
		}
	}
	return "", nil
}
