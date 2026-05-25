require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  StringSelectMenuBuilder
} = require("discord.js");

const config = require("./config.json");
const youtubeStatePath = path.join(__dirname, "youtube-state.json");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages
  ]
});

function hasPlaceholder(value) {
  return !value || value.startsWith("ID_") || value.startsWith("wklej_");
}

function canBotManageRole(guild, role) {
  const botMember = guild.members.me;
  return botMember?.permissions.has(PermissionFlagsBits.ManageRoles) && role.editable;
}

function explainDiscordError(error) {
  if (error?.code === 50013) {
    return "The bot is missing permissions. Check Manage Roles/Manage Channels and make sure the bot role is higher than the role it should manage.";
  }

  if (error?.code === 50001) {
    return "The bot cannot access the configured channel or category.";
  }

  if (error?.rawError?.message) {
    return error.rawError.message;
  }

  return error?.message ?? "Unknown error.";
}

const commands = [
  new SlashCommandBuilder()
    .setName("ticket-panel")
    .setDescription("Sends the ticket creation panel.")
    .addStringOption((option) =>
      option
        .setName("title")
        .setDescription("Custom panel title.")
        .setRequired(false)
        .setMaxLength(256)
    )
    .addStringOption((option) =>
      option
        .setName("description")
        .setDescription("Custom panel text.")
        .setRequired(false)
        .setMaxLength(4000)
    )
    .addStringOption((option) =>
      option
        .setName("footer")
        .setDescription("Custom panel footer.")
        .setRequired(false)
        .setMaxLength(2048)
    )
    .addStringOption((option) =>
      option
        .setName("placeholder")
        .setDescription("Custom dropdown placeholder text.")
        .setRequired(false)
        .setMaxLength(100)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  new SlashCommandBuilder()
    .setName("add")
    .setDescription("Adds a player to the clan by giving a role.")
    .addUserOption((option) =>
      option
        .setName("user")
        .setDescription("The player you want to add.")
        .setRequired(true)
    )
    .addRoleOption((option) =>
      option
        .setName("role")
        .setDescription("Role to give. If empty, the bot uses the default clan role.")
        .setRequired(false)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
  new SlashCommandBuilder()
    .setName("play")
    .setDescription("Announces that an admin will play a game at a specific time.")
    .addStringOption((option) =>
      option
        .setName("when")
        .setDescription("Time or date, for example today 8 PM.")
        .setRequired(true)
    )
    .addStringOption((option) =>
      option
        .setName("game")
        .setDescription("The game you will play.")
        .setRequired(true)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
].map((command) => command.toJSON());

function fillTemplate(template, memberOrUser, guild) {
  const user = memberOrUser.user ?? memberOrUser;

  return template
    .replaceAll("{user}", `<@${user.id}>`)
    .replaceAll("{userTag}", user.tag)
    .replaceAll("{server}", guild.name)
    .replaceAll("{memberCount}", String(guild.memberCount));
}

function buildTicketPanel(overrides = {}) {
  const footerText = overrides.footer ?? config.ticketPanelFooterText;
  const thumbnailUrl = config.ticketPanelThumbnailUrl;
  const placeholder = overrides.placeholder ?? config.ticketPanelSelectPlaceholder ?? "Choose ticket category";

  const embed = new EmbedBuilder()
    .setColor(config.embedColor)
    .setTitle(overrides.title ?? config.ticketPanelTitle)
    .setDescription(overrides.description ?? config.ticketPanelDescription);

  if (footerText) {
    embed.setFooter({ text: footerText });
  }

  if (thumbnailUrl && !hasPlaceholder(thumbnailUrl)) {
    embed.setThumbnail(thumbnailUrl);
  }

  const ticketCategories = config.ticketCategories ?? [
    {
      label: "Application",
      value: "application",
      description: "Create an application ticket.",
      channelPrefix: "application"
    },
    {
      label: "Help",
      value: "help",
      description: "Create a help ticket.",
      channelPrefix: "help"
    }
  ];

  const row = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("ticket:create")
      .setPlaceholder(placeholder)
      .addOptions(
        ticketCategories.map((category) => ({
          label: category.label,
          value: category.value,
          description: category.description
        }))
      )
  );

  return { embeds: [embed], components: [row] };
}

function decodeXml(value) {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", "\"")
    .replaceAll("&#39;", "'");
}

function readYoutubeState() {
  if (!fs.existsSync(youtubeStatePath)) {
    return {};
  }

  try {
    return JSON.parse(fs.readFileSync(youtubeStatePath, "utf8"));
  } catch {
    return {};
  }
}

function writeYoutubeState(state) {
  fs.writeFileSync(youtubeStatePath, JSON.stringify(state, null, 2));
}

function parseYoutubeFeed(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((entryMatch) => {
    const entry = entryMatch[1];
    const videoId = entry.match(/<yt:videoId>(.*?)<\/yt:videoId>/)?.[1];
    const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1];
    const author = entry.match(/<name>([\s\S]*?)<\/name>/)?.[1];
    const published = entry.match(/<published>(.*?)<\/published>/)?.[1];

    return {
      videoId,
      title: title ? decodeXml(title) : "New video",
      author: author ? decodeXml(author) : "YouTube",
      published,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      thumbnailUrl: `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`
    };
  }).filter((video) => video.videoId);
}

async function checkYoutubeVideos(announceNewVideos = true) {
  if (hasPlaceholder(config.youtubeChannelId) || hasPlaceholder(config.youtubeNotifyChannelId)) {
    return;
  }

  const response = await fetch(
    `https://www.youtube.com/feeds/videos.xml?channel_id=${config.youtubeChannelId}`
  );

  if (!response.ok) {
    throw new Error(`YouTube returned status ${response.status}`);
  }

  const videos = parseYoutubeFeed(await response.text());
  const newestVideo = videos[0];

  if (!newestVideo) {
    return;
  }

  const state = readYoutubeState();

  if (!state.lastYoutubeVideoId) {
    writeYoutubeState({ lastYoutubeVideoId: newestVideo.videoId });
    return;
  }

  if (state.lastYoutubeVideoId === newestVideo.videoId) {
    return;
  }

  const knownVideoIndex = videos.findIndex((video) => video.videoId === state.lastYoutubeVideoId);
  const newVideos = videos
    .slice(0, knownVideoIndex === -1 ? videos.length : knownVideoIndex)
    .filter(Boolean);

  writeYoutubeState({ lastYoutubeVideoId: newestVideo.videoId });

  if (!announceNewVideos || newVideos.length === 0) {
    return;
  }

  const notifyChannel = client.channels.cache.get(config.youtubeNotifyChannelId)
    ?? await client.channels.fetch(config.youtubeNotifyChannelId).catch(() => null);

  if (!notifyChannel?.isTextBased()) {
    return;
  }

  for (const video of newVideos.reverse()) {
    const publishedTimestamp = video.published
      ? Math.floor(new Date(video.published).getTime() / 1000)
      : null;

    const embed = new EmbedBuilder()
      .setColor(config.youtubeEmbedColor ?? "#ff0033")
      .setAuthor({ name: video.author })
      .setTitle(video.title)
      .setURL(video.url)
      .setDescription(`A new video just dropped.\n\n[Watch on YouTube](${video.url})`)
      .setImage(video.thumbnailUrl)
      .addFields(
        { name: "Channel", value: video.author, inline: true },
        { name: "Published", value: publishedTimestamp ? `<t:${publishedTimestamp}:R>` : "Just now", inline: true }
      )
      .setFooter({ text: "YouTube notification" })
      .setTimestamp();

    await notifyChannel.send({
      content: config.youtubeMentionRoleId && !hasPlaceholder(config.youtubeMentionRoleId)
        ? `<@&${config.youtubeMentionRoleId}>`
        : undefined,
      embeds: [embed]
    });
  }
}

function startYoutubeWatcher() {
  if (hasPlaceholder(config.youtubeChannelId) || hasPlaceholder(config.youtubeNotifyChannelId)) {
    console.log("YouTube watcher is disabled - fill youtubeChannelId and youtubeNotifyChannelId in config.json.");
    return;
  }

  const minutes = Number(config.youtubeCheckEveryMinutes) || 5;

  checkYoutubeVideos(false).catch((error) => {
    console.error("YouTube check error:", error);
  });

  setInterval(() => {
    checkYoutubeVideos(true).catch((error) => {
      console.error("YouTube check error:", error);
    });
  }, minutes * 60 * 1000);
}

async function registerCommands() {
  const missingEnv = ["DISCORD_TOKEN", "CLIENT_ID", "GUILD_ID"].filter(
    (key) => !process.env[key]
  );

  if (missingEnv.length > 0) {
    throw new Error(`Missing values in .env: ${missingEnv.join(", ")}`);
  }

  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);

  await rest.put(
    Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
    { body: commands }
  );
}

function getTicketCategory(value) {
  const categories = config.ticketCategories ?? [];
  return categories.find((category) => category.value === value) ?? {
    label: "Ticket",
    value: "ticket",
    channelPrefix: "ticket"
  };
}

function cleanChannelName(value) {
  return value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 90);
}

async function createTicket(interaction, selectedCategoryValue = "ticket") {
  const guild = interaction.guild;
  const member = interaction.member;
  const ticketCategory = getTicketCategory(selectedCategoryValue);
  const category = guild.channels.cache.get(config.ticketCategoryId);
  const staffRole = guild.roles.cache.get(config.ticketStaffRoleId);

  if (!category || category.type !== ChannelType.GuildCategory) {
    await interaction.reply({
      content: "In `config.json`, set `ticketCategoryId` to a category ID, not a text channel ID.",
      ephemeral: true
    });
    return;
  }

  if (!staffRole) {
    await interaction.reply({
      content: "Could not find the support role from `ticketStaffRoleId` in `config.json`.",
      ephemeral: true
    });
    return;
  }

  const existing = guild.channels.cache.find(
    (channel) =>
      channel.type === ChannelType.GuildText &&
      channel.topic === `ticket-owner:${member.id};ticket-type:${ticketCategory.value}`
  );

  if (existing) {
    await interaction.reply({
      content: `You already have an open ticket: ${existing}`,
      ephemeral: true
    });
    return;
  }

  const ticketChannel = await guild.channels.create({
    name: cleanChannelName(`${ticketCategory.channelPrefix}-${member.user.username}`),
    type: ChannelType.GuildText,
    parent: category.id,
    topic: `ticket-owner:${member.id};ticket-type:${ticketCategory.value}`,
    permissionOverwrites: [
      {
        id: guild.roles.everyone.id,
        deny: [PermissionFlagsBits.ViewChannel]
      },
      {
        id: member.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory
        ]
      },
      {
        id: staffRole.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.ManageChannels
        ]
      }
    ]
  });

  const embed = new EmbedBuilder()
    .setColor(config.embedColor)
    .setTitle("Ticket Opened")
    .setDescription(`${member}, describe your issue. Staff will reply soon.`)
    .addFields(
      { name: "Category", value: ticketCategory.label, inline: true },
      { name: "Created By", value: `${member}`, inline: true },
      { name: "Status", value: "Open", inline: true }
    )
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("ticket:close")
      .setLabel("Close Ticket")
      .setStyle(ButtonStyle.Danger)
  );

  await ticketChannel.send({
    content: `${staffRole}`,
    embeds: [embed],
    components: [row]
  });

  await interaction.reply({
    content: `Ticket created: ${ticketChannel}`,
    ephemeral: true
  });
}

async function closeTicket(interaction) {
  const channel = interaction.channel;

  if (!channel.topic?.startsWith("ticket-owner:")) {
    await interaction.reply({
      content: "This button only works inside ticket channels.",
      ephemeral: true
    });
    return;
  }

  await interaction.reply("This ticket will be closed in 5 seconds.");
  setTimeout(() => channel.delete().catch(() => null), 5000);
}

async function handleAddCommand(interaction) {
  const user = interaction.options.getUser("user", true);
  const selectedRole = interaction.options.getRole("role");
  const roleId = selectedRole?.id ?? config.defaultClanRoleId;
  const role = interaction.guild.roles.cache.get(roleId);

  if (hasPlaceholder(roleId) || !role) {
    await interaction.reply({
      content: "Role not found. Check `defaultClanRoleId` in the config or choose a role in the command.",
      ephemeral: true
    });
    return;
  }

  const member = await interaction.guild.members.fetch(user.id).catch(() => null);

  if (!member) {
    await interaction.reply({
      content: "I cannot find this player on the server.",
      ephemeral: true
    });
    return;
  }

  if (!canBotManageRole(interaction.guild, role)) {
    await interaction.reply({
      content: `I cannot give the ${role} role. Give the bot Manage Roles and move the bot role above this role.`,
      ephemeral: true
    });
    return;
  }

  await member.roles.add(role);

  const embed = new EmbedBuilder()
    .setColor(config.embedColor)
    .setTitle("Player Added to the Clan")
    .setThumbnail(user.displayAvatarURL({ size: 128 }))
    .addFields(
      { name: "Player", value: `${member}\n\`${user.tag}\``, inline: true },
      { name: "Role", value: `${role}`, inline: true },
      { name: "Added By", value: `${interaction.user}`, inline: true }
    )
    .setFooter({ text: `Player ID: ${user.id}` })
    .setTimestamp();

  if (interaction.channelId === config.addCommandChannelId) {
    await interaction.reply({ embeds: [embed] });
  } else {
    const logChannel = interaction.guild.channels.cache.get(config.addCommandChannelId);

    if (!hasPlaceholder(config.addCommandChannelId) && logChannel?.isTextBased()) {
      await logChannel.send({ embeds: [embed] });
    }

    await interaction.reply({
      content: `Added ${member} to the clan and gave the ${role} role.`,
      ephemeral: true
    });
  }
}

async function handlePlayCommand(interaction) {
  const when = interaction.options.getString("when", true);
  const game = interaction.options.getString("game", true);

  const embed = new EmbedBuilder()
    .setColor(config.embedColor)
    .setTitle("Game Session")
    .setDescription(`${interaction.user} will be playing and is inviting everyone to join.`)
    .addFields(
      { name: "When", value: when, inline: true },
      { name: "Game", value: game, inline: true },
      { name: "Admin", value: `${interaction.user}`, inline: true }
    )
    .setThumbnail(interaction.user.displayAvatarURL({ size: 128 }))
    .setTimestamp();

  await interaction.channel.send({
    content: "@everyone",
    embeds: [embed],
    allowedMentions: { parse: ["everyone"] }
  });

  await interaction.reply({
    content: "Game session announcement sent.",
    ephemeral: true
  });
}

client.once(Events.ClientReady, async () => {
  await registerCommands();
  startYoutubeWatcher();
  console.log(`Logged in as ${client.user.tag}`);
});

client.on(Events.GuildMemberAdd, async (member) => {
  const channel = member.guild.channels.cache.get(config.welcomeChannelId);
  if (!channel?.isTextBased()) return;

  const embed = new EmbedBuilder()
    .setColor(config.embedColor)
    .setTitle("New Member")
    .setDescription(fillTemplate(config.welcomeMessage, member, member.guild))
    .setThumbnail(member.user.displayAvatarURL({ size: 128 }))
    .setFooter({ text: `You are member #${member.guild.memberCount}.` })
    .setTimestamp();

  await channel.send({ embeds: [embed] });
});

client.on(Events.GuildMemberRemove, async (member) => {
  const channel = member.guild.channels.cache.get(config.leaveChannelId);
  if (!channel?.isTextBased()) return;

  const embed = new EmbedBuilder()
    .setColor("#eb5757")
    .setTitle("Member Left")
    .setDescription(fillTemplate(config.leaveMessage, member, member.guild))
    .setThumbnail(member.user.displayAvatarURL({ size: 128 }))
    .setTimestamp();

  await channel.send({ embeds: [embed] });
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === "ticket-panel") {
        await interaction.reply(buildTicketPanel({
          title: interaction.options.getString("title"),
          description: interaction.options.getString("description"),
          footer: interaction.options.getString("footer"),
          placeholder: interaction.options.getString("placeholder")
        }));
      }

      if (interaction.commandName === "add") {
        await handleAddCommand(interaction);
      }

      if (interaction.commandName === "play") {
        await handlePlayCommand(interaction);
      }
    }

    if (interaction.isStringSelectMenu()) {
      if (interaction.customId === "ticket:create") {
        await createTicket(interaction, interaction.values[0]);
      }
    }

    if (interaction.isButton()) {
      if (interaction.customId === "ticket:close") {
        await closeTicket(interaction);
      }
    }
  } catch (error) {
    console.error(error);

    const response = {
      content: `Something went wrong: ${explainDiscordError(error)}`,
      ephemeral: true
    };

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(response).catch(() => null);
    } else {
      await interaction.reply(response).catch(() => null);
    }
  }
});

client.login(process.env.DISCORD_TOKEN);
