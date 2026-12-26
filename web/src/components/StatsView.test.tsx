import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AppProvider } from '../hooks/useApp'
import { makeBootstrap, makeOverview } from '../test/fixtures'
import { StatsView } from './StatsView'

describe('StatsView lapse story', () => {
  it('keeps the lapse panel hidden while nothing has lapsed', () => {
    render(
      <AppProvider initial={makeBootstrap()}>
        <StatsView />
      </AppProvider>,
    )
    expect(screen.queryByRole('region', { name: '破戒趋势' })).not.toBeInTheDocument()
  })

  it('charts weekly lapses once the record shows slips', () => {
    const overview = makeOverview({
      today: { ...makeOverview().today, guarding: 1, slipped: 1 },
      totals: { ...makeOverview().totals, slips: 3, monthSlips: 3 },
      trend: [
        { weekStart: '2026-11-09', count: 2, slips: 0 },
        { weekStart: '2026-11-16', count: 1, slips: 3 },
      ],
      activity: Array.from({ length: 7 }, (_, i) => ({
        date: `2026-11-${15 + i}`,
        count: 0,
        value: 0,
        slips: i === 6 ? 3 : 0,
      })),
    })
    render(
      <AppProvider initial={makeBootstrap({ overview })}>
        <StatsView />
      </AppProvider>,
    )

    expect(screen.getByRole('region', { name: '破戒趋势' })).toBeInTheDocument()
    expect(screen.getByText('最近 8 周 · 坏习惯破戒次数')).toBeInTheDocument()
    // The slipped week's bar carries the lapse verdict in its tooltip, read
    // through the bad-habit vocabulary (已破戒, not 缺失).
    expect(
      screen.getByRole('button', { name: '11月16日 – 11月22日：3 次 · 已破戒' }),
    ).toBeInTheDocument()
    // The hero text keeps the abstention counters out of the build ring.
    expect(screen.getByText(/1 个守戒中/)).toBeInTheDocument()
    expect(screen.getByText(/1 个破戒/)).toBeInTheDocument()
  })
})

describe('StatsView weekly review', () => {
  it('stays hidden without a week to compare', () => {
    render(
      <AppProvider initial={makeBootstrap()}>
        <StatsView />
      </AppProvider>,
    )
    expect(screen.queryByRole('region', { name: '每周回顾' })).not.toBeInTheDocument()
  })

  it('recaps this week against last week', () => {
    const overview = makeOverview({
      trend: [
        { weekStart: '2026-11-09', count: 4, slips: 1 },
        { weekStart: '2026-11-16', count: 6, slips: 0 },
      ],
    })
    render(
      <AppProvider initial={makeBootstrap({ overview })}>
        <StatsView />
      </AppProvider>,
    )
    const region = screen.getByRole('region', { name: '每周回顾' })
    // Check-ins up and lapses down are both wins: brand tone, not red.
    expect(within(region).getByText('+2')).toHaveAttribute('data-tone', 'good')
    expect(within(region).getByText('-1')).toHaveAttribute('data-tone', 'good')
    expect(within(region).getByText('上周 4 次')).toBeInTheDocument()
  })

  it('tones a worse week as a warning, not a failure', () => {
    const overview = makeOverview({
      trend: [
        { weekStart: '2026-11-09', count: 6, slips: 0 },
        { weekStart: '2026-11-16', count: 4, slips: 2 },
      ],
    })
    render(
      <AppProvider initial={makeBootstrap({ overview })}>
        <StatsView />
      </AppProvider>,
    )
    const region = screen.getByRole('region', { name: '每周回顾' })
    // Fewer check-ins and more lapses: amber warnings, red stays out.
    expect(within(region).getByText('-2')).toHaveAttribute('data-tone', 'bad')
    expect(within(region).getByText('+2')).toHaveAttribute('data-tone', 'bad')
  })
})

describe('StatsView leaderboard', () => {
  it('guards the streak of a bad habit on the leaderboard', () => {
    const overview = makeOverview({
      leaders: [
        { id: 'p-quit', name: '不吸烟', icon: '🚭', color: 'teal', nature: 'bad', streak: 4, bestStreak: 9 },
        { id: 'p-run', name: '晨跑', icon: '🏃', color: 'orange', nature: 'good', streak: 6, bestStreak: 6 },
      ],
    })
    render(
      <AppProvider initial={makeBootstrap({ overview })}>
        <StatsView />
      </AppProvider>,
    )

    // The badge mirrors ProjectCard: guarded, not fired.
    expect(screen.getByText('🛡 4')).toBeInTheDocument()
    expect(screen.getByText('🔥 6')).toBeInTheDocument()
  })
})
