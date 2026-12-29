import { describe, it, expect, vi, beforeEach } from 'vitest';

const { getEvents, getEventWithTeams, getRoster } = vi.hoisted(() => ({
  getEvents: vi.fn(),
  getEventWithTeams: vi.fn(),
  getRoster: vi.fn(),
}));
vi.mock('../src/dennys.ts', () => ({ getEvents, getEventWithTeams, getRoster }));

const { describeRoster, execute, multiUrl } = await import('../src/commands/roster.ts');

const ann = { id: 1, name: 'Ann Bee#NA1' };
const korean = { id: 2, name: '대상혁#KR1' };
const plain = { id: 3, name: 'just a name' };

describe('roster links', () => {
  it('links each Riot ID and the whole team', () => {
    const text = describeRoster([ann, korean]);
    expect(text).toContain('(https://op.gg/lol/multisearch/na?summoners=Ann%20Bee%23NA1%2C');
    expect(text).toContain('[Ann Bee#NA1](https://op.gg/lol/summoners/na/Ann%20Bee-NA1)');
    expect(new URL(multiUrl([ann, korean])).searchParams.get('summoners')).toBe(
      'Ann Bee#NA1,대상혁#KR1',
    );
  });

  it('lists a name that is not a Riot ID without linking it', () => {
    expect(describeRoster([plain])).toBe('just a name (no Riot ID on file)');
    expect(describeRoster([ann, plain]).split('\n')[0]).not.toContain('just');
  });
});

/** Runs /roster and returns what each dropdown pick puts on screen. */
async function start(eventGroupId: number | null = 5) {
  let collect: (i: unknown) => Promise<void>;
  const collector = { on: vi.fn((_event: string, fn: typeof collect) => (collect = fn)) };
  const base = { isRepliable: () => true, isMessageComponent: () => true };
  const interaction = {
    ...base,
    deferReply: vi.fn(async () => {}),
    editReply: vi.fn(async (_payload: unknown) => ({
      createMessageComponentCollector: () => collector,
    })),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await execute(interaction as any, eventGroupId);
  const pick = async (customId: string, ...values: string[]) => {
    const editReply = vi.fn();
    await collect({ ...base, customId, values, deferUpdate: vi.fn(async () => {}), editReply });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return editReply.mock.calls[0][0] as any;
  };
  return { interaction, pick };
}

beforeEach(() => {
  getEvents.mockResolvedValue([{ id: 7, name: 'Economy' }]);
  getEventWithTeams.mockResolvedValue({ name: 'Economy', teams: [{ id: 11, name: 'Pancakes' }] });
  getRoster.mockResolvedValue({ id: 11, name: 'Pancakes', players: [ann, korean, plain] });
});

describe('/roster', () => {
  it('goes division, team, roster, custom multi, all in a private reply', async () => {
    const { interaction, pick } = await start();
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: 64 });

    expect((await pick('roster_division', '7')).components).toHaveLength(1);

    const roster = await pick('roster_team', '11');
    expect(getRoster).toHaveBeenCalledWith(11, 7);
    expect(roster.embeds[0].toJSON().title).toBe('Pancakes');
    // Only the two with a Riot ID can go in a multi.
    const menu = roster.components[0].toJSON().components[0];
    expect(menu.options.map((o: { value: string }) => o.value)).toEqual(['1', '2']);
    expect(menu.max_values).toBe(2);

    const multi = await pick('roster_multi', '2');
    expect(multi.content).toContain(multiUrl([korean]));
    expect(multi.content).not.toContain('Ann');
  });

  it('caps a custom multi at seven players', async () => {
    const players = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: `P${i}#NA1` }));
    getRoster.mockResolvedValue({ id: 11, name: 'Pancakes', players });
    const { pick } = await start();
    const roster = await pick('roster_team', '11');
    expect(roster.components[0].toJSON().components[0].max_values).toBe(7);
  });

  it('says so when the roster is empty', async () => {
    getRoster.mockResolvedValue({ id: 11, name: 'Pancakes', players: [] });
    const { pick } = await start();
    const roster = await pick('roster_team', '11');
    expect(roster.embeds[0].toJSON().description).toBe('No players on this roster.');
    expect(roster.components).toEqual([]);
  });

  it('stops when no event group is set', async () => {
    getEvents.mockClear();
    const { interaction } = await start(null);
    expect(getEvents).not.toHaveBeenCalled();
    expect(interaction.editReply).toHaveBeenCalledWith(expect.stringContaining('not set'));
  });
});
