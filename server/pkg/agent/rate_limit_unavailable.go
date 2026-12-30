package agent

import (
	"encoding/json"
	"time"
)

// Why a runtime has no quota to show. A CLI that cannot say never gets a number
// filled in for it; the server keeps the reason and the UI words it.
const (
	RateLimitsSignedOut  = "signed_out"
	RateLimitsAPIKey     = "api_key"
	RateLimitsNotExposed = "not_exposed"
)

func unavailableRateLimits(reason string) *RateLimitSnapshot {
	return &RateLimitSnapshot{Unavailable: reason, Windows: []RateLimitWindow{}, ObservedAt: time.Now().UTC()}
}

// codexAccountUnavailable reads an `account/read` result and returns why that
// account has no plan windows, or "" when they should be read. hasAPIKeyEnv
// covers a CLI that runs on the environment's key with no stored login.
func codexAccountUnavailable(raw json.RawMessage, hasAPIKeyEnv bool) string {
	var resp struct {
		Account *struct {
			Type string `json:"type"`
		} `json:"account"`
		RequiresOpenAIAuth *bool `json:"requiresOpenaiAuth"`
	}
	if err := json.Unmarshal(raw, &resp); err != nil || resp.RequiresOpenAIAuth == nil {
		return ""
	}
	switch {
	case resp.Account != nil && resp.Account.Type == "chatgpt":
		return ""
	case resp.Account != nil && resp.Account.Type == "apiKey", resp.Account == nil && hasAPIKeyEnv:
		return RateLimitsAPIKey
	case resp.Account == nil && *resp.RequiresOpenAIAuth:
		return RateLimitsSignedOut
	default:
		return RateLimitsNotExposed
	}
}
