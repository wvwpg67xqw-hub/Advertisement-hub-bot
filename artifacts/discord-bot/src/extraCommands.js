const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} = require('discord.js');

const STAFF_GUILD_ID =
  process.env.STAFF_GUILD_ID;

// YOUR BREAK REQUEST CHANNEL
const BREAK_REQUEST_CHANNEL_ID =
  '1502595936952516709';

const MAIN_BREAK_ROLE_ID =
  '1502596275521060884';

const STAFF_BREAK_ROLE_ID =
  '1502596491745693758';

module.exports = [

  // ─────────────────────────────────────────────
  // /request-break
  // ─────────────────────────────────────────────
  {
    data: new SlashCommandBuilder()
      .setName('request-break')
      .setDescription('Request a break')
      .addStringOption(option =>
        option
          .setName('reason')
          .setDescription('Reason for break')
          .setRequired(true)
      ),

    async execute(interaction, db, utils, client) {

      const reason =
        interaction.options.getString('reason');

      const embed = new EmbedBuilder()
        .setColor(0x5865F2)
        .setTitle('📩 Break Request')
        .setDescription(
          `### Staff Member\n` +
          `${interaction.user}\n\n` +

          `### Reason\n` +
          `${reason}`
        )
        .setFooter({
          text: `User ID: ${interaction.user.id}`
        })
        .setTimestamp();

      const row = new ActionRowBuilder()
        .addComponents(

          new ButtonBuilder()
            .setCustomId(
              `break_accept_${interaction.user.id}`
            )
            .setLabel('Accept')
            .setStyle(ButtonStyle.Success),

          new ButtonBuilder()
            .setCustomId(
              `break_deny_${interaction.user.id}`
            )
            .setLabel('Deny')
            .setStyle(ButtonStyle.Danger)
        );

      // SEND TO BREAK REQUEST CHANNEL
      const channel =
        await client.channels
          .fetch(BREAK_REQUEST_CHANNEL_ID)
          .catch(() => null);

      if (!channel) {
        return interaction.reply({
          content:
            '❌ Break request channel not found.',
          ephemeral: true
        });
      }

      await channel.send({
        embeds: [embed],
        components: [row]
      });

      await interaction.reply({
        content:
          '✅ Your break request was submitted.',
        ephemeral: true
      });
    }
  }

];