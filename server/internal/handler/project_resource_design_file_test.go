package handler

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestValidateGithubRepoDesignFile(t *testing.T) {
	const repo = `"url":"https://github.com/example/shop"`
	for in, want := range map[string]string{
		`{` + repo + `}`:                                     `{` + repo + `}`,
		`{` + repo + `,"design_file":"  "}`:                  `{` + repo + `}`,
		`{` + repo + `,"design_file":" docs/Règles UI.md "}`: `{` + repo + `,"design_file":"docs/Règles UI.md"}`,
	} {
		got, err := validateAndNormalizeResourceRef("github_repo", json.RawMessage(in))
		if err != nil || string(got) != want {
			t.Errorf("%s: got %s, %v; want %s", in, got, err, want)
		}
	}
	for _, file := range []string{"/etc/passwd", "../other/DESIGN.md", "a/../b.md", "a//b.md", "docs/", "./DESIGN.md", `a\\b.md`, `a\u0000b`, strings.Repeat("x", 256)} {
		if got, err := validateAndNormalizeResourceRef("github_repo", json.RawMessage(`{`+repo+`,"design_file":"`+file+`"}`)); err == nil {
			t.Errorf("%q: accepted as %s", file, got)
		}
	}
}
