import { ButtonInteraction, PermissionFlagsBits } from 'discord.js';
import { config } from '../config.ts';
import type { ButtonData } from './button.ts';

export const isSeriesCaptain = (interaction: ButtonInteraction, data: ButtonData): boolean =>
  interaction.user.id === data.originalUserId ||
  interaction.user.id === data.seriesData.enemyCaptainId;

/** Server admins and the dev team, who may drive a series they are not playing in. */
function isStaff(interaction: ButtonInteraction): boolean {
  if (interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return true;
  const roles = interaction.member?.roles;
  if (!roles) return false;
  // discord.js hands back bare role ids when the guild is not in its cache.
  return Array.isArray(roles)
    ? roles.includes(config.DEV_TEAM_ROLE_ID)
    : roles.cache.has(config.DEV_TEAM_ROLE_ID);
}

/** Tells anyone who may not act on this series so, and returns true if it did. */
export async function refuseIfNotAllowed(
  interaction: ButtonInteraction,
  data: ButtonData,
): Promise<boolean> {
  if (isSeriesCaptain(interaction, data) || isStaff(interaction)) return false;
  await interaction.reply({
    content: 'Only the two captains in this series, admins and devs can use these buttons.',
    ephemeral: true,
  });
  return true;
}
