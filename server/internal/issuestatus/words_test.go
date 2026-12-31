package issuestatus

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestWordsNamesABuiltInStatus(t *testing.T) {
	// A built-in is answered without reading the catalog.
	got := NewResolver(pgtype.UUID{}).Words(context.Background(), nil, "in_progress")
	if got != "in progress" {
		t.Fatalf("Words(in_progress) = %q, want %q", got, "in progress")
	}
}
