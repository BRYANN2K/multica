package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	"strconv"
	"strings"

	"github.com/spf13/cobra"

	"github.com/multica-ai/multica/server/internal/cli"
	"github.com/multica-ai/multica/server/pkg/panelblocks"
)

var panelCmd = newPanelCommand()

const panelLong = `Views of the side panel the person has beside their work.

A view is a grid of blocks, or one free HTML page. It is created at once, shows
for the person alone, and they can undo it. From an agent run it belongs to the
person who started the work; a run nobody started has no panel.

Run ` + "`multica panel blocks`" + ` for the block types and their config.`

const panelCreateLong = `Create a view, or change the one already there.

Blocks are JSON read from --file, or from standard input: an array, or an object
with a "blocks" array. Each block is {"type": "...", "size": "half|full",
"config": {...}}. A view takes at most 24 blocks and 4 KB of config per block.

--html-file makes a free page of at most 200 KB instead. The page runs on its
own: no network, no keys and no way to act.

--place is where the view shows: issue:<id>, chat:<id> or overview. Without it,
the chat or task of the run. A kind with no id (issue, chat) is every one of
that kind.

--slot replaces the usual view of that kind with this arrangement. Without a
slot, the view is one of its own, told apart by its title.`

const panelExample = `  $ echo '[{"type":"note","config":{"text":"Two checks left"}}]' | multica panel create --title "Release"
  $ multica panel create --title "Plan" --place issue:MUL-12 --file blocks.json
  $ multica panel create --title "Sketch" --html-file page.html`

func newPanelCommand() *cobra.Command {
	panel := &cobra.Command{Use: "panel", Short: "Views of the side panel beside the work", Long: panelLong}

	blocks := &cobra.Command{Use: "blocks", Args: cobra.NoArgs, Short: "List the block types a view can hold", RunE: runPanelBlocks}
	list := &cobra.Command{Use: "list", Args: cobra.NoArgs, Short: "List the person's views", RunE: runPanelList}
	show := &cobra.Command{Use: "show <view-id>", Args: exactArgs(1), Short: "Show one view with its blocks or page", RunE: runPanelShow}
	create := &cobra.Command{Use: "create", Args: cobra.NoArgs, Short: "Create a view, or change the one already there",
		Long: panelCreateLong, Example: panelExample, RunE: runPanelCreate}
	update := &cobra.Command{Use: "update <view-id>", Args: exactArgs(1), Short: "Change the title, blocks or page of a view", RunE: runPanelUpdate}
	undo := &cobra.Command{Use: "undo <view-id>", Args: exactArgs(1), Short: "Go back to the view before its last change (the first one removes it)", RunE: runPanelUndo}
	remove := &cobra.Command{Use: "remove <view-id>", Args: exactArgs(1), Short: "Remove a view", RunE: runPanelRemove}

	for _, c := range []*cobra.Command{create, update} {
		f := c.Flags()
		f.String("title", "", "Name of the view, up to 80 characters")
		f.String("file", "", "Read the blocks from a JSON file, or - for standard input")
		f.String("html-file", "", "Read a free page from an HTML file")
		f.Bool("allow-external-file", false, "Allow a file outside the working directory")
	}
	create.Flags().String("slot", "", "Replace the usual view of this kind: overview, issue, chat, terminal, browser or file")
	create.Flags().String("place", "", "Where it shows: issue:<id>, chat:<id> or overview")

	for _, c := range []*cobra.Command{blocks, list} {
		c.Flags().String("output", "table", "Output format: table or json")
	}
	for _, c := range []*cobra.Command{show, create, update, undo} {
		c.Flags().String("output", "json", "Output format: json or table")
	}
	panel.AddCommand(blocks, list, show, create, update, undo, remove)
	return panel
}

func runPanelBlocks(cmd *cobra.Command, _ []string) error {
	if output, _ := cmd.Flags().GetString("output"); output == "json" {
		rows := make([]map[string]any, 0, len(panelblocks.Catalog))
		for _, t := range panelblocks.Catalog {
			rows = append(rows, map[string]any{"type": t.Name, "description": t.Description, "config": t.Config})
		}
		return cli.PrintJSON(cmd.OutOrStdout(), rows)
	}
	rows := make([][]string, 0, len(panelblocks.Catalog))
	for _, t := range panelblocks.Catalog {
		rows = append(rows, []string{t.Name, strings.Join(t.Config, ", "), t.Description})
	}
	cli.PrintTable(cmd.OutOrStdout(), []string{"TYPE", "CONFIG", "DESCRIPTION"}, rows)
	return nil
}

func panelClient(cmd *cobra.Command) (*cli.APIClient, context.Context, context.CancelFunc, error) {
	client, err := newAPIClient(cmd)
	if err != nil {
		return nil, nil, nil, err
	}
	ctx, cancel := cli.APIContext(context.Background())
	return client, ctx, cancel, nil
}

func printPanelViews(cmd *cobra.Command, data any, views ...map[string]any) error {
	if output, _ := cmd.Flags().GetString("output"); output != "table" {
		return cli.PrintJSON(cmd.OutOrStdout(), data)
	}
	rows := make([][]string, 0, len(views))
	for _, v := range views {
		place := strVal(v, "place_kind")
		if id := strVal(v, "place_id"); id != "" {
			place += ":" + id
		}
		revision, _ := v["revision"].(float64)
		rows = append(rows, []string{strVal(v, "id"), strVal(v, "title"), strVal(v, "kind"), strVal(v, "slot"), place, strconv.Itoa(int(revision))})
	}
	cli.PrintTable(cmd.OutOrStdout(), []string{"ID", "TITLE", "KIND", "SLOT", "PLACE", "REVISION"}, rows)
	return nil
}

func fetchPanelViews(cmd *cobra.Command) ([]map[string]any, error) {
	client, ctx, cancel, err := panelClient(cmd)
	if err != nil {
		return nil, err
	}
	defer cancel()
	var views []map[string]any
	return views, client.GetJSON(ctx, "/api/panel-views", &views)
}

func runPanelList(cmd *cobra.Command, _ []string) error {
	views, err := fetchPanelViews(cmd)
	if err != nil {
		return err
	}
	return printPanelViews(cmd, views, views...)
}

func runPanelShow(cmd *cobra.Command, args []string) error {
	views, err := fetchPanelViews(cmd)
	if err != nil {
		return err
	}
	for _, v := range views {
		if strVal(v, "id") == args[0] {
			return printPanelViews(cmd, v, v)
		}
	}
	return fmt.Errorf("panel view not found")
}

// panelContentFromFlags reads what the view shows. With no file named, a create
// reads blocks from standard input; an update reads only what was asked for.
func panelContentFromFlags(cmd *cobra.Command, readStdin bool) (blocks []any, html string, err error) {
	blocksPath, _ := cmd.Flags().GetString("file")
	htmlPath, _ := cmd.Flags().GetString("html-file")
	if htmlPath != "" {
		if blocksPath != "" {
			return nil, "", fmt.Errorf("--file and --html-file are mutually exclusive")
		}
		data, err := readPanelFile(cmd, "html-file", htmlPath)
		return nil, string(data), err
	}
	var data []byte
	switch {
	case blocksPath == "-" || (blocksPath == "" && readStdin):
		data, err = io.ReadAll(cmd.InOrStdin())
	case blocksPath != "":
		data, err = readPanelFile(cmd, "file", blocksPath)
	default:
		return nil, "", nil
	}
	if err != nil {
		return nil, "", err
	}
	if json.Unmarshal(data, &blocks) == nil && blocks != nil {
		return blocks, "", nil
	}
	var wrapped struct {
		Blocks []any `json:"blocks"`
	}
	if json.Unmarshal(data, &wrapped) != nil || wrapped.Blocks == nil {
		return nil, "", fmt.Errorf(`blocks are a JSON array, or {"blocks": [...]}; see --help`)
	}
	return wrapped.Blocks, "", nil
}

func readPanelFile(cmd *cobra.Command, flag, path string) ([]byte, error) {
	if err := ensureFileFlagWithinWorkdir(cmd, flag, flag, path); err != nil {
		return nil, err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read --%s: %w", flag, err)
	}
	return data, nil
}

// panelPlaceFromFlag turns issue:MUL-12, chat:<id> or a bare kind into the
// place the server takes.
func panelPlaceFromFlag(ctx context.Context, client *cli.APIClient, place string, body map[string]any) error {
	kind, id, _ := strings.Cut(place, ":")
	body["place_kind"] = kind
	if id == "" {
		return nil
	}
	if kind == "issue" {
		issue, err := resolveIssueRef(ctx, client, id)
		if err != nil {
			return err
		}
		id = issue.ID
	}
	body["place_id"] = id
	return nil
}

func runPanelCreate(cmd *cobra.Command, _ []string) error {
	title, _ := cmd.Flags().GetString("title")
	slot, _ := cmd.Flags().GetString("slot")
	if strings.TrimSpace(title) == "" && slot == "" {
		return fmt.Errorf("--title is required")
	}
	blocks, html, err := panelContentFromFlags(cmd, true)
	if err != nil {
		return err
	}
	body := map[string]any{"title": title, "slot": slot, "kind": "blocks", "blocks": blocks}
	if html != "" {
		body = map[string]any{"title": title, "slot": slot, "kind": "page", "html": html}
	}
	client, ctx, cancel, err := panelClient(cmd)
	if err != nil {
		return err
	}
	defer cancel()
	if place, _ := cmd.Flags().GetString("place"); place != "" {
		if err := panelPlaceFromFlag(ctx, client, place, body); err != nil {
			return err
		}
	}
	var view map[string]any
	if err := client.PostJSON(ctx, "/api/panel-views", body, &view); err != nil {
		return err
	}
	return printPanelViews(cmd, view, view)
}

func runPanelUpdate(cmd *cobra.Command, args []string) error {
	body := map[string]any{}
	if cmd.Flags().Changed("title") {
		body["title"], _ = cmd.Flags().GetString("title")
	}
	blocks, html, err := panelContentFromFlags(cmd, false)
	if err != nil {
		return err
	}
	if blocks != nil {
		body["blocks"] = blocks
	}
	if html != "" {
		body["html"] = html
	}
	if len(body) == 0 {
		return fmt.Errorf("nothing to change: use --title, --file or --html-file")
	}
	client, ctx, cancel, err := panelClient(cmd)
	if err != nil {
		return err
	}
	defer cancel()
	var view map[string]any
	if err := client.PatchJSON(ctx, "/api/panel-views/"+url.PathEscape(args[0]), body, &view); err != nil {
		return err
	}
	return printPanelViews(cmd, view, view)
}

func runPanelUndo(cmd *cobra.Command, args []string) error {
	client, ctx, cancel, err := panelClient(cmd)
	if err != nil {
		return err
	}
	defer cancel()
	raw, _, err := client.PostJSONRaw(ctx, "/api/panel-views/"+url.PathEscape(args[0])+"/undo", map[string]any{})
	if err != nil {
		return err
	}
	if len(raw) == 0 {
		fmt.Fprintln(cmd.ErrOrStderr(), "View removed: that was its first version.")
		return nil
	}
	var view map[string]any
	if err := json.Unmarshal(raw, &view); err != nil {
		return err
	}
	return printPanelViews(cmd, view, view)
}

func runPanelRemove(cmd *cobra.Command, args []string) error {
	client, ctx, cancel, err := panelClient(cmd)
	if err != nil {
		return err
	}
	defer cancel()
	if err := client.DeleteJSON(ctx, "/api/panel-views/"+url.PathEscape(args[0])); err != nil {
		return err
	}
	fmt.Fprintln(cmd.ErrOrStderr(), "View removed.")
	return nil
}
