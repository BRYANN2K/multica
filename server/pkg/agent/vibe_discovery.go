package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// `vibe-acp` is a Python server that loads its configuration and checks the
// account before it answers, so the shared 15s is tight on a cold start. This
// stays inside the server's 60s model-list budget.
const vibeDiscoveryTimeout = 30 * time.Second

// vibeACPDiscovery is the handshake shared by the model catalog and the quota
// probe. Vibe's `authenticate` opens a browser, so it is never called.
func vibeACPDiscovery() acpDiscoveryProvider {
	return acpDiscoveryProvider{
		defaultBin:   vibeExecutable,
		clientName:   "multica-model-discovery",
		tmpdirPrefix: "multica-vibe-discovery-",
		acpArgs:      []string{},
		timeout:      vibeDiscoveryTimeout,
		strictErrors: true,
		parseModels:  parseVibeSessionModels,
	}
}

func discoverVibeModels(ctx context.Context, runtimeCmd Command) ([]Model, error) {
	models, err := discoverACPModels(ctx, runtimeCmd, vibeACPDiscovery())
	if err != nil {
		return nil, fmt.Errorf("vibe model discovery: %w", vibeError(err))
	}
	return models, nil
}

// parseVibeSessionModels reads the `model` config option. Each choice carries
// its own effort levels, so no model has to be switched to in order to learn
// them.
func parseVibeSessionModels(raw json.RawMessage) ([]Model, error) {
	models := parseACPConfigOptionModels(raw)
	var session struct {
		ConfigOptions []struct {
			ID      string `json:"id"`
			Options []struct {
				Value string `json:"value"`
				Meta  struct {
					ThinkingLevels []string `json:"thinking_levels"`
				} `json:"_meta"`
			} `json:"options"`
		} `json:"configOptions"`
	}
	if err := json.Unmarshal(raw, &session); err != nil {
		return nil, err
	}
	levels := map[string][]string{}
	for _, option := range session.ConfigOptions {
		if option.ID != "model" {
			continue
		}
		for _, choice := range option.Options {
			if choice.Meta.ThinkingLevels != nil {
				levels[strings.TrimSpace(choice.Value)] = choice.Meta.ThinkingLevels
			}
		}
	}

	current := acpModelThinking(raw)
	labels := map[string]string{}
	if current != nil {
		for _, level := range current.SupportedLevels {
			labels[level.Value] = level.Label
		}
	}
	for i := range models {
		own, advertised := levels[models[i].ID]
		if !advertised {
			// An older build says nothing per model: only the session's own
			// model can be described.
			if models[i].Default {
				models[i].Thinking = current
			}
			continue
		}
		thinking := &ModelThinking{}
		for _, value := range own {
			label := labels[value]
			if label == "" {
				// Vibe's own labels are the capitalised values.
				label = strings.Title(value) //nolint:staticcheck
			}
			thinking.SupportedLevels = append(thinking.SupportedLevels, ThinkingLevel{Value: value, Label: label})
			if models[i].Default && current != nil && current.DefaultLevel == value {
				thinking.DefaultLevel = value
			}
		}
		if len(thinking.SupportedLevels) > 0 {
			models[i].Thinking = thinking
		}
	}
	return models, nil
}

// probeVibeRateLimits asks the `_account/read` extension, which needs a session
// but no prompt.
func probeVibeRateLimits(ctx context.Context, runtimeCmd Command) (*RateLimitSnapshot, error) {
	var account json.RawMessage
	var accountErr error
	discovery := vibeACPDiscovery()
	discovery.enrich = func(ctx context.Context, request acpRequestFn, _ []Model, session json.RawMessage) {
		account, accountErr = request(ctx, "_account/read", map[string]any{"sessionId": extractACPSessionID(session)})
	}
	if _, err := discoverACPModels(ctx, runtimeCmd, discovery); err != nil {
		var rpcErr *acpRPCError
		if errors.As(err, &rpcErr) && rpcErr.Code == vibeErrUnauthenticated {
			return unavailableRateLimits(RateLimitsSignedOut), nil
		}
		return nil, fmt.Errorf("vibe account: %w", err)
	}
	if isACPMethodNotFound(accountErr) {
		return unavailableRateLimits(RateLimitsNotExposed), nil
	}
	if accountErr != nil {
		return nil, fmt.Errorf("vibe account: %w", accountErr)
	}
	return parseVibeAccount(account)
}

// parseVibeAccount maps the account view to a quota snapshot. The view also
// carries key previews and organisation names, which are never decoded.
func parseVibeAccount(raw json.RawMessage) (*RateLimitSnapshot, error) {
	var view struct {
		Status string `json:"status"`
		Plan   *struct {
			Kind  string `json:"kind"`
			Name  string `json:"name"`
			Title string `json:"title"`
		} `json:"plan"`
		Budget *struct {
			UsagePercentage *float64 `json:"usagePercentage"`
			ResetAt         string   `json:"resetAt"`
			Windows         []struct {
				Name            string   `json:"name"`
				UsagePercentage *float64 `json:"usagePercentage"`
				ResetsAt        string   `json:"resetsAt"`
			} `json:"windows"`
		} `json:"budget"`
	}
	if err := json.Unmarshal(raw, &view); err != nil {
		return nil, fmt.Errorf("vibe account: %w", err)
	}
	switch view.Status {
	case "ready":
	case "missing_key", "unauthorized":
		return unavailableRateLimits(RateLimitsSignedOut), nil
	default:
		// The account service did not answer: keep the last reading.
		return nil, nil
	}
	if view.Budget == nil {
		if view.Plan != nil && view.Plan.Kind == "api" {
			return unavailableRateLimits(RateLimitsAPIKey), nil
		}
		return unavailableRateLimits(RateLimitsNotExposed), nil
	}

	snapshot := &RateLimitSnapshot{Windows: []RateLimitWindow{}, ObservedAt: time.Now().UTC()}
	if view.Plan != nil {
		if snapshot.PlanType = view.Plan.Title; snapshot.PlanType == "" {
			snapshot.PlanType = view.Plan.Name
		}
	}
	add := func(window RateLimitWindow, used *float64, resetsAt string) {
		if used == nil {
			return
		}
		window.UsedPercent = clampPercent(*used)
		window.ResetsAt = parseFlexibleTimestamp(resetsAt)
		snapshot.Windows = append(snapshot.Windows, window)
	}
	add(RateLimitWindow{Kind: RateLimitWindowMonthly}, view.Budget.UsagePercentage, view.Budget.ResetAt)
	for _, window := range view.Budget.Windows {
		kind := RateLimitWindow{Kind: RateLimitWindowOther, Label: window.Name}
		if window.Name == "week" {
			kind = RateLimitWindow{Kind: RateLimitWindowWeekly, WindowMinutes: 7 * 24 * 60}
		}
		add(kind, window.UsagePercentage, window.ResetsAt)
	}
	sortRateLimitWindows(snapshot.Windows)
	if len(snapshot.Windows) == 0 {
		return unavailableRateLimits(RateLimitsNotExposed), nil
	}
	return snapshot, nil
}
