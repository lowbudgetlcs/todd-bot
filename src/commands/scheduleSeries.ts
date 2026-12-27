import { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import { runScheduling, whenOptions } from '../scheduling.ts';

export const data = whenOptions(
  new SlashCommandBuilder()
    .setName('schedule-series')
    .setDescription('Set the date and time of a series'),
);

export const execute = (interaction: ChatInputCommandInteraction, currentEventGroupId: number | null) =>
  runScheduling(interaction, currentEventGroupId, 'schedule');
