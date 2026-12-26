import { useMemo } from 'react'
import { useApp } from '../hooks/useApp'
import { navigate } from '../hooks/useNow'
import { addDays, formatDayCN, parseDay } from '../lib/date'
import { formatValue } from '../lib/format'
import { Donut, Heatmap, ProgressRing, Sparkline, TrendBars } from './charts'
import { AlertIcon, ChartIcon, CheckIcon, FlameIcon, LayersIcon, LinkIcon, SealMark, TargetIcon, TrophyIcon } from './icons'
import { EmptyState, NatureBadge, RecordBadges, StatTile } from './ui'
import type { HeatCell } from '../api/types'

/**
 * Weekly-review delta helpers. `higherIsGood` flips the tone: more check-ins
 * is a win, more lapses is a warning — the arrow direction alone must not
 * decide the colour.
 */
function recapTone(more: number, higherIsGood: boolean): 'good' | 'bad' | 'flat' {
  if (more === 0) return 'flat'
  return (more > 0) === higherIsGood ? 'good' : 'bad'
}

function recapDelta(more: number): string {
  if (more === 0) return '持平'
  return more > 0 ? `+${more}` : `${more}`
}

/**
 * The dashboard: a hero panel with the day's ring and a 7-day sparkline,
 * six stat tiles (two carrying their own sparklines), then paired chart
 * panels — activity heatmap beside the weekly trend, category donut beside
 * the streak leaderboard. Cross-project charts wear the calm brand celadon;
 * only the category donut uses entity inks, each with a labelled legend.
 */
export function StatsView() {
  const { overview, today, projects } = useApp()

  // Memoized so chart props keep stable identities across renders, and all
  // hooks stay above the early return below.
  const activityCells = useMemo<HeatCell[]>(
    () =>
      overview.activity.map((d) => ({
        date: d.date,
        value: d.count,
        count: d.count,
        status: d.count > 0 ? 'done' : d.date === today ? 'pending' : 'none',
      })),
    [overview.activity, today],
  )
  const last14 = useMemo(() => overview.activity.slice(-14).map((d) => d.count), [overview.activity])
  const last7 = useMemo(() => overview.activity.slice(-7), [overview.activity])
  const last7Counts = useMemo(() => last7.map((d) => d.count), [last7])
  const weekTotal = useMemo(() => last7.reduce((sum, d) => sum + d.count, 0), [last7])
  // Month-to-date series for the "本月打卡" tile: the 14-day series under
  // "总打卡" is about recent activity, not the month.
  const monthSpark = useMemo(
    () =>
      overview.activity
        .filter((day) => day.date.slice(0, 7) === today.slice(0, 7))
        .map((day) => day.count),
    [overview.activity, today],
  )
  // Month-to-date lapse series for the 破戒次数 tile, mirroring monthSpark.
  const monthSlipsSpark = useMemo(
    () =>
      overview.activity
        .filter((day) => day.date.slice(0, 7) === today.slice(0, 7))
        .map((day) => day.slips),
    [overview.activity, today],
  )
  const slices = useMemo(
    () =>
      overview.categories.map((c) => ({
        key: c.id || 'none',
        label: c.name,
        icon: c.icon,
        color: c.color,
        value: c.count,
      })),
    [overview.categories],
  )
  const catTotal = useMemo(() => slices.reduce((sum, s) => sum + s.value, 0), [slices])
  const trendBars = useMemo(
    () =>
      overview.trend.map((week) => ({
        key: week.weekStart,
        start: week.weekStart,
        // The API names the week by its Monday; the tooltip wants the range.
        end: addDays(week.weekStart, 6),
        value: week.count,
        target: 0,
        status: week.count > 0 ? ('done' as const) : ('none' as const),
      })),
    [overview.trend],
  )
  // The lapse counterpart of the weekly trend: one bar per week of bad-habit
  // slips. Slipped weeks wear the missed shape (grey — a lapse is a record,
  // not an app failure, so red stays out of the chart); clean weeks sit flat.
  const slipBars = useMemo(
    () =>
      overview.trend.map((week) => ({
        key: week.weekStart,
        start: week.weekStart,
        end: addDays(week.weekStart, 6),
        value: week.slips,
        target: 0,
        status: week.slips > 0 ? ('missed' as const) : ('done' as const),
      })),
    [overview.trend],
  )
  // The weekly review compares the two newest trend bars: the last bar is
  // this week (partial, up to today), the one before it is last week. Both
  // zero means there is no story worth telling, so the card stays hidden.
  const weekRecap = useMemo(() => {
    const bars = overview.trend
    if (bars.length < 2) return null
    const cur = bars[bars.length - 1]
    const prev = bars[bars.length - 2]
    if (cur === undefined || prev === undefined) return null
    if (cur.count === 0 && prev.count === 0 && cur.slips === 0 && prev.slips === 0) return null
    return { cur, prev }
  }, [overview.trend])
  const maxCount = Math.max(1, ...overview.activity.map((d) => d.count))
  // The ring is the build block's completion: good habits only. Guarding and
  // slipped roll up the abstention block and ride along as text, never as
  // dilution of the ring.
  const goodObligations = overview.today.done + overview.today.pending + overview.today.skipped + overview.today.due
  const pct = Math.round((overview.today.done / Math.max(1, goodObligations)) * 100)
  const heatStats = useMemo(() => {
    const days = overview.activity
    const total = days.reduce((sum, day) => sum + day.count, 0)
    const best = days.reduce((top, day) => Math.max(top, day.count), 0)
    return {
      activeDays: days.filter((day) => day.count > 0).length,
      average: days.length === 0 ? 0 : total / days.length,
      best,
    }
  }, [overview.activity])

  if (overview.totals.activeProjects === 0) {
    return (
      <div className="view">
        <h1 className="view-title">统计</h1>
        <EmptyState
          icon={<ChartIcon size={30} />}
          title="还没有可统计的项目"
          message="创建项目并开始打卡后，这里会出现趋势和热力图。"
        />
      </div>
    )
  }

  return (
    <div className="view stats">
      <h1 className="view-title">统计</h1>

      <section className="stats-hero" aria-label="今日完成">
        <span className="hero-mark" aria-hidden="true">
          <SealMark size={190} />
        </span>
        <ProgressRing value={overview.today.done} max={Math.max(1, goodObligations)} size={116} stroke={9}>
          <span className="ring-big">{pct}%</span>
        </ProgressRing>
        <div className="stats-hero-text">
          <strong>
            今日完成 {overview.today.done}/{goodObligations}
          </strong>
          <span>
            {overview.today.pending > 0 ? `${overview.today.pending} 个待打卡` : '全部完成，漂亮'}
            {overview.today.skipped > 0 ? ` · ${overview.today.skipped} 个跳过` : ''}
            {overview.today.due > 0 ? ` · ${overview.today.due} 个到点` : ''}
            {overview.today.guarding > 0 ? ` · ${overview.today.guarding} 个守戒中` : ''}
            {overview.today.slipped > 0 ? ` · ${overview.today.slipped} 个破戒` : ''}
          </span>
          <span className="stats-hero-date">{formatDayCN(today)}</span>
        </div>
        <div className="hero-spark">
          <Sparkline values={last7Counts} width={132} height={42} label="近 7 天打卡次数" />
          <span>近 7 天 · {weekTotal} 次</span>
        </div>
      </section>

      <section className="stat-grid" aria-label="总览">
        <StatTile label="总打卡" value={overview.totals.checkins} icon={<CheckIcon size={14} />} sub="好习惯 · 次" spark={last14} />
        <StatTile label="本月打卡" value={overview.totals.monthCheckins} icon={<FlameIcon size={14} />} sub="好习惯 · 次" spark={monthSpark} />
        <StatTile label="最佳连续" value={overview.totals.bestStreak} icon={<TrophyIcon size={14} />} sub="个周期" />
        <StatTile label="活跃项目" value={overview.totals.activeProjects} icon={<LayersIcon size={14} />} sub="个" />
        <StatTile
          label="破戒次数"
          value={overview.totals.slips}
          icon={<AlertIcon size={14} />}
          sub={`坏习惯 · 本月 ${overview.totals.monthSlips} 次`}
          spark={monthSlipsSpark}
        />
        <StatTile
          label="连带未兑现"
          value={overview.totals.postViolations}
          icon={<LinkIcon size={14} />}
          sub={
            overview.totals.postReqs > 0
              ? `已兑现 ${overview.totals.postReqs - overview.totals.postViolations}/${overview.totals.postReqs}`
              : '还没有后置承诺'
          }
        />
      </section>

      {weekRecap !== null ? (
        // The weekly review narrates the trend instead of leaving the user to
        // read the bars: check-ins up is good, lapses up is a warning.
        <section className="panel week-recap" aria-label="每周回顾">
          <h2 className="section-head">
            <TargetIcon size={15} /> 每周回顾
            <span className="section-hint">本周至今 · 对比上周</span>
          </h2>
          <div className="recap-grid">
            <div className="recap-row">
              <span className="recap-label">打卡</span>
              <span className="recap-val">
                {weekRecap.cur.count}
                <small>次 · 本周至今</small>
              </span>
              <span className="recap-prev">上周 {weekRecap.prev.count} 次</span>
              <span className="recap-delta" data-tone={recapTone(weekRecap.cur.count - weekRecap.prev.count, true)}>
                {recapDelta(weekRecap.cur.count - weekRecap.prev.count)}
              </span>
            </div>
            <div className="recap-row">
              <span className="recap-label">破戒</span>
              <span className="recap-val">
                {weekRecap.cur.slips}
                <small>次 · 本周至今</small>
              </span>
              <span className="recap-prev">上周 {weekRecap.prev.slips} 次</span>
              <span className="recap-delta" data-tone={recapTone(weekRecap.cur.slips - weekRecap.prev.slips, false)}>
                {recapDelta(weekRecap.cur.slips - weekRecap.prev.slips)}
              </span>
            </div>
          </div>
        </section>
      ) : null}

      <div className="stats-cols">
        <section className="panel chart-panel" aria-label="活动热力图">
          <h2 className="section-head">
            <ChartIcon size={15} /> 全部活动
            <span className="section-hint">最近 8 周 · 每天好习惯打卡</span>
          </h2>
          <div className="heat-layout">
            <Heatmap cells={activityCells} color="brand" dailyTarget={maxCount} unit=" 次" />
            <aside className="heat-aside" aria-label="活动摘要">
              <span className="heat-fact">
                <strong>{heatStats.activeDays}</strong>
                <small>活跃天数</small>
              </span>
              <span className="heat-fact">
                <strong>{heatStats.average.toFixed(1)}</strong>
                <small>日均次数</small>
              </span>
              <span className="heat-fact">
                <strong>{heatStats.best}</strong>
                <small>单日最多</small>
              </span>
            </aside>
          </div>
        </section>

        <section className="panel chart-panel" aria-label="每周趋势">
          <h2 className="section-head">
            <TargetIcon size={15} /> 每周趋势
            <span className="section-hint">最近 8 周好习惯打卡</span>
          </h2>
          <TrendBars
            bars={trendBars}
            color="brand"
            unit="次"
            labelFor={(bar) => {
              const d = parseDay(bar.start)
              return d === null ? '' : `${d.getMonth() + 1}/${d.getDate()}`
            }}
          />
        </section>
      </div>

      {/* The lapse story rides below the build story: the 守戒 block gets its
          own trend instead of hiding inside the good-habit charts. Grey bars
          keep the failure colour (red) reserved for live failure states. */}
      {overview.totals.slips > 0 ? (
        <section className="detail-section panel chart-panel lapses-panel" aria-label="破戒趋势">
          <h2 className="section-head">
            <AlertIcon size={15} /> 破戒趋势
            <span className="section-hint">最近 8 周 · 坏习惯破戒次数</span>
          </h2>
          <TrendBars
            bars={slipBars}
            color="brand"
            unit="次"
            nature="bad"
            labelFor={(bar) => {
              const d = parseDay(bar.start)
              return d === null ? '' : `${d.getMonth() + 1}/${d.getDate()}`
            }}
          />
          <p className="sheet-note">误记的破戒可在对应项目详情页撤销；补卡不会抹掉已发生的破戒。</p>
        </section>
      ) : null}

      <div className="stats-cols">
        {slices.length > 0 ? (
          <section className="panel chart-panel" aria-label="分类分布">
            <h2 className="section-head">
              <LayersIcon size={15} /> 分类分布
              <span className="section-hint">最近 30 天 · 好习惯</span>
            </h2>
            <div className="donut-row">
              <Donut slices={slices} centerLabel="次" />
              <ul className="donut-legend">
                {slices.map((s) => (
                  <li key={s.key} data-ink={s.color}>
                    <span className="donut-dot" aria-hidden="true" />
                    <span className="donut-name">
                      <span aria-hidden="true">{s.icon}</span> {s.label}
                    </span>
                    <span className="donut-val">{s.value}</span>
                    <span className="donut-pct">{catTotal > 0 ? Math.round((s.value / catTotal) * 100) : 0}%</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : null}

        {overview.leaders.length > 0 ? (
          <section className="panel chart-panel" aria-label="连续排行">
            <h2 className="section-head">
              <FlameIcon size={15} /> 连续排行
            </h2>
            <ul className="leaders">
              {overview.leaders.map((leader, index) => (
                <li key={leader.id}>
                  <button
                    type="button"
                    className="leader"
                    data-ink={leader.color}
                    onClick={() => navigate(`#project/${leader.id}`)}
                  >
                    <span className="leader-rank" data-top={index < 3 ? 'true' : undefined}>
                      {index + 1}
                    </span>
                    <span className="leader-icon" aria-hidden="true">
                      {leader.icon}
                    </span>
                    <span className="leader-name">
                      {leader.name}
                      <NatureBadge nature={leader.nature} />
                    </span>
                    <span className="leader-streak" title={leader.nature === 'bad' ? `坚持 ${leader.streak} 个周期` : `连续 ${leader.streak} 个周期`}>
                      {/* The guard badge mirrors ProjectCard: a clean run of an
                          abstention habit is guarded, not set on fire. */}
                      {leader.nature === 'bad' ? '🛡' : '🔥'} {leader.streak}
                      <span className="leader-best">最佳 {leader.bestStreak}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      {overview.violations > 0 || overview.totals.postViolations > 0 ? (
        <section className="detail-section panel chart-panel violations-panel" aria-label="关联违规">
          <h2 className="section-head">
            <AlertIcon size={15} /> 关联违规
            <span className="section-hint">
              {overview.violations} 次前置 · {overview.totals.postViolations} 次连带
            </span>
          </h2>
          <ul className="record-list">
            {overview.recentViolations.map((c) => {
              const p = projects.find((x) => x.id === c.projectId)
              const names = (ids: string[]) => ids.map((id) => projects.find((x) => x.id === id)?.name ?? id).join('、')
              return (
                <li key={c.id} className="record">
                  <span className="record-value">
                    <span aria-hidden="true">{p?.icon}</span> {p?.name ?? c.projectId}
                  </span>
                  <span className="record-meta">
                    {formatDayCN(c.localDate)}
                    {c.unmet.length > 0 ? ` · 前置未满足：${names(c.unmet)}` : ''}
                    {c.postUnmet.length > 0 ? ` · 连带未兑现：${names(c.postUnmet)}` : ''}
                  </span>
                  {c.postUnmet.length > 0 ? (
                    <span className="rec-badge" data-kind="post">连带</span>
                  ) : null}
                  <RecordBadges backfilled={c.backfilled} violated={c.violated} />
                </li>
              )
            })}
          </ul>
          <p className="sheet-note">补卡对应项目到同一天后，前置/连带违规会自动消除。</p>
        </section>
      ) : null}

      <p className="stats-foot">数值为 {formatValue(overview.totals.checkins)} 次打卡的累计 · 统计随每次打卡实时更新</p>
    </div>
  )
}
