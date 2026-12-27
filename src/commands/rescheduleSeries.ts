import { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import { runScheduling, whenOptions } from '../scheduling.ts';

export const data = whenOptions(
  new SlashCommandBuilder()
    .setName('reschedule-series')
    .setDescription('Change the date and time of a scheduled series'),
);

export const execute = (interaction: ChatInputCommandInteraction, currentEventGroupId: number | null) =>
  runScheduling(interaction, currentEventGroupId, 'reschedule');
