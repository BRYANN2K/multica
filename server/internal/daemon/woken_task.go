package daemon

import (
	"maps"
	"slices"
	"sync"
	"time"

	"github.com/multica-ai/multica/server/pkg/protocol"
)

// A targeted wakeup names a task that was just queued. If the claim that follows
// does not return it, the daemon asks again shortly instead of leaving it for
// the next safety poll. The delay doubles; six retries end after 31.5s, just
// past DefaultPollInterval, and the ordinary cadence takes over from there.
const (
	wokenClaimFirstDelay = 500 * time.Millisecond
	wokenClaimMaxRetries = 6
)

// wokenTask is replaced, never reset, by a later wakeup for the same task, so a
// claim sent before that wakeup cannot settle it.
type wokenTask struct {
	runtimeID string
	retries   int
	retryAt   time.Time // zero until a claim first leaves the task behind
}

type wokenTasks struct {
	mu    sync.Mutex
	tasks map[string]*wokenTask
}

// noteWokenTask records the task of a targeted wakeup. Call it before the
// poller is nudged, so the claim that follows carries the task.
func (d *Daemon) noteWokenTask(runtimeID, taskID string) {
	if runtimeID == "" || taskID == "" {
		return
	}
	w := &d.woken
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.tasks == nil {
		w.tasks = make(map[string]*wokenTask)
	}
	if _, ok := w.tasks[taskID]; !ok && len(w.tasks) >= protocol.MaxWokenTaskIDs {
		return
	}
	w.tasks[taskID] = &wokenTask{runtimeID: runtimeID}
}

// snapshotWokenTasks returns the tasks the claim about to be sent answers for.
func (d *Daemon) snapshotWokenTasks() map[string]*wokenTask {
	d.woken.mu.Lock()
	defer d.woken.mu.Unlock()
	return maps.Clone(d.woken.tasks)
}

func (d *Daemon) wokenTaskIDs() []string {
	d.woken.mu.Lock()
	defer d.woken.mu.Unlock()
	return slices.Sorted(maps.Keys(d.woken.tasks))
}

func (d *Daemon) holdsTask(taskID string) bool {
	d.claimRecoveryMu.Lock()
	defer d.claimRecoveryMu.Unlock()
	_, ok := d.heldTasks[taskID]
	return ok
}

// retryableUnclaimed reports whether asking again soon can help. Every other
// reason (a capacity limit, a conversation already running, a status that is no
// longer queued) ends with its own wakeup or with nothing to claim, so asking
// again would only be a busy loop.
func retryableUnclaimed(reason string) bool {
	switch reason {
	case protocol.UnclaimedClaimable, protocol.UnclaimedRuntimeOffline, protocol.UnclaimedDispatched:
		return true
	}
	return false
}

// settleWokenTasks decides, after the claim sent at sentAt, what happens to each
// task it answers for: done, dropped, or claimed again after a delay.
func (d *Daemon) settleWokenTasks(sent map[string]*wokenTask, result claimTasksResult, sentAt time.Time) {
	claimed := make(map[string]bool, len(result.Tasks))
	for _, t := range result.Tasks {
		if t != nil {
			claimed[t.ID] = true
		}
	}
	for taskID, task := range sent {
		if claimed[taskID] || d.holdsTask(taskID) {
			d.forgetWokenTask(taskID, task)
			continue
		}
		// No answer at all (older server, or the claim failed): ask again.
		reason, retry := "no_answer", true
		if answer := result.UnclaimedWokenTasks; answer != nil {
			i := slices.IndexFunc(*answer, func(u protocol.UnclaimedWokenTask) bool { return u.TaskID == taskID })
			if i < 0 {
				reason, retry = "unknown_to_server", false
			} else {
				reason = (*answer)[i].Reason
				retry = retryableUnclaimed(reason)
			}
		}
		d.retryWokenTask(taskID, task, reason, retry, sentAt)
	}
}

func (d *Daemon) forgetWokenTask(taskID string, task *wokenTask) {
	d.woken.mu.Lock()
	defer d.woken.mu.Unlock()
	if d.woken.tasks[taskID] == task {
		delete(d.woken.tasks, taskID)
	}
}

func (d *Daemon) retryWokenTask(taskID string, task *wokenTask, reason string, retry bool, sentAt time.Time) {
	d.woken.mu.Lock()
	defer d.woken.mu.Unlock()
	// Woken again since, or this claim came from another nudge before the
	// scheduled retry: that retry still stands and is not used up.
	if d.woken.tasks[taskID] != task || (retry && sentAt.Before(task.retryAt)) {
		return
	}
	log := d.logger.With("task_id", taskID, "runtime_id", task.runtimeID, "reason", reason)
	if !retry || task.retries >= wokenClaimMaxRetries {
		delete(d.woken.tasks, taskID)
		log.Debug("woken task not claimed; leaving it to later wakeups and polls", "retries", task.retries)
		return
	}
	delay := wokenClaimFirstDelay << task.retries
	task.retries++
	task.retryAt = time.Now().Add(delay)
	// An "empty" verdict the server cached on this claim must not answer the next.
	d.noteWokenRuntime(task.runtimeID)
	log.Debug("woken task not claimed; claiming again", "retry", task.retries, "retry_in", delay)
}

// wokenClaimWait shortens the poller's next sleep to the earliest retry.
func (d *Daemon) wokenClaimWait(interval time.Duration) time.Duration {
	d.woken.mu.Lock()
	defer d.woken.mu.Unlock()
	for _, task := range d.woken.tasks {
		if !task.retryAt.IsZero() {
			interval = min(interval, max(time.Until(task.retryAt), 0))
		}
	}
	return interval
}
