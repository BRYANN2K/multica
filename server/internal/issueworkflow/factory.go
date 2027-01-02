// Factory fields of a workflow: lanes (which steps a kind of task takes),
// zones (named groups of consecutive steps) and, per step, a gate on pull
// request checks, a limit on returns, the workflow sub-tasks follow, what the
// centre of a studio shows and which models its runs use.
//
// They are stored beside the steps (issue_workflow.factory), so a client that
// writes only steps leaves them alone.
package issueworkflow

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/modelsetting"
	"github.com/multica-ai/multica/server/pkg/agent"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// What must be true before a step hands the task on by itself.
const (
	GateNone   = "none"
	GateChecks = "checks"
)

// ViewKinds are the views a step can open with, named for what they show.
// The clients hold the same list (packages/core/factory/step-view.ts).
const (
	viewChanges  = "changes"
	viewCriteria = "criteria"
	viewPreview  = "preview"
	viewReview   = "review"
	viewRelease  = "release"
)

// MetadataUserChange is the metadata key of an issue that holds, in one
// sentence, what changes for the person who uses the product.
const MetadataUserChange = "user_change"

// SectionCustomers is the key of the description's section that holds what
// customers will read of a version.
const SectionCustomers = "customers"

var ViewKinds = []string{"document", "changes", "criteria", "preview", "review", "release", "dossier", "canvas"}

const (
	MaxLanes         = 12
	MaxZones         = 20
	MaxLaneRuleRunes = 500
	// MaxConditionRunes bounds what stands under the name of an optional step.
	MaxConditionRunes = 120
	// Two, for a letter that needs a second one to be told apart.
	MaxLaneLetterRunes = 2
	MaxReturnsLimit    = 1000
	MaxStepReplies     = 6
	MaxStepReplyRunes  = 80
)

// What a step does with the code, for checking it with another model than the
// one that wrote it.
const (
	CodeWrites = "write"
	CodeChecks = "check"
)

var factoryKeyPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,31}$`)

var laneColorPattern = regexp.MustCompile(`^#?[0-9a-fA-F]{6}$`)

// Lane is a path through a workflow. A task follows one; a step that names
// lanes is skipped by every other.
type Lane struct {
	Key   string `json:"key"`
	Name  string `json:"name"`
	Color string `json:"color,omitempty"`
	// Rule says in plain words when a task takes this lane; the agent that
	// sorts tasks reads it.
	Rule string `json:"rule,omitempty"`
	// Note says the same to people, in their language; empty shows them the rule.
	Note string `json:"note,omitempty"`
	// Upkeep marks the lane of what automations find, which their tasks take
	// unless the automation names another.
	Upkeep bool `json:"upkeep,omitempty"`
	// Letter stands for the lane where its name has no room; empty lets the
	// client take one from the name.
	Letter string `json:"letter,omitempty"`
}

// Zone is a named group of consecutive steps.
type Zone struct {
	Key  string `json:"key"`
	Name string `json:"name"`
	Note string `json:"note,omitempty"`
}

// Factory is the workflow-wide part of the factory fields.
type Factory struct {
	Lanes          []Lane
	Zones          []Zone
	DefaultLaneKey string
	// VerifyOtherModel has the checking steps run on another model than the one
	// that wrote the code.
	VerifyOtherModel bool
	AfterMerge
	StartingPoints []StartingPoint
	Passing
}

// StepFactory is the per-step part.
type StepFactory struct {
	// Name and Icon are what the step is called and drawn with inside its
	// workflow; empty keeps the status's own. The status keeps both everywhere
	// else. Read the name through Definition.StepName.
	Name            string   `json:"name,omitempty"`
	Icon            string   `json:"icon,omitempty"`
	ZoneKey         string   `json:"zone_key,omitempty"`
	LaneKeys        []string `json:"lane_keys,omitempty"`
	Gate            string   `json:"gate,omitempty"`
	MaxReturns      int      `json:"max_returns,omitempty"`
	ChildWorkflowID string   `json:"child_workflow_id,omitempty"`
	// View is one of ViewKinds, or empty for the client's default.
	View string `json:"view,omitempty"`
	// ModelSetting is the model of the step's runs, and LaneModels the one of
	// its runs on a lane, by lane key. The closest wins as a whole.
	ModelSetting *modelsetting.Setting           `json:"model_setting,omitempty"`
	LaneModels   map[string]modelsetting.Setting `json:"lane_models,omitempty"`
	// CodeRole is CodeWrites, CodeChecks or empty.
	CodeRole string `json:"code_role,omitempty"`
	// Optional marks a step that only tasks sent there stop at. On a person's
	// step it lets agents go past it: off, that step is on every task's way.
	Optional bool `json:"optional,omitempty"`
	// Condition tells people in a few words when a task stops at an optional
	// step. Nothing reads it to decide.
	Condition string `json:"condition,omitempty"`
	// Replies are ready-made messages to the step's agent, shown above the
	// message box; a click sends one.
	Replies []string `json:"replies,omitempty"`
}

func (f StepFactory) empty() bool {
	return f.Name == "" && f.Icon == "" && f.ZoneKey == "" && len(f.LaneKeys) == 0 && f.Gate == "" && f.MaxReturns == 0 && f.ChildWorkflowID == "" && f.View == "" &&
		f.ModelSetting == nil && len(f.LaneModels) == 0 && f.CodeRole == "" && !f.Optional && f.Condition == "" && len(f.Replies) == 0
}

type factoryDocument struct {
	Lanes            []Lane `json:"lanes,omitempty"`
	Zones            []Zone `json:"zones,omitempty"`
	DefaultLaneKey   string `json:"default_lane_key,omitempty"`
	VerifyOtherModel bool   `json:"verify_other_model,omitempty"`
	AfterMerge
	Passing
	StartingPoints []StartingPoint        `json:"starting_points,omitempty"`
	Steps          map[string]StepFactory `json:"steps,omitempty"`
}

// ApplyStoredFactory merges a stored factory document into a definition read
// from its steps. A document it cannot read leaves the workflow an ordinary
// list of steps rather than make it unusable.
func ApplyStoredFactory(def *Definition, raw []byte) {
	if len(raw) == 0 {
		return
	}
	var doc factoryDocument
	if err := json.Unmarshal(raw, &doc); err != nil {
		return
	}
	def.Lanes, def.Zones, def.DefaultLaneKey, def.AfterMerge, def.Passing = doc.Lanes, doc.Zones, doc.DefaultLaneKey, doc.AfterMerge, doc.Passing
	def.VerifyOtherModel = doc.VerifyOtherModel
	def.StartingPoints = doc.StartingPoints
	for i := range def.Steps {
		if f, ok := doc.Steps[def.Steps[i].StatusKey]; ok {
			def.Steps[i].StepFactory = f
		}
	}
}

// EncodeFactory serializes a definition's factory fields for storage.
func EncodeFactory(def Definition) ([]byte, error) {
	doc := factoryDocument{Lanes: def.Lanes, Zones: def.Zones, DefaultLaneKey: def.DefaultLaneKey, AfterMerge: def.AfterMerge, Passing: def.Passing,
		VerifyOtherModel: def.VerifyOtherModel, StartingPoints: def.StartingPoints}
	for _, s := range def.Steps {
		if s.StepFactory.empty() {
			continue
		}
		if doc.Steps == nil {
			doc.Steps = map[string]StepFactory{}
		}
		doc.Steps[s.StatusKey] = s.StepFactory
	}
	return json.Marshal(doc)
}

// FactoryInput is what a write asks of the workflow-wide factory fields. A nil
// field keeps what is stored.
type FactoryInput struct {
	Lanes            *[]Lane
	Zones            *[]Zone
	DefaultLaneKey   *string
	VerifyOtherModel *bool
	AfterMergeInput
	StartingPoints *[]StartingPoint
	PassingInput
}

// StepFactoryInput is what a write asks of one step. A nil field keeps what
// the step with the same status had; an empty value clears it.
type StepFactoryInput struct {
	Name            *string
	Icon            *string
	ZoneKey         *string
	LaneKeys        *[]string
	Gate            *string
	MaxReturns      *int
	ChildWorkflowID *string
	View            *string
	// ModelSetting without a provider clears, as does an empty LaneModels.
	ModelSetting *modelsetting.Setting
	LaneModels   *map[string]modelsetting.Setting
	CodeRole     *string
	Optional     *bool
	Condition    *string
	Replies      *[]string
}

// WorkflowRefs is every workflow of a workspace with the child workflows its
// steps name, for checking references and loops.
type WorkflowRefs map[string][]string

// RefsOf reads the child workflow references of stored rows.
func RefsOf(rows []db.IssueWorkflow) WorkflowRefs {
	refs := WorkflowRefs{}
	for _, row := range rows {
		var doc factoryDocument
		_ = json.Unmarshal(row.Factory, &doc)
		children := []string{}
		for _, s := range doc.Steps {
			if s.ChildWorkflowID != "" {
				children = append(children, s.ChildWorkflowID)
			}
		}
		refs[uuidText(row.ID)] = children
	}
	return refs
}

// reaches reports whether from leads to target through child references.
func (r WorkflowRefs) reaches(from, target string) bool {
	seen := map[string]bool{}
	queue := []string{from}
	for len(queue) > 0 {
		at := queue[0]
		queue = queue[1:]
		if at == target {
			return true
		}
		if seen[at] {
			continue
		}
		seen[at] = true
		queue = append(queue, r[at]...)
	}
	return false
}

// MergeFactory puts a write's factory fields onto the steps it saves. What the
// write names is validated and rejected with a reason; what it leaves out is
// carried over from prev and quietly dropped where it no longer fits, so a
// client that knows nothing of these fields can always save.
//
// def.Steps must be the normalized steps being written. selfID is the id of
// the workflow, empty when it is being created.
func MergeFactory(def *Definition, prev Definition, in FactoryInput, steps map[string]StepFactoryInput, refs WorkflowRefs, selfID string) error {
	lanes, err := mergeLanes(prev.Lanes, in.Lanes)
	if err != nil {
		return err
	}
	zones, err := mergeZones(prev.Zones, in.Zones)
	if err != nil {
		return err
	}
	def.Lanes, def.Zones = lanes, zones
	laneKeys := map[string]bool{}
	for _, l := range lanes {
		laneKeys[l.Key] = true
	}
	zoneKeys := map[string]bool{}
	for _, z := range zones {
		zoneKeys[z.Key] = true
	}

	if in.DefaultLaneKey != nil {
		key := strings.TrimSpace(*in.DefaultLaneKey)
		if key != "" && !laneKeys[key] {
			return invalid("the default lane %q is not a lane of this workflow", key)
		}
		def.DefaultLaneKey = key
	} else if laneKeys[prev.DefaultLaneKey] {
		def.DefaultLaneKey = prev.DefaultLaneKey
	} else {
		def.DefaultLaneKey = ""
	}

	if def.AfterMerge, err = mergeAfterMerge(*def, prev.AfterMerge, in.AfterMergeInput); err != nil {
		return err
	}
	if def.StartingPoints, err = mergeStartingPoints(prev.StartingPoints, in.StartingPoints, laneKeys); err != nil {
		return err
	}
	if def.Passing, err = mergePassing(*def, prev.Passing, in.PassingInput); err != nil {
		return err
	}
	def.VerifyOtherModel = prev.VerifyOtherModel
	if in.VerifyOtherModel != nil {
		def.VerifyOtherModel = *in.VerifyOtherModel
	}

	zonesNamed := false
	for i := range def.Steps {
		step := &def.Steps[i]
		key := step.StatusKey
		old, _ := prev.Step(key)
		f := old.StepFactory
		given := steps[key]

		if err := mergeStepLook(&f, given, key); err != nil {
			return err
		}

		if given.ZoneKey != nil {
			zonesNamed = true
			f.ZoneKey = strings.TrimSpace(*given.ZoneKey)
			if f.ZoneKey != "" && !zoneKeys[f.ZoneKey] {
				return invalid("status %q names the zone %q, which is not a zone of this workflow", key, f.ZoneKey)
			}
		} else if !zoneKeys[f.ZoneKey] {
			f.ZoneKey = ""
		}

		if given.LaneKeys != nil {
			f.LaneKeys = nil
			for _, raw := range *given.LaneKeys {
				lane := strings.TrimSpace(raw)
				if !laneKeys[lane] {
					return invalid("status %q names the lane %q, which is not a lane of this workflow", key, lane)
				}
				if !slices.Contains(f.LaneKeys, lane) {
					f.LaneKeys = append(f.LaneKeys, lane)
				}
			}
			if len(f.LaneKeys) > 0 && IsFixed(key) {
				return invalid("every lane goes through %q", key)
			}
		} else {
			kept := []string{}
			for _, lane := range f.LaneKeys {
				if laneKeys[lane] {
					kept = append(kept, lane)
				}
			}
			f.LaneKeys = nil
			if len(kept) > 0 && !IsFixed(key) {
				f.LaneKeys = kept
			}
		}

		if given.Gate != nil {
			switch gate := strings.TrimSpace(*given.Gate); gate {
			case "", GateNone:
				f.Gate = ""
			case GateChecks:
				if !AcceptsHandoff(key) {
					return invalid("status %q cannot wait for checks", key)
				}
				f.Gate = gate
			default:
				return invalid("unknown gate %q", gate)
			}
		}

		if given.MaxReturns != nil {
			if *given.MaxReturns < 0 || *given.MaxReturns > MaxReturnsLimit {
				return invalid("max_returns must be between 0 and %d", MaxReturnsLimit)
			}
			f.MaxReturns = *given.MaxReturns
		}

		if given.ChildWorkflowID != nil {
			child := strings.ToLower(strings.TrimSpace(*given.ChildWorkflowID))
			if child != "" {
				if _, ok := refs[child]; !ok {
					return invalid("the child workflow of %q does not exist", key)
				}
				if selfID != "" && refs.reaches(child, selfID) {
					return invalid("the child workflow of %q leads back to this workflow", key)
				}
			}
			f.ChildWorkflowID = child
		} else if f.ChildWorkflowID != "" {
			if _, ok := refs[f.ChildWorkflowID]; !ok {
				f.ChildWorkflowID = ""
			}
		}
		if given.View != nil {
			// A stored kind sent back is not a change, even one this server
			// does not know: a newer one may have written it.
			view := strings.TrimSpace(*given.View)
			if view != "" && view != f.View && !slices.Contains(ViewKinds, view) {
				return invalid("unknown view %q", view)
			}
			f.View = view
		}
		if err := mergeStepModels(&f, given, laneKeys, key); err != nil {
			return err
		}
		if given.Optional != nil {
			f.Optional = *given.Optional
		}
		if given.Condition != nil {
			condition := strings.TrimSpace(*given.Condition)
			if utf8.RuneCountInString(condition) > MaxConditionRunes || strings.ContainsFunc(condition, unicode.IsControl) {
				return invalid("the condition of %q must be one line of at most %d characters", key, MaxConditionRunes)
			}
			f.Condition = condition
		}
		if given.Replies != nil {
			if f.Replies, err = stepReplies(*given.Replies, key); err != nil {
				return err
			}
		}
		step.StepFactory = f
	}
	return keepZonesTogether(def.Steps, zonesNamed)
}

// mergeStepLook puts the name and icon a write gives a step onto it.
func mergeStepLook(f *StepFactory, given StepFactoryInput, status string) error {
	if given.Name != nil {
		name := strings.TrimSpace(*given.Name)
		if utf8.RuneCountInString(name) > MaxNameRunes || strings.ContainsFunc(name, unicode.IsControl) {
			return invalid("the step name of %q must be one line of at most %d characters", status, MaxNameRunes)
		}
		f.Name = name
	}
	if given.Icon != nil {
		icon := strings.TrimSpace(*given.Icon)
		if icon != "" && !factoryKeyPattern.MatchString(icon) {
			return invalid("unknown icon %q", icon)
		}
		f.Icon = icon
	}
	return nil
}

// stepReplies is the replies a write gives a step: one line each, once each.
func stepReplies(given []string, status string) ([]string, error) {
	var out []string
	for _, raw := range given {
		reply := strings.TrimSpace(raw)
		if reply == "" || slices.Contains(out, reply) {
			continue
		}
		if utf8.RuneCountInString(reply) > MaxStepReplyRunes || strings.ContainsFunc(reply, unicode.IsControl) {
			return nil, invalid("a reply of %q must be one line of at most %d characters", status, MaxStepReplyRunes)
		}
		out = append(out, reply)
	}
	if len(out) > MaxStepReplies {
		return nil, invalid("%q can have at most %d replies", status, MaxStepReplies)
	}
	return out, nil
}

// StepName is what a step of this workflow is called: its own name, else
// status, the name of its status.
func (d Definition) StepName(key, status string) string {
	if step, ok := d.Step(key); ok && step.Name != "" {
		return step.Name
	}
	return status
}

// mergeStepModels carries a step's model settings over, or replaces those the
// write names.
func mergeStepModels(f *StepFactory, given StepFactoryInput, laneKeys map[string]bool, status string) error {
	clean := func(s modelsetting.Setting) (modelsetting.Setting, error) {
		out, err := modelsetting.Validate(s, agent.IsKnownThinkingValue)
		if err != nil {
			return out, invalid("the model of %q: %s", status, err.Error())
		}
		return out, nil
	}
	if given.ModelSetting != nil {
		f.ModelSetting = nil
		if !given.ModelSetting.IsZero() {
			s, err := clean(*given.ModelSetting)
			if err != nil {
				return err
			}
			f.ModelSetting = &s
		}
	}
	lanes := f.LaneModels
	if given.LaneModels != nil {
		lanes = *given.LaneModels
	}
	f.LaneModels = nil
	for key, setting := range lanes {
		if !laneKeys[key] {
			if given.LaneModels != nil {
				return invalid("status %q sets a model for %q, which is not a lane of this workflow", status, key)
			}
			continue
		}
		if setting.IsZero() {
			continue
		}
		s := setting
		if given.LaneModels != nil {
			var err error
			if s, err = clean(setting); err != nil {
				return err
			}
		}
		if f.LaneModels == nil {
			f.LaneModels = map[string]modelsetting.Setting{}
		}
		f.LaneModels[key] = s
	}
	if given.CodeRole != nil {
		switch role := strings.TrimSpace(*given.CodeRole); role {
		case "", CodeWrites, CodeChecks:
			f.CodeRole = role
		default:
			return invalid("unknown code role %q", role)
		}
	}
	return nil
}

// keepZonesTogether holds that a zone's steps follow each other. A write that
// places steps in zones is told; one that only moved steps keeps each zone's
// first run.
func keepZonesTogether(steps []Step, strict bool) error {
	done := map[string]bool{}
	current := ""
	for i := range steps {
		zone := steps[i].ZoneKey
		if zone == current {
			continue
		}
		if current != "" {
			done[current] = true
		}
		current = zone
		if zone != "" && done[zone] {
			if strict {
				return invalid("the steps of zone %q must follow each other", zone)
			}
			steps[i].ZoneKey = ""
			current = ""
		}
	}
	return nil
}

func mergeLanes(prev []Lane, given *[]Lane) ([]Lane, error) {
	if given == nil {
		return prev, nil
	}
	if len(*given) > MaxLanes {
		return nil, invalid("a workflow can have at most %d lanes", MaxLanes)
	}
	seen := map[string]bool{}
	upkeep := ""
	lanes := make([]Lane, 0, len(*given))
	for _, l := range *given {
		l.Key, l.Name, l.Color, l.Rule, l.Note = strings.TrimSpace(l.Key), strings.TrimSpace(l.Name), strings.TrimSpace(l.Color), strings.TrimSpace(l.Rule), strings.TrimSpace(l.Note)
		if !factoryKeyPattern.MatchString(l.Key) {
			return nil, invalid("lane key %q must be 1-32 lowercase letters, digits, - or _", l.Key)
		}
		if seen[l.Key] {
			return nil, invalid("lane %q appears more than once", l.Key)
		}
		seen[l.Key] = true
		if l.Name == "" || utf8.RuneCountInString(l.Name) > MaxNameRunes {
			return nil, invalid("lane name must be 1-%d characters", MaxNameRunes)
		}
		if utf8.RuneCountInString(l.Rule) > MaxLaneRuleRunes {
			return nil, invalid("lane rule must be at most %d characters", MaxLaneRuleRunes)
		}
		if utf8.RuneCountInString(l.Note) > MaxLaneRuleRunes {
			return nil, invalid("lane note must be at most %d characters", MaxLaneRuleRunes)
		}
		l.Letter = strings.TrimSpace(l.Letter)
		if utf8.RuneCountInString(l.Letter) > MaxLaneLetterRunes || strings.ContainsFunc(l.Letter, unicode.IsControl) {
			return nil, invalid("lane letter must be at most %d characters", MaxLaneLetterRunes)
		}
		if l.Color != "" {
			if !laneColorPattern.MatchString(l.Color) {
				return nil, invalid("lane color must be a 6-digit hex value like #3b82f6")
			}
			l.Color = "#" + strings.ToLower(strings.TrimPrefix(l.Color, "#"))
		}
		if l.Upkeep {
			if upkeep != "" {
				return nil, invalid("lanes %q and %q cannot both be the one for upkeep", upkeep, l.Key)
			}
			upkeep = l.Key
		}
		lanes = append(lanes, l)
	}
	return lanes, nil
}

func mergeZones(prev []Zone, given *[]Zone) ([]Zone, error) {
	if given == nil {
		return prev, nil
	}
	if len(*given) > MaxZones {
		return nil, invalid("a workflow can have at most %d zones", MaxZones)
	}
	seen := map[string]bool{}
	zones := make([]Zone, 0, len(*given))
	for _, z := range *given {
		z.Key, z.Name, z.Note = strings.TrimSpace(z.Key), strings.TrimSpace(z.Name), strings.TrimSpace(z.Note)
		if !factoryKeyPattern.MatchString(z.Key) {
			return nil, invalid("zone key %q must be 1-32 lowercase letters, digits, - or _", z.Key)
		}
		if seen[z.Key] {
			return nil, invalid("zone %q appears more than once", z.Key)
		}
		seen[z.Key] = true
		if z.Name == "" || utf8.RuneCountInString(z.Name) > MaxNameRunes {
			return nil, invalid("zone name must be 1-%d characters", MaxNameRunes)
		}
		if utf8.RuneCountInString(z.Note) > MaxDescriptionRunes {
			return nil, invalid("zone note must be at most %d characters", MaxDescriptionRunes)
		}
		zones = append(zones, z)
	}
	return zones, nil
}

// HasFactory reports whether the workflow uses lanes or checks, which an
// agent working on its tasks must be told about.
func (d Definition) HasFactory() bool {
	if len(d.Lanes) > 0 {
		return true
	}
	return slices.ContainsFunc(d.Steps, func(s Step) bool { return s.Gate == GateChecks })
}

// LaneOf is the lane an issue takes: the one it was sorted into when the
// workflow still has it, else the default lane, else the first. ok is false
// for a workflow without lanes.
func (d Definition) LaneOf(issueLane string) (Lane, bool) {
	for _, key := range []string{issueLane, d.DefaultLaneKey} {
		for _, l := range d.Lanes {
			if key != "" && l.Key == key {
				return l, true
			}
		}
	}
	if len(d.Lanes) == 0 {
		return Lane{}, false
	}
	return d.Lanes[0], true
}

// Takes reports whether a task on the lane goes through the step. The fixed
// statuses are on every path.
func (s Step) Takes(laneKey string) bool {
	return IsFixed(s.StatusKey) || len(s.LaneKeys) == 0 || slices.Contains(s.LaneKeys, laneKey)
}

// UpkeepLane is the key of the lane for what automations find, empty without one.
func (d Definition) UpkeepLane() string {
	for _, l := range d.Lanes {
		if l.Upkeep {
			return l.Key
		}
	}
	return ""
}

// ForLane is the workflow as one task sees it: without the steps its lane does
// not take, and with every next or send-back that named a skipped step moved on
// to the closest one the lane does take, in the same direction. current stays
// listed even off the lane, so a task someone placed there can still move.
//
// Status writes are checked against the whole workflow, not this view.
func (d Definition) ForLane(issueLane, current string) Definition {
	lane, ok := d.LaneOf(issueLane)
	if !ok {
		return d
	}
	view := d
	view.full = d.Steps
	view.Lane = lane.Key
	view.LaneSorted = issueLane == lane.Key
	view.skipped = map[string]bool{}
	for _, s := range d.Steps {
		if !s.Takes(lane.Key) && s.StatusKey != current {
			view.skipped[s.StatusKey] = true
		}
	}
	view.Steps = make([]Step, 0, len(d.Steps)-len(view.skipped))
	for _, s := range d.Steps {
		if view.skipped[s.StatusKey] {
			continue
		}
		if view.skipped[s.NextStatusKey] {
			s.NextStatusKey = d.closest(s.NextStatusKey, view.skipped, 1)
		}
		if view.skipped[s.BackStatusKey] {
			s.BackStatusKey = d.closest(s.BackStatusKey, view.skipped, -1)
			if s.BackStatusKey == s.StatusKey {
				s.BackStatusKey = ""
			}
		}
		view.Steps = append(view.Steps, s)
	}
	return view
}

// index is the board position of a status, or -1.
func (d Definition) index(key string) int {
	for i, s := range d.Steps {
		if s.StatusKey == key {
			return i
		}
	}
	return -1
}

// closest walks the board from key in direction until a step that is not
// skipped, passing over blocked.
func (d Definition) closest(key string, skipped map[string]bool, direction int) string {
	for i := d.index(key); i >= 0 && i < len(d.Steps); i += direction {
		if k := d.Steps[i].StatusKey; !skipped[k] && k != issuestatus.Blocked {
			return k
		}
	}
	return ""
}

// Order is the board position of each status, for telling a step forward from
// a return.
func (d Definition) Order() map[string]int {
	order := make(map[string]int, len(d.Steps))
	for i, s := range d.Steps {
		order[s.StatusKey] = i
	}
	return order
}

// RedirectSkipped is where an automated move from from to to lands when the
// task's lane does not take to: the next step it does take, going the same way.
func (d Definition) RedirectSkipped(issueLane, from, to string) string {
	lane, ok := d.LaneOf(issueLane)
	step, listed := d.Step(to)
	if !ok || !listed || to == from || step.Takes(lane.Key) {
		return to
	}
	skipped := map[string]bool{}
	for _, s := range d.Steps {
		if !s.Takes(lane.Key) {
			skipped[s.StatusKey] = true
		}
	}
	direction := 1
	if at := d.index(from); at >= 0 && d.index(to) < at {
		direction = -1
	}
	if target := d.closest(to, skipped, direction); target != "" {
		return target
	}
	return to
}

// BoardNext is the step that follows key when a check, not an agent, decides
// the work is done: the step's own choice, or the next status on the board,
// even for a step that leaves routing to its instructions.
func (d Definition) BoardNext(key string, effective func(string) string) string {
	i := d.index(key)
	if i < 0 {
		return ""
	}
	if next := d.Steps[i].NextStatusKey; next != "" {
		return next
	}
	for _, s := range d.Steps[i+1:] {
		if s.StatusKey != issuestatus.Blocked && effectiveOf(effective, s.StatusKey) != issuestatus.Cancelled {
			return s.StatusKey
		}
	}
	return ""
}

// ForIssue loads the workflow a task follows: the one set on it (a sub-task
// created on a step with a child workflow), else its project's. A reference to
// a deleted workflow falls back to the project's.
func ForIssue(ctx context.Context, q Querier, workspaceID, projectID, workflowID pgtype.UUID) (*Definition, db.Project, error) {
	def, project, err := ForProject(ctx, q, workspaceID, projectID)
	if err != nil || !workflowID.Valid {
		return def, project, err
	}
	row, err := q.GetIssueWorkflow(ctx, db.GetIssueWorkflowParams{ID: workflowID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return def, project, nil
	}
	if err != nil {
		return nil, db.Project{}, err
	}
	own, err := Decode(row)
	if err != nil {
		return nil, db.Project{}, err
	}
	return &own, project, nil
}

// ChildWorkflow is the workflow a sub-task of parent follows: the one named by
// the step the parent is on. It is invalid when the step names none or names a
// workflow that no longer exists.
func ChildWorkflow(ctx context.Context, q Querier, parent db.Issue) (pgtype.UUID, error) {
	def, _, err := ForIssue(ctx, q, parent.WorkspaceID, parent.ProjectID, parent.WorkflowID)
	if err != nil {
		return pgtype.UUID{}, err
	}
	if def == nil {
		if def, err = OutsideProject(ctx, q, parent.WorkspaceID); err != nil || def == nil {
			return pgtype.UUID{}, err
		}
	}
	step, ok := def.Step(parent.Status)
	if !ok || step.ChildWorkflowID == "" {
		return pgtype.UUID{}, nil
	}
	var id pgtype.UUID
	if err := id.Scan(step.ChildWorkflowID); err != nil {
		return pgtype.UUID{}, nil
	}
	if _, err := q.GetIssueWorkflow(ctx, db.GetIssueWorkflowParams{ID: id, WorkspaceID: parent.WorkspaceID}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return pgtype.UUID{}, nil
		}
		return pgtype.UUID{}, err
	}
	return id, nil
}

func uuidText(id pgtype.UUID) string {
	if !id.Valid {
		return ""
	}
	return id.String()
}
