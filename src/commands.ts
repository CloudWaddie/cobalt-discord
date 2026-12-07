import { ApplicationIntegrationType, InteractionContextType, SlashCommandBuilder } from 'discord.js';

export const commands = [
  new SlashCommandBuilder().setName('download').setDescription('Download media from a link')
    .addStringOption(option => option.setName('url').setDescription('Link to the media').setRequired(true).setMaxLength(2048))
    .addStringOption(option => option.setName('mode').setDescription('What to download').addChoices(
      { name: 'Auto', value: 'auto' }, { name: 'Audio only', value: 'audio' }, { name: 'Muted video', value: 'mute' },
    ))
    .addStringOption(option => option.setName('quality').setDescription('Preferred video quality').addChoices(
      { name: 'Best available', value: 'max' },
      ...['4320', '2160', '1440', '1080', '720', '480', '360', '240', '144'].map(value => ({ name: `${value}p`, value })),
    )),
  new SlashCommandBuilder().setName('stats').setDescription('View download statistics for this server'),
  new SlashCommandBuilder().setName('admin').setDescription('Bot operator commands')
    .addSubcommand(command => command.setName('stats').setDescription('View totals and errors across all servers'))
    .addSubcommand(command => command.setName('status').setDescription('Check Cobalt availability and bot uptime')),
  new SlashCommandBuilder().setName('help').setDescription('See how to use Cobalt downloads'),
].map(command => {
  const contexts = [InteractionContextType.Guild];
  if (command.name === 'download' || command.name === 'help') {
    contexts.push(InteractionContextType.BotDM, InteractionContextType.PrivateChannel);
  }
  return command.setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
    .setContexts(...contexts);
});
