package daemon

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
)

// providerOfCommand names the provider behind a command that has another name.
var providerOfCommand = map[string]string{
	"cursor-agent": "cursor", "kiro-cli": "kiro", "agy": "antigravity",
	"qodercli": "qoder", "vibe-acp": "vibe",
}

// findDanglingAgents is replaced in tests, which must not see this computer.
var findDanglingAgents = danglingAgentLinks

// danglingAgentLinks finds agent commands that were installed and whose files
// are gone: a link is still on the PATH and leads nowhere, as after a tool
// folder was cleaned away. LookPath reads that as "never installed", so the
// provider would leave the app without a word. Returns provider to reason.
func danglingAgentLinks() map[string]string {
	if runtime.GOOS == "windows" {
		return nil
	}
	dirs := filepath.SplitList(os.Getenv("PATH"))
	if home, err := os.UserHomeDir(); err == nil {
		// Where user installers link to, also when an app was not started
		// from a shell and has a shorter PATH.
		dirs = append(dirs, filepath.Join(home, ".local", "bin"))
	}
	found := map[string]string{}
	for _, command := range defaultAgentCommandNames {
		provider := command
		if name, ok := providerOfCommand[command]; ok {
			provider = name
		}
		if _, err := resolveAgentExecutablePath(command); err == nil {
			continue
		}
		for _, dir := range dirs {
			if !filepath.IsAbs(dir) {
				continue
			}
			link := filepath.Join(dir, command)
			target, err := os.Readlink(link)
			if err != nil {
				continue
			}
			if _, err := os.Stat(link); os.IsNotExist(err) {
				found[provider] = fmt.Sprintf("%s links to %s, which no longer exists", link, target)
				break
			}
		}
	}
	return found
}

func (d *Daemon) setDanglingAgents(links map[string]string) {
	d.skippedAgentsMu.Lock()
	defer d.skippedAgentsMu.Unlock()
	d.danglingAgents = links
}
