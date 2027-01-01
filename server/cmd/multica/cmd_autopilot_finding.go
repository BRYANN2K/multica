package main

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"strings"

	"github.com/spf13/cobra"

	"github.com/multica-ai/multica/server/internal/cli"
)

var autopilotFindingCmd = &cobra.Command{
	Use:   "finding",
	Short: "Report what a run of an automation found",
	Long: `Report what a run of an automation found. Only the agent of a run of an
automation in findings mode can: the run is the one it works in.`,
}

var autopilotFindingAddCmd = &cobra.Command{
	Use:   "add",
	Short: "Report one finding",
	Long: `Report one finding. The key names the problem: the same problem gets the same
key every time, so that the task already open for it is completed instead of
another being opened. The server opens the tasks when the run ends, the worst
first.

  multica autopilot finding add --key "advisory-2041:parser" --severity high \\
      --title "Update the parser" --source "dependency audit" --body-file finding.md`,
	Args: cobra.NoArgs,
	RunE: runAutopilotFindingAdd,
}

var autopilotFindingCannotCheckCmd = &cobra.Command{
	Use:   "cannot-check",
	Short: "Say the run could not look, so that it does not read as nothing found",
	Args:  cobra.NoArgs,
	RunE:  runAutopilotFindingCannotCheck,
}

var autopilotRoadCmd = &cobra.Command{
	Use:   "road <autopilot-id>",
	Short: "Show what a task born from an automation goes through",
	Long: `Show the studios and lanes a task born from an automation can take, the steps
of the chosen one and who holds each.`,
	Args: exactArgs(1),
	RunE: runAutopilotRoad,
}

func init() {
	autopilotCmd.AddCommand(autopilotFindingCmd)
	autopilotFindingCmd.AddCommand(autopilotFindingAddCmd)
	autopilotFindingCmd.AddCommand(autopilotFindingCannotCheckCmd)
	autopilotCmd.AddCommand(autopilotRoadCmd)

	f := autopilotFindingAddCmd.Flags()
	f.String("key", "", "Stable name of the problem (required)")
	f.String("severity", "", "critical, high, medium or low (required)")
	f.String("title", "", "One line (required)")
	f.String("source", "", "Where it was seen")
	f.String("body", "", "Detail (decodes \\n, \\r, \\t, \\\\; pipe via --body-stdin to keep literal backslashes)")
	f.Bool("body-stdin", false, "Read the detail from stdin")
	f.String("body-file", "", "Read the detail from a UTF-8 file")
	autopilotFindingCannotCheckCmd.Flags().String("reason", "", "Why the check could not be done (required)")
	autopilotRoadCmd.Flags().String("studio", "", "Try this studio workflow ID")
	autopilotRoadCmd.Flags().String("lane", "", "Try this lane key")
	autopilotRoadCmd.Flags().String("output", "json", "Output format: json")
}

func isAutopilotCLIMode(mode string) bool {
	return mode == "create_issue" || mode == "run_only" || mode == "findings"
}

func addAutopilotFindingFlags(cmd *cobra.Command) {
	cmd.Flags().String("studio", "", "Studio (workflow ID of the project's pipeline) where its tasks are born; empty for the project's workflow")
	cmd.Flags().String("lane", "", "Lane key its tasks take; empty for the default")
	cmd.Flags().Int("cap", 0, "Most tasks one run opens (1-50)")
}

func autopilotFindingPolicyFromFlags(cmd *cobra.Command) map[string]any {
	policy := map[string]any{}
	for flag, field := range map[string]string{"studio": "studio_workflow_id", "lane": "lane_key"} {
		if cmd.Flags().Changed(flag) {
			v, _ := cmd.Flags().GetString(flag)
			policy[field] = v
		}
	}
	if cmd.Flags().Changed("cap") {
		v, _ := cmd.Flags().GetInt("cap")
		policy["cap"] = v
	}
	return policy
}

func putAutopilotFindingPolicy(ctx context.Context, client *cli.APIClient, cmd *cobra.Command, autopilotID string, policy map[string]any) error {
	var result map[string]any
	if err := client.PutJSON(ctx, "/api/autopilots/"+autopilotID+"/findings-policy", policy, &result); err != nil {
		return autopilotWriteRequestError("set where the tasks go", err)
	}
	if output, _ := cmd.Flags().GetString("output"); output == "json" {
		return cli.PrintJSON(os.Stdout, result)
	}
	fmt.Println("Autopilot updated.")
	return nil
}

func autopilotAppEventFromFlags(cmd *cobra.Command, kind string) (map[string]string, error) {
	on, _ := cmd.Flags().GetString("on")
	status, _ := cmd.Flags().GetString("status")
	workflow, _ := cmd.Flags().GetString("workflow")
	if kind != "event" {
		if on != "" || status != "" || workflow != "" {
			return nil, fmt.Errorf("--on, --status and --workflow are only valid with --kind event")
		}
		return nil, nil
	}
	switch on {
	case "release_merged":
		return map[string]string{"type": on}, nil
	case "step_reached":
		if status == "" {
			return nil, fmt.Errorf("--status is required with --on step_reached")
		}
		event := map[string]string{"type": on, "status_key": status}
		if workflow != "" {
			event["workflow_id"] = workflow
		}
		return event, nil
	}
	return nil, fmt.Errorf("--on must be step_reached or release_merged")
}

func postAutopilotFinding(cmd *cobra.Command, body map[string]any) (map[string]any, error) {
	client, err := newAPIClient(cmd)
	if err != nil {
		return nil, err
	}
	if client.TaskID == "" {
		return nil, fmt.Errorf("findings are reported from the run of an automation; there is no task here")
	}
	ctx, cancel := cli.APIContext(context.Background())
	defer cancel()
	var result map[string]any
	if err := client.PostJSON(ctx, "/api/autopilots/findings", body, &result); err != nil {
		return nil, fmt.Errorf("report finding: %w", err)
	}
	return result, nil
}

func runAutopilotFindingAdd(cmd *cobra.Command, _ []string) error {
	key, _ := cmd.Flags().GetString("key")
	severity, _ := cmd.Flags().GetString("severity")
	title, _ := cmd.Flags().GetString("title")
	source, _ := cmd.Flags().GetString("source")
	switch {
	case strings.TrimSpace(key) == "":
		return fmt.Errorf("--key is required")
	case strings.TrimSpace(title) == "":
		return fmt.Errorf("--title is required")
	}
	switch severity {
	case "critical", "high", "medium", "low":
	default:
		return fmt.Errorf("--severity must be critical, high, medium or low")
	}
	text, _, err := resolveTextFlag(cmd, "body")
	if err != nil {
		return err
	}
	result, err := postAutopilotFinding(cmd, map[string]any{"key": key, "severity": severity, "title": title, "source": source, "body": text})
	if err != nil {
		return err
	}
	fmt.Fprintf(os.Stderr, "Finding recorded (%v on this run).\n", result["reported"])
	return nil
}

func runAutopilotFindingCannotCheck(cmd *cobra.Command, _ []string) error {
	reason, _ := cmd.Flags().GetString("reason")
	if strings.TrimSpace(reason) == "" {
		return fmt.Errorf("--reason is required")
	}
	if _, err := postAutopilotFinding(cmd, map[string]any{"cannot_check": reason}); err != nil {
		return err
	}
	fmt.Fprintln(os.Stderr, "Recorded: this run will show as failed.")
	return nil
}

func runAutopilotRoad(cmd *cobra.Command, args []string) error {
	client, err := newAPIClient(cmd)
	if err != nil {
		return err
	}
	ctx, cancel := cli.APIContext(context.Background())
	defer cancel()
	ref, err := resolveAutopilotID(ctx, client, args[0])
	if err != nil {
		return fmt.Errorf("resolve autopilot: %w", err)
	}
	query := url.Values{}
	if cmd.Flags().Changed("studio") {
		v, _ := cmd.Flags().GetString("studio")
		query.Set("studio_workflow_id", v)
	}
	if cmd.Flags().Changed("lane") {
		v, _ := cmd.Flags().GetString("lane")
		query.Set("lane_key", v)
	}
	path := "/api/autopilots/" + ref.ID + "/road"
	if len(query) > 0 {
		path += "?" + query.Encode()
	}
	var result map[string]any
	if err := client.GetJSON(ctx, path, &result); err != nil {
		return fmt.Errorf("read the road: %w", err)
	}
	return cli.PrintJSON(os.Stdout, result)
}
