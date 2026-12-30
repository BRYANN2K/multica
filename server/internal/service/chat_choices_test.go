package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

func choicesReply(lines ...string) string {
	return "Which one?\n\n```choices\n" + strings.Join(lines, "\n") + "\n```"
}

func TestSplitChatChoices(t *testing.T) {
	t.Parallel()
	text, choices := splitChatChoices("Which one?\r\n\r\n```choices\r\n  Ship   now \r\n\r\nWait\r\nwait\r\n```\r\n")
	if text != "Which one?" || len(choices) != 2 {
		t.Fatalf("text = %q, choices = %+v", text, choices)
	}
	if choices[0].Label != "Ship now" || choices[0].Prompt != "Ship now" || !choices[0].Primary || !choices[0].Choice ||
		choices[1].Label != "Wait" || choices[1].Primary {
		t.Fatalf("choices = %+v", choices)
	}
	six := []string{"1", "2", "3", "4", "5", "6"}
	if _, choices := splitChatChoices(choicesReply(six...)); len(choices) != 6 {
		t.Fatalf("six choices gave %+v", choices)
	}
	if _, choices := splitChatChoices(choicesReply(strings.Repeat("é", chatQuickActionLabelMax))); len(choices) != 1 {
		t.Fatalf("an 80 character choice gave %+v", choices)
	}
}

func TestSplitChatChoicesLeavesMalformedBlocksAsText(t *testing.T) {
	t.Parallel()
	for name, body := range map[string]string{
		"seven choices":   choicesReply("1", "2", "3", "4", "5", "6", "7"),
		"too long":        choicesReply(strings.Repeat("é", chatQuickActionLabelMax+1)),
		"empty":           choicesReply(),
		"no question":     "```choices\nYes\nNo\n```",
		"not closed":      "Which?\n```choices\nYes\nNo",
		"not at the end":  choicesReply("Yes") + "\nTell me.",
		"a later fence":   choicesReply("Yes") + "\n\n```go\nx := 1\n```",
		"inside an outer": "Example:\n````markdown\n```choices\nYes\n```\n````",
	} {
		if text, choices := splitChatChoices(body); choices != nil || text != body {
			t.Errorf("%s: text = %q, choices = %+v", name, text, choices)
		}
	}
}

func TestChatChoicesKeepTheirCap(t *testing.T) {
	t.Parallel()
	_, choices := splitChatChoices(choicesReply("1", "2", "3", "4", "5"))
	raw, err := json.Marshal(choices)
	if err != nil {
		t.Fatal(err)
	}
	if decoded := DecodeChatQuickActions(raw); len(decoded) != 5 || !hasChatChoices(raw) {
		t.Fatalf("decoded = %+v", decoded)
	}
	if hasChatChoices([]byte(`[{"label":"a","prompt":"a"}]`)) || hasChatChoices([]byte("[]")) {
		t.Fatal("suggestions are not choices")
	}
}

type enabledQuickActions struct{ ChatQuickActionsLLM }

func (enabledQuickActions) Enabled() bool { return true }

// A direct chat gets buttons; a channel has none, so its reply keeps the block.
func TestWriteChatCompletionOutcomeKeepsChoices(t *testing.T) {
	pool := newResolveOriginatorPool(t)
	ctx := context.Background()
	q := db.New(pool)
	workspaceID, userID, agentID, _ := seedAttributionFixture(t, pool)

	var chatSessionID string
	if err := pool.QueryRow(ctx, `
		INSERT INTO chat_session (workspace_id, agent_id, creator_id)
		VALUES ($1, $2, $3) RETURNING id`, workspaceID, agentID, userID).Scan(&chatSessionID); err != nil {
		t.Fatalf("seed chat session: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), `DELETE FROM chat_message WHERE chat_session_id = $1`, chatSessionID)
		pool.Exec(context.Background(), testutil.DeleteChatSessionByID, chatSessionID)
	})

	svc := &TaskService{Queries: q, TxStarter: pool}
	reply := choicesReply("Ship now", "Wait")
	for _, channel := range []bool{false, true} {
		var taskID string
		if err := pool.QueryRow(ctx, `SELECT gen_random_uuid()::text`).Scan(&taskID); err != nil {
			t.Fatalf("new task id: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO chat_message (chat_session_id, role, content, task_id, channel_ingested)
			VALUES ($1, 'user', 'go', $2, $3)`, chatSessionID, taskID, channel); err != nil {
			t.Fatalf("seed input: %v", err)
		}
		result, _ := json.Marshal(protocol.TaskCompletedPayload{Output: reply})
		row, err := svc.writeChatCompletionOutcome(ctx, q, db.AgentTaskQueue{
			ID:              util.MustParseUUID(taskID),
			ChatSessionID:   util.MustParseUUID(chatSessionID),
			ChatInputTaskID: util.MustParseUUID(taskID),
			AgentID:         util.MustParseUUID(agentID),
		}, result)
		if err != nil || row == nil {
			t.Fatalf("writeChatCompletionOutcome: row %v, err %v", row, err)
		}
		actions := DecodeChatQuickActions(row.QuickActions)
		if channel {
			if row.Content != reply || len(actions) != 0 {
				t.Fatalf("channel reply = %q with %+v", row.Content, actions)
			}
			continue
		}
		if row.Content != "Which one?" || len(actions) != 2 || actions[1].Label != "Wait" {
			t.Fatalf("direct reply = %q with %+v", row.Content, actions)
		}
		// Choices are never replaced by generated suggestions.
		suggesting := &TaskService{Queries: q, TxStarter: pool, QuickActions: enabledQuickActions{}}
		if suggesting.chatQuickActionsEligible(ctx, db.AgentTaskQueue{ChatSessionID: util.MustParseUUID(chatSessionID)}, row) {
			t.Fatal("a reply with choices must not get suggestions")
		}
	}
}
