package handler

import (
	"fmt"
	"strings"

	"github.com/multica-ai/multica/server/internal/dossier"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// dossierView is the step view that shows the dossier (issueworkflow.ViewKinds).
const dossierView = "dossier"

// kindNotes say how a section of each kind is written, so the clients can read
// it back.
var kindNotes = map[string]string{
	"list":      "one `- ` line per item",
	"options":   "a `### Name` heading per option, then what it is and costs; a person chooses",
	"criteria":  "one `- AC-1: ...` line each; a number is never reused",
	"sources":   "one `- [title](https://...) what it says` line each; right after the link, (doc), (official), (code) or (issue) says what kind of source it is when you know it",
	"findings":  "written only with `multica issue dossier finding`",
	"unchecked": "one `- ` line per thing not looked at, and why",
	"code":      "one line per file you read: - `path/file` (exists) what it does; the word in brackets is exists, change or create, for a file that stays, has to change or has to be made",
	"diagram":   "one line per box, in order: - **Title** a short line; (create) after the title marks a box that has to be made. A box leads to the next one; to lead elsewhere, to several boxes or back, end its line with -> Title; Other title, and with a bare -> where it stops",
}

// dossierBriefing tells an agent that the task it works on has a dossier, how
// to write one section of it, and what each section is for. Empty when the task
// has none and its step does not show one. What the starting point says is the
// workspace's own text, like a step's instructions.
func dossierBriefing(issue db.Issue, def *issueworkflow.Definition) string {
	metadata := parseIssueMetadata(issue.Metadata)
	startKey, _ := metadata[dossierStartMetadataKey].(string)
	var point *issueworkflow.StartingPoint
	if def != nil && startKey != "" {
		point, _ = findStartingPoint(def, startKey)
	}
	read := dossier.Parse(issue.Description.String)
	var b strings.Builder
	if len(read.Sections) == 0 {
		if def == nil || len(def.StartingPoints) == 0 {
			return ""
		}
		if step, ok := def.Step(issue.Status); !ok || step.View != dossierView {
			return ""
		}
		b.WriteString("## Dossier\n\nThis task has no dossier yet. Choose the starting point that fits what was asked, then fill its sections:\n\n")
		b.WriteString("    multica issue dossier start <issue-id> <key>\n\n")
		for _, p := range def.StartingPoints {
			fmt.Fprintf(&b, "- `%s`: %s", p.Key, p.Name)
			if p.Help != "" {
				b.WriteString(". " + p.Help)
			}
			b.WriteString("\n")
		}
		return strings.TrimRight(b.String(), "\n")
	}
	b.WriteString("## Dossier\n\nThis task's description is a dossier: a person reads it in sections while you work, and can write in it too. Write one section at a time with the commands below and never rewrite the whole description.\n\n" +
		"    multica issue dossier get <issue-id> [section]\n" +
		"    multica issue dossier set <issue-id> <section> --base-version <version you read> --content-file <file>\n" +
		"    multica issue dossier append <issue-id> <section> --content-file <file>\n\n" +
		"Objections to a section are quoted lines at its top: > Objection 1 (open) **Who**: why. When you disagree with what a section says and it is not yours to change, object instead of rewriting it. You answer a person's objection, by its number, and a person settles it; you settle only an objection an agent made, once the section answers it. Keep these lines when you write the section:\n\n" +
		"    multica issue dossier object <issue-id> <section> --content <why>\n" +
		"    multica issue dossier answer <issue-id> <section> <number> --content <answer>\n" +
		"    multica issue dossier settle <issue-id> <section> <number>\n\n" +
		"A refused write means someone changed the section: read it again and keep their words. Leave a section empty rather than fill it with guesses.\n\nSections:\n")
	help := map[string]string{}
	if point != nil {
		for _, s := range point.Sections {
			help[s.Key] = s.Help
		}
	}
	for _, s := range read.Sections {
		fmt.Fprintf(&b, "- `%s` (%s)", s.Key, s.Title)
		objections, rest := dossier.Objections(s.Body)
		if rest == "" {
			b.WriteString(" [empty]")
		}
		open := 0
		for _, o := range objections {
			if !o.Settled {
				open++
			}
		}
		if open > 0 {
			fmt.Fprintf(&b, " [contested: %d open]", open)
		}
		for _, note := range []string{help[s.Key], kindNotes[s.Kind]} {
			if note != "" {
				b.WriteString(": " + note)
			}
		}
		b.WriteString("\n")
	}
	if point != nil && point.Audit != nil {
		chosen, _ := metadata[dossierAreasMetadataKey].(string)
		b.WriteString("\nThis is an audit. Look and report; change no code, no setting and no other task, and merge nothing. Add each finding as you meet it:\n\n" +
			"    multica issue dossier finding <issue-id> <section> --title <what> --severity high|medium|low --source <where> --evidence <proof> --studio <who could fix it>\n\n" +
			"Say also what holds and what you did not look at. A person decides which findings become tasks.\n")
		for _, a := range point.Audit.Areas {
			state := "look at"
			if chosen != "" && !strings.Contains(","+chosen+",", ","+a.Key+",") {
				state = "leave out"
			}
			fmt.Fprintf(&b, "- %s: %s", state, a.Name)
			if a.Help != "" {
				b.WriteString(" (" + a.Help + ")")
			}
			b.WriteString("\n")
		}
	}
	return strings.TrimRight(b.String(), "\n")
}
