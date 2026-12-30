package panelblocks

import (
	"encoding/json"
	"testing"
)

func TestContentOfAnAgentBlock(t *testing.T) {
	t.Parallel()
	for kind, tc := range map[string]struct {
		good string
		bad  []string
	}{
		"note": {`{"text":""}`, []string{`{}`, `{"text":1}`}},
		"list": {`{"items":[{"text":"a","done":true,"url":"https://example.com"},{"text":"b","url":"/acme/issues"}]}`,
			[]string{`{"items":[{}]}`, `{"items":[{"text":"a","url":"javascript:alert(1)"}]}`, `{"items":[{"text":"a","url":"//example.com"}]}`}},
		"table":    {`{"columns":["a"],"rows":[["1"]]}`, []string{`{"columns":[],"rows":[]}`, `{"columns":["a"]}`}},
		"chart":    {`{"kind":"bar","points":[{"label":"a","value":0}],"unit":"ms"}`, []string{`{"kind":"pie","points":[]}`, `{"kind":"line","points":[{"label":"a"}]}`}},
		"progress": {`{"items":[{"label":"a","value":0,"max":3}]}`, []string{`{"items":[{"label":"a","value":1}]}`}},
		"steps":    {`{"items":[{"text":"a","state":"current"}]}`, []string{`{"items":[{"text":"a","state":"later"}]}`}},
		"buttons":  {`{"items":[{"label":"Go","message":"Go ahead"}]}`, []string{`{"items":[{"label":"Go"}]}`, `{}`}},
	} {
		if _, err := Normalize([]Block{{Type: kind, Config: json.RawMessage(tc.good)}}, true); err != nil {
			t.Errorf("%s %s: %v", kind, tc.good, err)
		}
		for _, bad := range tc.bad {
			if _, err := Normalize([]Block{{Type: kind, Config: json.RawMessage(bad)}}, true); err == nil {
				t.Errorf("%s accepted %s", kind, bad)
			}
		}
	}
}

func TestNormalizeFillsIdsAroundTheGivenOnes(t *testing.T) {
	t.Parallel()
	blocks, err := Normalize([]Block{{Type: "runs"}, {ID: "b1", Type: "tasks", Size: "half"}, {Type: "files"}}, true)
	if err != nil {
		t.Fatal(err)
	}
	if blocks[0].ID != "b2" || blocks[1].ID != "b1" || blocks[2].ID != "b3" || blocks[0].Size != "full" || blocks[1].Size != "half" {
		t.Fatalf("%+v", blocks)
	}
}
