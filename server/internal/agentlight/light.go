// Package agentlight validates the light an agent shows instead of a picture.
package agentlight

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode"
)

// Bounds of a light. The apps draw from the same ones.
const (
	MaxLetters = 24
	MaxSeed    = 9999
	MaxWeave   = 4
	MaxHue     = 359
)

// Light is the body of light an agent shows instead of a picture. A field left
// out is made from the agent's name, and so is the whole light when the column
// is NULL.
type Light struct {
	Letters *string `json:"letters,omitempty"`
	Seed    *int    `json:"seed,omitempty"`
	Weave   *int    `json:"weave,omitempty"`
	Hue     *int    `json:"hue,omitempty"`
	// Picture shows the agent's uploaded picture instead; the light is kept.
	Picture bool `json:"picture,omitempty"`
}

// Encode validates a light as sent and returns what to store. Nil
// means the agent has no light of its own: nothing was sent, null, or an object
// that sets nothing.
func Encode(raw json.RawMessage) ([]byte, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || string(trimmed) == "null" {
		return nil, nil
	}
	if trimmed[0] != '{' {
		return nil, errors.New("light must be an object or null")
	}
	var light Light
	decoder := json.NewDecoder(bytes.NewReader(trimmed))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&light); err != nil {
		return nil, fmt.Errorf("invalid light: %w", err)
	}
	if light.Letters != nil {
		letters := strings.TrimSpace(*light.Letters)
		if strings.ContainsFunc(letters, unicode.IsControl) {
			return nil, errors.New("light.letters must not contain control characters")
		}
		if count := graphemeCount(letters); count < 1 || count > MaxLetters {
			return nil, fmt.Errorf("light.letters must be 1 to %d characters", MaxLetters)
		}
		// A grapheme can carry any number of marks; this bounds the column.
		if len(letters) > MaxLetters*32 {
			return nil, errors.New("light.letters is too long")
		}
		light.Letters = &letters
	}
	for _, bound := range []struct {
		name  string
		value *int
		max   int
	}{
		{"seed", light.Seed, MaxSeed},
		{"weave", light.Weave, MaxWeave},
		{"hue", light.Hue, MaxHue},
	} {
		if bound.value != nil && (*bound.value < 0 || *bound.value > bound.max) {
			return nil, fmt.Errorf("light.%s must be between 0 and %d", bound.name, bound.max)
		}
	}
	if light == (Light{}) {
		return nil, nil
	}
	return json.Marshal(light)
}

// Decode reads a stored light; nil when there is none.
func Decode(raw []byte) *Light {
	if len(raw) == 0 {
		return nil
	}
	var light Light
	if err := json.Unmarshal(raw, &light); err != nil || light == (Light{}) {
		return nil
	}
	return &light
}

// graphemeCount counts what a reader sees as one character: marks, variation
// selectors and skin tones belong to the character before them, a zero width
// joiner glues the next one on, and regional indicators go two by two.
func graphemeCount(text string) int {
	count := 0
	joined, halfFlag := false, false
	for _, r := range text {
		switch {
		case r == '\u200d':
			joined = count > 0
			continue
		case count > 0 && (unicode.In(r, unicode.Mn, unicode.Me, unicode.Mc) ||
			(r >= 0x1F3FB && r <= 0x1F3FF) || (r >= 0xE0020 && r <= 0xE007F)):
			continue
		case r >= 0x1F1E6 && r <= 0x1F1FF:
			if halfFlag {
				halfFlag = false
				continue
			}
			halfFlag = true
			count++
			continue
		}
		halfFlag = false
		if joined {
			joined = false
			continue
		}
		count++
	}
	return count
}
