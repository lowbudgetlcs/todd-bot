import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  escapeMarkdown,
  MessageComponentInteraction,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import {
  clearSeriesSchedule,
  findSeriesForTeams,
  getEvents,
  getEventWithTeams,
  scheduleSeries,
} from './dennys.ts';
import type { EventWithTeams, Series } from './dennys.ts';
import { discordTime, easternShort, parseEasternInput } from './easternTime.ts';
import { runGuarded, safeDefer } from './interactionSafety.ts';

type Mode = 'schedule' | 'reschedule' | 'unschedule';

export const whenOptions = (command: SlashCommandBuilder) =>
  command
    .addStringOption(option =>
      option.setName('date').setDescription('Month/day, like 10/13').setRequired(true),
    )
    .addStringOption(option =>
      option.setName('time').setDescription('Eastern time, like 8:00 PM').setRequired(true),
    );

const dropdown = (
  customId: string,
  placeholder: string,
  options: { label: string; value: string }[],
  selected?: string,
) =>
  new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .addOptions(options.map(option => ({ ...option, default: option.value === selected }))),
  );

const timeOf = (series: Series) => (series.scheduledAt ? new Date(series.scheduledAt) : null);

/**
 * The shared flow behind the three scheduling commands: division, then teams and
 * stage, then confirm. Everything up to Confirm is private to the captain; the
 * result is posted publicly, and staff react to that post.
 */
export async function runScheduling(
  interaction: ChatInputCommandInteraction,
  currentEventGroupId: number | null,
  mode: Mode,
) {
  if (!(await safeDefer(interaction, { ephemeral: true }))) return;

  if (currentEventGroupId === null) {
    await interaction.editReply('Event group ID is not set. Please create a dev ticket.');
    return;
  }

  let at: Date | null = null;
  if (mode !== 'unschedule') {
    const parsed = parseEasternInput(
      interaction.options.getString('date', true),
      interaction.options.getString('time', true),
    );
    if (typeof parsed === 'string') {
      await interaction.editReply(parsed);
      return;
    }
    at = parsed;
  }

  const divisions = await getEvents(currentEventGroupId);
  if (!divisions.length) {
    await interaction.editReply('No divisions found.');
    return;
  }

  const message = await interaction.editReply({
    content: 'Select a division:',
    components: [
      dropdown(
        'schedule_division',
        'Select a Division',
        divisions.map(({ id, name }) => ({ label: name, value: String(id) })),
      ),
    ],
  });

  let division: EventWithTeams;
  let chosen: Series | undefined;
  const picked: Record<string, string | undefined> = {};

  const teamName = (id?: string) =>
    escapeMarkdown(division.teams.find(team => String(team.id) === id)?.name ?? '');
  const matchup = () =>
    `**${teamName(picked.schedule_team)}** vs **${teamName(picked.schedule_opponent)}**, ` +
    `${division.name}, ${picked.schedule_stage}`;

  const render = async (i: MessageComponentInteraction) => {
    const teams = division.teams.map(({ id, name }) => ({ label: name, value: String(id) }));
    const { schedule_team: team, schedule_opponent: opponent, schedule_stage: stage } = picked;
    const rows: ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>[] = [
      dropdown('schedule_team', 'Select a Team', teams, team),
      dropdown('schedule_opponent', 'Select the Opponent', teams, opponent),
      dropdown(
        'schedule_stage',
        'Select Stage',
        division.eventStages.map(name => ({ label: name, value: name })),
        stage,
      ),
    ];
    const show = (content: string) => i.editReply({ content, components: rows });

    chosen = undefined;
    if (!team || !opponent || !stage) {
      await show(`**${division.name}**: select both teams and the stage.`);
      return;
    }
    if (team === opponent) {
      await show('Pick two different teams.');
      return;
    }

    const open = await findSeriesForTeams(division.id, Number(team), Number(opponent), stage);
    const scheduled = open.filter(series => series.scheduledAt);
    const candidates = mode === 'schedule' ? open.filter(s => !s.scheduledAt) : scheduled;
    if (!open.length) {
      await show('Failed to find a matching series for these teams.');
      return;
    }
    if (!candidates.length) {
      await show(
        mode === 'schedule'
          ? `This series is already scheduled for ${discordTime(timeOf(open[0])!)}. ` +
              'Use `/reschedule-series` to change it.'
          : 'This series has no scheduled time. Use `/schedule-series` to set one.',
      );
      return;
    }

    // Two unscheduled series of the same length are interchangeable. Two scheduled
    // ones never are: the captain has to say which time they mean.
    const interchangeable =
      candidates.length === 1 ||
      (mode === 'schedule' && candidates.every(s => s.totalGames === candidates[0].totalGames));
    chosen =
      candidates.find(series => String(series.id) === picked.schedule_series) ??
      (interchangeable ? candidates[0] : undefined);
    if (!interchangeable) {
      rows.push(
        dropdown(
          'schedule_series',
          'Select which series',
          candidates.map(series => ({
            label:
              `Best of ${series.totalGames}` +
              (series.scheduledAt ? `, ${easternShort(timeOf(series)!)}` : ''),
            value: String(series.id),
          })),
          chosen && String(chosen.id),
        ),
      );
    }
    if (!chosen) {
      await show('These teams have more than one series in this stage. Pick one.');
      return;
    }

    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId('schedule_confirm')
          .setLabel('Confirm')
          .setStyle(ButtonStyle.Success),
      ),
    );
    const change = {
      schedule: () => `Schedule for ${discordTime(at!)}?`,
      reschedule: () => `Move from ${discordTime(timeOf(chosen!)!)} to ${discordTime(at!)}?`,
      unschedule: () => `Clear the time (${discordTime(timeOf(chosen!)!)})?`,
    }[mode]();
    // A repeat pairing: easy to book the second series when they meant to move the first.
    const other =
      mode === 'schedule' && scheduled.length
        ? `\nThese teams also have a series on ${discordTime(timeOf(scheduled[0])!)}. ` +
          'To move that one, use `/reschedule-series`.'
        : '';
    await show(`${matchup()}\n${change}${other}`);
  };

  const confirm = async (i: MessageComponentInteraction) => {
    const { id } = chosen!;
    const was = timeOf(chosen!);
    if (at) await scheduleSeries(id, at);
    else await clearSeriesSchedule(id);

    const result = {
      schedule: () => `is scheduled for ${discordTime(at!)}`,
      reschedule: () => `is rescheduled: ${discordTime(was!)} → ${discordTime(at!)}`,
      unschedule: () => `is no longer scheduled (was ${discordTime(was!)})`,
    }[mode]();
    await i.editReply({ content: 'Saved.', components: [] });
    await i.followUp({ content: `${matchup()} ${result}\nSet by <@${i.user.id}>` });
  };

  // The message is ephemeral, so only the person who ran the command can use it.
  const collector = message.createMessageComponentCollector({ time: 5 * 60 * 1000 });
  collector.on('collect', i => {
    // Before anything async, so a double click cannot save and post twice.
    if (i.customId === 'schedule_confirm') collector.stop();
    return runGuarded(i, i.customId, async () => {
      if (!(await safeDefer(i, { update: true }))) return;
      if (i.customId === 'schedule_confirm') {
        await confirm(i);
        return;
      }
      if (!i.isStringSelectMenu()) return;
      if (i.customId === 'schedule_division') {
        division = await getEventWithTeams(Number(i.values[0]));
        if (!division.teams.length || !division.eventStages.length) {
          await i.editReply({ content: 'This division has no teams or stages.', components: [] });
          return;
        }
      } else {
        // A series picked for other teams or another stage no longer applies.
        if (i.customId !== 'schedule_series') picked.schedule_series = undefined;
        picked[i.customId] = i.values[0];
      }
      await render(i);
    });
  });
}
