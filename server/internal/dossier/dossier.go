// Package dossier reads and writes a task description laid out in sections.
//
// A section opens with a level-2 heading that carries its stable key, and its
// kind when it is not plain text: `## Criteria {#criteria .criteria}`. What is
// above the first one is the request. The clients read the same format
// (packages/core/dossier); both run the cases of its format-cases.json.
package dossier

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"github.com/multica-ai/multica/server/internal/issueworkflow"
)

var (
	headingPattern = regexp.MustCompile(`^ {0,3}##[ \t]+(.*?)[ \t]*\\?\{\\?#([a-z0-9](?:[a-z0-9-]|\\?_){0,31})((?:[ \t]+\\?\.[a-z][a-z0-9-]*)*)[ \t]*\\?\}[ \t]*#*[ \t]*$`)
	fencePattern   = regexp.MustCompile("^ {0,3}(`{3,}|~{3,})")
	keyPattern     = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,31}$`)
)

// Section is one part of a dossier. Body is its Markdown without the heading.
type Section struct {
	Key   string `json:"key"`
	Title string `json:"title"`
	Kind  string `json:"kind"`
	Body  string `json:"body"`
	// The lines of the description: the heading, and the one after the body.
	head, end int
}

// Dossier is a description read as one.
type Dossier struct {
	Preamble string
	Sections []Section
}

// Section returns the section of a key.
func (d Dossier) Section(key string) (Section, bool) {
	i := slices.IndexFunc(d.Sections, func(s Section) bool { return s.Key == key })
	if i < 0 {
		return Section{}, false
	}
	return d.Sections[i], true
}

// scan calls line with each line and whether it sits inside a code fence, and
// returns the fence left open at the end.
func scan(lines []string, line func(at int, value string, fenced bool)) string {
	fence := ""
	for at, raw := range lines {
		value := strings.TrimSuffix(raw, "\r")
		mark := ""
		if m := fencePattern.FindStringSubmatch(value); m != nil {
			mark = m[1]
		}
		switch {
		case fence != "":
			line(at, value, true)
			// Only a bare run of the same character closes a fence.
			if mark != "" && mark[0] == fence[0] && len(mark) >= len(fence) && strings.TrimSpace(value) == mark {
				fence = ""
			}
		case mark != "":
			fence = mark
			line(at, value, true)
		default:
			line(at, value, false)
		}
	}
	return fence
}

var blankStart = regexp.MustCompile(`^(?:[ \t]*\r?\n)+`)

// trimBlank removes blank ends, keeping the indentation of the first line.
func trimBlank(s string) string {
	return strings.TrimRight(blankStart.ReplaceAllString(s, ""), " \t\r\n")
}

func kindOf(k string) string {
	if slices.Contains(issueworkflow.SectionKinds, k) {
		return k
	}
	return "text"
}

// Parse reads a description.
func Parse(markdown string) Dossier {
	lines := strings.Split(markdown, "\n")
	var sections []Section
	seen := map[string]bool{}
	scan(lines, func(at int, value string, fenced bool) {
		if fenced {
			return
		}
		m := headingPattern.FindStringSubmatch(value)
		if m == nil {
			return
		}
		key := strings.ReplaceAll(m[2], `\`, "")
		// A key written twice is the first section's; the repeat stays text.
		if seen[key] {
			return
		}
		seen[key] = true
		kind := ""
		if classes := strings.Fields(strings.ReplaceAll(m[3], `\`, "")); len(classes) > 0 {
			kind = strings.TrimPrefix(classes[0], ".")
		}
		sections = append(sections, Section{Key: key, Title: strings.TrimSpace(m[1]), Kind: kindOf(kind), head: at})
	})
	first := len(lines)
	if len(sections) > 0 {
		first = sections[0].head
	}
	for i := range sections {
		sections[i].end = len(lines)
		if i+1 < len(sections) {
			sections[i].end = sections[i+1].head
		}
		sections[i].Body = trimBlank(strings.Join(lines[sections[i].head+1:sections[i].end], "\n"))
	}
	return Dossier{Preamble: trimBlank(strings.Join(lines[:first], "\n")), Sections: sections}
}

// Is reports whether the description is laid out as a dossier.
func Is(markdown string) bool {
	return strings.Contains(markdown, "{") && len(Parse(markdown).Sections) > 0
}

var blankRuns = regexp.MustCompile(`\n{3,}`)

// normalize is a body as it is compared: line ends, trailing spaces and runs of
// blank lines, which editors rewrite, do not make it another text.
func normalize(body string) string {
	lines := strings.Split(strings.ReplaceAll(body, "\r\n", "\n"), "\n")
	for i := range lines {
		lines[i] = strings.TrimRight(lines[i], " \t")
	}
	return trimBlank(blankRuns.ReplaceAllString(strings.Join(lines, "\n"), "\n\n"))
}

// Same reports whether two bodies are one text.
func Same(a, b string) bool { return normalize(a) == normalize(b) }

// Version names a body; a writer sends back the one it read.
func Version(body string) string {
	sum := sha256.Sum256([]byte(normalize(body)))
	return hex.EncodeToString(sum[:8])
}

// ContentError is content a section cannot hold.
type ContentError struct{ message string }

func (e *ContentError) Error() string { return e.message }

// Clean is content as a section stores it: it cannot open another section,
// and a fence it leaves open is closed so the sections below stay sections.
func Clean(body string) (string, error) {
	body = trimBlank(strings.ReplaceAll(body, "\x00", ""))
	lines := strings.Split(body, "\n")
	opens := false
	open := scan(lines, func(_ int, value string, fenced bool) {
		opens = opens || (!fenced && headingPattern.MatchString(value))
	})
	if opens {
		return "", &ContentError{"a section cannot hold the heading of another section; write each section on its own"}
	}
	if open != "" {
		body += "\n" + open
	}
	return body, nil
}

// Replace writes the body of one section and leaves every other line as it is.
func Replace(markdown, key, body string) (string, bool) {
	section, ok := Parse(markdown).Section(key)
	if !ok {
		return markdown, false
	}
	lines := strings.Split(markdown, "\n")
	out := append([]string{}, lines[:section.head+1]...)
	if body != "" {
		out = append(out, "", body)
	}
	if section.end < len(lines) {
		out = append(out, "")
		out = append(out, lines[section.end:]...)
	}
	return strings.Join(out, "\n"), true
}

// Add appends a new section.
func Add(markdown, key, title, kind, body string) (string, error) {
	title = strings.TrimSpace(strings.Join(strings.Fields(strings.NewReplacer("{", "", "}", "").Replace(title)), " "))
	if !keyPattern.MatchString(key) {
		return "", &ContentError{"a section key is 1-32 lowercase letters, digits, - or _"}
	}
	if title == "" {
		return "", &ContentError{"a new section needs a title"}
	}
	attribute := "#" + key
	if k := kindOf(kind); k != "text" {
		attribute += " ." + k
	}
	parts := []string{}
	if base := strings.TrimRight(markdown, " \t\r\n"); base != "" {
		// An unclosed fence above would swallow the new heading.
		if open := scan(strings.Split(base, "\n"), func(int, string, bool) {}); open != "" {
			base += "\n" + open
		}
		parts = append(parts, base)
	}
	parts = append(parts, fmt.Sprintf("## %s {%s}", title, attribute))
	if body != "" {
		parts = append(parts, body)
	}
	return strings.Join(parts, "\n\n"), nil
}

// Finding is one row of a findings section.
type Finding struct {
	ID       string `json:"id,omitempty"`
	Severity string `json:"severity"`
	Title    string `json:"title"`
	Source   string `json:"source"`
	Evidence string `json:"evidence"`
	Studio   string `json:"studio"`
}

var findingColumns = []string{"#", "Severity", "Finding", "Source", "Evidence", "Studio", "Keep"}

// cell is a value in a table row. A bar would end the cell and the editor
// drops its escape, so it is written full width.
func cell(s string) string {
	return strings.TrimSpace(strings.ReplaceAll(strings.Join(strings.Fields(strings.ReplaceAll(s, "\x00", "")), " "), "|", "｜"))
}

var dividerPattern = regexp.MustCompile(`^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$`)

// AddFinding appends a row to the findings table of a body, making the table
// when there is none, and returns the row's id.
func AddFinding(body string, f Finding) (string, string, error) {
	f.Title = cell(f.Title)
	if f.Title == "" {
		return "", "", &ContentError{"a finding needs a title"}
	}
	f.Severity = strings.ToLower(cell(f.Severity))
	if !slices.Contains([]string{"high", "medium", "low"}, f.Severity) {
		return "", "", &ContentError{"severity is high, medium or low"}
	}
	lines := strings.Split(body, "\n")
	last, rows := -1, 0
	used := map[string]bool{}
	scan(lines, func(at int, value string, fenced bool) {
		if fenced || !strings.HasPrefix(strings.TrimSpace(value), "|") {
			return
		}
		last = at
		if dividerPattern.MatchString(value) {
			return
		}
		rows++
		first, _, _ := strings.Cut(strings.TrimPrefix(strings.TrimSpace(value), "|"), "|")
		used[strings.TrimSpace(first)] = true
	})
	n := max(rows, 1)
	for used[fmt.Sprintf("F%d", n)] {
		n++
	}
	id := fmt.Sprintf("F%d", n)
	row := "| " + strings.Join([]string{id, f.Severity, f.Title, cell(f.Source), cell(f.Evidence), cell(f.Studio), "yes"}, " | ") + " |"
	if last >= 0 {
		out := append(slices.Clone(lines[:last+1]), row)
		return strings.Join(append(out, lines[last+1:]...), "\n"), id, nil
	}
	table := "| " + strings.Join(findingColumns, " | ") + " |\n|" + strings.Repeat(" --- |", len(findingColumns)) + "\n" + row
	if body = trimBlank(body); body != "" {
		table = body + "\n\n" + table
	}
	return table, id, nil
}

// Layout is a description laid out in these sections, in this order. What the
// request says and what any section already says is kept: a section that is not
// in the list stays after them unless it is empty.
func Layout(markdown string, sections []Section) (string, error) {
	current := Parse(markdown)
	out := current.Preamble
	listed := map[string]bool{}
	add := func(s Section) (err error) {
		out, err = Add(out, s.Key, s.Title, s.Kind, s.Body)
		return err
	}
	for _, s := range sections {
		listed[s.Key] = true
		if was, ok := current.Section(s.Key); ok && strings.TrimSpace(was.Body) != "" {
			s.Body = was.Body
		}
		body, err := Clean(s.Body)
		if err != nil {
			return "", err
		}
		s.Body = body
		if err := add(s); err != nil {
			return "", err
		}
	}
	for _, s := range current.Sections {
		if listed[s.Key] || strings.TrimSpace(s.Body) == "" {
			continue
		}
		if err := add(s); err != nil {
			return "", err
		}
	}
	return out, nil
}
