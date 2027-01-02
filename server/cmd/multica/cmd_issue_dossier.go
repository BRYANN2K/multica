package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"

	"github.com/spf13/cobra"

	"github.com/multica-ai/multica/server/internal/cli"
)

// A dossier is the issue description in sections. These commands read and write
// one section at a time, so nothing else in the description is rewritten.

var issueDossierCmd = &cobra.Command{
	Use:   "dossier",
	Short: "Read and write the sections of an issue's dossier",
	Long: "A dossier is the issue description laid out in sections, each opened by a\n" +
		"heading with a stable key: `## Title {#key}`. Read and write sections with\n" +
		"these commands instead of rewriting the whole description.",
}

var issueDossierGetCmd = &cobra.Command{
	Use:   "get <issue-id> [section-key]",
	Short: "Read the dossier, or one section",
	Long: "Read the dossier of an issue. Each section comes with its version, which\n" +
		"`dossier set` takes back as --base-version. With a section key and\n" +
		"--output content, print only that section's Markdown.",
	Args: cobra.RangeArgs(1, 2),
	RunE: runIssueDossierGet,
}

var issueDossierSetCmd = &cobra.Command{
	Use:   "set <issue-id> <section-key>",
	Short: "Write one section",
	Long: "Write the content of one section and leave the rest of the dossier as it is.\n\n" +
		"Pass --base-version with the version you read (`dossier get`). The write is\n" +
		"refused when someone changed the section since: read it again and write\n" +
		"your change over what it says now. Without --base-version only an empty\n" +
		"section is written. --title creates a section that does not exist.\n\n" +
		"A section's content cannot hold a section heading of its own. Write a\n" +
		"choice between options as `### Option` headings; criteria as\n" +
		"`- AC-1: ...` lines; sources as `- [title](https://...) (doc) what it says`.\n" +
		"An agent that leaves out the objections of a section does not remove them.",
	Args: exactArgs(2),
	RunE: func(cmd *cobra.Command, args []string) error { return runIssueDossierWrite(cmd, args, "set") },
}

var issueDossierAppendCmd = &cobra.Command{
	Use:   "append <issue-id> <section-key>",
	Short: "Add to the end of one section",
	Long: "Add content at the end of a section. Nothing written before is replaced,\n" +
		"so no version is needed. --title creates a section that does not exist.",
	Args: exactArgs(2),
	RunE: func(cmd *cobra.Command, args []string) error { return runIssueDossierWrite(cmd, args, "append") },
}

var issueDossierFindingCmd = &cobra.Command{
	Use:   "finding <issue-id> <section-key>",
	Short: "Add one audit finding to a findings section",
	Long: "Add one finding to a section of kind findings. Each finding says how severe\n" +
		"it is, where it was seen and what proves it, and proposes the studio that\n" +
		"can fix it, by name. Adding a finding changes nothing else: a person\n" +
		"decides which ones become tasks.",
	Args: exactArgs(2),
	RunE: runIssueDossierFinding,
}

var issueDossierObjectCmd = &cobra.Command{
	Use:   "object <issue-id> <section-key>",
	Short: "Object to what a section says",
	Long: "Write an objection in a section, under your own name, and leave the rest of\n" +
		"the section as it is. It shows as contested until it is settled. An\n" +
		"objection stops nobody: the task can still be decided and passed on, and\n" +
		"what is still contested goes with it.\n\n" +
		"It is one quoted line of the section, which anyone can edit:\n" +
		"`> Objection 1 (open) **Name**: why`.",
	Args: exactArgs(2),
	RunE: func(cmd *cobra.Command, args []string) error {
		content, ok, err := resolveTextFlag(cmd, "content")
		if err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("--content, --content-stdin, or --content-file is required")
		}
		return putDossierSection(cmd, args, map[string]any{"mode": "objection", "content": content})
	},
}

var issueDossierAnswerCmd = &cobra.Command{
	Use:   "answer <issue-id> <section-key> <number>",
	Short: "Answer an objection to a section",
	Long: "Put an answer under one objection, by its number and under your own name.\n" +
		"The objection stays as it is, open or settled.",
	Args: exactArgs(3),
	RunE: func(cmd *cobra.Command, args []string) error {
		number, err := objectionNumber(args[2])
		if err != nil {
			return err
		}
		content, ok, err := resolveTextFlag(cmd, "content")
		if err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("--content, --content-stdin, or --content-file is required")
		}
		return putDossierSection(cmd, args, map[string]any{"mode": "answer", "objection": number, "content": content})
	},
}

func objectionNumber(arg string) (int, error) {
	number, err := strconv.Atoi(arg)
	if err != nil || number < 1 {
		return 0, fmt.Errorf("the number of an objection is 1 or more, got %q", arg)
	}
	return number, nil
}

var issueDossierSettleCmd = &cobra.Command{
	Use:   "settle <issue-id> <section-key> <number>",
	Short: "Mark an objection to a section as settled",
	Long: "Mark one objection as settled, by its number. Its words stay in the section\n" +
		"and are shown folded. An agent settles only what an agent objected to; it\n" +
		"answers a person, who settles it.",
	Args: exactArgs(3),
	RunE: func(cmd *cobra.Command, args []string) error {
		number, err := objectionNumber(args[2])
		if err != nil {
			return err
		}
		return putDossierSection(cmd, args, map[string]any{"mode": "settle", "objection": number})
	},
}

var issueDossierStartCmd = &cobra.Command{
	Use:   "start <issue-id> <starting-point-key>",
	Short: "Lay the dossier out as a starting point of the workflow does",
	Long: "Choose how this task starts, among the starting points of its workflow. The\n" +
		"dossier gets that start's sections and the task takes its lane. Everything\n" +
		"already written stays; only empty sections of another start go.",
	Args: exactArgs(2),
	RunE: runIssueDossierStart,
}

var issueDossierHistoryCmd = &cobra.Command{
	Use:   "history <issue-id> <section-key>",
	Short: "Earlier versions of one section, newest first",
	Args:  exactArgs(2),
	RunE:  runIssueDossierHistory,
}

func init() {
	issueDossierCmd.AddCommand(issueDossierGetCmd, issueDossierSetCmd, issueDossierAppendCmd, issueDossierFindingCmd, issueDossierObjectCmd, issueDossierAnswerCmd, issueDossierSettleCmd, issueDossierStartCmd, issueDossierHistoryCmd)
	issueDossierGetCmd.Flags().String("output", "json", "Output format: json, table or content")
	for _, cmd := range []*cobra.Command{issueDossierSetCmd, issueDossierAppendCmd} {
		cmd.Flags().String("content", "", "Section content (Markdown)")
		cmd.Flags().Bool("content-stdin", false, "Read the content from stdin")
		cmd.Flags().String("content-file", "", "Read the content from a UTF-8 file inside the working directory")
		cmd.Flags().Bool("allow-external-file", false, "Allow --content-file to read a path outside the current working directory")
		cmd.Flags().String("title", "", "Title of a section to create")
		cmd.Flags().String("kind", "", "Kind of a section to create: text, list, options, criteria, sources, findings, unchecked, code or diagram")
		cmd.Flags().String("output", "json", "Output format: json or table")
	}
	for _, cmd := range []*cobra.Command{issueDossierObjectCmd, issueDossierAnswerCmd} {
		cmd.Flags().String("content", "", "The words, in one line")
		cmd.Flags().Bool("content-stdin", false, "Read the words from stdin")
		cmd.Flags().String("content-file", "", "Read the words from a UTF-8 file inside the working directory")
		cmd.Flags().Bool("allow-external-file", false, "Allow --content-file to read a path outside the current working directory")
		cmd.Flags().String("output", "json", "Output format: json or table")
	}
	issueDossierSettleCmd.Flags().String("output", "json", "Output format: json or table")
	issueDossierSetCmd.Flags().String("base-version", "", "Version of the section you read")
	issueDossierFindingCmd.Flags().String("title", "", "What was found, in one line (required)")
	issueDossierFindingCmd.Flags().String("severity", "", "high, medium or low (required)")
	issueDossierFindingCmd.Flags().String("source", "", "Where it was seen: a file, a page, a log")
	issueDossierFindingCmd.Flags().String("evidence", "", "What proves it")
	issueDossierFindingCmd.Flags().String("studio", "", "Name of the studio proposed to fix it")
	issueDossierFindingCmd.Flags().String("section-title", "", "Title of the section, when it does not exist yet")
	issueDossierFindingCmd.Flags().String("output", "json", "Output format: json or table")
	issueDossierStartCmd.Flags().StringSlice("area", nil, "For an audit, the key of a thing to look at (repeatable; default: all)")
	issueDossierStartCmd.Flags().String("output", "json", "Output format: json or table")
	issueDossierHistoryCmd.Flags().String("output", "json", "Output format: json or table")
	issueCmd.AddCommand(issueDossierCmd)
}

// dossierRequest resolves the issue and returns the client with its dossier path.
func dossierRequest(cmd *cobra.Command, issue string) (*cli.APIClient, context.Context, context.CancelFunc, string, error) {
	client, err := newAPIClient(cmd)
	if err != nil {
		return nil, nil, nil, "", err
	}
	ctx, cancel := cli.APIContext(context.Background())
	ref, err := resolveIssueRef(ctx, client, issue)
	if err != nil {
		cancel()
		return nil, nil, nil, "", fmt.Errorf("resolve issue: %w", err)
	}
	return client, ctx, cancel, "/api/issues/" + url.PathEscape(ref.ID) + "/dossier", nil
}

func runIssueDossierGet(cmd *cobra.Command, args []string) error {
	client, ctx, cancel, path, err := dossierRequest(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	var result map[string]any
	if err := client.GetJSON(ctx, path, &result); err != nil {
		return fmt.Errorf("read dossier: %w", err)
	}
	sections, _ := result["sections"].([]any)
	output, _ := cmd.Flags().GetString("output")
	if len(args) == 2 {
		for _, item := range sections {
			section, ok := item.(map[string]any)
			if !ok || section["key"] != args[1] {
				continue
			}
			switch output {
			case "content":
				fmt.Fprintln(os.Stdout, strVal(section, "content"))
				return nil
			case "table":
				printDossierSections([]any{section})
				return nil
			}
			return cli.PrintJSON(os.Stdout, section)
		}
		return fmt.Errorf("the dossier has no section %q", args[1])
	}
	switch output {
	case "table":
		printDossierSections(sections)
		return nil
	case "content":
		return fmt.Errorf("--output content needs a section key")
	}
	return cli.PrintJSON(os.Stdout, result)
}

func printDossierSections(sections []any) {
	rows := [][]string{}
	for _, item := range sections {
		s, ok := item.(map[string]any)
		if !ok {
			continue
		}
		lines := 0
		if content := strings.TrimSpace(strVal(s, "content")); content != "" {
			lines = strings.Count(content, "\n") + 1
		}
		rows = append(rows, []string{strVal(s, "key"), strVal(s, "kind"), fmt.Sprint(lines), strVal(s, "version"), strVal(s, "title")})
	}
	cli.PrintTable(os.Stdout, []string{"KEY", "KIND", "LINES", "VERSION", "TITLE"}, rows)
}

func putDossierSection(cmd *cobra.Command, args []string, body map[string]any) error {
	client, ctx, cancel, path, err := dossierRequest(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	var result map[string]any
	if err := client.PutJSON(ctx, path+"/sections/"+url.PathEscape(args[1]), body, &result); err != nil {
		var httpErr *cli.HTTPError
		var refused struct {
			Code    string `json:"code"`
			Content string `json:"content"`
			Version string `json:"version"`
		}
		if errors.As(err, &httpErr) && httpErr.StatusCode == http.StatusConflict &&
			json.Unmarshal([]byte(httpErr.Body), &refused) == nil && refused.Code == "section_changed" {
			// The section as it is goes to stdout, so the change can be made over it.
			if printErr := cli.PrintJSON(os.Stdout, map[string]any{"content": refused.Content, "version": refused.Version}); printErr != nil {
				return printErr
			}
			return fmt.Errorf("not written: the section changed since you read it. Write your change over the content printed above with --base-version %s", refused.Version)
		}
		return fmt.Errorf("write section: %w", err)
	}
	if output, _ := cmd.Flags().GetString("output"); output == "table" {
		section, _ := result["section"].(map[string]any)
		printDossierSections([]any{section})
		return nil
	}
	return cli.PrintJSON(os.Stdout, result)
}

func runIssueDossierWrite(cmd *cobra.Command, args []string, mode string) error {
	content, ok, err := resolveTextFlag(cmd, "content")
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("--content, --content-stdin, or --content-file is required")
	}
	title, _ := cmd.Flags().GetString("title")
	kind, _ := cmd.Flags().GetString("kind")
	body := map[string]any{"mode": mode, "content": content, "title": title, "kind": kind}
	if cmd.Flags().Changed("base-version") {
		base, _ := cmd.Flags().GetString("base-version")
		body["base_version"] = base
	}
	return putDossierSection(cmd, args, body)
}

func runIssueDossierFinding(cmd *cobra.Command, args []string) error {
	finding := map[string]any{}
	for _, name := range []string{"title", "severity", "source", "evidence", "studio"} {
		value, _ := cmd.Flags().GetString(name)
		finding[name] = value
	}
	if finding["title"] == "" || finding["severity"] == "" {
		return fmt.Errorf("--title and --severity are required")
	}
	title, _ := cmd.Flags().GetString("section-title")
	return putDossierSection(cmd, args, map[string]any{"mode": "finding", "title": title, "finding": finding})
}

func runIssueDossierHistory(cmd *cobra.Command, args []string) error {
	client, ctx, cancel, path, err := dossierRequest(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	var result struct {
		Versions []map[string]any `json:"versions"`
	}
	if err := client.GetJSON(ctx, path+"/sections/"+url.PathEscape(args[1])+"/versions", &result); err != nil {
		return fmt.Errorf("read history: %w", err)
	}
	if output, _ := cmd.Flags().GetString("output"); output == "table" {
		rows := [][]string{}
		for _, v := range result.Versions {
			rows = append(rows, []string{fmt.Sprint(v["revision"]), strVal(v, "updated_at"), strVal(v, "updated_by_type"), strVal(v, "updated_by_id")})
		}
		cli.PrintTable(os.Stdout, []string{"REVISION", "WRITTEN", "BY", "ID"}, rows)
		return nil
	}
	return cli.PrintJSON(os.Stdout, result.Versions)
}

func runIssueDossierStart(cmd *cobra.Command, args []string) error {
	client, ctx, cancel, path, err := dossierRequest(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	areas, _ := cmd.Flags().GetStringSlice("area")
	var result map[string]any
	if err := client.PutJSON(ctx, path+"/start", map[string]any{"key": args[1], "areas": areas}, &result); err != nil {
		return fmt.Errorf("choose the starting point: %w", err)
	}
	if output, _ := cmd.Flags().GetString("output"); output == "table" {
		sections, _ := result["sections"].([]any)
		printDossierSections(sections)
		return nil
	}
	return cli.PrintJSON(os.Stdout, result)
}

// issueStartFlags is what `issue create` asks of a starting point, or nil.
func issueStartFlags(cmd *cobra.Command) (map[string]any, error) {
	key, _ := cmd.Flags().GetString("start")
	answers, _ := cmd.Flags().GetStringArray("answer")
	areas, _ := cmd.Flags().GetStringSlice("area")
	if key == "" {
		if len(answers) > 0 || len(areas) > 0 {
			return nil, fmt.Errorf("--answer and --area need --start")
		}
		return nil, nil
	}
	given := map[string]string{}
	for _, answer := range answers {
		field, value, ok := strings.Cut(answer, "=")
		if field = strings.TrimSpace(field); !ok || field == "" {
			return nil, fmt.Errorf("--answer takes key=value, got %q", answer)
		}
		given[field] = value
	}
	return map[string]any{"key": key, "answers": given, "areas": areas}, nil
}
