import { ButtonInteraction } from "discord.js";
import { parseButtonData } from "../button.ts";
import { refuseIfNotAllowed } from "../permissions.ts";
import log from "loglevel";

const logger = log.getLogger("cancelFlow");
logger.setLevel("info");

export async function handleCancel(interaction: ButtonInteraction) {
  try {
    const data = parseButtonData(interaction.customId);
    logger.info(`handleCancel called with data: ${JSON.stringify(data)}`);

    if (await refuseIfNotAllowed(interaction, data)) return;

    // Delete the ephemeral confirmation message
    await interaction.deferUpdate();
    await interaction.deleteReply();
  } catch (error) {
    logger.error(error);
    try {
      await interaction.reply({
        content: "There was an error while cancelling.",
        ephemeral: true,
      });
    } catch {
      // ignore if the reply already exists
    }
  }
}