package agent

// codex_discovery.go reads the model catalog from codex's own app-server, the
// protocol the daemon runs tasks over. `codex debug models` stays the fallback.

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"time"
)

const (
	codexAppServerCatalogTimeout = 10 * time.Second
	// Guards against a server that hands back the same cursor forever.
	codexModelListMaxPages = 20
)

// discoverCodexAppServerModels asks `codex app-server` for the account and its
// models. signedOut means the list is codex's bundled one, which says nothing
// about what an account can use.
func discoverCodexAppServerModels(ctx context.Context, runtimeCmd Command) (models []Model, signedOut bool, err error) {
	runCtx, cancel := context.WithTimeout(ctx, codexAppServerCatalogTimeout)
	defer cancel()
	probeCmd, miseEnv, cleanup, err := prepareProbeCommand(runCtx, runtimeCmd, "codex")
	if err != nil {
		return nil, false, err
	}
	defer cleanup()

	cmd := probeCmd.exec(runCtx, "app-server")
	if len(miseEnv) > 0 {
		cmd.Env = append(cmd.Environ(), miseEnv...)
	}
	hideAgentWindow(cmd)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, false, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, false, err
	}
	if err := startOwnedProcessTree(cmd, runtimeCmd.logger); err != nil {
		return nil, false, err
	}
	// A descendant can keep stdout open after the deadline kills the server.
	stopWatch := context.AfterFunc(runCtx, func() { _ = stdout.Close() })
	defer func() {
		stopWatch()
		_ = stdin.Close()
		killOwnedProcessTree(cmd)
	}()

	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 0, 64<<10), 4<<20)
	send := func(msg map[string]any) error {
		data, err := json.Marshal(msg)
		if err != nil {
			return err
		}
		_, err = stdin.Write(append(data, '\n'))
		return err
	}
	nextID := 0
	call := func(method string, params any) (json.RawMessage, error) {
		nextID++
		if err := send(map[string]any{"jsonrpc": "2.0", "id": nextID, "method": method, "params": params}); err != nil {
			return nil, err
		}
		for scanner.Scan() {
			var reply struct {
				ID     *int            `json:"id"`
				Method string          `json:"method"`
				Result json.RawMessage `json:"result"`
				Error  *acpRPCError    `json:"error"`
			}
			if json.Unmarshal(scanner.Bytes(), &reply) != nil || reply.Method != "" || reply.ID == nil || *reply.ID != nextID {
				continue
			}
			if reply.Error != nil {
				return nil, fmt.Errorf("codex %s: rpc error %d", method, reply.Error.Code)
			}
			return reply.Result, nil
		}
		if err := runCtx.Err(); err != nil {
			return nil, err
		}
		return nil, errors.Join(io.ErrUnexpectedEOF, scanner.Err())
	}

	if _, err := call("initialize", map[string]any{"clientInfo": map[string]any{"name": "multica", "version": "1.0.0"}}); err != nil {
		return nil, false, err
	}
	if err := send(map[string]any{"jsonrpc": "2.0", "method": "initialized", "params": map[string]any{}}); err != nil {
		return nil, false, err
	}
	// An older codex has no account/read; its list is then taken as it comes.
	if raw, err := call("account/read", map[string]any{}); err == nil {
		signedOut = codexAccountUnavailable(raw, false) == RateLimitsSignedOut
	}

	params := map[string]any{}
	for range codexModelListMaxPages {
		raw, err := call("model/list", params)
		if err != nil {
			return nil, false, err
		}
		page, next, err := parseCodexModelList(raw)
		if err != nil {
			return nil, false, err
		}
		models = append(models, page...)
		if next == "" {
			return models, signedOut, nil
		}
		params = map[string]any{"cursor": next}
	}
	return nil, false, errors.New("codex model/list: too many pages")
}

// parseCodexModelList maps one model/list page. Names, levels, tiers and the
// default are codex's own.
func parseCodexModelList(raw json.RawMessage) ([]Model, string, error) {
	var page struct {
		Data []struct {
			ID                        string `json:"id"`
			Model                     string `json:"model"`
			DisplayName               string `json:"displayName"`
			Hidden                    bool   `json:"hidden"`
			IsDefault                 bool   `json:"isDefault"`
			DefaultReasoningEffort    string `json:"defaultReasoningEffort"`
			SupportedReasoningEfforts []struct {
				ReasoningEffort string `json:"reasoningEffort"`
				Description     string `json:"description"`
			} `json:"supportedReasoningEfforts"`
			ServiceTiers []codexDebugServiceTier `json:"serviceTiers"`
		} `json:"data"`
		NextCursor string `json:"nextCursor"`
	}
	if err := json.Unmarshal(raw, &page); err != nil {
		return nil, "", err
	}
	models := make([]Model, 0, len(page.Data))
	for _, entry := range page.Data {
		// `model` is the value a turn takes; `id` only names the catalog row.
		id := entry.Model
		if id == "" {
			id = entry.ID
		}
		if id == "" || entry.Hidden {
			continue
		}
		label := entry.DisplayName
		if label == "" {
			label = id
		}
		reasoning := codexDebugModel{DefaultReasoningLevel: entry.DefaultReasoningEffort, ServiceTiers: entry.ServiceTiers}
		for _, level := range entry.SupportedReasoningEfforts {
			reasoning.SupportedReasoningLevel = append(reasoning.SupportedReasoningLevel,
				codexDebugReasoningLevel{Effort: level.ReasoningEffort, Description: level.Description})
		}
		models = append(models, Model{
			ID:           id,
			Label:        label,
			Provider:     "openai",
			Default:      entry.IsDefault,
			Thinking:     codexThinkingFromDebugModel(reasoning),
			ServiceTiers: codexServiceTiersFromDebugModel(reasoning),
		})
	}
	return models, page.NextCursor, nil
}
