package daemon

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestDanglingAgentLinks(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("links on the PATH are a Unix habit")
	}
	bin, tools, home := t.TempDir(), t.TempDir(), t.TempDir()
	t.Setenv("PATH", bin)
	t.Setenv("HOME", home)
	working := filepath.Join(tools, "codex")
	if err := os.WriteFile(working, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	local := filepath.Join(home, ".local", "bin")
	if err := os.MkdirAll(local, 0o755); err != nil {
		t.Fatal(err)
	}
	for link, target := range map[string]string{
		filepath.Join(bin, "vibe-acp"): filepath.Join(tools, "gone", "vibe-acp"),
		filepath.Join(local, "devin"):  filepath.Join(tools, "gone", "devin"),
		filepath.Join(bin, "codex"):    working,
	} {
		if err := os.Symlink(target, link); err != nil {
			t.Fatal(err)
		}
	}

	found := danglingAgentLinks()
	if len(found) != 2 || !strings.Contains(found["vibe"], "no longer exists") || found["devin"] == "" {
		t.Fatalf("danglingAgentLinks() = %v, want vibe and devin only", found)
	}

	d := &Daemon{}
	d.setDanglingAgents(found)
	d.setSkippedAgents(map[string]string{"vibe": "version too old"})
	got := d.skippedAgentsSnapshot()
	if got["vibe"] != "version too old" || got["devin"] != found["devin"] {
		t.Fatalf("skippedAgentsSnapshot() = %v, want the verdict of a registration to win", got)
	}
}
