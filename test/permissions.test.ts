import { describe, it, expect, vi } from 'vitest';
import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { config } from '../src/config.ts';
import { createButtonData } from '../src/buttons/button.ts';
import { getButtonHandler } from '../src/buttons/handlers.ts';
import { refuseIfNotAllowed } from '../src/buttons/permissions.ts';

const CAPTAIN = '123456789012345678';
const ENEMY_CAPTAIN = '223456789012345678';
const OUTSIDER = '999999999999999999';
const DEV = config.DEV_TEAM_ROLE_ID;

const dataFor = (tag: string) =>
  createButtonData(tag, CAPTAIN, {
    enemyCaptainId: ENEMY_CAPTAIN,
    divisionId: 7,
    team1Id: 11,
    team2Id: 22,
    seriesId: 756,
    stage: 'REGULAR_SEASON',
  });

/** `roles` is a manager for a cached guild and an array of ids otherwise. */
const click = (userId: string, roles: unknown = [], permission = 0n, tag = 'report_result') => ({
  customId: dataFor(tag).serialize(),
  user: { id: userId },
  member: { roles },
  memberPermissions: new PermissionsBitField(permission),
  reply: vi.fn(async () => {}),
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const refused = (i: any) => refuseIfNotAllowed(i, dataFor('report_result'));

describe('refuseIfNotAllowed', () => {
  it.each([
    ['the captain who started it', click(CAPTAIN)],
    ['the enemy captain', click(ENEMY_CAPTAIN)],
    ['a dev', click(OUTSIDER, { cache: new Map([[DEV, {}]]) })],
    ['a dev in an uncached guild', click(OUTSIDER, [DEV])],
    ['a server admin', click(OUTSIDER, [], PermissionFlagsBits.Administrator)],
  ])('lets %s through', async (_who, interaction) => {
    expect(await refused(interaction)).toBe(false);
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it.each([
    ['no roles', click(OUTSIDER)],
    ['another role', click(OUTSIDER, { cache: new Map([['1', {}]]) })],
    ['a lesser permission', click(OUTSIDER, [], PermissionFlagsBits.ManageMessages)],
  ])('refuses an outsider with %s', async (_what, interaction) => {
    expect(await refused(interaction)).toBe(true);
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
  });
});

describe('every series button', () => {
  it.each([
    'generate_another',
    'generate_another_confirm',
    'regenerate_confirm',
    'switch_sides',
    'cancel_flow',
    'report_result',
    'report_custom',
    'report_team1_won',
    'report_team2_won',
    'code_not_working',
    'play_custom',
    'play_custom_confirm',
  ])('%s refuses an outsider and acknowledges a dev', async tag => {
    const ack = new Error('stop here');
    const run = async (roles: string[]) => {
      const interaction = {
        ...click(OUTSIDER, roles, 0n, tag),
        isRepliable: () => true,
        isMessageComponent: () => true,
        // Failing the acknowledgement stops the handler before any network call.
        deferReply: vi.fn().mockRejectedValue(ack),
        deferUpdate: vi.fn().mockRejectedValue(ack),
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await getButtonHandler(tag)!(interaction as any);
      return interaction.deferReply.mock.calls.length + interaction.deferUpdate.mock.calls.length;
    };
    expect(await run([])).toBe(0);
    expect(await run([DEV])).toBe(1);
  });
});
