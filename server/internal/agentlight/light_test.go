package agentlight

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestEncode(t *testing.T) {
	for _, tc := range []struct {
		name string
		raw  string
		want string
		bad  bool
	}{
		{name: "not sent", raw: ""},
		{name: "null", raw: "null"},
		{name: "empty object", raw: "{}"},
		{name: "all fields", raw: `{"letters":" ab ","seed":0,"weave":4,"hue":359}`, want: `{"letters":"ab","seed":0,"weave":4,"hue":359}`},
		{name: "one field", raw: `{"hue":0}`, want: `{"hue":0}`},
		{name: "picture chosen", raw: `{"picture":true}`, want: `{"picture":true}`},
		{name: "picture not chosen sets nothing", raw: `{"picture":false}`},
		{name: "24 graphemes of several code points", raw: `{"letters":"` + strings.Repeat("e\u0301", 24) + `"}`, want: `{"letters":"` + strings.Repeat("e\u0301", 24) + `"}`},
		{name: "25 letters", raw: `{"letters":"` + strings.Repeat("a", 25) + `"}`, bad: true},
		{name: "blank letters", raw: `{"letters":"  "}`, bad: true},
		{name: "control character", raw: `{"letters":"a\nb"}`, bad: true},
		{name: "endless marks", raw: `{"letters":"e` + strings.Repeat("\u0301", 1000) + `"}`, bad: true},
		{name: "seed too high", raw: `{"seed":10000}`, bad: true},
		{name: "negative seed", raw: `{"seed":-1}`, bad: true},
		{name: "fraction", raw: `{"seed":1.5}`, bad: true},
		{name: "weave too high", raw: `{"weave":5}`, bad: true},
		{name: "hue too high", raw: `{"hue":360}`, bad: true},
		{name: "unknown field", raw: `{"color":1}`, bad: true},
		{name: "not an object", raw: `"ab"`, bad: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := Encode(json.RawMessage(tc.raw))
			if tc.bad {
				if err == nil {
					t.Fatalf("Encode(%q) = %q, want an error", tc.raw, got)
				}
				return
			}
			if err != nil || string(got) != tc.want {
				t.Fatalf("Encode(%q) = %q, %v; want %q", tc.raw, got, err, tc.want)
			}
		})
	}
}

func TestGraphemeCount(t *testing.T) {
	for text, want := range map[string]int{
		"":                           0,
		"abc":                        3,
		"e\u0301":                    1,
		"\U0001F469\u200D\U0001F4BB": 1,
		"\U0001F44D\U0001F3FD":       1,
		"\U0001F1EB\U0001F1F7\U0001F1EF\U0001F1F5": 2,
		"\u6771\u4eac": 2,
	} {
		if got := graphemeCount(text); got != want {
			t.Errorf("graphemeCount(%q) = %d, want %d", text, got, want)
		}
	}
}

func TestDecode(t *testing.T) {
	if Decode(nil) != nil || Decode([]byte("null")) != nil || Decode([]byte("oops")) != nil {
		t.Fatal("no stored light must read as none")
	}
	light := Decode([]byte(`{"seed":7}`))
	if light == nil || light.Seed == nil || *light.Seed != 7 || light.Hue != nil {
		t.Fatalf("Decode = %+v", light)
	}
}
