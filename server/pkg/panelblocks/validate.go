package panelblocks

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	MaxTitle     = 80
	MaxBlocks    = 24
	MaxConfig    = 4 << 10
	MaxHTML      = 200 << 10
	maxBlockName = 64
)

// Block is one cell of a view's grid.
type Block struct {
	ID     string          `json:"id"`
	Type   string          `json:"type"`
	Size   string          `json:"size"`
	Config json.RawMessage `json:"config,omitempty"`
}

// Normalize checks the blocks of a view and fills in what may be left out: an
// id, and the full width. strict is for agents: a type the catalog does not
// have, or content its block cannot draw, is refused. A person's app may be
// newer than this server, so only the sizes hold for it.
func Normalize(blocks []Block, strict bool) ([]Block, error) {
	if len(blocks) > MaxBlocks {
		return nil, fmt.Errorf("a view holds at most %d blocks", MaxBlocks)
	}
	out := make([]Block, 0, len(blocks))
	ids := make(map[string]bool, len(blocks))
	for _, block := range blocks {
		if block.ID != "" {
			if ids[block.ID] {
				return nil, fmt.Errorf("two blocks have the id %q", block.ID)
			}
			ids[block.ID] = true
		}
	}
	next := 1
	for i, block := range blocks {
		for block.ID == "" {
			if id := "b" + strconv.Itoa(next); !ids[id] {
				block.ID, ids[id] = id, true
			}
			next++
		}
		where := fmt.Sprintf("block %d (%s)", i+1, block.Type)
		if block.Type == "" || len(block.Type) > maxBlockName || len(block.ID) > maxBlockName {
			return nil, fmt.Errorf("%s: a type and an id of at most %d characters are needed", where, maxBlockName)
		}
		switch block.Size {
		case "":
			block.Size = "full"
		case "half", "full":
		default:
			return nil, fmt.Errorf("%s: size is half or full", where)
		}
		config, err := compactObject(block.Config)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", where, err)
		}
		block.Config = config
		if strict {
			if !Known(block.Type) {
				return nil, fmt.Errorf("unknown block type %q; known types: %s", block.Type, strings.Join(Names(), ", "))
			}
			if err := checkContent(block.Type, config); err != nil {
				return nil, fmt.Errorf("%s: %w", where, err)
			}
		}
		out = append(out, block)
	}
	return out, nil
}

func compactObject(raw json.RawMessage) (json.RawMessage, error) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	var buf bytes.Buffer
	if raw[0] != '{' || json.Compact(&buf, raw) != nil {
		return nil, errors.New("config must be an object")
	}
	if buf.Len() > MaxConfig {
		return nil, fmt.Errorf("config is over %d bytes", MaxConfig)
	}
	return buf.Bytes(), nil
}

type content struct {
	Text    *string           `json:"text"`
	Items   []json.RawMessage `json:"items"`
	Columns []string          `json:"columns"`
	Rows    [][]string        `json:"rows"`
	Kind    string            `json:"kind"`
	Points  []struct {
		Label string   `json:"label"`
		Value *float64 `json:"value"`
	} `json:"points"`
}

type item struct {
	Text    string   `json:"text"`
	URL     string   `json:"url"`
	Done    bool     `json:"done"`
	Label   string   `json:"label"`
	Value   *float64 `json:"value"`
	Max     *float64 `json:"max"`
	State   string   `json:"state"`
	Message string   `json:"message"`
}

// checkContent holds the blocks an agent writes itself to the shape the panel
// draws. The other types take no content.
func checkContent(kind string, config json.RawMessage) error {
	var shape string
	for _, t := range Catalog {
		if t.Name == kind && len(t.Config) > 0 {
			shape = "config needs " + strings.Join(t.Config, ", ")
		}
	}
	if shape == "" {
		return nil
	}
	wrong := errors.New(shape)
	var c content
	if len(config) == 0 || json.Unmarshal(config, &c) != nil {
		return wrong
	}
	switch kind {
	case "note":
		if c.Text == nil {
			return wrong
		}
	case "table":
		if len(c.Columns) == 0 || c.Rows == nil {
			return wrong
		}
	case "chart":
		if (c.Kind != "bar" && c.Kind != "line") || c.Points == nil {
			return wrong
		}
		for _, p := range c.Points {
			if p.Label == "" || p.Value == nil {
				return wrong
			}
		}
	default:
		if c.Items == nil {
			return wrong
		}
		for _, raw := range c.Items {
			var it item
			if json.Unmarshal(raw, &it) != nil || !complete(kind, it) {
				return wrong
			}
			if it.URL != "" && !safeLink(it.URL) {
				return fmt.Errorf("a url starts with https://, http://, mention:// or /, not %q", it.URL)
			}
		}
	}
	return nil
}

func complete(kind string, it item) bool {
	switch kind {
	case "list":
		return it.Text != ""
	case "progress":
		return it.Label != "" && it.Value != nil && it.Max != nil
	case "steps":
		return it.Text != "" && (it.State == "done" || it.State == "current" || it.State == "todo")
	case "buttons":
		return it.Label != "" && utf8.RuneCountInString(it.Label) <= MaxTitle && strings.TrimSpace(it.Message) != ""
	}
	return false
}

func safeLink(link string) bool {
	u, err := url.Parse(link)
	if err != nil {
		return false
	}
	switch u.Scheme {
	case "http", "https", "mention":
		return true
	case "":
		return strings.HasPrefix(link, "/") && u.Host == ""
	}
	return false
}
