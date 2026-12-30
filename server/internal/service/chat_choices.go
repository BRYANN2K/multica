package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"

	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
	"github.com/multica-ai/multica/server/pkg/redact"
)

const (
	chatChoicesFence   = "\n```choices\n"
	chatChoiceMaxCount = 6
)

// splitChatChoices takes the closing `choices` block out of a reply: the answers
// a person can give to the question above it, one per line. A block that does
// not fit stays as text, so nothing the agent wrote is lost.
func splitChatChoices(body string) (string, []protocol.ChatQuickAction) {
	trimmed := strings.TrimRight(strings.ReplaceAll(body, "\r\n", "\n"), " \t\n")
	if !strings.HasSuffix(trimmed, "\n```") {
		return body, nil
	}
	open := strings.TrimSuffix(trimmed, "```")
	start := strings.LastIndex(open, chatChoicesFence)
	if start < 0 {
		return body, nil
	}
	question := strings.TrimRight(open[:start], " \t\n")
	block := open[start+len(chatChoicesFence):]
	// A fence inside means the block closed earlier and this is ordinary
	// markdown. Choices with no question above them answer nothing.
	if question == "" || strings.Contains(block, "```") {
		return body, nil
	}

	var choices []protocol.ChatQuickAction
	seen := map[string]bool{}
	for _, line := range strings.Split(block, "\n") {
		label := strings.Join(strings.Fields(line), " ")
		key := strings.ToLower(label)
		if label == "" || seen[key] {
			continue
		}
		if len(choices) == chatChoiceMaxCount || utf8.RuneCountInString(label) > chatQuickActionLabelMax {
			return body, nil
		}
		seen[key] = true
		choices = append(choices, protocol.ChatQuickAction{Label: label, Prompt: label, Primary: len(choices) == 0, Choice: true})
	}
	if len(choices) == 0 {
		return body, nil
	}
	return question, choices
}

// takeChatChoices returns the text to store and the quick actions its choices
// make. A channel has no buttons, so a reply going there keeps the block.
func takeChatChoices(ctx context.Context, q *db.Queries, task db.AgentTaskQueue, body string) (string, []byte, error) {
	question, choices := splitChatChoices(body)
	if choices == nil {
		return body, nil, nil
	}
	if task.ChatInputTaskID.Valid {
		channelIngested, err := q.TaskHasChannelIngestedMessages(ctx, task.ChatInputTaskID)
		if err != nil {
			return "", nil, fmt.Errorf("check chat choices channel provenance: %w", err)
		}
		if channelIngested {
			return body, nil, nil
		}
	}
	for i := range choices {
		choices[i].Label = redact.Text(choices[i].Label)
		choices[i].Prompt = choices[i].Label
	}
	encoded, err := json.Marshal(choices)
	if err != nil {
		return "", nil, fmt.Errorf("marshal chat choices: %w", err)
	}
	return question, encoded, nil
}

// hasChatChoices reports whether stored quick actions are the choices of a
// question, which generated suggestions never replace.
func hasChatChoices(raw []byte) bool {
	actions := DecodeChatQuickActions(raw)
	return len(actions) > 0 && actions[0].Choice
}
