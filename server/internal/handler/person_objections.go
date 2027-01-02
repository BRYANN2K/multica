package handler

import (
	"context"
	"fmt"

	"github.com/multica-ai/multica/server/internal/dossier"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// An agent answers what a person objects to; only a person settles it. The line
// of an objection cannot say who made it: it holds a name, which two can share
// and anyone can type. So who made it is read from the description's revisions,
// which the server signs: an objection is an agent's only when the write that
// brought it is kept, next to the one before it, and an agent made it. In any
// other case it is taken for a person's.

const codePersonObjection = "objection_of_person"

type personObjectionError struct {
	section string
	number  int
}

func (e *personObjectionError) Error() string {
	return fmt.Sprintf("objection %d to the section %s was made by a person, or by someone who is no longer known: an agent can answer it (multica issue dossier answer), and a person settles it. Keep its line as it is", e.number, e.section)
}

// checkPersonObjections refuses a description in which the agent that writes it
// settles or drops a person's open objection. It changes nothing for a person.
// current is the issue as locked for the write, or as read before handing the
// write to a live session.
func checkPersonObjections(ctx context.Context, q *db.Queries, current db.Issue, next string) error {
	if kind, _ := revisionAuthor(ctx); kind.String != "agent" {
		return nil
	}
	taken := dossier.TakenObjections(current.Description.String, next)
	if len(taken) == 0 {
		return nil
	}
	kept, err := q.ListIssueDescriptionRevisions(ctx, current.ID)
	if err != nil {
		return err
	}
	for _, o := range taken {
		if !madeByAgent(kept, current, o) {
			return &personObjectionError{section: o.Section, number: o.Number}
		}
	}
	return nil
}

// madeByAgent follows an objection back from the description as it is, one
// revision at a time, to the write that brought it.
func madeByAgent(kept []db.ListIssueDescriptionRevisionsRow, current db.Issue, o dossier.TakenObjection) bool {
	wanted := current.DescriptionRevision
	byAgent := false
	for i := len(kept) - 1; i >= 0; i-- {
		row := kept[i]
		if row.Revision > wanted {
			continue
		}
		if row.Revision < wanted {
			return false
		}
		if !dossier.HasObjection(row.Content, o.Section, o.Objection) {
			return byAgent
		}
		byAgent = row.AuthorType.String == "agent"
		wanted--
	}
	return false
}

// checkLivePersonObjections is the same check before an agent's write goes to
// the live session of a description, which saves it later under no lock. What
// people are typing reaches the row first. A write that cannot be worked out
// here is left to the session to refuse.
func (h *Handler) checkLivePersonObjections(ctx context.Context, issue db.Issue, next func(now string) (string, bool)) error {
	if kind, _ := revisionAuthor(ctx); kind.String != "agent" {
		return nil
	}
	issue = h.flushIssueDescriptionForAgent(ctx, issue)
	content, ok := next(issue.Description.String)
	if !ok {
		return nil
	}
	return checkPersonObjections(ctx, h.Queries, issue, content)
}
