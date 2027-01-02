package handler

import (
	"encoding/json"
	"net/url"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/multica-ai/multica/server/internal/dossier"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
)

// The contract of a passed task: what it leaves its studio with, kept as it
// was when it left.

const contractSchemaVersion = 1

const (
	maxContractCriteria    = 100
	maxContractItems       = 50
	maxContractNumberRunes = 32
	maxContractTextRunes   = 2000
	maxContractValueRunes  = 4000
	maxContractLabelRunes  = 200
	maxHandoffRequestBytes = 1 << 20
)

// ContractCriterion is one criterion with the number it keeps from one studio
// to the next, written the way the workspace writes it.
type ContractCriterion struct {
	Number string `json:"number"`
	Text   string `json:"text"`
	Result string `json:"result,omitempty"`
}

type ContractLink struct {
	Label string `json:"label"`
	URL   string `json:"url"`
}

// ContractFieldValue is a free field the workflow named, with that name.
type ContractFieldValue struct {
	Key   string `json:"key"`
	Name  string `json:"name"`
	Value string `json:"value"`
}

type Contract struct {
	SchemaVersion int                  `json:"schema_version"`
	Criteria      []ContractCriterion  `json:"criteria"`
	Decided       []string             `json:"decided"`
	Links         []ContractLink       `json:"links"`
	Fields        []ContractFieldValue `json:"fields"`
	NotChecked    []string             `json:"not_checked"`
	// Contested is what somebody still held against the dossier when the task
	// left. The server reads it there; a caller cannot leave it out.
	Contested []ContractObjection `json:"contested"`
}

// ContractObjection is an open objection to a section of the dossier.
type ContractObjection struct {
	Section string `json:"section"`
	By      string `json:"by"`
	Text    string `json:"text"`
}

// contestedIn lists the open objections of a description laid out as a dossier.
func contestedIn(description string) []ContractObjection {
	out := []ContractObjection{}
	for _, section := range dossier.Parse(description).Sections {
		objections, _ := dossier.Objections(section.Body)
		for _, o := range objections {
			if !o.Settled && len(out) < maxContractItems {
				out = append(out, ContractObjection{Section: section.Title, By: o.By, Text: o.Text})
			}
		}
	}
	return out
}

// ContractInput is what a caller puts in a contract. Criteria left out are the
// ones the task received; fields are keyed as its workflow names them.
type ContractInput struct {
	Criteria   *[]ContractCriterion `json:"criteria"`
	Decided    []string             `json:"decided"`
	Links      []ContractLink       `json:"links"`
	Fields     map[string]string    `json:"fields"`
	NotChecked []string             `json:"not_checked"`
}

func invalidContract(message string) error {
	return &handoffError{status: 400, code: "invalid_contract", message: message}
}

// buildContract validates in against the fields the source's workflow names
// and the criteria the source received. A nil in is an empty contract carrying
// those criteria.
func buildContract(in *ContractInput, fields []issueworkflow.ContractField, received []ContractCriterion) (Contract, error) {
	out := Contract{
		SchemaVersion: contractSchemaVersion, Criteria: []ContractCriterion{}, Decided: []string{},
		Links: []ContractLink{}, Fields: []ContractFieldValue{}, NotChecked: []string{}, Contested: []ContractObjection{},
	}
	if in == nil {
		in = &ContractInput{}
	}
	criteria := received
	if in.Criteria != nil {
		criteria = *in.Criteria
	}
	if len(criteria) > maxContractCriteria {
		return out, invalidContract("a contract holds at most 100 criteria")
	}
	// A criterion that came with a number keeps it.
	numberOf := map[string]string{}
	for _, c := range received {
		numberOf[criterionKey(verdictCriterion, c.Text)] = c.Number
	}
	seen := map[string]bool{}
	for _, c := range criteria {
		c.Number, c.Text, c.Result = cleanText(c.Number), cleanText(c.Text), strings.TrimSpace(c.Result)
		switch {
		case c.Number == "" || utf8.RuneCountInString(c.Number) > maxContractNumberRunes:
			return out, invalidContract("every criterion needs a number of 1-32 characters")
		case c.Text == "" || utf8.RuneCountInString(c.Text) > maxCriterionRunes:
			return out, invalidContract("every criterion needs a text of 1-1000 characters")
		case c.Result != "" && c.Result != "pass" && c.Result != "fail" && c.Result != "unknown":
			return out, invalidContract("a criterion result is pass, fail or unknown")
		case seen[strings.ToLower(c.Number)]:
			return out, invalidContract("criterion number " + c.Number + " appears more than once")
		}
		if was, ok := numberOf[criterionKey(verdictCriterion, c.Text)]; ok && !strings.EqualFold(was, c.Number) {
			return out, &handoffError{status: 400, code: "criterion_renumbered",
				message: "a criterion keeps its number: " + was + " cannot become " + c.Number}
		}
		seen[strings.ToLower(c.Number)] = true
		out.Criteria = append(out.Criteria, c)
	}
	for _, list := range []struct {
		name string
		in   []string
		out  *[]string
	}{{"decided", in.Decided, &out.Decided}, {"not_checked", in.NotChecked, &out.NotChecked}} {
		if len(list.in) > maxContractItems {
			return out, invalidContract(list.name + " holds at most 50 entries")
		}
		for _, item := range list.in {
			if item = cleanText(item); item == "" || utf8.RuneCountInString(item) > maxContractTextRunes {
				return out, invalidContract("every entry of " + list.name + " needs 1-2000 characters")
			}
			*list.out = append(*list.out, item)
		}
	}
	if len(in.Links) > maxContractItems {
		return out, invalidContract("a contract holds at most 50 links")
	}
	for _, l := range in.Links {
		l.Label, l.URL = cleanText(l.Label), strings.TrimSpace(l.URL)
		parsed, err := url.Parse(l.URL)
		if err != nil || len(l.URL) > maxContractTextRunes || !slices.Contains([]string{"http", "https", "mention"}, strings.ToLower(parsed.Scheme)) {
			return out, invalidContract("a link needs an http, https or mention address")
		}
		if utf8.RuneCountInString(l.Label) > maxContractLabelRunes {
			return out, invalidContract("a link label holds at most 200 characters")
		}
		out.Links = append(out.Links, l)
	}
	left := len(in.Fields)
	for _, field := range fields {
		value, given := in.Fields[field.Key]
		if !given {
			continue
		}
		left--
		if value = cleanText(value); utf8.RuneCountInString(value) > maxContractValueRunes {
			return out, invalidContract("field " + field.Key + " holds at most 4000 characters")
		}
		out.Fields = append(out.Fields, ContractFieldValue{Key: field.Key, Name: field.Name, Value: value})
	}
	if left > 0 {
		return out, &handoffError{status: 400, code: "unknown_contract_field",
			message: "the workflow of this task does not name every field sent"}
	}
	return out, nil
}

func cleanText(s string) string {
	return strings.TrimSpace(sanitizeNullBytes(s))
}

func decodeContract(raw []byte) *Contract {
	if len(raw) == 0 {
		return nil
	}
	var out Contract
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil
	}
	if out.Contested == nil {
		out.Contested = []ContractObjection{}
	}
	return &out
}
