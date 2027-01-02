package issueworkflow

import (
	"strings"
	"unicode/utf8"

	"github.com/multica-ai/multica/server/internal/issuestatus"
)

// MaxContractFields bounds the free fields a workflow names for its contracts.
const MaxContractFields = 20

// ContractField is a free field of the contract a task leaves with.
type ContractField struct {
	Key  string `json:"key"`
	Name string `json:"name"`
	// Source names what fills the field before anyone writes in it. Empty: nothing does.
	Source string `json:"source,omitempty"`
}

// ContractSourceScreens fills a field with the screens approved on the
// project's design canvas.
const ContractSourceScreens = "screens"

// Passing is what a workflow says of a task passed on to another studio.
type Passing struct {
	// HandedStatusKey is the status the passed task takes. Empty leaves it
	// where it is.
	HandedStatusKey string          `json:"handed_status_key,omitempty"`
	ContractFields  []ContractField `json:"contract_fields,omitempty"`
}

// PassingInput is what a write asks of Passing. A nil field keeps what is
// stored; an empty value clears it.
type PassingInput struct {
	HandedStatusKey *string
	ContractFields  *[]ContractField
}

// acceptsHanded reports whether a passed task may end on the status: passing it
// on neither starts it over nor leaves it waiting.
func acceptsHanded(key string) bool {
	switch key {
	case issuestatus.Backlog, issuestatus.Todo, issuestatus.Blocked:
		return false
	}
	return true
}

func mergePassing(def Definition, prev Passing, in PassingInput) (Passing, error) {
	out := Passing{ContractFields: prev.ContractFields}
	if in.HandedStatusKey == nil {
		if def.Has(prev.HandedStatusKey) {
			out.HandedStatusKey = prev.HandedStatusKey
		}
	} else if key := strings.TrimSpace(*in.HandedStatusKey); key != "" {
		switch {
		case !def.Has(key):
			return Passing{}, invalid("a passed task cannot take %q, which is not a status of this workflow", key)
		case !acceptsHanded(key):
			return Passing{}, invalid("a passed task cannot take %q", key)
		}
		out.HandedStatusKey = key
	}
	if in.ContractFields == nil {
		return out, nil
	}
	if len(*in.ContractFields) > MaxContractFields {
		return Passing{}, invalid("a workflow can name at most %d contract fields", MaxContractFields)
	}
	seen := map[string]bool{}
	fields := make([]ContractField, 0, len(*in.ContractFields))
	for _, f := range *in.ContractFields {
		f.Key, f.Name = strings.TrimSpace(f.Key), strings.TrimSpace(f.Name)
		if !factoryKeyPattern.MatchString(f.Key) {
			return Passing{}, invalid("contract field key %q must be 1-32 lowercase letters, digits, - or _", f.Key)
		}
		if seen[f.Key] {
			return Passing{}, invalid("contract field %q appears more than once", f.Key)
		}
		seen[f.Key] = true
		if f.Name == "" || utf8.RuneCountInString(f.Name) > MaxNameRunes {
			return Passing{}, invalid("contract field name must be 1-%d characters", MaxNameRunes)
		}
		if f.Source != "" && f.Source != ContractSourceScreens {
			return Passing{}, invalid("contract field source must be %q or left out", ContractSourceScreens)
		}
		fields = append(fields, f)
	}
	out.ContractFields = fields
	return out, nil
}
