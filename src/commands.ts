import {
  ApplicationCommandType, ApplicationIntegrationType, ContextMenuCommandBuilder, InteractionContextType,
  SlashCommandBuilder,
} from 'discord.js';

export const commands = [
  new SlashCommandBuilder().setName('download').setDescription('Download media from a link')
    .addStringOption(option => option.setName('url').setDescription('Link to the media').setRequired(true).setMaxLength(2048))
    .addStringOption(option => option.setName('mode').setDescription('What to download').addChoices(
      { name: 'Auto', value: 'auto' }, { name: 'Audio only', value: 'audio' }, { name: 'Muted video', value: 'mute' },
    ))
    .addStringOption(option => option.setName('quality').setDescription('Preferred video quality').addChoices(
      { name: 'Best available', value: 'max' },
      { name: 'Fit (largest that fits Discord or upload host)', value: 'fit' },
      ...['4320', '2160', '1440', '1080', '720', '480', '360', '240', '144'].map(value => ({ name: `${value}p`, value })),
    ))
    .addStringOption(option => option.setName('upload').setDescription('Upload to a file host so larger files still embed').addChoices(
      { name: 'Catbox (permanent)', value: 'catbox' },
      { name: 'Litterbox (72 hours)', value: 'litterbox' },
      { name: 'tmpfiles.org (60 minutes)', value: 'tmpfiles' },
    )),
  new ContextMenuCommandBuilder().setName('Download media').setType(ApplicationCommandType.Message),
  new SlashCommandBuilder().setName('stats').setDescription('View server or personal download statistics'),
  new SlashCommandBuilder().setName('admin').setDescription('Bot operator commands')
    .addSubcommand(command => command.setName('stats').setDescription('View bot-wide download totals and errors'))
    .addSubcommand(command => command.setName('status').setDescription('Check Cobalt availability and bot uptime'))
    .addSubcommand(command => command.setName('clear-errors').setDescription('Clear recorded error stats')
      .addStringOption(option => option.setName('code').setDescription('Only clear a specific error code (clears all if omitted)').setMaxLength(100))),
  new SlashCommandBuilder().setName('ida').setDescription('IDA license, patcher, and mirror links')
    .addSubcommand(command => command.setName('license').setDescription('Generate an IDA license file')
      .addStringOption(option => option.setName('variant').setDescription('License variant').addChoices(
        { name: '9.5', value: '9.5' }, { name: '9.2', value: '9.2' },
      ))
      .addStringOption(option => option.setName('name').setDescription('License owner name'))
      .addStringOption(option => option.setName('email').setDescription('License email')))
    .addSubcommand(command => command.setName('patch').setDescription('Patch an IDA binary')
      .addAttachmentOption(option => option.setName('file').setDescription('ida.dll/libida.so/etc.').setRequired(true)))
    .addSubcommand(command => command.setName('help').setDescription('Show mirrors and magnet links')),
  new SlashCommandBuilder().setName('ida2').setDescription('Generate an IDA license file (9.2 variant)'),
  new SlashCommandBuilder().setName('help').setDescription('See how to use Cobalt downloads'),
].map(command => command
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
  .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel));
