/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const api = vi.hoisted(() => ({
  getEvents: vi.fn(),
  getEventWithTeams: vi.fn(),
  findSeriesForTeams: vi.fn(),
  scheduleSeries: vi.fn(),
  clearSeriesSchedule: vi.fn(),
  getScheduledSeries: vi.fn(),
}));
vi.mock('../src/dennys.ts', () => api);

const commands = {
  schedule: await import('../src/commands/scheduleSeries.ts'),
  reschedule: await import('../src/commands/rescheduleSeries.ts'),
  unschedule: await import('../src/commands/unscheduleSeries.ts'),
  list: await import('../src/commands/schedule.ts'),
};

const OLD = '2026-10-11T00:00:00Z';
const NEW = '2026-10-14T00:00:00Z';
const tag = (iso: string, style = 'F') => `<t:${Date.parse(iso) / 1000}:${style}>`;

const aSeries = (over = {}) => ({ id: 100, teamIds: [11, 12], totalGames: 3, scheduledAt: null, ...over });
const economy = {
  id: 7,
  name: 'Economy',
  eventStages: ['REGULAR_SEASON', 'PLAYOFFS'],
  teams: [
    { id: 11, name: 'Pancakes' },
    { id: 12, name: 'Waffles' },
  ],
};
const financial = { id: 8, name: 'Financial', eventStages: [], teams: [{ id: 21, name: 'Toast' }] };

async function run(command: keyof typeof commands, options: Record<string, unknown> = {}, group: number | null = 5) {
  let collect: (i: any) => Promise<void>;
  const stop = vi.fn();
  const get = (name: string) => options[name] ?? null;
  const editReply = vi.fn(async (_payload: any) => ({
    createMessageComponentCollector: () => ({ stop, on: (_e: string, fn: any) => (collect = fn) }),
  }));
  const base = { isRepliable: () => true, isMessageComponent: () => true, user: { id: '42' } };
  const interaction = {
    ...base,
    options: { getString: get, getInteger: get },
    deferReply: vi.fn(async () => {}),
    editReply,
  };
  await commands[command].execute(interaction as any, group);
  const press = async (customId: string, value?: string) => {
    const i = {
      ...base,
      customId,
      values: [value],
      isStringSelectMenu: () => value !== undefined,
      deferUpdate: vi.fn(async () => {}),
      editReply: vi.fn(),
      followUp: vi.fn(),
    };
    await collect(i);
    return { screen: i.editReply.mock.calls.at(-1)?.[0], posted: i.followUp.mock.calls[0]?.[0] };
  };
  const pickTeams = async () => {
    await press('schedule_division', '7');
    await press('schedule_team', '11');
    await press('schedule_opponent', '12');
    return (await press('schedule_stage', 'REGULAR_SEASON')).screen;
  };
  return { interaction, first: editReply.mock.calls[0][0], press, pickTeams, stop };
}

const ids = (screen: any): string[] =>
  screen.components.flatMap((row: any) => row.toJSON().components.map((c: any) => c.custom_id));
const when = { date: '10/13', time: '8:00 PM' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date('2026-10-09T12:00:00Z'), toFake: ['Date'] });
  api.getEvents.mockResolvedValue([economy, financial]);
  api.getEventWithTeams.mockImplementation(async id => (id === 7 ? economy : financial));
  api.getScheduledSeries.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

describe('scheduling a series', () => {
  it('schedules privately, then posts the result publicly', async () => {
    api.findSeriesForTeams.mockResolvedValue([aSeries()]);
    const { interaction, press, pickTeams, stop } = await run('schedule', when);
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: 64 });

    const screen = await pickTeams();
    expect(api.findSeriesForTeams).toHaveBeenCalledWith(7, 11, 12, 'REGULAR_SEASON');
    expect(screen.content).toContain(`Schedule for ${tag(NEW)}?`);
    expect(api.scheduleSeries).not.toHaveBeenCalled();

    const { posted } = await press('schedule_confirm');
    expect(api.scheduleSeries).toHaveBeenCalledWith(100, new Date(NEW));
    expect(stop).toHaveBeenCalled();
    expect(posted.content).toBe(
      `**Pancakes** vs **Waffles**, Economy, REGULAR_SEASON is scheduled for ${tag(NEW)}\nSet by <@42>`,
    );
    expect(posted.flags).toBeUndefined();
  });

  it('reschedules, showing old and new', async () => {
    api.findSeriesForTeams.mockResolvedValue([aSeries({ scheduledAt: OLD })]);
    const { press, pickTeams } = await run('reschedule', when);
    await pickTeams();
    const { posted } = await press('schedule_confirm');
    expect(api.scheduleSeries).toHaveBeenCalledWith(100, new Date(NEW));
    expect(posted.content).toContain(`${tag(OLD)} → ${tag(NEW)}`);
  });

  it('unschedules', async () => {
    api.findSeriesForTeams.mockResolvedValue([aSeries({ scheduledAt: OLD })]);
    const { press, pickTeams } = await run('unschedule');
    await pickTeams();
    const { posted } = await press('schedule_confirm');
    expect(api.clearSeriesSchedule).toHaveBeenCalledWith(100);
    expect(api.scheduleSeries).not.toHaveBeenCalled();
    expect(posted.content).toContain(`no longer scheduled (was ${tag(OLD)})`);
  });

  it('posts nothing publicly when dennys refuses', async () => {
    api.findSeriesForTeams.mockResolvedValue([aSeries()]);
    api.scheduleSeries.mockRejectedValue(new Error('409'));
    const { press, pickTeams } = await run('schedule', when);
    await pickTeams();
    expect((await press('schedule_confirm')).posted).toBeUndefined();
  });

  it.each([
    ['schedule', OLD, '/reschedule-series'],
    ['reschedule', null, '/schedule-series'],
    ['unschedule', null, '/schedule-series'],
  ] as const)('/%s-series points to the right command', async (command, scheduledAt, hint) => {
    api.findSeriesForTeams.mockResolvedValue([aSeries({ scheduledAt })]);
    const screen = await (await run(command, when)).pickTeams();
    expect(screen.content).toContain(hint);
    expect(ids(screen)).not.toContain('schedule_confirm');
  });

  it('asks which one when two series already have times', async () => {
    api.findSeriesForTeams.mockResolvedValue([
      aSeries({ scheduledAt: OLD }),
      aSeries({ id: 101, scheduledAt: '2026-10-18T00:00:00Z' }),
    ]);
    const { press, pickTeams } = await run('unschedule');
    const screen = await pickTeams();
    expect(ids(screen)).not.toContain('schedule_confirm');
    const labels = screen.components[3].toJSON().components[0].options.map((o: any) => o.label);
    expect(labels[0]).toMatch(/^Best of 3, Sat, Oct 10,? .*8:00\sPM ET$/);

    await press('schedule_series', '101');
    await press('schedule_confirm');
    expect(api.clearSeriesSchedule).toHaveBeenCalledWith(101);
  });

  it('warns when the pair already has another scheduled series', async () => {
    api.findSeriesForTeams.mockResolvedValue([aSeries({ scheduledAt: OLD }), aSeries({ id: 101 })]);
    const { press, pickTeams } = await run('schedule', when);
    expect((await pickTeams()).content).toContain(`also have a series on ${tag(OLD)}`);
    await press('schedule_confirm');
    expect(api.scheduleSeries).toHaveBeenCalledWith(101, new Date(NEW));
  });

  it('refuses a team against itself without asking dennys', async () => {
    const { press } = await run('schedule', when);
    await press('schedule_division', '7');
    await press('schedule_team', '11');
    await press('schedule_opponent', '11');
    const { screen } = await press('schedule_stage', 'PLAYOFFS');
    expect(screen.content).toBe('Pick two different teams.');
    expect(api.findSeriesForTeams).not.toHaveBeenCalled();
  });

  it('stops on a past time or a missing event group', async () => {
    expect((await run('schedule', { date: '10/8', time: '8 PM' })).first).toContain('in the past');
    expect((await run('schedule', when, null)).first).toContain('not set');
    expect(api.getEvents).not.toHaveBeenCalled();
  });
});

describe('/schedule', () => {
  const listed = (over = {}) => ({ ...aSeries(), eventId: 7, status: 'NOT_STARTED', scheduledAt: OLD, ...over });
  const text = (screen: any) => screen.embeds[0].toJSON().description as string;

  it('lists the current week by day, privately, without cancelled series', async () => {
    api.getScheduledSeries.mockResolvedValue([
      listed(),
      listed({ id: 101, status: 'CANCELLED', scheduledAt: '2026-10-12T00:00:00Z' }),
      listed({ id: 102, status: 'COMPLETE', scheduledAt: NEW }),
    ]);
    const { interaction, first } = await run('list');
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(api.getScheduledSeries).toHaveBeenCalledWith(5, {
      from: new Date('2026-10-07T04:00:00Z'),
      to: new Date('2026-10-14T04:00:00Z'),
      eventIds: [],
      anyTeamIds: [],
    });
    expect(text(first)).toBe(
      `**Saturday, October 10**\n${tag(OLD, 't')} Pancakes vs Waffles (Economy)\n\n` +
        `**Tuesday, October 13**\n${tag(NEW, 't')} Pancakes vs Waffles (Economy)`,
    );
    expect(first.embeds[0].toJSON().title).toBe('Wednesday, October 7 to Tuesday, October 13');
  });

  it('moves a week at a time from the offset', async () => {
    const { press } = await run('list', { offset: 1 });
    const from = () => api.getScheduledSeries.mock.calls.at(-1)![1].from.toISOString();
    expect(from()).toBe('2026-10-14T04:00:00.000Z');
    await press('schedule_next');
    expect(from()).toBe('2026-10-21T04:00:00.000Z');
    await press('schedule_previous');
    await press('schedule_previous');
    expect(from()).toBe('2026-10-07T04:00:00.000Z');
  });

  it('filters by part of a division or team name', async () => {
    await run('list', { division: 'econ', team: 'waff' });
    expect(api.getScheduledSeries.mock.calls[0][1]).toMatchObject({ eventIds: [7], anyTeamIds: [12] });
    expect((await run('list', { division: 'nope' })).first).toContain('Economy, Financial');
    expect((await run('list', { team: 'nope' })).first).toBe('No team matches that.');
  });

  it('fits a very busy week in one embed and says how many are left out', async () => {
    api.getScheduledSeries.mockResolvedValue(Array.from({ length: 200 }, (_, id) => listed({ id })));
    const description = text((await run('list')).first);
    const shown = description.match(/ vs /g)!.length;
    expect(description.length).toBeLessThanOrEqual(4096);
    expect(description).toContain(`and ${200 - shown} more`);
  });
});
