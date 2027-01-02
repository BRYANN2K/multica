package issueworkflow

import (
	"slices"
	"strings"
	"unicode/utf8"
)

// Starting points are how a task of a workflow can begin: what a person picks,
// what is asked of them, and the sections of the dossier the task opens with.
// Like lanes and zones they are data of the workflow, stored with the other
// factory fields, and kept by a write that does not name them.

const (
	MaxStartingPoints     = 30
	MaxStartLabels        = 20
	MaxStartFields        = 12
	MaxDossierSections    = 24
	MaxAuditAreas         = 12
	maxStartHelpRunes     = 256
	maxStartExampleRunes  = 128
	maxSectionTitleRunes  = 80
	maxSectionHelpRunes   = 500
	maxStartingPointsJSON = 200_000
)

// SectionKinds are the kinds of a dossier section. The clients hold the same
// list (packages/core/dossier).
var SectionKinds = []string{"text", "list", "options", "criteria", "sources", "findings", "unchecked", "code", "diagram"}

// StartingPoint is one way a task of the workflow can begin.
type StartingPoint struct {
	Key     string `json:"key"`
	Name    string `json:"name"`
	Help    string `json:"help,omitempty"`
	Example string `json:"example,omitempty"`
	// Icon names one of the step icons and Color is a status color; a client
	// that does not know the icon shows its default.
	Icon    string `json:"icon,omitempty"`
	Color   string `json:"color,omitempty"`
	LaneKey string `json:"lane_key,omitempty"`
	// Labels are the labels of a tracker whose issues begin this way; none
	// leaves it to a label that has the name of the starting point.
	Labels []string `json:"labels,omitempty"`
	// FirstStepDone says that writing the task is the whole of its first step:
	// one a person starts with its answers goes straight on to the next.
	FirstStepDone bool `json:"first_step_done,omitempty"`
	// Fields are asked for on the start screen.
	Fields []StartField `json:"fields,omitempty"`
	// Sections are the template of the dossier, in order.
	Sections []DossierSection `json:"sections,omitempty"`
	// Audit is set on a start that looks at what exists and changes nothing.
	Audit *StartAudit `json:"audit,omitempty"`
}

// StartField is a question asked when a task starts. Its answer goes into the
// dossier section of the same key, or above the sections.
type StartField struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Help  string `json:"help,omitempty"`
	// Long asks for a few lines rather than one.
	Long     bool `json:"long,omitempty"`
	Required bool `json:"required,omitempty"`
}

// DossierSection is one part of a dossier template.
type DossierSection struct {
	Key   string `json:"key"`
	Title string `json:"title"`
	Help  string `json:"help,omitempty"`
	Kind  string `json:"kind,omitempty"`
}

// StartAudit names what an audit can look at.
type StartAudit struct {
	Areas []AuditArea `json:"areas,omitempty"`
}

// AuditArea is one thing an audit can look at.
type AuditArea struct {
	Key   string `json:"key"`
	Name  string `json:"name"`
	Help  string `json:"help,omitempty"`
	Icon  string `json:"icon,omitempty"`
	Color string `json:"color,omitempty"`
}

// mergeStartingPoints is the starting points a write leaves: those it names,
// validated, or the stored ones with the lanes that are gone taken off.
func mergeStartingPoints(prev []StartingPoint, given *[]StartingPoint, laneKeys map[string]bool) ([]StartingPoint, error) {
	if given == nil {
		out := slices.Clone(prev)
		for i := range out {
			if !laneKeys[out[i].LaneKey] {
				out[i].LaneKey = ""
			}
		}
		return out, nil
	}
	if len(*given) > MaxStartingPoints {
		return nil, invalid("a workflow can have at most %d starting points", MaxStartingPoints)
	}
	seen := map[string]bool{}
	out := make([]StartingPoint, 0, len(*given))
	size := 0
	for _, raw := range *given {
		p := raw
		var err error
		if p.Key, err = factoryKey("starting point", p.Key, seen); err != nil {
			return nil, err
		}
		if p.Name, err = startText("starting point name", p.Name, 1, MaxNameRunes); err != nil {
			return nil, err
		}
		if p.Help, err = startText("starting point help", p.Help, 0, maxStartHelpRunes); err != nil {
			return nil, err
		}
		if p.Example, err = startText("starting point example", p.Example, 0, maxStartExampleRunes); err != nil {
			return nil, err
		}
		if p.Icon, p.Color, err = startLook(p.Icon, p.Color); err != nil {
			return nil, err
		}
		p.LaneKey = strings.TrimSpace(p.LaneKey)
		if p.LaneKey != "" && !laneKeys[p.LaneKey] {
			return nil, invalid("starting point %q names the lane %q, which is not a lane of this workflow", p.Key, p.LaneKey)
		}
		if p.Labels, err = mergeStartLabels(p.Labels); err != nil {
			return nil, err
		}
		if p.Fields, err = mergeStartFields(p.Fields); err != nil {
			return nil, err
		}
		if p.Sections, err = mergeDossierSections(p.Sections); err != nil {
			return nil, err
		}
		if p.Audit != nil {
			if p.Audit, err = mergeAudit(*p.Audit); err != nil {
				return nil, err
			}
		}
		size += startingPointSize(p)
		out = append(out, p)
	}
	if size > maxStartingPointsJSON {
		return nil, invalid("the starting points hold too much text")
	}
	return out, nil
}

func mergeStartLabels(given []string) ([]string, error) {
	var out []string
	for _, raw := range given {
		label, err := startText("starting point label", raw, 0, MaxNameRunes)
		if err != nil {
			return nil, err
		}
		if label != "" && !slices.ContainsFunc(out, func(l string) bool { return strings.EqualFold(l, label) }) {
			out = append(out, label)
		}
	}
	if len(out) > MaxStartLabels {
		return nil, invalid("a starting point can name at most %d labels", MaxStartLabels)
	}
	return out, nil
}

func mergeStartFields(given []StartField) ([]StartField, error) {
	if len(given) > MaxStartFields {
		return nil, invalid("a starting point can ask at most %d fields", MaxStartFields)
	}
	seen := map[string]bool{}
	var out []StartField
	for _, f := range given {
		var err error
		if f.Key, err = factoryKey("field", f.Key, seen); err != nil {
			return nil, err
		}
		if f.Label, err = startText("field label", f.Label, 1, maxSectionTitleRunes); err != nil {
			return nil, err
		}
		if f.Help, err = startText("field help", f.Help, 0, maxStartHelpRunes); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, nil
}

func mergeDossierSections(given []DossierSection) ([]DossierSection, error) {
	if len(given) > MaxDossierSections {
		return nil, invalid("a dossier can have at most %d sections", MaxDossierSections)
	}
	seen := map[string]bool{}
	var out []DossierSection
	for _, s := range given {
		var err error
		if s.Key, err = factoryKey("section", s.Key, seen); err != nil {
			return nil, err
		}
		if s.Title, err = startText("section title", s.Title, 1, maxSectionTitleRunes); err != nil {
			return nil, err
		}
		if strings.ContainsAny(s.Title, "\r\n{}") {
			return nil, invalid("section title must be one line without braces")
		}
		if s.Help, err = startText("section help", s.Help, 0, maxSectionHelpRunes); err != nil {
			return nil, err
		}
		s.Kind = strings.TrimSpace(s.Kind)
		if s.Kind == "" {
			s.Kind = "text"
		}
		if !slices.Contains(SectionKinds, s.Kind) {
			return nil, invalid("unknown section kind %q", s.Kind)
		}
		out = append(out, s)
	}
	return out, nil
}

func mergeAudit(given StartAudit) (*StartAudit, error) {
	if len(given.Areas) > MaxAuditAreas {
		return nil, invalid("an audit can look at most at %d things", MaxAuditAreas)
	}
	seen := map[string]bool{}
	out := &StartAudit{}
	for _, a := range given.Areas {
		var err error
		if a.Key, err = factoryKey("audit area", a.Key, seen); err != nil {
			return nil, err
		}
		if a.Name, err = startText("audit area name", a.Name, 1, MaxNameRunes); err != nil {
			return nil, err
		}
		if a.Help, err = startText("audit area help", a.Help, 0, maxStartHelpRunes); err != nil {
			return nil, err
		}
		if a.Icon, a.Color, err = startLook(a.Icon, a.Color); err != nil {
			return nil, err
		}
		out.Areas = append(out.Areas, a)
	}
	return out, nil
}

func factoryKey(what, key string, seen map[string]bool) (string, error) {
	key = strings.TrimSpace(key)
	if !factoryKeyPattern.MatchString(key) {
		return "", invalid("%s key %q must be 1-32 lowercase letters, digits, - or _", what, key)
	}
	if seen[key] {
		return "", invalid("%s %q appears more than once", what, key)
	}
	seen[key] = true
	return key, nil
}

func startText(what, s string, min, max int) (string, error) {
	s = strings.TrimSpace(strings.ReplaceAll(s, "\x00", ""))
	if n := utf8.RuneCountInString(s); n < min || n > max {
		return "", invalid("%s must be %d-%d characters", what, min, max)
	}
	return s, nil
}

func startLook(icon, color string) (string, string, error) {
	icon, color = strings.TrimSpace(icon), strings.TrimSpace(color)
	if icon != "" && !factoryKeyPattern.MatchString(icon) {
		return "", "", invalid("unknown icon %q", icon)
	}
	if color != "" {
		if !laneColorPattern.MatchString(color) {
			return "", "", invalid("a color must be a 6-digit hex value, with its #")
		}
		color = "#" + strings.ToLower(strings.TrimPrefix(color, "#"))
	}
	return icon, color, nil
}

func startingPointSize(p StartingPoint) int {
	n := len(p.Name) + len(p.Help) + len(p.Example)
	for _, l := range p.Labels {
		n += len(l)
	}
	for _, f := range p.Fields {
		n += len(f.Label) + len(f.Help)
	}
	for _, s := range p.Sections {
		n += len(s.Title) + len(s.Help)
	}
	if p.Audit != nil {
		for _, a := range p.Audit.Areas {
			n += len(a.Name) + len(a.Help)
		}
	}
	return n
}
