package daemon

import (
	"context"
	"sync"
	"time"
)

// A pull request whose checks run, or that a chat watches, is read more often
// than the others.
const (
	liveLocalPRInterval = 30 * time.Second
	// liveLocalPRWakeGap groups hints that arrive together.
	liveLocalPRWakeGap = 2 * time.Second
)

// livePRs names the workspaces the quick loop reads. A workspace enters it on a
// hint or when the normal poll lists a live pull request, and leaves it when
// the server has none left. Its zero value is ready to use.
type livePRs struct {
	mu   sync.Mutex
	ids  map[string]int // how often each workspace was marked
	wake chan struct{}
}

func (l *livePRs) wakeCh() chan struct{} {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.wake == nil {
		l.wake = make(chan struct{}, 1)
	}
	return l.wake
}

func (d *Daemon) markLocalPRsLive(wsID string) {
	if wsID == "" {
		return
	}
	wake := d.localPRs.wakeCh()
	d.localPRs.mu.Lock()
	if d.localPRs.ids == nil {
		d.localPRs.ids = make(map[string]int)
	}
	d.localPRs.ids[wsID]++
	d.localPRs.mu.Unlock()
	select {
	case wake <- struct{}{}:
	default:
	}
}

func (l *livePRs) snapshot() map[string]int {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make(map[string]int, len(l.ids))
	for id, marks := range l.ids {
		out[id] = marks
	}
	return out
}

// drop forgets wsID, unless a hint marked it again since marks was read.
func (l *livePRs) drop(wsID string, marks int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.ids[wsID] == marks {
		delete(l.ids, wsID)
	}
}

func (d *Daemon) runLiveLocalPRLoop(ctx context.Context) {
	ticker := time.NewTicker(liveLocalPRInterval)
	defer ticker.Stop()
	wake := d.localPRs.wakeCh()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		case <-wake:
			select {
			case <-ctx.Done():
				return
			case <-time.After(liveLocalPRWakeGap):
			}
		}
		d.pollLiveLocalPRsOnce(ctx)
	}
}

func (d *Daemon) pollLiveLocalPRsOnce(ctx context.Context) {
	workspaces := d.localPRs.snapshot()
	if d.client == nil || len(workspaces) == 0 {
		return
	}
	realGH := d.hostGHPath()
	if realGH == "" {
		return
	}
	for wsID, marks := range workspaces {
		if ctx.Err() != nil {
			return
		}
		if !d.workspaceGitHubEnabled(wsID) {
			d.localPRs.drop(wsID, marks)
			continue
		}
		prs, err := d.refreshLocalPRs(ctx, realGH, wsID, true)
		if err == nil && len(prs) == 0 {
			d.localPRs.drop(wsID, marks)
		}
	}
}

// refreshLocalPRs reads one page of the workspace's pull requests with `gh` and
// pushes what it saw. The quick loop keeps its own place in the list.
func (d *Daemon) refreshLocalPRs(ctx context.Context, realGH, wsID string, liveOnly bool) ([]LocalGitHubPRItem, error) {
	place := wsID
	if liveOnly {
		place += "/live"
	}
	cursor := d.localPRCursorFor(place)
	listCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	prs, err := d.client.ListDaemonLocalGitHubPRs(listCtx, wsID, cursor.Owner, cursor.Repo, cursor.Number, localGHPRPollPerTick, liveOnly)
	cancel()
	if err != nil {
		return nil, err
	}
	batch := make([]SyncGitHubPRItem, 0, len(prs))
	kept := prs[:0:0]
	var lastAttempted localPRCursor
	for _, pr := range prs {
		if ctx.Err() != nil {
			break
		}
		// An older server ignores the filter and never marks one live.
		if liveOnly && !pr.Live {
			continue
		}
		kept = append(kept, pr)
		if pr.Live && !liveOnly {
			d.markLocalPRsLive(wsID)
		}
		lastAttempted = localPRCursor{Owner: pr.RepoOwner, Repo: pr.RepoName, Number: pr.Number}
		if item, ok := fetchLocalGHPRSnapshot(ctx, realGH, pr.RepoOwner, pr.RepoName, pr.Number); ok {
			batch = append(batch, item)
		}
	}
	// Always advance past the last attempted PR, even when its fetch fails, so
	// persistently failing PRs yield to the rest of the queue on the next tick.
	if lastAttempted.Number > 0 {
		d.advanceLocalPRCursor(place, lastAttempted)
	}
	if len(batch) > 0 {
		syncCtx, syncCancel := context.WithTimeout(ctx, 10*time.Second)
		defer syncCancel()
		if err := d.client.SyncDaemonGitHubPRs(syncCtx, wsID, "", batch); err != nil {
			d.logger.Debug("local gh PR poll: sync failed", "workspace_id", wsID, "count", len(batch), "error", err)
		}
	}
	return kept, nil
}
