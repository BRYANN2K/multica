package agent

import (
	"os"
	"path/filepath"
	"testing"
)

// The app that launched the daemon may delete its temp directory while the
// daemon keeps running.
func TestPrepareWarmSessionDirRecreatesTheTempDir(t *testing.T) {
	gone := filepath.Join(t.TempDir(), "app-501", "tmp")
	t.Setenv("TMPDIR", gone)
	t.Setenv("TMP", gone)
	t.Setenv("TEMP", gone)
	dir, _, _, err := prepareWarmSessionDir("claude", map[string]string{"PATH": os.Getenv("PATH")})
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(dir) != gone {
		t.Errorf("session dir = %q, want it under %q", dir, gone)
	}
}
