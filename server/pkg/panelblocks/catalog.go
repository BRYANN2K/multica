// Package panelblocks is the catalog of what the right panel can show, and the
// limits of a view. The server checks writes against it and the CLI prints it.
package panelblocks

// Type is one kind of block.
type Type struct {
	Name        string
	Description string
	// Config lists the keys of the block's config. A block without any reads
	// everything from the place the panel is on.
	Config []string
}

// Catalog is every block a view can hold, in the order it is listed.
var Catalog = []Type{
	{Name: "pull_requests", Description: "Pull requests of this place, with their checks."},
	{Name: "try", Description: "Environment links to try the work."},
	{Name: "properties", Description: "Fields of the task."},
	{Name: "linked", Description: "Linear, GitHub and Jira issues linked to the task."},
	{Name: "relations", Description: "Tasks related to this one."},
	{Name: "deliverables", Description: "Files the agents handed back."},
	{Name: "wakeups", Description: "What the task or chat is waiting for."},
	{Name: "time", Description: "Time the runs took."},
	{Name: "criteria", Description: "Acceptance criteria and their verdicts."},
	{Name: "runs", Description: "Agent runs of this place."},
	{Name: "tasks", Description: "Tasks named here."},
	{Name: "files", Description: "Files of the conversation."},
	{Name: "machines", Description: "Connected machines."},
	{Name: "quotas", Description: "Usage limits of the provider accounts."},
	{Name: "release", Description: "Branches and environments a change goes through."},
	{Name: "terminals", Description: "Open terminals."},
	{Name: "nobody", Description: "Stopped tasks that nobody is on."},
	{Name: "train", Description: "Merge train and its order."},
	{Name: "counts", Description: "Tasks counted by assignee."},
	{Name: "agents", Description: "Agents and what they are doing."},
	{Name: "note", Description: "A short text.", Config: []string{"text"}},
	{Name: "list", Description: "A checklist or a list of links.", Config: []string{"items[{text, done?, url?}]"}},
	{Name: "table", Description: "A table.", Config: []string{"columns[text]", "rows[[text]]"}},
	{Name: "chart", Description: "A bar or line chart.", Config: []string{"kind: bar|line", "points[{label, value}]", "unit?"}},
	{Name: "progress", Description: "Progress bars.", Config: []string{"items[{label, value, max}]"}},
	{Name: "steps", Description: "Steps and where each one is.", Config: []string{"items[{text, state: done|current|todo}]"}},
	{Name: "buttons", Description: "Buttons that post their message to the chat in the person's name. They cannot merge or run anything.", Config: []string{"items[{label, message}]"}},
}

// Names is the name of every block type, in catalog order.
func Names() []string {
	names := make([]string, len(Catalog))
	for i, t := range Catalog {
		names[i] = t.Name
	}
	return names
}

// Known reports whether name is a type of the catalog.
func Known(name string) bool {
	for _, t := range Catalog {
		if t.Name == name {
			return true
		}
	}
	return false
}
