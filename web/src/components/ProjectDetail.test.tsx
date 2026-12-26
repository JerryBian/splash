import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppProvider } from '../hooks/useApp'
import { stubFetch } from '../test/http'
import { invalidate } from '../lib/async'
import { makeBootstrap, makeProject, makeStatus, TEST_TODAY } from '../test/fixtures'
import { ProjectDetail } from './ProjectDetail'
import type { Project, ProjectStats } from '../api/types'

// The useLoaded cache is module-level; clear it so each test fetches fresh.
beforeEach(() => invalidate(''))

function makeStats(project = makeProject()): ProjectStats {
  return {
    project,
    summary: makeStatus(),
    totals: {
      checkins: 0, value: 0, activeDays: 0, done: 0, missed: 0, skipped: 0,
      completionRate: 0, onTimeRate: 0, onTimeCount: 0, lateCount: 0, backfilled: 0, violations: 0,
      postReqs: 0, postViolations: 0, commitmentRate: 0,
    },
    heatmap: [],
    periods: [],
    recent: [],
    skips: [],
    brokenCommitments: [],
  }
}

// A project that started years ago, so the calendar can step back past years.
const oldProject = makeProject({ startDate: '2024-01-01' })

function badStats(overrides: Partial<ProjectStats['summary']> = {}, recent: ProjectStats['recent'] = []) {
  const quit = makeProject({ id: 'p-quit', name: '不吸烟', nature: 'bad' })
  const stats = makeStats(quit)
  stats.summary = makeStatus(overrides)
  stats.totals = { ...stats.totals, checkins: recent.length }
  stats.recent = recent
  return { quit, stats }
}

function lapse(id: string, day: string, note?: string) {
  return {
    id, projectId: 'p-quit', value: 1, localDate: day, checkedAt: '', tzOffset: 0,
    note, backfilled: false, violated: false, hasPhoto: false, unmet: [], postUnmet: [], postPending: [],
    createdAt: '',
  }
}

function renderDetail(quit: Project, stats: ProjectStats) {
  stubFetch({
    '/api/v1/projects/p-quit/stats': stats,
    '/api/v1/projects/p-quit/checkins': { checkins: [] },
    '/api/v1/projects/p-quit/skips': { skips: [] },
  })
  return act(async () => {
    render(
      <AppProvider initial={makeBootstrap({ projects: [quit] })}>
        <ProjectDetail projectId="p-quit" />
      </AppProvider>,
    )
  })
}

describe('ProjectDetail history', () => {
  it('steps the calendar back to a past year and fetches that year', async () => {
    const fetchMock = stubFetch({
      '/api/v1/projects/p-1/stats': makeStats(oldProject),
      '/api/v1/projects/p-1/checkins': { checkins: [] },
      '/api/v1/projects/p-1/skips': { skips: [] },
    })
    await act(async () => {
      render(
        <AppProvider initial={makeBootstrap({ projects: [oldProject] })}>
          <ProjectDetail projectId="p-1" />
        </AppProvider>,
      )
    })

    expect(screen.getByText(`${TEST_TODAY.slice(0, 4)} 年 · 至今`)).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('上一年'))

    await waitFor(() => {
      const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('date=2025-12-31'))
      expect(call).toBeDefined()
    })
    expect(screen.getByText('2025 年')).toBeInTheDocument()
  })

  it('loads older records on demand', async () => {
    const recent = Array.from({ length: 30 }, (_, i) => ({
      id: `c${i}`,
      projectId: 'p-1',
      value: 1,
      localDate: `2026-11-${String(21 - Math.floor(i / 2)).padStart(2, '0')}`,
      checkedAt: '',
      tzOffset: 0,
      backfilled: false,
      violated: false,
      hasPhoto: false,
      unmet: [],
      postUnmet: [],
      postPending: [],
      createdAt: '',
    }))
    const stats = makeStats(oldProject)
    stats.recent = recent
    const fetchMock = stubFetch({
      '/api/v1/projects/p-1/stats': stats,
      '/api/v1/projects/p-1/checkins': { checkins: [] },
      '/api/v1/projects/p-1/skips': { skips: [] },
    })
    await act(async () => {
      render(
        <AppProvider initial={makeBootstrap({ projects: [oldProject] })}>
          <ProjectDetail projectId="p-1" />
        </AppProvider>,
      )
    })

    // 30 recent records means there may be older ones: the load-more button shows.
    await userEvent.click(screen.getByText('加载更早记录'))
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        (c) => String(c[0]).includes('/checkins') && String(c[0]).includes('to='),
      )
      expect(call).toBeDefined()
    })
  })

  it('shows postrequisite state, fulfilment rate and broken commitments', async () => {
    const sleep = makeProject({ id: 'p-sleep', name: '准时睡觉', icon: '😴' })
    const run = makeProject({ id: 'p-run', name: '跑步', postrequisites: ['p-sleep'] })
    const stats = makeStats(run)
    stats.summary = makeStatus({ status: 'done', value: 1, target: 1, pendingPosts: ['p-sleep'] })
    stats.totals = { ...stats.totals, postReqs: 2, postViolations: 1, commitmentRate: 0.5 }
    stats.recent = [
      {
        id: 'c1', projectId: 'p-run', value: 1, localDate: TEST_TODAY, checkedAt: '', tzOffset: 0,
        backfilled: false, violated: false, hasPhoto: false, unmet: [], postUnmet: [], postPending: ['p-sleep'],
        createdAt: '',
      },
    ]
    stats.brokenCommitments = [{ date: '2026-11-20', targetId: 'p-sleep' }]
    stubFetch({
      '/api/v1/projects/p-run/stats': stats,
      '/api/v1/projects/p-run/checkins': { checkins: [] },
      '/api/v1/projects/p-run/skips': { skips: [] },
    })
    await act(async () => {
      render(
        <AppProvider initial={makeBootstrap({ projects: [run, sleep] })}>
          <ProjectDetail projectId="p-run" />
        </AppProvider>,
      )
    })

    expect(screen.getByText('关联项目')).toBeInTheDocument()
    expect(screen.getByText('后置 · 我完成后这些也要完成')).toBeInTheDocument()
    expect(screen.getByText('今日待兑现')).toBeInTheDocument()
    expect(screen.getByText(/连带兑现 1\/2/)).toBeInTheDocument()
    expect(screen.getByText('连带未兑现')).toBeInTheDocument()
    expect(screen.getByText('未兑现：准时睡觉')).toBeInTheDocument()
    expect(screen.getAllByText(/准时睡觉/).length).toBeGreaterThan(0)
    expect(screen.getByText('待兑现')).toBeInTheDocument()
  })
})

describe('ProjectDetail mood track', () => {
  it('shows the moods recorded with check-ins, newest day first', async () => {
    const stats = makeStats(oldProject)
    stats.recent = [
      {
        id: 'c1', projectId: 'p-1', value: 1, localDate: TEST_TODAY, checkedAt: '', tzOffset: 0,
        mood: '😄', backfilled: false, violated: false, hasPhoto: false, unmet: [], postUnmet: [], postPending: [],
        createdAt: '',
      },
      {
        id: 'c2', projectId: 'p-1', value: 1, localDate: '2026-11-20', checkedAt: '', tzOffset: 0,
        mood: '😪', backfilled: false, violated: false, hasPhoto: false, unmet: [], postUnmet: [], postPending: [],
        createdAt: '',
      },
      // No mood recorded: this day must never appear as a gap.
      {
        id: 'c3', projectId: 'p-1', value: 1, localDate: '2026-11-19', checkedAt: '', tzOffset: 0,
        backfilled: false, violated: false, hasPhoto: false, unmet: [], postUnmet: [], postPending: [],
        createdAt: '',
      },
    ]
    stubFetch({
      '/api/v1/projects/p-1/stats': stats,
      '/api/v1/projects/p-1/checkins': { checkins: [] },
      '/api/v1/projects/p-1/skips': { skips: [] },
    })
    await act(async () => {
      render(
        <AppProvider initial={makeBootstrap({ projects: [oldProject] })}>
          <ProjectDetail projectId="p-1" />
        </AppProvider>,
      )
    })

    const region = screen.getByRole('region', { name: '心情轨迹' })
    expect(within(region).getByText('😄')).toBeInTheDocument()
    expect(within(region).getByText('😪')).toBeInTheDocument()
    // Two moods, two cells: the moodless day is absent, not padded.
    expect(region.querySelectorAll('.mood-cell')).toHaveLength(2)
  })

  it('stays hidden while no mood has been recorded', async () => {
    stubFetch({
      '/api/v1/projects/p-1/stats': makeStats(oldProject),
      '/api/v1/projects/p-1/checkins': { checkins: [] },
      '/api/v1/projects/p-1/skips': { skips: [] },
    })
    await act(async () => {
      render(
        <AppProvider initial={makeBootstrap({ projects: [oldProject] })}>
          <ProjectDetail projectId="p-1" />
        </AppProvider>,
      )
    })
    expect(screen.queryByRole('region', { name: '心情轨迹' })).not.toBeInTheDocument()
  })
})

describe('ProjectDetail lapse timeline', () => {
  it('shows lapse recency and the newest lapses with their notes', async () => {
    const { quit, stats } = badStats(
      { status: 'missed', lastLapseDate: '2026-11-20', daysSinceLapse: 1 },
      [lapse('c1', '2026-11-20', '饭后想提提神'), lapse('c2', '2026-11-10')],
    )
    await renderDetail(quit, stats)

    const region = screen.getByRole('region', { name: '破戒记录' })
    expect(screen.getByText(/上次破戒/)).toBeInTheDocument()
    expect(screen.getByText(/1 天前/)).toBeInTheDocument()
    expect(within(region).getByText('饭后想提提神')).toBeInTheDocument()
    // The note is the supplement field: it must never look lost, even when
    // the timeline shows the row.
    expect(within(region).getByText('没有写原因')).toBeInTheDocument()
  })

  it('marks today\'s lapse as the failure state', async () => {
    const { quit, stats } = badStats(
      { status: 'missed', lastLapseDate: TEST_TODAY, daysSinceLapse: 0 },
      [lapse('c1', TEST_TODAY, '熬夜赶工')],
    )
    await renderDetail(quit, stats)

    const line = screen.getByText('今天破戒了，明天重新守起。')
    expect(line).toHaveAttribute('data-today', 'true')
  })

  it('stays neutral for a habit that never lapsed', async () => {
    const { quit, stats } = badStats()
    await renderDetail(quit, stats)

    expect(screen.getByText('至今没有破戒记录，继续保持。')).toBeInTheDocument()
    expect(screen.getByText('还没有破戒')).toBeInTheDocument()
  })
})
