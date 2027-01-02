package dossier

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

// An objection is one quoted line of the section it is about:
//
//	> Objection 1 (open) **Ada**: the same text sent again changes nothing
//
// The word in brackets is open or settled. It is ordinary Markdown, so a person
// can write, change or remove one by hand; the number may be left out. The
// clients read the same line (packages/core/dossier/objections.ts).

const maxObjectionRunes = 1000

var (
	objectionPattern = regexp.MustCompile(`(?i)^ {0,3}>[ \t]*Objection(?:[ \t]+([0-9]{1,4}))?[ \t]*\\?\([ \t]*(open|settled)[ \t]*\\?\)[ \t]*\*\*((?:\\.|[^*\\])+)\*\*[ \t]*[:：]?[ \t]*(.*)$`)
	quotePattern     = regexp.MustCompile(`^ {0,3}>[ \t]?(.*)$`)
)

// Objection is what somebody holds against a section.
type Objection struct {
	Number  int    `json:"number"`
	Settled bool   `json:"settled"`
	By      string `json:"by"`
	Text    string `json:"text"`
}

// Objections reads the objections of a body, in order, and what the body says
// without them. One without a number of its own takes the next free one.
func Objections(body string) ([]Objection, string) {
	var found []Objection
	var rest []string
	open := false
	lines := strings.Split(body, "\n")
	scan(lines, func(at int, value string, fenced bool) {
		if !fenced {
			if m := objectionPattern.FindStringSubmatch(value); m != nil {
				number, _ := strconv.Atoi(m[1])
				found = append(found, Objection{Number: number, Settled: strings.EqualFold(m[2], "settled"),
					By: unescapeObjection(m[3]), Text: unescapeObjection(m[4])})
				open = true
				return
			}
			// A quote that goes on belongs to it.
			if m := quotePattern.FindStringSubmatch(value); m != nil && open {
				last := &found[len(found)-1]
				last.Text = strings.TrimSpace(last.Text + " " + unescapeObjection(m[1]))
				return
			}
		}
		open = false
		rest = append(rest, lines[at])
	})
	if len(found) == 0 {
		return nil, body
	}
	used := map[int]bool{}
	for i := range found {
		if used[found[i].Number] {
			found[i].Number = 0
		} else if found[i].Number > 0 {
			used[found[i].Number] = true
		}
	}
	next := 1
	for i := range found {
		if found[i].Number > 0 {
			continue
		}
		for used[next] {
			next++
		}
		found[i].Number, used[next] = next, true
	}
	return found, trimBlank(blankRuns.ReplaceAllString(strings.Join(rest, "\n"), "\n\n"))
}

var (
	escapePattern   = regexp.MustCompile("\\\\([\\\\`*_{}\\[\\]()#+\\-.!|>~<])")
	entityReader    = strings.NewReplacer("&lt;", "<", "&gt;", ">", "&amp;", "&")
	objectionWriter = strings.NewReplacer(`\`, `\\`, "*", `\*`, "_", `\_`, "`", "\\`", "[", `\[`, "]", `\]`, "&", "&amp;", "<", "&lt;", ">", "&gt;")
)

func unescapeObjection(s string) string {
	return strings.TrimSpace(entityReader.Replace(escapePattern.ReplaceAllString(s, "$1")))
}

func (o Objection) line() string {
	state := "open"
	if o.Settled {
		state = "settled"
	}
	return fmt.Sprintf("> Objection %d (%s) **%s**: %s", o.Number, state, objectionWriter.Replace(o.By), objectionWriter.Replace(o.Text))
}

// withObjections puts objections in front of what a section says, where no
// kind of section reads them as part of a choice, a list or a table.
func withObjections(objections []Objection, rest string) string {
	parts := make([]string, 0, len(objections)+1)
	for _, o := range objections {
		parts = append(parts, o.line())
	}
	if rest != "" {
		parts = append(parts, rest)
	}
	return strings.Join(parts, "\n\n")
}

// AddObjection adds an open objection by the named writer, and returns its
// number. The same words by the same writer, still open, are one objection.
func AddObjection(body, by, text string) (string, int, error) {
	text = strings.Join(strings.Fields(strings.ReplaceAll(text, "\x00", "")), " ")
	by = strings.Join(strings.Fields(by), " ")
	if text == "" {
		return "", 0, &ContentError{"an objection needs its words"}
	}
	if utf8.RuneCountInString(text) > maxObjectionRunes {
		return "", 0, &ContentError{fmt.Sprintf("an objection holds at most %d characters", maxObjectionRunes)}
	}
	objections, rest := Objections(body)
	number := 1
	for _, o := range objections {
		if !o.Settled && o.By == by && o.Text == text {
			return body, o.Number, nil
		}
		number = max(number, o.Number+1)
	}
	return withObjections(append(objections, Objection{Number: number, By: by, Text: text}), rest), number, nil
}

// SettleObjection marks one objection settled; it stays readable.
func SettleObjection(body string, number int) (string, bool) {
	objections, rest := Objections(body)
	for i := range objections {
		if objections[i].Number != number {
			continue
		}
		if objections[i].Settled {
			return body, true
		}
		objections[i].Settled = true
		return withObjections(objections, rest), true
	}
	return body, false
}

// KeepObjections is next with the objections of body it does not carry any
// more, so a section rewritten as a whole loses none.
func KeepObjections(body, next string) string {
	was, _ := Objections(body)
	now, rest := Objections(next)
	there := map[string]bool{}
	for _, o := range now {
		there[o.By+"\n"+o.Text] = true
	}
	var lost []Objection
	used := map[int]bool{}
	for _, o := range was {
		if !there[o.By+"\n"+o.Text] {
			lost = append(lost, o)
			used[o.Number] = true
		}
	}
	if len(lost) == 0 {
		return next
	}
	// A number that came back with other words makes way for the one that had it.
	free := 1
	for i := range now {
		if !used[now[i].Number] {
			used[now[i].Number] = true
			continue
		}
		for used[free] {
			free++
		}
		now[i].Number, used[free] = free, true
	}
	return withObjections(append(lost, now...), rest)
}
