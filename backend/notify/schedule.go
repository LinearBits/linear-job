package notify

import (
	"fmt"
	"strings"
	"time"
)

const deliveryHour = 9

func scheduledAt(now time.Time, cadence, timezone, quietStart, quietEnd string) (time.Time, error) {
	location, err := time.LoadLocation(strings.TrimSpace(timezone))
	if err != nil {
		return time.Time{}, fmt.Errorf("invalid timezone %q", timezone)
	}
	localNow := now.In(location)
	var scheduled time.Time
	switch cadence {
	case "immediate":
		scheduled = localNow
	case "daily":
		scheduled = time.Date(
			localNow.Year(), localNow.Month(), localNow.Day(),
			deliveryHour, 0, 0, 0, location,
		)
		if !scheduled.After(localNow) {
			scheduled = scheduled.AddDate(0, 0, 1)
		}
	case "weekly":
		daysUntilMonday := (int(time.Monday) - int(localNow.Weekday()) + 7) % 7
		scheduled = time.Date(
			localNow.Year(), localNow.Month(), localNow.Day()+daysUntilMonday,
			deliveryHour, 0, 0, 0, location,
		)
		if !scheduled.After(localNow) {
			scheduled = scheduled.AddDate(0, 0, 7)
		}
	default:
		return time.Time{}, fmt.Errorf("invalid cadence %q", cadence)
	}
	if quietStart == "" && quietEnd == "" {
		return scheduled.UTC(), nil
	}
	if quietStart == "" || quietEnd == "" {
		return time.Time{}, fmt.Errorf("quiet hours require both start and end")
	}
	startMinute, err := parseClockMinute(quietStart)
	if err != nil {
		return time.Time{}, err
	}
	endMinute, err := parseClockMinute(quietEnd)
	if err != nil {
		return time.Time{}, err
	}
	if startMinute == endMinute {
		return time.Time{}, fmt.Errorf("quiet hours start and end must differ")
	}
	currentMinute := scheduled.Hour()*60 + scheduled.Minute()
	inQuietHours := currentMinute >= startMinute && currentMinute < endMinute
	if startMinute > endMinute {
		inQuietHours = currentMinute >= startMinute || currentMinute < endMinute
	}
	if !inQuietHours {
		return scheduled.UTC(), nil
	}
	endHour, endMinuteOfHour := endMinute/60, endMinute%60
	endDay := scheduled.Day()
	if startMinute > endMinute && currentMinute >= startMinute {
		endDay++
	}
	scheduled = time.Date(
		scheduled.Year(), scheduled.Month(), endDay,
		endHour, endMinuteOfHour, 0, 0, location,
	)
	return scheduled.UTC(), nil
}

func parseClockMinute(value string) (int, error) {
	parsed, err := time.Parse("15:04", strings.TrimSpace(value))
	if err != nil {
		return 0, fmt.Errorf("invalid quiet hour %q", value)
	}
	return parsed.Hour()*60 + parsed.Minute(), nil
}
