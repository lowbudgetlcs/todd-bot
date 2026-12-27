import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  EmbedBuilder,
  escapeMarkdown,
  SlashCommandBuilder,
} from 'discord.js';
import { getEvents, getEventWithTeams, getScheduledSeries } from '../dennys.ts';
import type { EventWithTeams, ScheduledSeries } from '../dennys.ts';
import { discordTime, easternDay, lblcsWeek } from '../easternTime.ts';
import { runGuarded, safeDefer } from '../interactionSafety.ts';

/** Discord allows 4096 characters. Leaves room for the "and N more" line. */
const MAX_LIST_LENGTH = 4000;

/** An exact name wins; otherwise anything containing what was typed. */
function matching<T extends { name: string }>(items: T[], typed: string): T[] {
  const wanted = typed.trim().toLowerCase();
  const exact = items.filter(item => item.name.toLowerCase() === wanted);
  return exact.length ? exact : items.filter(item => item.name.toLowerCase().includes(wanted));
}

/** Expects the order dennys returns: earliest first. */
export function describeWeek(series: ScheduledSeries[], divisions: EventWithTeams[]): string {
  const divisionNames = new Map(divisions.map(({ id, name }) => [id, name]));
  const teamNames = new Map(divisions.flatMap(d => d.teams.map(({ id, name }) => [id, name])));
  let text = '';
  let day = '';
  for (const [index, { eventId, teamIds, scheduledAt }] of series.entries()) {
    const at = new Date(scheduledAt);
    const teams = teamIds.map(id => escapeMarkdown(teamNames.get(id) ?? 'Unknown team'));
    const heading = easternDay(at) === day ? '' : `\n**${easternDay(at)}**\n`;
    const line = `${heading}${discordTime(at, 't')} ${teams.join(' vs ')} (${divisionNames.get(eventId) ?? 'Unknown division'})\n`;
    // shortcut: one embed holds about 50 series, page within the week if a season outgrows it
    if (text.length + line.length > MAX_LIST_LENGTH) {
      return `${text}\n…and ${series.length - index} more. Add a division or team to narrow it down.`;
    }
    text += line;
    day = easternDay(at);
  }
  return text.trim() || 'Nothing is scheduled this week.';
}

export const data = new SlashCommandBuilder()
  .setName('schedule')
  .setDescription("Show a week's scheduled series (Wednesday to Tuesday)")
  .addIntegerOption(option =>
    option
      .setName('offset')
      .setDescription('Weeks from now: 1 is next week, -1 is last week')
      .setMinValue(-52)
      .setMaxValue(52),
  )
  .addStringOption(option =>
    option.setName('division').setDescription('Only this division (part of the name is enough)'),
  )
  .addStringOption(option =>
    option.setName('team').setDescription('Only this team (part of the name is enough)'),
  );

export async function execute(
  interaction: ChatInputCommandInteraction,
  currentEventGroupId: number | null,
) {
  if (!(await safeDefer(interaction, { ephemeral: true }))) return;

  if (currentEventGroupId === null) {
    await interaction.editReply('Event group ID is not set. Please create a dev ticket.');
    return;
  }

  const typedDivision = interaction.options.getString('division');
  const typedTeam = interaction.options.getString('team');
  let offset = interaction.options.getInteger('offset') ?? 0;

  const all = await getEvents(currentEventGroupId);
  const wanted = typedDivision ? matching(all, typedDivision) : all;
  if (!wanted.length) {
    await interaction.editReply(
      `No division matches that. Divisions: ${all.map(({ name }) => name).join(', ') || 'none'}.`,
    );
    return;
  }
  const divisions = await Promise.all(wanted.map(({ id }) => getEventWithTeams(id)));
  const teams = typedTeam ? matching(divisions.flatMap(d => d.teams), typedTeam) : [];
  if (typedTeam && !teams.length) {
    await interaction.editReply('No team matches that.');
    return;
  }

  const page = async () => {
    const { from, to } = lblcsWeek(offset);
    const series = await getScheduledSeries(currentEventGroupId, {
      from,
      to,
      eventIds: typedDivision ? wanted.map(({ id }) => id) : [],
      anyTeamIds: teams.map(({ id }) => id),
    });
    const filters = [
      ...(typedDivision ? wanted : []).map(({ name }) => name),
      ...teams.map(({ name }) => name),
    ];
    return {
      embeds: [
        new EmbedBuilder()
          // `to` is the next Wednesday, so step back into Tuesday.
          .setTitle(`${easternDay(from)} to ${easternDay(new Date(to.getTime() - 1))}`)
          .setDescription(
            describeWeek(series.filter(({ status }) => status !== 'CANCELLED'), divisions),
          )
          .setFooter({
            text:
              'Days are Eastern. Times are your local time.' +
              (filters.length ? ` Showing: ${filters.join(', ')}`.slice(0, 1000) : ''),
          }),
      ],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId('schedule_previous')
            .setLabel('Previous')
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId('schedule_next')
            .setLabel('Next')
            .setStyle(ButtonStyle.Secondary),
        ),
      ],
    };
  };

  const message = await interaction.editReply(await page());
  message.createMessageComponentCollector({ time: 5 * 60 * 1000 }).on('collect', i =>
    runGuarded(i, i.customId, async () => {
      if (!(await safeDefer(i, { update: true }))) return;
      offset += i.customId === 'schedule_next' ? 1 : -1;
      await i.editReply(await page());
    }),
  );
}
