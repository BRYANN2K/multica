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

	"github.com/multica-ai/multica/server/internal/cli"
	"github.com/spf13/cobra"
)

// Tasks passed from one studio of a project to another, questions back, tasks
// made of findings, and the versions of a project.

func init() {
	issueCmd.AddCommand(newIssueHandoffCommands()...)
	projectCmd.AddCommand(newProjectVersionCommands()...)
}

func outputFlag(cmd *cobra.Command) *cobra.Command {
	cmd.Flags().String("output", "table", "Output format: table or json")
	return cmd
}

func newIssueHandoffCommands() []*cobra.Command {
	pass := outputFlag(&cobra.Command{
		Use:   "pass <id>",
		Short: "Pass an issue on to another studio of its project",
		Long: `Pass an issue on to another studio of its project's pipeline. A new linked
issue starts there on the first step; this one takes the status its workflow
names for passed issues. Passing twice gives the same issue.

--contract-file is a JSON object that stays with the new issue as it is now:
criteria [{number, text, result}], decided [text], links [{label, url}],
fields {key: text} as the workflow names them, not_checked [text]. Criteria
left out are those this issue received. Objections still open in its dossier
are added by the server.

  multica issue pass MUL-12 --workflow <studio-workflow> --contract-file contract.json`,
		Args: exactArgs(1),
		RunE: runIssuePass,
	})
	pass.Flags().String("workflow", "", "Workflow of the studio, name or ID (required)")
	pass.Flags().String("title", "", "Title of the new issue (default: this issue's)")
	pass.Flags().String("description", "", "Description of the new issue (default: this issue's)")
	pass.Flags().String("description-file", "", "Read the description from a UTF-8 file")
	pass.Flags().Bool("description-stdin", false, "Read the description from stdin")
	pass.Flags().String("priority", "", "Priority of the new issue (default: this issue's)")
	pass.Flags().String("lane", "", "Lane key in the studio")
	pass.Flags().String("contract-file", "", "JSON contract, - for stdin")

	list := outputFlag(&cobra.Command{
		Use:   "handoffs <id>",
		Short: "Show where an issue came from and what came out of it",
		Args:  exactArgs(1),
		RunE:  runIssueHandoffs,
	})

	findings := outputFlag(&cobra.Command{
		Use:   "findings <id>",
		Short: "Turn findings into linked issues, all of them or none",
		Long: `Turn a list of findings into linked issues, each in the studio it names. The
same key gives the same issue, so the list can be sent again.

--file is a JSON array of {key, workflow_id, title, description, priority,
lane_key, contract}.

  multica issue findings MUL-12 --file findings.json`,
		Args: exactArgs(1),
		RunE: runIssueFindings,
	})
	findings.Flags().String("file", "", "JSON array of findings, - for stdin (required)")
	findings.Flags().Bool("while-open", false, "A finding whose issue is done makes a new one")

	ask := outputFlag(&cobra.Command{
		Use:   "ask-back <id>",
		Short: "Send a question back to the issue this one came from, and wait for it",
		Long: `Send a question back to the issue this one came from. That issue is opened
again with the question, and this one waits for it. When it cannot be opened
again, a new linked issue takes the question in its studio.

  multica issue ask-back MUL-13 --question "Which of the two screens stays?"`,
		Args: exactArgs(1),
		RunE: runIssueAskBack,
	})
	ask.Flags().String("question", "", "The question (or --question-file, --question-stdin)")
	ask.Flags().String("question-file", "", "Read the question from a UTF-8 file")
	ask.Flags().Bool("question-stdin", false, "Read the question from stdin")
	ask.Flags().String("issue", "", "An earlier issue of the path instead")

	return []*cobra.Command{pass, list, findings, ask}
}

func newProjectVersionCommands() []*cobra.Command {
	versions := outputFlag(&cobra.Command{
		Use:   "versions <id>",
		Short: "Show what waits on each release road and the latest versions",
		Long: `Show what waits on each release road of a project and its latest versions.
Roads are set on the repository: project resource update --release-roads-file.`,
		Args: exactArgs(1),
		RunE: runProjectVersions,
	})
	prepare := outputFlag(&cobra.Command{
		Use:   "prepare-version <id>",
		Short: "Make the issue of the next version",
		Long: `Make the issue that carries the next version: everything merged into the first
branch of the road since the last one. One version of a repository is open at a
time; preparing again gives the same one.`,
		Args: exactArgs(1),
		RunE: runProjectPrepareVersion,
	})
	prepare.Flags().String("repository", "", "owner/name, when several repositories have roads")
	prepare.Flags().String("road", "", "Road key (default: the advised one)")
	prepare.Flags().String("title", "", "Title of the version")
	prepare.Flags().String("description", "", "Description of the version")

	delivery := &cobra.Command{
		Use:   "delivery <id>",
		Short: "Set the workflow of a project's versions, and whether questions reopen issues",
		Args:  exactArgs(1),
		RunE:  runProjectDelivery,
	}
	delivery.Flags().String("version-workflow", "", "Workflow of versions, name or ID; none for the project's own")
	delivery.Flags().Bool("reopen-forbidden", false, "A question back makes a new issue instead of reopening")
	delivery.Flags().String("output", "json", "Output format: json")
	return []*cobra.Command{versions, prepare, delivery}
}

// readJSONFlag decodes the file a flag names, or stdin for "-".
func readJSONFlag(cmd *cobra.Command, flag string, out any) (bool, error) {
	path, _ := cmd.Flags().GetString(flag)
	if path == "" {
		return false, nil
	}
	var data []byte
	var err error
	if path == "-" {
		data, err = io.ReadAll(cmd.InOrStdin())
	} else {
		data, err = os.ReadFile(path)
	}
	if err != nil {
		return false, fmt.Errorf("read --%s: %w", flag, err)
	}
	if err := json.Unmarshal(data, out); err != nil {
		return false, fmt.Errorf("--%s is not the expected JSON: %w", flag, err)
	}
	return true, nil
}

// setFlags puts the string flags that were given into body, by body key.
func setFlags(cmd *cobra.Command, body map[string]any, flags map[string]string) {
	for flag, key := range flags {
		if value, _ := cmd.Flags().GetString(flag); strings.TrimSpace(value) != "" {
			body[key] = value
		}
	}
}

// createdOrSame says which of the two an act did.
func createdOrSame(out map[string]any) string {
	if created, _ := out["created"].(bool); created {
		return "created"
	}
	return "already there"
}

func issueOf(out map[string]any) map[string]any {
	issue, _ := out["issue"].(map[string]any)
	return issue
}

func wantsJSON(cmd *cobra.Command) bool {
	format, _ := cmd.Flags().GetString("output")
	return format == "json"
}

func runIssuePass(cmd *cobra.Command, args []string) error {
	studio, _ := cmd.Flags().GetString("workflow")
	if strings.TrimSpace(studio) == "" {
		return fmt.Errorf("--workflow is required")
	}
	body := map[string]any{}
	setFlags(cmd, body, map[string]string{"title": "title", "priority": "priority", "lane": "lane_key"})
	description, given, err := resolveTextFlag(cmd, "description")
	if err != nil {
		return err
	}
	if given {
		body["description"] = description
	}
	var contract map[string]any
	if given, err := readJSONFlag(cmd, "contract-file", &contract); err != nil {
		return err
	} else if given {
		body["contract"] = contract
	}
	client, ctx, cancel, issue, err := issueCommandTarget(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	workflow, err := resolveWorkflow(ctx, client, studio)
	if err != nil {
		return fmt.Errorf("resolve workflow: %w", err)
	}
	body["workflow_id"] = strVal(workflow, "id")
	var out map[string]any
	if err := client.PostJSON(ctx, "/api/issues/"+url.PathEscape(issue.ID)+"/handoffs", body, &out); err != nil {
		return fmt.Errorf("pass issue: %w", err)
	}
	if wantsJSON(cmd) {
		return cli.PrintJSON(cmd.OutOrStdout(), out)
	}
	fmt.Fprintf(cmd.OutOrStdout(), "%s in %s (%s).\n", strVal(issueOf(out), "identifier"), strVal(workflow, "name"), createdOrSame(out))
	return nil
}

func runIssueHandoffs(cmd *cobra.Command, args []string) error {
	client, ctx, cancel, issue, err := issueCommandTarget(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	var out map[string]any
	if err := client.GetJSON(ctx, "/api/issues/"+url.PathEscape(issue.ID)+"/handoffs", &out); err != nil {
		return fmt.Errorf("read handoffs: %w", err)
	}
	if wantsJSON(cmd) {
		return cli.PrintJSON(cmd.OutOrStdout(), out)
	}
	var rows [][]string
	for _, side := range []struct{ key, end, studio, word string }{
		{"came_from", "source", "from_studio", "from"}, {"came_out", "target", "to_studio", "to"},
	} {
		list, _ := out[side.key].([]any)
		for _, item := range list {
			link, _ := item.(map[string]any)
			end, _ := link[side.end].(map[string]any)
			studio, _ := link[side.studio].(map[string]any)
			name := strVal(studio, "name")
			if name == "" {
				name = strVal(studio, "workflow_name")
			}
			rows = append(rows, []string{side.word, strVal(link, "kind"), strVal(end, "identifier"), strVal(end, "title"), name, strVal(link, "created_at")})
		}
	}
	cli.PrintTable(cmd.OutOrStdout(), []string{"", "LINK", "ISSUE", "TITLE", "STUDIO", "DATE"}, rows)
	return nil
}

func runIssueFindings(cmd *cobra.Command, args []string) error {
	var findings []map[string]any
	if given, err := readJSONFlag(cmd, "file", &findings); err != nil {
		return err
	} else if !given {
		return fmt.Errorf("--file is required")
	}
	whileOpen, _ := cmd.Flags().GetBool("while-open")
	client, ctx, cancel, issue, err := issueCommandTarget(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	var out map[string]any
	if err := client.PostJSON(ctx, "/api/issues/"+url.PathEscape(issue.ID)+"/findings", map[string]any{"findings": findings, "while_open": whileOpen}, &out); err != nil {
		return fmt.Errorf("create issues from findings: %w", err)
	}
	if wantsJSON(cmd) {
		return cli.PrintJSON(cmd.OutOrStdout(), out)
	}
	results, _ := out["results"].([]any)
	rows := make([][]string, 0, len(results))
	for _, item := range results {
		result, _ := item.(map[string]any)
		made := issueOf(result)
		rows = append(rows, []string{strVal(result, "key"), strVal(made, "identifier"), strVal(made, "title"), createdOrSame(result)})
	}
	cli.PrintTable(cmd.OutOrStdout(), []string{"KEY", "ISSUE", "TITLE", ""}, rows)
	return nil
}

func runIssueAskBack(cmd *cobra.Command, args []string) error {
	question, given, err := resolveTextFlag(cmd, "question")
	if err != nil {
		return err
	}
	if !given {
		return fmt.Errorf("--question is required")
	}
	client, ctx, cancel, issue, err := issueCommandTarget(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	body := map[string]any{"question": question}
	setFlags(cmd, body, map[string]string{"issue": "issue_id"})
	var out map[string]any
	if err := client.PostJSON(ctx, "/api/issues/"+url.PathEscape(issue.ID)+"/ask-back", body, &out); err != nil {
		return fmt.Errorf("ask back: %w", err)
	}
	if wantsJSON(cmd) {
		return cli.PrintJSON(cmd.OutOrStdout(), out)
	}
	asked := strVal(issueOf(out), "identifier")
	what := "Asked " + asked
	if reopened, _ := out["reopened"].(bool); reopened {
		what += ", open again"
	} else if created, _ := out["created"].(bool); created {
		what += ", a new issue"
	}
	if waiting, _ := out["waiting"].(bool); waiting {
		what += "; this issue waits for it"
	}
	fmt.Fprintln(cmd.OutOrStdout(), what+".")
	return nil
}

func projectCommandTarget(cmd *cobra.Command, ref string) (*cli.APIClient, context.Context, context.CancelFunc, string, error) {
	client, err := newAPIClient(cmd)
	if err != nil {
		return nil, nil, nil, "", err
	}
	ctx, cancel := cli.APIContext(context.Background())
	project, err := resolveProjectID(ctx, client, ref)
	if err != nil {
		cancel()
		return nil, nil, nil, "", fmt.Errorf("resolve project: %w", err)
	}
	return client, ctx, cancel, "/api/projects/" + url.PathEscape(project.ID), nil
}

func runProjectVersions(cmd *cobra.Command, args []string) error {
	client, ctx, cancel, path, err := projectCommandTarget(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	var out map[string]any
	if err := client.GetJSON(ctx, path+"/versions", &out); err != nil {
		return fmt.Errorf("read versions: %w", err)
	}
	if wantsJSON(cmd) {
		return cli.PrintJSON(cmd.OutOrStdout(), out)
	}
	count := func(row map[string]any, key string) string {
		list, _ := row[key].([]any)
		return strconv.Itoa(len(list))
	}
	var waiting [][]string
	repos, _ := out["repositories"].([]any)
	for _, item := range repos {
		repo, _ := item.(map[string]any)
		roads, _ := repo["waiting"].([]any)
		for _, item := range roads {
			road, _ := item.(map[string]any)
			waiting = append(waiting, []string{strVal(repo, "repository"), strVal(road, "road_key"), strVal(road, "from") + " → " + strVal(road, "to"), count(road, "pull_requests"), count(road, "tasks")})
		}
	}
	cli.PrintTable(cmd.OutOrStdout(), []string{"REPOSITORY", "ROAD", "WAITING", "PULL REQUESTS", "ISSUES"}, waiting)
	var versions [][]string
	list, _ := out["versions"].([]any)
	for _, item := range list {
		version, _ := item.(map[string]any)
		released := strVal(version, "released_at")
		if released == "" {
			released = "open"
		}
		versions = append(versions, []string{strVal(issueOf(version), "identifier"), strVal(issueOf(version), "title"), strVal(version, "repository"), count(version, "pull_requests"), released})
	}
	if len(versions) > 0 {
		fmt.Fprintln(cmd.OutOrStdout())
		cli.PrintTable(cmd.OutOrStdout(), []string{"VERSION", "TITLE", "REPOSITORY", "PULL REQUESTS", "RELEASED"}, versions)
	}
	return nil
}

func runProjectPrepareVersion(cmd *cobra.Command, args []string) error {
	client, ctx, cancel, path, err := projectCommandTarget(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	body := map[string]any{}
	setFlags(cmd, body, map[string]string{"repository": "repository", "road": "road_key", "title": "title", "description": "description"})
	var out map[string]any
	if err := client.PostJSON(ctx, path+"/versions", body, &out); err != nil {
		return fmt.Errorf("prepare version: %w", err)
	}
	if wantsJSON(cmd) {
		return cli.PrintJSON(cmd.OutOrStdout(), out)
	}
	fmt.Fprintf(cmd.OutOrStdout(), "%s %s (%s).\n", strVal(issueOf(out), "identifier"), strVal(issueOf(out), "title"), createdOrSame(out))
	return nil
}

func runProjectDelivery(cmd *cobra.Command, args []string) error {
	body := map[string]any{}
	if cmd.Flags().Changed("reopen-forbidden") {
		forbidden, _ := cmd.Flags().GetBool("reopen-forbidden")
		body["reopen_forbidden"] = forbidden
	}
	workflow, _ := cmd.Flags().GetString("version-workflow")
	workflow = strings.TrimSpace(workflow)
	if len(body) == 0 && workflow == "" {
		return fmt.Errorf("nothing to set — pass --version-workflow or --reopen-forbidden")
	}
	client, ctx, cancel, path, err := projectCommandTarget(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	if strings.EqualFold(workflow, "none") {
		body["version_workflow_id"] = nil
	} else if workflow != "" {
		row, err := resolveWorkflow(ctx, client, workflow)
		if err != nil {
			return fmt.Errorf("resolve workflow: %w", err)
		}
		body["version_workflow_id"] = strVal(row, "id")
	}
	var out map[string]any
	if err := client.PutJSON(ctx, path+"/delivery", body, &out); err != nil {
		return fmt.Errorf("set delivery: %w", err)
	}
	return cli.PrintJSON(cmd.OutOrStdout(), out)
}
