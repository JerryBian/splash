package store

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"
	"uuid"
)

// StatsStore computes statistics. It is an interface so handlers depend on the
// computation contract, not on the queries behind it.
type StatsStore interface {
	ForProject(ctx context.Context, p Project, today string, weeks int) (ProjectStats, error)
	Overview(ctx context.Context, projects []Project, today string) (OverviewStats, error)
}

// Stats is the SQLite-backed StatsStore.
type Stats struct{ db *DB }

var _ StatsStore = (*Stats)(nil)

// TodayCounters is the headline of the Today page. The two blocks of the page
// get their own counters: Done/Pending/Skipped/Due roll up the build block
// (good habits), Guarding/Slipped roll up the abstention block (bad habits),
// so neither kind of success or failure dilutes the other.
type TodayCounters struct {
	Date  string `json:"date"`
	Total int    `json:"total"` // projects with an obligation today (rest days excluded)
	// Done, Pending, Skipped and Due are good-habit counters only: the build
	// block of the Today page. Bad habits kept clean today land in Guarding
	// instead, so a lapse or an abstention never dilutes the completion ring.
	Done     int `json:"done"`
	Pending  int `json:"pending"` // pending + partial + waiting
	Skipped  int `json:"skipped"`
	Due      int `json:"due"`      // interval_hours countdowns that elapsed
	Guarding int `json:"guarding"` // bad habits kept clean today (done or excused)
	Slipped  int `json:"slipped"`  // bad habits with a lapse today
}

// OverviewTotals are the lifetime stat tiles. Checkins/MonthCheckins count
// good-habit progress only; Slips/MonthSlips count bad-habit lapses, so a slip
// never inflates the "total check-ins" achievement number. PostReqs and
// PostViolations roll up same-day postrequisite commitments.
type OverviewTotals struct {
	Checkins       int `json:"checkins"`
	ActiveProjects int `json:"activeProjects"`
	BestStreak     int `json:"bestStreak"`
	MonthCheckins  int `json:"monthCheckins"`
	Slips          int `json:"slips"`
	MonthSlips     int `json:"monthSlips"`
	PostReqs       int `json:"postReqs"`
	PostViolations int `json:"postViolations"`
}

// DayActivity is one day of the cross-project activity heatmap. Count/Value
// are good-habit check-ins; Slips is the bad-habit lapse count for the day.
type DayActivity struct {
	Date  string  `json:"date"`
	Count int     `json:"count"`
	Value float64 `json:"value"`
	Slips int     `json:"slips"`
}

// CategoryCount is one slice of the category distribution (last 30 days).
type CategoryCount struct {
	ID    string `json:"id"` // "" for uncategorized
	Name  string `json:"name"`
	Icon  string `json:"icon"`
	Color string `json:"color"`
	Count int    `json:"count"`
}

// Leader is one row of the streak leaderboard. For a bad habit the streak is
// the run of periods survived without a lapse, comparable to a good habit's
// run of completed periods; Nature lets the UI label the two apart.
type Leader struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Icon       string `json:"icon"`
	Color      string `json:"color"`
	Nature     string `json:"nature"`
	Streak     int    `json:"streak"`
	BestStreak int    `json:"bestStreak"`
}

// WeekCount is one bar of the 8-week trend. Count is good-habit check-ins;
// Slips is the bad-habit lapse count for the week.
type WeekCount struct {
	WeekStart string `json:"weekStart"`
	Count     int    `json:"count"`
	Slips     int    `json:"slips"`
}

// OverviewStats is everything the Stats page renders, in one response.
type OverviewStats struct {
	Today      TodayCounters   `json:"today"`
	Totals     OverviewTotals  `json:"totals"`
	Activity   []DayActivity   `json:"activity"` // last 56 days
	Categories []CategoryCount `json:"categories"`
	Leaders    []Leader        `json:"leaders"`
	Trend      []WeekCount     `json:"trend"`
	// Violations counts check-ins that landed while a prerequisite was unmet;
	// RecentViolations lists the newest few (enriched with Unmet ids).
	Violations       int       `json:"violations"`
	RecentViolations []Checkin `json:"recentViolations"`
}

// ForProject computes one project's stats. weeks controls the heatmap length;
// 0 skips heatmap and bars (the Today listing only needs summary and totals).
func (s *Stats) ForProject(ctx context.Context, p Project, today string, weeks int) (ProjectStats, error) {
	agg, err := s.db.Checkins().Aggregates(ctx, p.ID, p.StartDate, today)
	if err != nil {
		return ProjectStats{}, err
	}
	skips, err := s.db.Skips().Map(ctx, p.ID)
	if err != nil {
		return ProjectStats{}, err
	}
	links, err := s.db.loadProjectLinks(ctx, p, today)
	if err != nil {
		return ProjectStats{}, err
	}
	var checkins []Checkin
	if p.Schedule == ScheduleIntervalHours {
		checkins, err = s.db.Checkins().AllAsc(ctx, p.ID)
		if err != nil {
			return ProjectStats{}, err
		}
	}

	out := BuildStats(StatsInput{
		Project:    p,
		Today:      today,
		Now:        s.db.now(),
		Weeks:      weeks,
		Aggregates: agg,
		Skips:      skips,
		Checkins:   checkins,
		Posts:      links.posts,
	})

	// Derived prerequisite gate for today, plus backfill / violation counts.
	for _, id := range unmetPrereqsByDay(links.prereqs, []string{today})[today] {
		out.Summary.Unmet = append(out.Summary.Unmet, id.String())
	}
	if err := s.db.sql.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM checkins WHERE project_id = ? AND backfilled = 1`, p.ID.String(),
	).Scan(&out.Totals.Backfilled); err != nil {
		return ProjectStats{}, fmt.Errorf("count backfilled: %w", err)
	}
	out.Totals.Violations = countPrereqViolations(links.prereqs, agg)

	recent, err := s.db.Checkins().List(ctx, CheckinQuery{ProjectID: p.ID, Limit: 30})
	if err != nil {
		return ProjectStats{}, err
	}
	out.Recent = recent
	skipList, err := s.db.Skips().List(ctx, p.ID, "", "")
	if err != nil {
		return ProjectStats{}, err
	}
	out.Skips = skipList
	// The wire shape is always a list, never null: the UI reads .length and
	// .includes without guards.
	if out.Summary.Unmet == nil {
		out.Summary.Unmet = []string{}
	}
	if out.Summary.PendingPosts == nil {
		out.Summary.PendingPosts = []string{}
	}
	if out.Summary.BrokenPosts == nil {
		out.Summary.BrokenPosts = []string{}
	}
	if out.BrokenCommitments == nil {
		out.BrokenCommitments = []BrokenCommitment{}
	}
	return out, nil
}

// Overview computes the cross-project dashboard. Good-habit progress and
// bad-habit lapses are tallied separately throughout, so a lapse never reads as
// an achievement: the check-in totals, activity heatmap and weekly trend count
// good habits only, while slips get their own counters.
func (s *Stats) Overview(ctx context.Context, projects []Project, today string) (OverviewStats, error) {
	out := OverviewStats{
		Today:            TodayCounters{Date: today},
		Activity:         []DayActivity{},
		Categories:       []CategoryCount{},
		Leaders:          []Leader{},
		Trend:            []WeekCount{},
		RecentViolations: []Checkin{},
	}
	out.Totals.ActiveProjects = len(projects)
	if len(projects) == 0 {
		return out, nil
	}

	ids := make([]string, len(projects))
	for i, p := range projects {
		ids[i] = p.ID.String()
	}
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	idArgs := make([]any, len(ids))
	for i, id := range ids {
		idArgs[i] = id
	}

	// Per-project summaries feed the today counters and the leaderboard.
	for _, p := range projects {
		stats, err := s.ForProject(ctx, p, today, 0)
		if err != nil {
			return OverviewStats{}, err
		}
		switch stats.Summary.Status {
		case StatusDone:
			out.Today.Total++
			if p.Nature == NatureBad {
				out.Today.Guarding++
			} else {
				out.Today.Done++
			}
		case StatusSkipped:
			out.Today.Total++
			if p.Nature == NatureBad {
				// An excused day counts as kept clean, not as a skip.
				out.Today.Guarding++
			} else {
				out.Today.Skipped++
			}
		case StatusRest:
			// no obligation today
		case StatusDue:
			out.Today.Total++
			out.Today.Due++
		case StatusMissed:
			// Only a bad habit's current period can read as missed (a lapse);
			// a good habit's open period is pending, never missed.
			out.Today.Total++
			if p.Nature == NatureBad {
				out.Today.Slipped++
			} else {
				out.Today.Pending++
			}
		default:
			out.Today.Total++
			out.Today.Pending++
		}
		out.Totals.BestStreak = max(out.Totals.BestStreak, stats.Summary.BestStreak)
		out.Violations += stats.Totals.Violations
		out.Totals.PostReqs += stats.Totals.PostReqs
		out.Totals.PostViolations += stats.Totals.PostViolations
		for _, c := range stats.Recent {
			if c.Violated || len(c.PostUnmet) > 0 {
				out.RecentViolations = append(out.RecentViolations, c)
			}
		}
		out.Leaders = append(out.Leaders, Leader{
			ID: p.ID.String(), Name: p.Name, Icon: p.Icon, Color: p.Color, Nature: p.Nature,
			Streak: stats.Summary.Streak, BestStreak: stats.Summary.BestStreak,
		})
	}
	slices.SortFunc(out.RecentViolations, func(a, b Checkin) int {
		return b.CheckedAt.Compare(a.CheckedAt)
	})
	if len(out.RecentViolations) > 8 {
		out.RecentViolations = out.RecentViolations[:8]
	}
	slices.SortFunc(out.Leaders, func(a, b Leader) int {
		if c := b.Streak - a.Streak; c != 0 {
			return c
		}
		return b.BestStreak - a.BestStreak
	})
	if len(out.Leaders) > 5 {
		out.Leaders = out.Leaders[:5]
	}

	// Lifetime and monthly tallies, split by nature in one query each: good
	// check-ins are the achievement number, bad check-ins are lapses (slips).
	if err := s.db.sql.QueryRowContext(ctx,
		`SELECT COALESCE(SUM(p.nature = 'good'), 0), COALESCE(SUM(p.nature = 'bad'), 0)
		 FROM checkins k JOIN projects p ON p.id = k.project_id
		 WHERE k.project_id IN (`+placeholders+`)`, idArgs...,
	).Scan(&out.Totals.Checkins, &out.Totals.Slips); err != nil {
		return OverviewStats{}, fmt.Errorf("overview totals: %w", err)
	}
	monthStart := MonthStart(today)
	if err := s.db.sql.QueryRowContext(ctx,
		`SELECT COALESCE(SUM(p.nature = 'good'), 0), COALESCE(SUM(p.nature = 'bad'), 0)
		 FROM checkins k JOIN projects p ON p.id = k.project_id
		 WHERE k.local_date >= ? AND k.project_id IN (`+placeholders+`)`,
		append([]any{monthStart}, idArgs...)...,
	).Scan(&out.Totals.MonthCheckins, &out.Totals.MonthSlips); err != nil {
		return OverviewStats{}, fmt.Errorf("overview month: %w", err)
	}

	// 56 days of activity, one query; the 8-week trend is derived from it. The
	// heat counts good-habit check-ins; lapses ride along as a separate series.
	from := AddDays(today, -55)
	rows, err := s.db.sql.QueryContext(ctx,
		`SELECT k.local_date,
			COALESCE(SUM(p.nature = 'good'), 0),
			COALESCE(SUM(CASE WHEN p.nature = 'good' THEN k.value ELSE 0 END), 0),
			COALESCE(SUM(p.nature = 'bad'), 0)
		 FROM checkins k JOIN projects p ON p.id = k.project_id
		 WHERE k.local_date >= ? AND k.local_date <= ? AND k.project_id IN (`+placeholders+`)
		 GROUP BY k.local_date ORDER BY k.local_date`,
		append([]any{from, today}, idArgs...)...)
	if err != nil {
		return OverviewStats{}, fmt.Errorf("overview activity: %w", err)
	}
	byDate := map[string]DayActivity{}
	for rows.Next() {
		var d DayActivity
		if err := rows.Scan(&d.Date, &d.Count, &d.Value, &d.Slips); err != nil {
			_ = rows.Close()
			return OverviewStats{}, fmt.Errorf("overview activity: %w", err)
		}
		byDate[d.Date] = d
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return OverviewStats{}, fmt.Errorf("overview activity: %w", err)
	}
	for d := from; d <= today; d = AddDays(d, 1) {
		agg := byDate[d]
		out.Activity = append(out.Activity, DayActivity{Date: d, Count: agg.Count, Value: agg.Value, Slips: agg.Slips})
	}
	thisWeek := WeekStart(today)
	for i := 7; i >= 0; i-- {
		ws := AddDays(thisWeek, -7*i)
		count, slips := 0, 0
		for d := ws; d <= AddDays(ws, 6) && d <= today; d = AddDays(d, 1) {
			count += byDate[d].Count
			slips += byDate[d].Slips
		}
		out.Trend = append(out.Trend, WeekCount{WeekStart: ws, Count: count, Slips: slips})
	}

	// Category distribution of good-habit check-ins over the last 30 days.
	// Uncategorized projects roll up into one bucket with an empty id.
	catFrom := AddDays(today, -29)
	catRows, err := s.db.sql.QueryContext(ctx,
		`SELECT COALESCE(c.id, ''), COALESCE(c.name, '未分类'), COALESCE(c.icon, '🗂️'), COALESCE(c.color, 'blue'), COUNT(*)
		 FROM checkins k
		 JOIN projects p ON p.id = k.project_id
		 LEFT JOIN categories c ON c.id = p.category_id
		 WHERE k.local_date >= ? AND p.nature = 'good' AND k.project_id IN (`+placeholders+`)
		 GROUP BY c.id ORDER BY COUNT(*) DESC`,
		append([]any{catFrom}, idArgs...)...)
	if err != nil {
		return OverviewStats{}, fmt.Errorf("overview categories: %w", err)
	}
	defer func() { _ = catRows.Close() }()
	for catRows.Next() {
		var cc CategoryCount
		if err := catRows.Scan(&cc.ID, &cc.Name, &cc.Icon, &cc.Color, &cc.Count); err != nil {
			return OverviewStats{}, fmt.Errorf("overview categories: %w", err)
		}
		out.Categories = append(out.Categories, cc)
	}
	return out, catRows.Err()
}

// ExportData is a full backup of the database, the payload of GET /export.
type ExportData struct {
	ExportedAt time.Time  `json:"exportedAt"`
	Categories []Category `json:"categories"`
	Projects   []Project  `json:"projects"`
	Checkins   []Checkin  `json:"checkins"`
	Skips      []Skip     `json:"skips"`
}

// Exporter is the backup contract; *DB implements it.
type Exporter interface {
	Dump(ctx context.Context) (ExportData, error)
}

var _ Exporter = (*DB)(nil)

// Dump reads every row, for backups. Check-ins come back in instant order.
func (d *DB) Dump(ctx context.Context) (ExportData, error) {
	out := ExportData{ExportedAt: d.now().UTC()}
	var err error
	out.Categories, err = d.Categories().List(ctx)
	if err != nil {
		return ExportData{}, err
	}
	out.Projects, err = d.Projects().List(ctx, ProjectQuery{IncludeArchived: true})
	if err != nil {
		return ExportData{}, err
	}

	rows, err := d.sql.QueryContext(ctx, `SELECT `+checkinSelect+` FROM checkins ORDER BY checked_at, id`)
	if err != nil {
		return ExportData{}, fmt.Errorf("dump checkins: %w", err)
	}
	out.Checkins = []Checkin{}
	for rows.Next() {
		c, err := scanCheckin(rows)
		if err != nil {
			_ = rows.Close()
			return ExportData{}, fmt.Errorf("dump checkins: %w", err)
		}
		out.Checkins = append(out.Checkins, c)
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return ExportData{}, fmt.Errorf("dump checkins: %w", err)
	}

	// Photos travel in the backup but not in bulk API reads. Load them in one
	// pass and attach them by id rather than selecting the payload for every
	// row (a 400 KB text column would dominate the dump's memory profile).
	photoRows, err := d.sql.QueryContext(ctx, `SELECT id, photo FROM checkins WHERE length(photo) > 0`)
	if err != nil {
		return ExportData{}, fmt.Errorf("dump photos: %w", err)
	}
	photos := map[string]string{}
	for photoRows.Next() {
		var id, photo string
		if err := photoRows.Scan(&id, &photo); err != nil {
			_ = photoRows.Close()
			return ExportData{}, fmt.Errorf("dump photos: %w", err)
		}
		photos[id] = photo
	}
	_ = photoRows.Close()
	if err := photoRows.Err(); err != nil {
		return ExportData{}, fmt.Errorf("dump photos: %w", err)
	}
	for i := range out.Checkins {
		out.Checkins[i].Photo = photos[out.Checkins[i].ID.String()]
	}

	skipRows, err := d.sql.QueryContext(ctx, `SELECT id, project_id, skip_date, reason, created_at FROM skips ORDER BY skip_date`)
	if err != nil {
		return ExportData{}, fmt.Errorf("dump skips: %w", err)
	}
	defer func() { _ = skipRows.Close() }()
	out.Skips = []Skip{}
	for skipRows.Next() {
		var sk Skip
		var id, pid string
		var createdAt int64
		if err := skipRows.Scan(&id, &pid, &sk.Date, &sk.Reason, &createdAt); err != nil {
			return ExportData{}, fmt.Errorf("dump skips: %w", err)
		}
		sk.ID, _ = uuid.Parse(id)
		sk.ProjectID, _ = uuid.Parse(pid)
		sk.CreatedAt = fromMillis(createdAt)
		out.Skips = append(out.Skips, sk)
	}
	return out, skipRows.Err()
}
