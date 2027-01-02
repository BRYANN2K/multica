package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"

	"github.com/multica-ai/multica/server/internal/cli"
	"github.com/spf13/cobra"
)

var issueLaneCmd = &cobra.Command{
	Use:   "lane <id> [lane]",
	Short: "Sort an issue into a lane of its workflow",
	Long: `Sort an issue into a lane of its workflow. The lane decides which steps the
issue goes through. The argument is the lane KEY, as "multica workflow get"
lists it.

  multica issue lane MUL-12 short
  multica issue lane MUL-12 --clear    # back to the workflow's default lane`,
	Args: cobra.RangeArgs(1, 2),
	RunE: runIssueLane,
}

var issueVerdictCmd = &cobra.Command{
	Use:   "verdict",
	Short: "Record and read verdicts on an issue's acceptance criteria",
}

var issueVerdictSetCmd = &cobra.Command{
	Use:   "set <id>",
	Short: "Record the verdict of one criterion",
	Long: `Record the verdict of one criterion. The text names the criterion: writing
the same one again replaces its verdict and counts failures in a row.

  multica issue verdict set MUL-12 --criterion "The export keeps accents" \
      --result fail --note "é is written as ?"`,
	Args: exactArgs(1),
	RunE: runIssueVerdictSet,
}

var issueVerdictListCmd = &cobra.Command{
	Use:   "list <id>",
	Short: "List the verdicts of an issue",
	Args:  exactArgs(1),
	RunE:  runIssueVerdictList,
}

func init() {
	issueCmd.AddCommand(issueLaneCmd)
	issueCmd.AddCommand(issueVerdictCmd)
	issueVerdictCmd.AddCommand(issueVerdictSetCmd)
	issueVerdictCmd.AddCommand(issueVerdictListCmd)

	issueLaneCmd.Flags().Bool("clear", false, "Return the issue to the default lane")

	issueVerdictSetCmd.Flags().String("criterion", "", "The criterion as written in the issue (required)")
	issueVerdictSetCmd.Flags().String("result", "", "pass, fail or unknown (required)")
	issueVerdictSetCmd.Flags().String("note", "", "What shows the result")
	issueVerdictSetCmd.Flags().String("output", "table", "Output format: table or json")
	issueVerdictListCmd.Flags().String("output", "table", "Output format: table or json")
}

// issueCommandTarget resolves the client and the issue named by the first
// argument.
func issueCommandTarget(cmd *cobra.Command, ref string) (*cli.APIClient, context.Context, context.CancelFunc, resolvedID, error) {
	client, err := newAPIClient(cmd)
	if err != nil {
		return nil, nil, nil, resolvedID{}, err
	}
	ctx, cancel := cli.APIContext(context.Background())
	issue, err := resolveIssueRef(ctx, client, ref)
	if err != nil {
		cancel()
		return nil, nil, nil, resolvedID{}, fmt.Errorf("resolve issue: %w", err)
	}
	return client, ctx, cancel, issue, nil
}

func runIssueLane(cmd *cobra.Command, args []string) error {
	clear, _ := cmd.Flags().GetBool("clear")
	if clear == (len(args) == 2) {
		return fmt.Errorf("give a lane key, or --clear")
	}
	client, ctx, cancel, issue, err := issueCommandTarget(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	var lane any
	if !clear {
		lane = args[1]
	}
	var result map[string]any
	if err := client.PutJSON(ctx, "/api/issues/"+url.PathEscape(issue.ID)+"/lane", map[string]any{"lane_key": lane}, &result); err != nil {
		return fmt.Errorf("set lane: %w", err)
	}
	if clear {
		fmt.Fprintf(os.Stderr, "Issue %s returned to the default lane.\n", args[0])
	} else {
		fmt.Fprintf(os.Stderr, "Issue %s is on lane %s.\n", args[0], args[1])
	}
	return nil
}

func runIssueVerdictSet(cmd *cobra.Command, args []string) error {
	criterion, _ := cmd.Flags().GetString("criterion")
	result, _ := cmd.Flags().GetString("result")
	note, _ := cmd.Flags().GetString("note")
	if strings.TrimSpace(criterion) == "" {
		return fmt.Errorf("--criterion is required")
	}
	switch result {
	case "pass", "fail", "unknown":
	default:
		return fmt.Errorf("--result must be pass, fail or unknown")
	}
	client, ctx, cancel, issue, err := issueCommandTarget(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	body := map[string]any{"verdicts": []map[string]any{{"criterion": criterion, "result": result, "note": note}}}
	var out map[string]any
	if err := client.PutJSON(ctx, "/api/issues/"+url.PathEscape(issue.ID)+"/verdicts", body, &out); err != nil {
		return fmt.Errorf("record verdict: %w", err)
	}
	return printVerdicts(cmd, out)
}

func runIssueVerdictList(cmd *cobra.Command, args []string) error {
	client, ctx, cancel, issue, err := issueCommandTarget(cmd, args[0])
	if err != nil {
		return err
	}
	defer cancel()
	var out map[string]any
	if err := client.GetJSON(ctx, "/api/issues/"+url.PathEscape(issue.ID)+"/verdicts", &out); err != nil {
		return fmt.Errorf("list verdicts: %w", err)
	}
	return printVerdicts(cmd, out)
}

func printVerdicts(cmd *cobra.Command, out map[string]any) error {
	if format, _ := cmd.Flags().GetString("output"); format == "json" {
		return cli.PrintJSON(os.Stdout, out)
	}
	list, _ := out["verdicts"].([]any)
	rows := make([][]string, 0, len(list))
	for _, item := range list {
		v, ok := item.(map[string]any)
		if !ok {
			continue
		}
		failures, _ := v["failures"].(float64)
		rows = append(rows, []string{strVal(v, "result"), strconv.Itoa(int(failures)), strVal(v, "criterion"), strVal(v, "note")})
	}
	cli.PrintTable(os.Stdout, []string{"RESULT", "FAILS IN A ROW", "CRITERION", "NOTE"}, rows)
	return nil
}

// readFactoryFile reads the workflow-wide factory fields and puts them into
// the request body.
func readFactoryFile(path string, body map[string]any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return fmt.Errorf("read --factory-file: %w", err)
	}
	var fields map[string]any
	if err := json.Unmarshal(data, &fields); err != nil {
		return fmt.Errorf("--factory-file must be a JSON object: %w", err)
	}
	for key, value := range fields {
		switch key {
		case "lanes", "zones", "default_lane_key", "merged_status_key", "released_status_key", "handed_status_key", "contract_fields", "starting_points":
			body[key] = value
		default:
			return fmt.Errorf("--factory-file: unknown field %q; use lanes, zones, default_lane_key, merged_status_key, released_status_key, handed_status_key, contract_fields or starting_points", key)
		}
	}
	return nil
}
