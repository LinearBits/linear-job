package jobdb

import (
	"context"
	"math"
	"testing"
	"unicode/utf8"
)

func TestIntNarrowingHelpers(t *testing.T) {
	if got := Int32Clamp(math.MaxInt32 + 99); got != math.MaxInt32 {
		t.Fatalf("Int32Clamp overflow = %d", got)
	}
	if got := Int32Clamp(math.MinInt32 - 99); got != math.MinInt32 {
		t.Fatalf("Int32Clamp underflow = %d", got)
	}
	if got := Int32Clamp(42); got != 42 {
		t.Fatalf("Int32Clamp(42) = %d", got)
	}
	if got := Int16Clamp(math.MaxInt16 + 5); got != math.MaxInt16 {
		t.Fatalf("Int16Clamp overflow = %d", got)
	}
	if got := Int16Clamp(math.MinInt16 - 5); got != math.MinInt16 {
		t.Fatalf("Int16Clamp underflow = %d", got)
	}
	if !Uint64LimitCheck(0, -1) || !Uint64LimitCheck(11, 10) || Uint64LimitCheck(10, 10) {
		t.Fatalf("Uint64LimitCheck failed boundary cases")
	}
	if r, ok := RuneFromUint64('A'); !ok || r != 'A' {
		t.Fatalf("RuneFromUint64('A') = %v, %v", r, ok)
	}
	if _, ok := RuneFromUint64(utf8.MaxRune + 1); ok {
		t.Fatalf("RuneFromUint64 accepted out-of-range code point")
	}
}

func TestRollbackTxNilSafe(t *testing.T) {
	RollbackTx(context.Background(), nil)
}

func TestEscapeLike(t *testing.T) {
	if got := EscapeLike(`50%_off\`); got != `50\%\_off\\` {
		t.Fatalf("EscapeLike = %q", got)
	}
}
