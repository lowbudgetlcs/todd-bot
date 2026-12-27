import { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import { runScheduling } from '../scheduling.ts';

export const data = new SlashCommandBuilder()
  .setName('unschedule-series')
  .setDescription('Clear the date and time of a scheduled series');

export const execute = (interaction: ChatInputCommandInteraction, currentEventGroupId: number | null) =>
  runScheduling(interaction, currentEventGroupId, 'unschedule');
