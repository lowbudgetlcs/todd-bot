import {
  ActionRowBuilder,
  ChatInputCommandInteraction,
  ComponentType,
  EmbedBuilder,
  escapeMarkdown,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuInteraction,
} from 'discord.js';
import { getEvents, getEventWithTeams, getRoster } from '../dennys.ts';
import type { Roster } from '../dennys.ts';
import { runGuarded, safeDefer } from '../interactionSafety.ts';

type Player = Roster['players'][number];

/** Five starters plus two, for subs or players swapping mid-series. */
const MAX_MULTI_PLAYERS = 7;
/** Discord rejects a dropdown with more options than this. */
const MAX_OPTIONS = 25;

// Dennys has no Riot ID field yet (dennys#243). Player names are Riot IDs by
// convention only, so one that is not is listed without a link.
const hasRiotId = (player: Player) => /^[^#]+#[^#]+$/.test(player.name);

const playerUrl = (player: Player) =>
  `https://op.gg/lol/summoners/na/${player.name.split('#').map(part => encodeURIComponent(part.trim())).join('-')}`;

export const multiUrl = (players: Player[]) =>
  `https://op.gg/lol/multisearch/na?summoners=${encodeURIComponent(players.map(p => p.name).join(','))}`;

export function describeRoster(players: Player[]): string {
  const linkable = players.filter(hasRiotId);
  return [
    ...(linkable.length ? [`**[Team OP.GG multi](${multiUrl(linkable)})**`, ''] : []),
    ...players.map(player =>
      hasRiotId(player)
        ? `[${escapeMarkdown(player.name)}](${playerUrl(player)})`
        : `${escapeMarkdown(player.name)} (no Riot ID on file)`,
    ),
  ].join('\n');
}

const dropdown = (
  customId: string,
  placeholder: string,
  options: { id: number; name: string }[],
  max = 1,
) =>
  new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .setMaxValues(Math.min(max, options.length))
      .addOptions(
        options.slice(0, MAX_OPTIONS).map(({ id, name }) => ({ label: name, value: String(id) })),
      ),
  );

export const data = new SlashCommandBuilder()
  .setName('roster')
  .setDescription("Show a team's players with their OP.GG links");

export async function execute(
  interaction: ChatInputCommandInteraction,
  currentEventGroupId: number | null,
) {
  if (!(await safeDefer(interaction, { ephemeral: true }))) return;

  if (currentEventGroupId === null) {
    await interaction.editReply('Event group ID is not set. Please create a dev ticket.');
    return;
  }
  const divisions = await getEvents(currentEventGroupId);
  if (!divisions.length) {
    await interaction.editReply('No divisions found.');
    return;
  }

  const message = await interaction.editReply({
    content: 'Select a division:',
    components: [dropdown('roster_division', 'Select a Division', divisions)],
  });

  let divisionId = 0;
  let players: Player[] = [];

  const showTeams = async (i: StringSelectMenuInteraction) => {
    divisionId = Number(i.values[0]);
    const { name, teams } = await getEventWithTeams(divisionId);
    await i.editReply(
      teams.length
        ? {
            content: `**${name}**: select a team:`,
            components: [dropdown('roster_team', 'Select a Team', teams)],
          }
        : { content: 'No teams found for the selected division.', components: [] },
    );
  };

  const showRoster = async (i: StringSelectMenuInteraction) => {
    const roster = await getRoster(Number(i.values[0]), divisionId);
    players = roster.players.filter(hasRiotId);
    await i.editReply({
      content: '',
      embeds: [
        new EmbedBuilder()
          .setTitle(roster.name)
          .setDescription(describeRoster(roster.players) || 'No players on this roster.'),
      ],
      components: players.length
        ? [dropdown('roster_multi', 'Pick players for a custom multi', players, MAX_MULTI_PLAYERS)]
        : [],
    });
  };

  const showMulti = async (i: StringSelectMenuInteraction) => {
    const picked = players.filter(player => i.values.includes(String(player.id)));
    const names = picked.map(player => escapeMarkdown(player.name)).join(', ');
    // The roster and its dropdown stay up, so another set can be picked.
    await i.editReply({ content: `**[Custom OP.GG multi](<${multiUrl(picked)}>)**: ${names}` });
  };

  const steps: Record<string, (i: StringSelectMenuInteraction) => Promise<void>> = {
    roster_division: showTeams,
    roster_team: showRoster,
    roster_multi: showMulti,
  };

  // The message is ephemeral, so only the person who ran the command can use it.
  message
    .createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: 5 * 60 * 1000,
    })
    .on('collect', i =>
      runGuarded(i, i.customId, async () => {
        if (await safeDefer(i, { update: true })) await steps[i.customId](i);
      }),
    );
}
