// Package resumedates delegates to github.com/LinearBits/linear-bits/shared/resumekit/dates.
package resumedates

import (
	shareddates "github.com/LinearBits/linear-bits/shared/resumekit/dates"
)

var (
	MonthPattern     = shareddates.MonthPattern
	DatePattern      = shareddates.DatePattern
	DateRangePattern = shareddates.DateRangePattern
)

type DateRanges = shareddates.DateRanges

func MonthNumber(word string) int    { return shareddates.MonthNumber(word) }
func IsPresentWord(word string) bool { return shareddates.IsPresentWord(word) }
func FindMonth(text string) int      { return shareddates.FindMonth(text) }
func NewDateRanges() *DateRanges     { return shareddates.NewDateRanges() }
