// ============================================================
// N.I.RP BOT — Codice completo in un unico file JavaScript
// Richiede: discord.js, Node.js 18+
// Variabili d'ambiente: DISCORD_BOT_TOKEN, CLIENT_ID
// ============================================================

import {
  Client, Collection, Events, GatewayIntentBits, REST, Routes,
  SlashCommandBuilder, PermissionFlagsBits, ChannelType,
  EmbedBuilder, Colors, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder,
} from "discord.js";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import pino from "pino";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, "../data");

// ── Logger ───────────────────────────────────────────────────────────────────
const logger = pino({ level: "info" });

// ── Costanti Globali ──────────────────────────────────────────────────────────
const STAFF_ROLE_ID        = "1508056259335688262";
const CITTADINO_ROLE_ID    = "1508058646326677636";
const TRANSCRIPT_CHANNEL_ID = "1508064645825429656";
const MOD_LOG_CHANNEL_ID   = "1508065413223809196";
const SCONTRINI_LOG_CHANNEL_ID = "1508065390486618142";
const BOT_OWNER_USERNAME   = "taky_off";
const ERLC_BASE_URL        = "https://api.erlc.gg/v1";

// ── Helpers filesystem ────────────────────────────────────────────────────────
function loadJson(file) {
  const p = join(DATA_DIR, file);
  if (!existsSync(p)) return {};
  try { return JSON.parse(readFileSync(p, "utf-8")); } catch { return {}; }
}
function saveJson(file, data) {
  try {
    if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(join(DATA_DIR, file), JSON.stringify(data, null, 2), "utf-8");
  } catch { /* best-effort */ }
}

// ── Embeds ───────────────────────────────────────────────────────────────────
function successEmbed(title, desc) { return new EmbedBuilder().setColor(Colors.Green).setTitle(`✅ ${title}`).setDescription(desc).setTimestamp(); }
function errorEmbed(title, desc)   { return new EmbedBuilder().setColor(Colors.Red).setTitle(`❌ ${title}`).setDescription(desc).setTimestamp(); }
function infoEmbed(title, desc)    { return new EmbedBuilder().setColor(0x5865f2).setTitle(`📋 ${title}`).setDescription(desc).setTimestamp(); }
function warnEmbed(title, desc)    { return new EmbedBuilder().setColor(Colors.Yellow).setTitle(`⚠️ ${title}`).setDescription(desc).setTimestamp(); }

// ── ERLC API ─────────────────────────────────────────────────────────────────
function getErlcKey(guildId) {
  const store = loadJson("erlc-keys.json");
  return store[guildId] ?? process.env["ERLC_SERVER_KEY"];
}
function setErlcKey(guildId, key) {
  const store = loadJson("erlc-keys.json");
  store[guildId] = key;
  saveJson("erlc-keys.json", store);
}
async function validateErlcKey(key) {
  try {
    const res = await fetch(`${ERLC_BASE_URL}/server`, { headers: { "Server-Key": key } });
    if (!res.ok) return { valid: false };
    const data = await res.json();
    return { valid: true, serverName: String(data["Name"] ?? "Server sconosciuto") };
  } catch { return { valid: false }; }
}
async function erlcFetch(guildId, path, options = {}) {
  const key = getErlcKey(guildId);
  if (!key) throw new Error("Nessuna API Key configurata. Usa `/config-api-key` per impostarla.");
  const res = await fetch(`${ERLC_BASE_URL}${path}`, {
    ...options,
    headers: { "Server-Key": key, "Content-Type": "application/json", ...(options.headers ?? {}) },
  });
  if (!res.ok) {
    const text = await res.text();
    let parsed; try { parsed = JSON.parse(text); } catch { parsed = null; }
    if (parsed?.code === 4000) throw new Error("❌ IP del bot non autorizzato dall'API ERLC (codice 4000).\n\n**Il proprietario del server ERLC deve:**\n1. Entrare nel server ERLC in gioco\n2. Aprire la console da amministratore\n3. Eseguire il comando: `:api global_safety off`\n\nIn alternativa contatta il supporto ERLC su **https://discord.gg/erlc**.");
    if (parsed?.code === 9998) throw new Error("❌ Il server ERLC non è attualmente online oppure la API Key non è valida.");
    throw new Error(`ERLC API error ${res.status}: ${text}`);
  }
  return res.json();
}
const getServerStatus = (gId) => erlcFetch(gId, "/server");
const getPlayers      = (gId) => erlcFetch(gId, "/server/players");
const getJoinLogs     = (gId) => erlcFetch(gId, "/server/joinlogs");
const getKillLogs     = (gId) => erlcFetch(gId, "/server/killlogs");
const getCommandLogs  = (gId) => erlcFetch(gId, "/server/commandlogs");
const getModCallLogs  = (gId) => erlcFetch(gId, "/server/modcalls");
const sendErlcCommand = (gId, cmd) => erlcFetch(gId, "/server/command", { method: "POST", body: JSON.stringify({ command: cmd }) });

// ── Bank Store ────────────────────────────────────────────────────────────────
function getAccount(guildId, userId) {
  const db = loadJson("bank.json");
  if (!db[guildId]) db[guildId] = {};
  if (!db[guildId][userId]) db[guildId][userId] = { balance: 0, blocked: false, transactions: [] };
  saveJson("bank.json", db);
  return db[guildId][userId];
}
function _addTx(account, tx) {
  account.transactions.unshift({ ...tx, balanceAfter: account.balance });
  if (account.transactions.length > 50) account.transactions = account.transactions.slice(0, 50);
}
function deposit(guildId, userId, amount, note) {
  const db = loadJson("bank.json");
  if (!db[guildId]) db[guildId] = {};
  if (!db[guildId][userId]) db[guildId][userId] = { balance: 0, blocked: false, transactions: [] };
  const acc = db[guildId][userId];
  acc.balance += amount;
  _addTx(acc, { type: "deposito", amount, timestamp: new Date().toISOString(), note });
  saveJson("bank.json", db);
  return acc;
}
function withdraw(guildId, userId, amount, note) {
  const db = loadJson("bank.json");
  if (!db[guildId]) db[guildId] = {};
  if (!db[guildId][userId]) db[guildId][userId] = { balance: 0, blocked: false, transactions: [] };
  const acc = db[guildId][userId];
  if (acc.blocked) return { ok: false, error: "Il tuo conto è bloccato. Contatta un amministratore." };
  if (acc.balance < amount) return { ok: false, error: `Saldo insufficiente. Hai **€${acc.balance.toLocaleString("it-IT")}** disponibili.` };
  acc.balance -= amount;
  _addTx(acc, { type: "prelievo", amount, timestamp: new Date().toISOString(), note });
  saveJson("bank.json", db);
  return { ok: true, account: acc };
}
function transfer(guildId, fromId, fromTag, toId, toTag, amount, note) {
  const db = loadJson("bank.json");
  if (!db[guildId]) db[guildId] = {};
  ["from","to"].forEach(k => { const id = k === "from" ? fromId : toId; if (!db[guildId][id]) db[guildId][id] = { balance: 0, blocked: false, transactions: [] }; });
  const from = db[guildId][fromId]; const to = db[guildId][toId];
  if (from.blocked) return { ok: false, error: "Il tuo conto è bloccato." };
  if (to.blocked) return { ok: false, error: "Il conto del destinatario è bloccato." };
  if (from.balance < amount) return { ok: false, error: `Saldo insufficiente. Hai **€${from.balance.toLocaleString("it-IT")}** disponibili.` };
  if (fromId === toId) return { ok: false, error: "Non puoi fare un bonifico a te stesso." };
  const ts = new Date().toISOString();
  from.balance -= amount; _addTx(from, { type: "bonifico_inviato", amount, timestamp: ts, note, counterpartId: toId, counterpartTag: toTag });
  to.balance   += amount; _addTx(to,   { type: "bonifico_ricevuto", amount, timestamp: ts, note, counterpartId: fromId, counterpartTag: fromTag });
  saveJson("bank.json", db);
  return { ok: true };
}
function adminSetBalance(guildId, userId, amount, adminTag) {
  const db = loadJson("bank.json");
  if (!db[guildId]) db[guildId] = {};
  if (!db[guildId][userId]) db[guildId][userId] = { balance: 0, blocked: false, transactions: [] };
  const acc = db[guildId][userId]; const old = acc.balance;
  acc.balance = amount;
  _addTx(acc, { type: "impostazione_admin", amount: amount - old, timestamp: new Date().toISOString(), note: `Impostato da ${adminTag}` });
  saveJson("bank.json", db);
  return acc;
}
function adminBlock(guildId, userId, blocked) {
  const db = loadJson("bank.json");
  if (!db[guildId]) db[guildId] = {};
  if (!db[guildId][userId]) db[guildId][userId] = { balance: 0, blocked: false, transactions: [] };
  db[guildId][userId].blocked = blocked;
  saveJson("bank.json", db);
}
function formatEur(n) { return `€${n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }

// ── Mod Log ───────────────────────────────────────────────────────────────────
let _botClient = null;
const ACTION_META = {
  BAN:       { emoji: "🔨", color: Colors.Red,     label: "Ban" },
  KICK:      { emoji: "👢", color: Colors.Orange,  label: "Kick" },
  TIMEOUT:   { emoji: "🔇", color: Colors.Yellow,  label: "Timeout" },
  UNTIMEOUT: { emoji: "🔊", color: Colors.Green,   label: "Timeout Rimosso" },
  UNBAN:     { emoji: "✅", color: Colors.Green,   label: "Unban" },
  WARN:      { emoji: "⚠️", color: Colors.Yellow,  label: "Warn" },
  PURGE:     { emoji: "🗑️", color: Colors.Blurple, label: "Purge" },
  SLOWMODE:  { emoji: "🐢", color: Colors.Blurple, label: "Slowmode" },
  LOCK:      { emoji: "🔒", color: Colors.DarkRed, label: "Lock Canale" },
  UNLOCK:    { emoji: "🔓", color: Colors.Green,   label: "Unlock Canale" },
};
async function sendModLog(opts) {
  if (!_botClient) return;
  try {
    const channel = await _botClient.channels.fetch(MOD_LOG_CHANNEL_ID).catch(() => null);
    if (!channel) return;
    const meta = ACTION_META[opts.action];
    const embed = new EmbedBuilder().setColor(meta.color).setTitle(`${meta.emoji} ${meta.label}`)
      .addFields({ name: "Moderatore", value: `<@${opts.moderator.id}> (${opts.moderator.tag})`, inline: true })
      .setTimestamp().setFooter({ text: `Server ID: ${opts.guildId}` });
    if (opts.target) embed.addFields({ name: "Utente", value: `<@${opts.target.id}> (${opts.target.tag})`, inline: true });
    if (opts.reason) embed.addFields({ name: "Motivo", value: opts.reason, inline: false });
    if (opts.extra) for (const [k, v] of Object.entries(opts.extra)) embed.addFields({ name: k, value: v, inline: true });
    await channel.send({ embeds: [embed] });
  } catch { /* canale non trovato */ }
}

// ── Ticket Helpers ────────────────────────────────────────────────────────────
function loadTickets()  { return loadJson("tickets.json"); }
function saveTickets(d) { saveJson("tickets.json", d); }
function loadTicketConfig()  { return loadJson("ticket-config.json"); }
function saveTicketConfig(d) { saveJson("ticket-config.json", d); }

function buildTicketButtons(ticketId, guildId, claimed = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`ticket_claim_${ticketId}_${guildId}`).setLabel(claimed ? "✅ Claimato" : "🎙️ Claima").setStyle(ButtonStyle.Success).setDisabled(claimed),
    new ButtonBuilder().setCustomId(`ticket_close_${ticketId}_${guildId}`).setLabel("🔒 Chiudi Ticket").setStyle(ButtonStyle.Danger),
  );
}
async function fetchTranscript(channel) {
  const messages = []; let lastId;
  while (true) {
    const options = { limit: 100 }; if (lastId) options.before = lastId;
    const batch = await channel.messages.fetch(options).catch(() => null);
    if (!batch || batch.size === 0) break;
    messages.push(...batch.values()); lastId = batch.last()?.id;
    if (batch.size < 100) break;
  }
  messages.reverse();
  return messages.map(m => {
    const time = new Date(m.createdTimestamp).toLocaleString("it-IT");
    const att = m.attachments.size > 0 ? ` [Allegati: ${m.attachments.map(a => a.url).join(", ")}]` : "";
    return `[${time}] ${m.author.tag}: ${m.content || (m.embeds.length > 0 ? "[Embed]" : "[Nessun contenuto]")}${att}`;
  }).join("\n");
}

// ── Scontrino Helpers ─────────────────────────────────────────────────────────
function loadScontrini()  { return loadJson("scontrini.json"); }
function saveScontrini(d) { saveJson("scontrini.json", d); }
const SCONTRINO_STATUS_MAP = {
  in_attesa:       { color: Colors.Yellow, label: "⏳ In Attesa" },
  pagato_carta:    { color: Colors.Blue,   label: "💳 Pagato con Carta" },
  pagato_contanti: { color: Colors.Green,  label: "💵 Pagato in Contanti" },
  approvato:       { color: Colors.Green,  label: "✅ Approvato" },
  rifiutato:       { color: Colors.Red,    label: "❌ Rifiutato" },
};
function buildScontrinoEmbed(s) {
  const { color, label } = SCONTRINO_STATUS_MAP[s.status] ?? SCONTRINO_STATUS_MAP.in_attesa;
  const embed = new EmbedBuilder().setColor(color).setTitle(`🧾 Scontrino #${s.id}`)
    .setDescription(s.items.map((item, i) => `**${i + 1}.** ${item}`).join("\n"))
    .addFields({ name: "Totale", value: formatEur(s.total), inline: true }, { name: "Stato", value: label, inline: true }, { name: "Creato da", value: s.createdByTag, inline: true });
  if (s.buyerId) embed.addFields({ name: "Acquirente", value: `<@${s.buyerId}> (${s.buyerTag})`, inline: true });
  if (s.paidBy) embed.addFields({ name: "Pagato da", value: s.paidBy, inline: true });
  if (s.note) embed.addFields({ name: "Nota", value: s.note, inline: false });
  embed.setFooter({ text: `ID: ${s.id}` }).setTimestamp(new Date(s.timestamp));
  return embed;
}
function buildScontrinoPayRow(id) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`scontrino_pay_card_${id}`).setLabel("💳 Paga con Carta").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`scontrino_pay_cash_${id}`).setLabel("💵 Paga con Contanti").setStyle(ButtonStyle.Success),
  );
}
async function sendScontrinoPaymentLog(guildId, scontrino, paidBy, method, saldoRimanente) {
  if (!_botClient) return;
  try {
    const ch = await _botClient.channels.fetch(SCONTRINI_LOG_CHANNEL_ID).catch(() => null);
    if (!ch) return;
    const methodLabel = method === "card" ? "💳 Carta" : "💵 Contanti";
    const embed = new EmbedBuilder().setColor(method === "card" ? Colors.Blue : Colors.Green)
      .setTitle(`🧾 Pagamento Scontrino #${scontrino.id}`)
      .addFields(
        { name: "Pagato da", value: `<@${paidBy.id}> (${paidBy.tag})`, inline: true },
        { name: "Metodo", value: methodLabel, inline: true },
        { name: "Importo", value: formatEur(scontrino.total), inline: true },
        { name: "Creato da", value: scontrino.createdByTag, inline: true },
        { name: "Acquirente", value: scontrino.buyerId ? `<@${scontrino.buyerId}> (${scontrino.buyerTag})` : "Non specificato", inline: true },
        ...(saldoRimanente !== undefined ? [{ name: "Saldo Rimanente", value: formatEur(saldoRimanente), inline: true }] : []),
        { name: "Articoli", value: scontrino.items.map((it, i) => `${i + 1}. ${it}`).join("\n"), inline: false },
      ).setFooter({ text: `ID Scontrino: ${scontrino.id}` }).setTimestamp();
    await ch.send({ embeds: [embed] });
  } catch { /* best-effort */ }
}

// ── Poll SSU (stato in memoria) ───────────────────────────────────────────────
const activePolls = new Map();

// ============================================================
// DEFINIZIONI COMANDI
// ============================================================
const commands = [

  // ── ERLC: Config API Key ────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("config-api-key").setDescription("Configura la API Key del server ERLC"),
    async execute(interaction) {
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID)) { await interaction.reply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può usare questo comando.")], ephemeral: true }); return; }
      const modal = new ModalBuilder().setCustomId("erlc_api_key_modal").setTitle("🔑 Configura API Key ERLC");
      modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("erlc_key_input").setLabel("API Key del Server ERLC").setStyle(TextInputStyle.Short).setPlaceholder("Incolla qui la tua API Key ERLC...").setRequired(true).setMinLength(10).setMaxLength(200)));
      await interaction.showModal(modal);
      let mi; try { mi = await interaction.awaitModalSubmit({ filter: i => i.customId === "erlc_api_key_modal" && i.user.id === interaction.user.id, time: 120_000 }); } catch { return; }
      await mi.deferReply({ ephemeral: true });
      const apiKey = mi.fields.getTextInputValue("erlc_key_input").trim();
      await mi.editReply({ embeds: [warnEmbed("Verifica in corso...", "Sto verificando la validità della API Key...")] });
      if (!interaction.guildId) { await mi.editReply({ embeds: [errorEmbed("Errore", "Impossibile determinare il server Discord.")] }); return; }
      setErlcKey(interaction.guildId, apiKey);
      const { valid, serverName } = await validateErlcKey(apiKey);
      if (!valid) { await mi.editReply({ embeds: [warnEmbed("API Key Salvata (Server Offline)", "La chiave è stata salvata ma il server ERLC non è raggiungibile.\n\nSe la chiave è corretta, i comandi ERLC funzioneranno quando il server sarà online.")] }); return; }
      await mi.editReply({ embeds: [successEmbed("API Key Configurata", `La API Key è stata salvata!\n**Server:** ${serverName}`)] });
    },
  },

  // ── ERLC: Status ────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("status").setDescription("Mostra lo stato attuale del server ERLC"),
    async execute(interaction) {
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID)) { await interaction.reply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può usare questo comando.")], ephemeral: true }); return; }
      await interaction.deferReply();
      try { const s = await getServerStatus(interaction.guildId); await interaction.editReply({ embeds: [infoEmbed("Stato Server ERLC", `**${String(s["Name"] ?? "N/D")}**`).addFields({ name: "Giocatori", value: `${String(s["CurrentPlayers"] ?? 0)} / ${String(s["MaxPlayers"] ?? 0)}`, inline: true }, { name: "Coda", value: String(s["JoinKey"] ?? "N/D"), inline: true }, { name: "Versione", value: String(s["GameVersion"] ?? "N/D"), inline: true })] }); }
      catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── ERLC: Players ───────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("players").setDescription("Elenca i giocatori connessi al server ERLC"),
    async execute(interaction) {
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID)) { await interaction.reply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può usare questo comando.")], ephemeral: true }); return; }
      await interaction.deferReply();
      try {
        const players = await getPlayers(interaction.guildId);
        if (!players.length) { await interaction.editReply({ embeds: [infoEmbed("Giocatori", "Nessun giocatore connesso.")] }); return; }
        const list = players.map((p, i) => `**${i + 1}.** ${String(p["Player"] ?? "N/D")} — Team: ${String(p["Team"] ?? "N/D")}`).join("\n");
        await interaction.editReply({ embeds: [infoEmbed("Giocatori Connessi", list.slice(0, 4000)).setFooter({ text: `Totale: ${players.length}` })] });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── ERLC: Logs ──────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("logs").setDescription("Visualizza i log del server ERLC")
      .addStringOption(o => o.setName("tipo").setDescription("Tipo di log").setRequired(true).addChoices({ name: "Join/Leave", value: "join" }, { name: "Kill", value: "kill" }, { name: "Comandi", value: "command" }, { name: "Mod Call", value: "modcall" })),
    async execute(interaction) {
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID)) { await interaction.reply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può usare questo comando.")], ephemeral: true }); return; }
      await interaction.deferReply();
      const tipo = interaction.options.getString("tipo", true);
      try {
        let logs, title;
        if (tipo === "join") { logs = await getJoinLogs(interaction.guildId); title = "Join/Leave Logs"; }
        else if (tipo === "kill") { logs = await getKillLogs(interaction.guildId); title = "Kill Logs"; }
        else if (tipo === "command") { logs = await getCommandLogs(interaction.guildId); title = "Command Logs"; }
        else { logs = await getModCallLogs(interaction.guildId); title = "Mod Call Logs"; }
        if (!logs.length) { await interaction.editReply({ embeds: [infoEmbed(title, "Nessun log disponibile.")] }); return; }
        const lines = logs.slice(0, 20).map(l => `• ${Object.entries(l).map(([k, v]) => `${k}: **${String(v)}**`).join(" | ")}`).join("\n");
        await interaction.editReply({ embeds: [infoEmbed(title, lines.slice(0, 4000)).setFooter({ text: `Ultimi ${Math.min(logs.length, 20)} di ${logs.length}` })] });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── ERLC: Command ───────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("erlc-command").setDescription("Invia un comando al server ERLC")
      .addStringOption(o => o.setName("comando").setDescription("Il comando da inviare").setRequired(true)),
    async execute(interaction) {
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID)) { await interaction.reply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può usare questo comando.")], ephemeral: true }); return; }
      await interaction.deferReply({ ephemeral: true });
      try { await sendErlcCommand(interaction.guildId, interaction.options.getString("comando", true)); await interaction.editReply({ embeds: [successEmbed("Comando Inviato", `Comando eseguito: \`${interaction.options.getString("comando", true)}\``)] }); }
      catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── ERLC: Ban ───────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("erlc-ban").setDescription("Banna un giocatore dal server ERLC")
      .addStringOption(o => o.setName("username").setDescription("Username Roblox").setRequired(true))
      .addStringOption(o => o.setName("motivo").setDescription("Motivo").setRequired(false)),
    async execute(interaction) {
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID)) { await interaction.reply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può usare questo comando.")], ephemeral: true }); return; }
      await interaction.deferReply({ ephemeral: true });
      const username = interaction.options.getString("username", true);
      try { await sendErlcCommand(interaction.guildId, `:ban ${username}`); await interaction.editReply({ embeds: [successEmbed("Giocatore Bannato", `**${username}** bannato.\n**Motivo:** ${interaction.options.getString("motivo") ?? "N/D"}`)] }); }
      catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── ERLC: Kick ──────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("erlc-kick").setDescription("Kicka un giocatore dal server ERLC")
      .addStringOption(o => o.setName("username").setDescription("Username Roblox").setRequired(true))
      .addStringOption(o => o.setName("motivo").setDescription("Motivo").setRequired(false)),
    async execute(interaction) {
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID)) { await interaction.reply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può usare questo comando.")], ephemeral: true }); return; }
      await interaction.deferReply({ ephemeral: true });
      const username = interaction.options.getString("username", true);
      try { await sendErlcCommand(interaction.guildId, `:kick ${username}`); await interaction.editReply({ embeds: [successEmbed("Giocatore Kickato", `**${username}** kickato.\n**Motivo:** ${interaction.options.getString("motivo") ?? "N/D"}`)] }); }
      catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── ERLC: Unban ─────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("erlc-unban").setDescription("Rimuove il ban di un giocatore dal server ERLC")
      .addStringOption(o => o.setName("username").setDescription("Username Roblox").setRequired(true)),
    async execute(interaction) {
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID)) { await interaction.reply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può usare questo comando.")], ephemeral: true }); return; }
      await interaction.deferReply({ ephemeral: true });
      const username = interaction.options.getString("username", true);
      try { await sendErlcCommand(interaction.guildId, `:unban ${username}`); await interaction.editReply({ embeds: [successEmbed("Ban Rimosso", `Il ban di **${username}** è stato rimosso.`)] }); }
      catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── ERLC: Staff ─────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("erlc-staff").setDescription("Mostra lo staff online sul server ERLC"),
    async execute(interaction) {
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID)) { await interaction.reply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può usare questo comando.")], ephemeral: true }); return; }
      await interaction.deferReply();
      try {
        const players = await getPlayers(interaction.guildId);
        const staff = players.filter(p => { const t = String(p["Team"] ?? "").toLowerCase(); return t.includes("staff") || t.includes("admin") || t.includes("mod"); });
        if (!staff.length) { await interaction.editReply({ embeds: [infoEmbed("Staff Online", "Nessun membro dello staff online.")] }); return; }
        await interaction.editReply({ embeds: [infoEmbed("Staff Online", staff.map(p => `• **${String(p["Player"] ?? "N/D")}** — ${String(p["Team"] ?? "N/D")}`).join("\n")).setFooter({ text: `${staff.length} online` })] });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── SSU ─────────────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("ssu").setDescription("Annuncia un SSU nel canale corrente")
      .addStringOption(o => o.setName("messaggio").setDescription("Messaggio aggiuntivo").setRequired(false))
      .addIntegerOption(o => o.setName("minuti").setDescription("Minuti al shutdown (default: 5)").setMinValue(1).setMaxValue(60).setRequired(false)),
    async execute(interaction) {
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID)) { await interaction.reply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può usare questo comando.")], ephemeral: true }); return; }
      const msg = interaction.options.getString("messaggio"); const minuti = interaction.options.getInteger("minuti") ?? 5;
      await interaction.reply({ content: `<@&${CITTADINO_ROLE_ID}>`, embeds: [new EmbedBuilder().setColor(Colors.Red).setTitle("🔴 SSU — Server Shutdown & Update").setDescription(`Il server ERLC verrà **spento e aggiornato** tra **${minuti} minut${minuti === 1 ? "o" : "i"}**.\n\nSalva qualsiasi dato importante.${msg ? `\n\n📢 **${msg}**` : ""}`).addFields({ name: "Annunciato da", value: `<@${interaction.user.id}>`, inline: true }, { name: "Tempo rimanente", value: `${minuti} minut${minuti === 1 ? "o" : "i"}`, inline: true }).setTimestamp().setFooter({ text: "N.I.RP Server Management" })], allowedMentions: { roles: [CITTADINO_ROLE_ID] } });
    },
  },

  // ── SSD ─────────────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("ssd").setDescription("Annuncia lo spegnimento immediato del server ERLC")
      .addStringOption(o => o.setName("motivo").setDescription("Motivo dello spegnimento").setRequired(false)),
    async execute(interaction) {
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID)) { await interaction.reply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può usare questo comando.")], ephemeral: true }); return; }
      const motivo = interaction.options.getString("motivo");
      await interaction.reply({ content: `<@&${CITTADINO_ROLE_ID}>`, embeds: [new EmbedBuilder().setColor(Colors.DarkRed).setTitle("⛔ SSD — Server Shutdown").setDescription(`Il server ERLC è stato **spento immediatamente**.${motivo ? `\n\n📋 **Motivo:** ${motivo}` : ""}`).addFields({ name: "Disposto da", value: `<@${interaction.user.id}>`, inline: true }).setTimestamp().setFooter({ text: "N.I.RP Server Management" })], allowedMentions: { roles: [CITTADINO_ROLE_ID] } });
    },
  },

  // ── Poll SSU ─────────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("poll-ssu").setDescription("Avvia un sondaggio per SSU")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addIntegerOption(o => o.setName("durata").setDescription("Durata in minuti (default: 5)").setMinValue(1).setMaxValue(30).setRequired(false)),
    async execute(interaction) {
      const durata = (interaction.options.getInteger("durata") ?? 5) * 60 * 1000;
      const endsAt = Date.now() + durata; const pollId = `${interaction.guildId}_${Date.now()}`;
      activePolls.set(pollId, { yes: new Set(), no: new Set(), endsAt });
      const embed = new EmbedBuilder().setColor(Colors.Yellow).setTitle("🗳️ Sondaggio SSU").setDescription("Votate per decidere se effettuare un SSU!").addFields({ name: "✅ Sì", value: "0 voti", inline: true }, { name: "❌ No", value: "0 voti", inline: true }).setFooter({ text: `Termina tra ${durata / 60000} minuti` }).setTimestamp(endsAt);
      const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`poll_ssu_yes_${pollId}`).setLabel("✅ Sì").setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId(`poll_ssu_no_${pollId}`).setLabel("❌ No").setStyle(ButtonStyle.Danger));
      const msg = await interaction.reply({ embeds: [embed], components: [row], fetchReply: true });
      setTimeout(async () => {
        const poll = activePolls.get(pollId); if (!poll) return; activePolls.delete(pollId);
        const yes = poll.yes.size; const no = poll.no.size;
        const result = yes > no ? "✅ **SSU Approvato!**" : no > yes ? "❌ **SSU Rifiutato.**" : "🤝 **Parità — nessuna azione.**";
        await msg.edit({ embeds: [new EmbedBuilder().setColor(yes > no ? Colors.Green : Colors.Red).setTitle("🗳️ Sondaggio SSU — Risultati").setDescription(result).addFields({ name: "✅ Sì", value: `${yes} voti`, inline: true }, { name: "❌ No", value: `${no} voti`, inline: true }).setTimestamp()], components: [] }).catch(() => {});
      }, durata);
    },
  },

  // ── Moderazione: Ban ─────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("ban").setDescription("Banna un utente dal server Discord").setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
      .addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true))
      .addStringOption(o => o.setName("motivo").setDescription("Motivo").setRequired(false))
      .addIntegerOption(o => o.setName("giorni").setDescription("Giorni messaggi da eliminare (0-7)").setMinValue(0).setMaxValue(7).setRequired(false)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const target = interaction.options.getUser("utente", true); const motivo = interaction.options.getString("motivo") ?? "N/D"; const giorni = interaction.options.getInteger("giorni") ?? 0;
      try {
        const m = await interaction.guild.members.fetch(target.id).catch(() => null);
        if (m && !m.bannable) { await interaction.editReply({ embeds: [errorEmbed("Errore", "Non posso bannare questo utente.")] }); return; }
        await interaction.guild.members.ban(target.id, { reason: motivo, deleteMessageDays: giorni });
        await interaction.editReply({ embeds: [successEmbed("Utente Bannato", `**${target.tag}** bannato.\n**Motivo:** ${motivo}`)] });
        await sendModLog({ guildId: interaction.guildId, action: "BAN", moderator: { id: interaction.user.id, tag: interaction.user.tag }, target: { id: target.id, tag: target.tag }, reason: motivo });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── Moderazione: Kick ────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("kick").setDescription("Kicka un utente dal server Discord").setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
      .addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true))
      .addStringOption(o => o.setName("motivo").setDescription("Motivo").setRequired(false)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const target = interaction.options.getUser("utente", true); const motivo = interaction.options.getString("motivo") ?? "N/D";
      try {
        const m = await interaction.guild.members.fetch(target.id).catch(() => null);
        if (!m) { await interaction.editReply({ embeds: [errorEmbed("Errore", "Utente non trovato.")] }); return; }
        if (!m.kickable) { await interaction.editReply({ embeds: [errorEmbed("Errore", "Non posso kickare questo utente.")] }); return; }
        await m.kick(motivo);
        await interaction.editReply({ embeds: [successEmbed("Utente Kickato", `**${target.tag}** kickato.\n**Motivo:** ${motivo}`)] });
        await sendModLog({ guildId: interaction.guildId, action: "KICK", moderator: { id: interaction.user.id, tag: interaction.user.tag }, target: { id: target.id, tag: target.tag }, reason: motivo });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── Moderazione: Timeout ─────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("timeout").setDescription("Mette in timeout un utente").setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
      .addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true))
      .addIntegerOption(o => o.setName("minuti").setDescription("Durata in minuti").setMinValue(1).setMaxValue(40320).setRequired(true))
      .addStringOption(o => o.setName("motivo").setDescription("Motivo").setRequired(false)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const target = interaction.options.getUser("utente", true); const minuti = interaction.options.getInteger("minuti", true); const motivo = interaction.options.getString("motivo") ?? "N/D";
      try {
        const m = await interaction.guild.members.fetch(target.id).catch(() => null);
        if (!m || !m.moderatable) { await interaction.editReply({ embeds: [errorEmbed("Errore", "Non posso silenziare questo utente.")] }); return; }
        await m.timeout(minuti * 60 * 1000, motivo);
        await interaction.editReply({ embeds: [successEmbed("Timeout Applicato", `**${target.tag}** silenziato per **${minuti} min**.\n**Motivo:** ${motivo}`)] });
        await sendModLog({ guildId: interaction.guildId, action: "TIMEOUT", moderator: { id: interaction.user.id, tag: interaction.user.tag }, target: { id: target.id, tag: target.tag }, reason: motivo, extra: { Durata: `${minuti} minuti` } });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── Moderazione: Untimeout ───────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("untimeout").setDescription("Rimuove il timeout di un utente").setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
      .addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true))
      .addStringOption(o => o.setName("motivo").setDescription("Motivo").setRequired(false)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const target = interaction.options.getUser("utente", true); const motivo = interaction.options.getString("motivo") ?? "N/D";
      try {
        const m = await interaction.guild.members.fetch(target.id).catch(() => null);
        if (!m) { await interaction.editReply({ embeds: [errorEmbed("Errore", "Utente non trovato.")] }); return; }
        await m.timeout(null, motivo);
        await interaction.editReply({ embeds: [successEmbed("Timeout Rimosso", `Timeout di **${target.tag}** rimosso.`)] });
        await sendModLog({ guildId: interaction.guildId, action: "UNTIMEOUT", moderator: { id: interaction.user.id, tag: interaction.user.tag }, target: { id: target.id, tag: target.tag }, reason: motivo });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── Moderazione: Unban ───────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("unban").setDescription("Rimuove il ban di un utente").setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
      .addStringOption(o => o.setName("user-id").setDescription("ID utente").setRequired(true))
      .addStringOption(o => o.setName("motivo").setDescription("Motivo").setRequired(false)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const userId = interaction.options.getString("user-id", true).trim(); const motivo = interaction.options.getString("motivo") ?? "N/D";
      try {
        await interaction.guild.members.unban(userId, motivo);
        await interaction.editReply({ embeds: [successEmbed("Utente Sbannato", `ID **${userId}** sbannato.\n**Motivo:** ${motivo}`)] });
        await sendModLog({ guildId: interaction.guildId, action: "UNBAN", moderator: { id: interaction.user.id, tag: interaction.user.tag }, target: { id: userId, tag: userId }, reason: motivo });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── Moderazione: Warn ────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("warn").setDescription("Ammonisce un utente").setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
      .addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true))
      .addStringOption(o => o.setName("motivo").setDescription("Motivo").setRequired(true)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const target = interaction.options.getUser("utente", true); const motivo = interaction.options.getString("motivo", true);
      const d = loadJson("warnings.json");
      if (!d[interaction.guildId]) d[interaction.guildId] = {};
      if (!d[interaction.guildId][target.id]) d[interaction.guildId][target.id] = [];
      d[interaction.guildId][target.id].push({ reason: motivo, moderatore: interaction.user.tag, timestamp: new Date().toISOString() });
      saveJson("warnings.json", d);
      const count = d[interaction.guildId][target.id].length;
      await interaction.editReply({ embeds: [successEmbed("Warn Inviato", `**${target.tag}** ammonito. (Totale: **${count}**)\n**Motivo:** ${motivo}`)] });
      const dmEmbed = new EmbedBuilder().setColor(Colors.Yellow).setTitle("⚠️ Hai ricevuto un avvertimento")
        .setDescription(`Hai ricevuto un avvertimento nel server **${interaction.guild.name}**.`)
        .addFields({ name: "Motivo", value: motivo }, { name: "Moderatore", value: interaction.user.tag, inline: true }, { name: "Totale Warn", value: String(count), inline: true })
        .setTimestamp().setFooter({ text: "Se ritieni ingiusto questo avvertimento, contatta lo staff." });
      await target.send({ embeds: [dmEmbed] }).catch(() => {});
      await sendModLog({ guildId: interaction.guildId, action: "WARN", moderator: { id: interaction.user.id, tag: interaction.user.tag }, target: { id: target.id, tag: target.tag }, reason: motivo, extra: { "Totale Warn": String(count), "DM Inviata": "✅" } });
    },
  },

  // ── Moderazione: Warnings ────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("warnings").setDescription("Visualizza i warn di un utente").setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
      .addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const target = interaction.options.getUser("utente", true);
      const d = loadJson("warnings.json"); const warns = d[interaction.guildId]?.[target.id] ?? [];
      if (!warns.length) { await interaction.editReply({ embeds: [infoEmbed("Warn", `**${target.tag}** non ha avvisi.`)] }); return; }
      const list = warns.map((w, i) => `**${i + 1}.** ${w.reason}\n└ Da: ${w.moderatore ?? w.moderator} — ${new Date(w.timestamp).toLocaleDateString("it-IT")}`).join("\n\n");
      await interaction.editReply({ embeds: [infoEmbed(`Warn di ${target.tag}`, list.slice(0, 4000)).setFooter({ text: `Totale: ${warns.length}` })] });
    },
  },

  // ── Moderazione: Clearwarnings ───────────────────────────────
  {
    data: new SlashCommandBuilder().setName("clearwarnings").setDescription("Cancella tutti i warn di un utente").setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const target = interaction.options.getUser("utente", true);
      const d = loadJson("warnings.json");
      if (d[interaction.guildId]) d[interaction.guildId][target.id] = [];
      saveJson("warnings.json", d);
      await interaction.editReply({ embeds: [successEmbed("Warn Cancellati", `Tutti i warn di **${target.tag}** rimossi.`)] });
    },
  },

  // ── Moderazione: Purge ───────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("purge").setDescription("Elimina messaggi dal canale").setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
      .addIntegerOption(o => o.setName("quantita").setDescription("Numero (1-100)").setMinValue(1).setMaxValue(100).setRequired(true)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      try {
        const deleted = await interaction.channel.bulkDelete(interaction.options.getInteger("quantita", true), true);
        await interaction.editReply({ embeds: [successEmbed("Purge", `Eliminati **${deleted.size}** messaggi.`)] });
        await sendModLog({ guildId: interaction.guildId, action: "PURGE", moderator: { id: interaction.user.id, tag: interaction.user.tag }, extra: { Canale: `<#${interaction.channel.id}>`, Messaggi: String(deleted.size) } });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── Moderazione: Slowmode ────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("slowmode").setDescription("Imposta la modalità lenta del canale").setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
      .addIntegerOption(o => o.setName("secondi").setDescription("Secondi (0 = disattiva)").setMinValue(0).setMaxValue(21600).setRequired(true)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const secondi = interaction.options.getInteger("secondi", true);
      try {
        await interaction.channel.setRateLimitPerUser(secondi);
        await interaction.editReply({ embeds: [successEmbed("Slowmode", secondi === 0 ? "Disattivato." : `Impostato a **${secondi} secondi**.`)] });
        await sendModLog({ guildId: interaction.guildId, action: "SLOWMODE", moderator: { id: interaction.user.id, tag: interaction.user.tag }, extra: { Canale: `<#${interaction.channel.id}>`, Valore: `${secondi}s` } });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── Moderazione: Lock ────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("lock").setDescription("Blocca il canale corrente").setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
      .addStringOption(o => o.setName("motivo").setDescription("Motivo").setRequired(false)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true }); const motivo = interaction.options.getString("motivo") ?? "N/D";
      try {
        await interaction.channel.permissionOverwrites.edit(interaction.guild.roles.everyone, { SendMessages: false });
        await interaction.editReply({ embeds: [successEmbed("Canale Bloccato", `<#${interaction.channel.id}> bloccato.\n**Motivo:** ${motivo}`)] });
        await sendModLog({ guildId: interaction.guildId, action: "LOCK", moderator: { id: interaction.user.id, tag: interaction.user.tag }, reason: motivo, extra: { Canale: `<#${interaction.channel.id}>` } });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── Moderazione: Unlock ──────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("unlock").setDescription("Sblocca il canale corrente").setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
      .addStringOption(o => o.setName("motivo").setDescription("Motivo").setRequired(false)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true }); const motivo = interaction.options.getString("motivo") ?? "N/D";
      try {
        await interaction.channel.permissionOverwrites.edit(interaction.guild.roles.everyone, { SendMessages: null });
        await interaction.editReply({ embeds: [successEmbed("Canale Sbloccato", `<#${interaction.channel.id}> sbloccato.\n**Motivo:** ${motivo}`)] });
        await sendModLog({ guildId: interaction.guildId, action: "UNLOCK", moderator: { id: interaction.user.id, tag: interaction.user.tag }, reason: motivo, extra: { Canale: `<#${interaction.channel.id}>` } });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── Moderazione: Userinfo ────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("userinfo").setDescription("Mostra info su un utente")
      .addUserOption(o => o.setName("utente").setDescription("Utente (default: te stesso)").setRequired(false)),
    async execute(interaction) {
      await interaction.deferReply();
      const target = interaction.options.getUser("utente") ?? interaction.user;
      const m = await interaction.guild.members.fetch(target.id).catch(() => null);
      const embed = new EmbedBuilder().setColor(Colors.Blurple).setTitle(`👤 ${target.tag}`).setThumbnail(target.displayAvatarURL())
        .addFields({ name: "ID", value: target.id, inline: true }, { name: "Account Creato", value: `<t:${Math.floor(target.createdTimestamp / 1000)}:R>`, inline: true }).setTimestamp();
      if (m) embed.addFields({ name: "Entrato nel Server", value: m.joinedAt ? `<t:${Math.floor(m.joinedAt.getTime() / 1000)}:R>` : "N/D", inline: true }, { name: "Nickname", value: m.nickname ?? "Nessuno", inline: true }, { name: "Ruoli", value: m.roles.cache.filter(r => r.id !== interaction.guildId).map(r => `<@&${r.id}>`).join(", ") || "Nessuno", inline: false }, { name: "In Timeout", value: m.isCommunicationDisabled() ? "Sì" : "No", inline: true });
      await interaction.editReply({ embeds: [embed] });
    },
  },

  // ── Moderazione: Serverinfo ──────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("serverinfo").setDescription("Mostra info sul server Discord"),
    async execute(interaction) {
      await interaction.deferReply(); const guild = interaction.guild; await guild.fetch();
      await interaction.editReply({ embeds: [new EmbedBuilder().setColor(Colors.Blurple).setTitle(`🏠 ${guild.name}`).setThumbnail(guild.iconURL()).addFields({ name: "ID", value: guild.id, inline: true }, { name: "Proprietario", value: `<@${guild.ownerId}>`, inline: true }, { name: "Creato", value: `<t:${Math.floor(guild.createdTimestamp / 1000)}:R>`, inline: true }, { name: "Membri", value: String(guild.memberCount), inline: true }, { name: "Canali", value: String(guild.channels.cache.size), inline: true }, { name: "Ruoli", value: String(guild.roles.cache.size), inline: true }, { name: "Boost", value: `Livello ${guild.premiumTier} (${guild.premiumSubscriptionCount ?? 0})`, inline: true }).setTimestamp()] });
    },
  },

  // ── Banca ────────────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("banca").setDescription("Gestisci il tuo conto bancario")
      .addSubcommand(s => s.setName("saldo").setDescription("Visualizza il tuo saldo"))
      .addSubcommand(s => s.setName("deposita").setDescription("Deposita denaro").addIntegerOption(o => o.setName("importo").setDescription("Importo").setMinValue(1).setRequired(true)).addStringOption(o => o.setName("nota").setDescription("Nota").setRequired(false)))
      .addSubcommand(s => s.setName("preleva").setDescription("Preleva denaro").addIntegerOption(o => o.setName("importo").setDescription("Importo").setMinValue(1).setRequired(true)).addStringOption(o => o.setName("nota").setDescription("Nota").setRequired(false)))
      .addSubcommand(s => s.setName("bonifico").setDescription("Invia denaro a un utente").addUserOption(o => o.setName("destinatario").setDescription("Destinatario").setRequired(true)).addIntegerOption(o => o.setName("importo").setDescription("Importo").setMinValue(1).setRequired(true)).addStringOption(o => o.setName("nota").setDescription("Causale").setRequired(false)))
      .addSubcommand(s => s.setName("estratto-conto").setDescription("Ultime transazioni").addIntegerOption(o => o.setName("righe").setDescription("Numero (max 20)").setMinValue(1).setMaxValue(20).setRequired(false))),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const sub = interaction.options.getSubcommand(); const guildId = interaction.guildId; const userId = interaction.user.id;
      if (sub === "saldo") {
        const acc = getAccount(guildId, userId);
        await interaction.editReply({ embeds: [infoEmbed("💰 Il Tuo Saldo", formatEur(acc.balance)).addFields({ name: "Stato Conto", value: acc.blocked ? "🔒 Bloccato" : "✅ Attivo", inline: true })] }); return;
      }
      if (sub === "deposita") {
        const importo = interaction.options.getInteger("importo", true); const acc = deposit(guildId, userId, importo, interaction.options.getString("nota") ?? undefined);
        await interaction.editReply({ embeds: [successEmbed("Deposito", `Depositato **${formatEur(importo)}**.\n**Saldo:** ${formatEur(acc.balance)}`)] }); return;
      }
      if (sub === "preleva") {
        const importo = interaction.options.getInteger("importo", true); const result = withdraw(guildId, userId, importo, interaction.options.getString("nota") ?? undefined);
        if (!result.ok) { await interaction.editReply({ embeds: [errorEmbed("Prelievo Fallito", result.error)] }); return; }
        await interaction.editReply({ embeds: [successEmbed("Prelievo", `Prelevato **${formatEur(importo)}**.\n**Saldo:** ${formatEur(result.account.balance)}`)] }); return;
      }
      if (sub === "bonifico") {
        const dest = interaction.options.getUser("destinatario", true); const importo = interaction.options.getInteger("importo", true); const nota = interaction.options.getString("nota") ?? undefined;
        const result = transfer(guildId, userId, interaction.user.tag, dest.id, dest.tag, importo, nota);
        if (!result.ok) { await interaction.editReply({ embeds: [errorEmbed("Bonifico Fallito", result.error)] }); return; }
        await interaction.editReply({ embeds: [successEmbed("Bonifico Inviato", `Inviato **${formatEur(importo)}** a **${dest.tag}**.${nota ? `\n**Causale:** ${nota}` : ""}`)] }); return;
      }
      if (sub === "estratto-conto") {
        const db = loadJson("bank.json"); const acc = db[guildId]?.[userId];
        const txs = (acc?.transactions ?? []).slice(0, interaction.options.getInteger("righe") ?? 10);
        if (!txs.length) { await interaction.editReply({ embeds: [infoEmbed("Estratto Conto", "Nessuna transazione.")] }); return; }
        const typeLabel = { deposito: "⬆️", prelievo: "⬇️", bonifico_inviato: "📤", bonifico_ricevuto: "📥", impostazione_admin: "🔧" };
        const lines = txs.map(tx => { const sign = ["deposito","bonifico_ricevuto","impostazione_admin"].includes(tx.type) && tx.amount > 0 ? "+" : "-"; return `${typeLabel[tx.type] ?? "•"} ${sign}${formatEur(Math.abs(tx.amount))} → ${formatEur(tx.balanceAfter)}\n└ ${new Date(tx.timestamp).toLocaleDateString("it-IT")}${tx.note ? ` — ${tx.note}` : ""}`; }).join("\n\n");
        await interaction.editReply({ embeds: [infoEmbed("📋 Estratto Conto", lines.slice(0, 4000))] });
      }
    },
  },

  // ── Banca Admin ──────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("banca-admin").setDescription("Gestione amministrativa dei conti").setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .addSubcommand(s => s.setName("imposta-saldo").setDescription("Imposta il saldo di un utente").addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true)).addIntegerOption(o => o.setName("importo").setDescription("Nuovo saldo").setMinValue(0).setRequired(true)))
      .addSubcommand(s => s.setName("blocca").setDescription("Blocca il conto").addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true)))
      .addSubcommand(s => s.setName("sblocca").setDescription("Sblocca il conto").addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true)))
      .addSubcommand(s => s.setName("info").setDescription("Info conto utente").addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true))),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const sub = interaction.options.getSubcommand(); const target = interaction.options.getUser("utente", true);
      if (sub === "imposta-saldo") { const acc = adminSetBalance(interaction.guildId, target.id, interaction.options.getInteger("importo", true), interaction.user.tag); await interaction.editReply({ embeds: [successEmbed("Saldo Impostato", `Saldo di **${target.tag}** → **${formatEur(acc.balance)}**.`)] }); return; }
      if (sub === "blocca") { adminBlock(interaction.guildId, target.id, true); await interaction.editReply({ embeds: [successEmbed("Conto Bloccato", `Conto di **${target.tag}** bloccato.`)] }); return; }
      if (sub === "sblocca") { adminBlock(interaction.guildId, target.id, false); await interaction.editReply({ embeds: [successEmbed("Conto Sbloccato", `Conto di **${target.tag}** sbloccato.`)] }); return; }
      if (sub === "info") { const acc = getAccount(interaction.guildId, target.id); await interaction.editReply({ embeds: [infoEmbed(`🏦 Conto di ${target.tag}`, `**Saldo:** ${formatEur(acc.balance)}`).addFields({ name: "Stato", value: acc.blocked ? "🔒 Bloccato" : "✅ Attivo", inline: true }, { name: "Transazioni", value: String(acc.transactions.length), inline: true })] }); }
    },
  },

  // ── Scontrino ────────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("scontrino").setDescription("Crea uno scontrino da far pagare all'acquirente")
      .addStringOption(o => o.setName("articoli").setDescription("Articoli separati da virgola").setRequired(true))
      .addNumberOption(o => o.setName("totale").setDescription("Totale").setMinValue(0).setRequired(true))
      .addUserOption(o => o.setName("acquirente").setDescription("Utente che deve pagare").setRequired(true))
      .addStringOption(o => o.setName("nota").setDescription("Nota opzionale").setRequired(false)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: false });
      const items = interaction.options.getString("articoli", true).split(",").map(s => s.trim()).filter(Boolean);
      const totale = interaction.options.getNumber("totale", true);
      const acquirente = interaction.options.getUser("acquirente", true);
      const nota = interaction.options.getString("nota") ?? undefined;
      const id = Date.now().toString(36).toUpperCase();
      const scontrino = { id, guildId: interaction.guildId, channelId: interaction.channelId, createdBy: interaction.user.id, createdByTag: interaction.user.tag, buyerId: acquirente.id, buyerTag: acquirente.tag, items, total: totale, note: nota, status: "in_attesa", timestamp: new Date().toISOString() };
      const msg = await interaction.editReply({ content: `<@${acquirente.id}>, hai uno scontrino da pagare!`, embeds: [buildScontrinoEmbed(scontrino)], components: [buildScontrinoPayRow(id)] });
      scontrino.messageId = msg.id;
      const d = loadScontrini(); d[id] = scontrino; saveScontrini(d);
    },
  },

  // ── Ticket Embed ─────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("ticket-embed").setDescription("Invia embed per aprire ticket (solo owner del bot)")
      .addChannelOption(o => o.setName("canale").setDescription("Canale").addChannelTypes(ChannelType.GuildText).setRequired(true))
      .addChannelOption(o => o.setName("categoria").setDescription("Categoria ticket").addChannelTypes(ChannelType.GuildCategory).setRequired(true))
      .addStringOption(o => o.setName("messaggio").setDescription("Messaggio embed").setRequired(false))
      .addStringOption(o => o.setName("titolo").setDescription("Titolo embed").setRequired(false))
      .addStringOption(o => o.setName("colore").setDescription("Colore").addChoices({ name: "Blu", value: "blue" }, { name: "Verde", value: "green" }, { name: "Rosso", value: "red" }, { name: "Giallo", value: "yellow" }, { name: "Viola", value: "purple" }).setRequired(false)),
    async execute(interaction) {
      if (interaction.user.username.toLowerCase() !== BOT_OWNER_USERNAME) { await interaction.reply({ content: "❌ Solo il proprietario del bot può usare questo comando.", ephemeral: true }); return; }
      await interaction.deferReply({ ephemeral: true });
      const canale = interaction.options.getChannel("canale", true); const categoria = interaction.options.getChannel("categoria", true);
      const messaggio = interaction.options.getString("messaggio") ?? "Clicca il pulsante per aprire un ticket.";
      const titolo = interaction.options.getString("titolo") ?? "🎫 Supporto";
      const coloriMap = { blue: 0x5865f2, green: Colors.Green, red: Colors.Red, yellow: Colors.Yellow, purple: Colors.Purple };
      const colore = coloriMap[interaction.options.getString("colore") ?? "blue"] ?? 0x5865f2;
      const config = loadTicketConfig(); if (!config[interaction.guildId]) config[interaction.guildId] = {};
      config[interaction.guildId].categoryId = categoria.id; saveTicketConfig(config);
      const embed = new EmbedBuilder().setColor(colore).setTitle(titolo).setDescription(messaggio).addFields({ name: "📂 Categoria", value: categoria.name, inline: true }).setFooter({ text: "Apri un ticket per ricevere assistenza" }).setTimestamp();
      const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`ticket_open_${interaction.guildId}`).setLabel("🎫 Apri Ticket").setStyle(ButtonStyle.Primary));
      try { await canale.send({ embeds: [embed], components: [row] }); await interaction.editReply({ content: `✅ Embed ticket inviato in <#${canale.id}>.` }); }
      catch (err) { await interaction.editReply({ content: `❌ Impossibile inviare l'embed. Controlla i permessi del bot.` }); }
    },
  },

  // ── Ticket Add ───────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("ticket-add").setDescription("Aggiunge un utente al ticket attuale")
      .addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID) && !member?.permissions.has(PermissionFlagsBits.ManageMessages)) { await interaction.editReply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può aggiungere utenti ai ticket.")] }); return; }
      const tickets = loadTickets(); const ticket = Object.values(tickets[interaction.guildId] ?? {}).find(t => t.channelId === interaction.channelId && t.status === "aperto");
      if (!ticket) { await interaction.editReply({ embeds: [errorEmbed("Errore", "Usabile solo in un ticket aperto.")] }); return; }
      const target = interaction.options.getUser("utente", true);
      if (target.id === ticket.userId) { await interaction.editReply({ embeds: [errorEmbed("Errore", "Questo utente è già il proprietario del ticket.")] }); return; }
      try {
        await interaction.channel.permissionOverwrites.edit(target.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
        await interaction.editReply({ embeds: [successEmbed("Utente Aggiunto", `<@${target.id}> aggiunto al ticket.`)] });
        await interaction.channel.send({ content: `➕ <@${target.id}> aggiunto al ticket da <@${interaction.user.id}>.` });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },

  // ── Ticket Remove ────────────────────────────────────────────
  {
    data: new SlashCommandBuilder().setName("ticket-remove").setDescription("Rimuove un utente dal ticket attuale")
      .addUserOption(o => o.setName("utente").setDescription("Utente").setRequired(true)),
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member?.roles.cache.has(STAFF_ROLE_ID) && !member?.permissions.has(PermissionFlagsBits.ManageMessages)) { await interaction.editReply({ embeds: [errorEmbed("Permesso Negato", "Solo lo staff può rimuovere utenti dai ticket.")] }); return; }
      const tickets = loadTickets(); const ticket = Object.values(tickets[interaction.guildId] ?? {}).find(t => t.channelId === interaction.channelId && t.status === "aperto");
      if (!ticket) { await interaction.editReply({ embeds: [errorEmbed("Errore", "Usabile solo in un ticket aperto.")] }); return; }
      const target = interaction.options.getUser("utente", true);
      if (target.id === ticket.userId) { await interaction.editReply({ embeds: [errorEmbed("Errore", "Non puoi rimuovere il proprietario del ticket.")] }); return; }
      if (target.id === interaction.client.user.id) { await interaction.editReply({ embeds: [errorEmbed("Errore", "Non puoi rimuovere il bot.")] }); return; }
      try {
        await interaction.channel.permissionOverwrites.delete(target.id);
        await interaction.editReply({ embeds: [successEmbed("Utente Rimosso", `<@${target.id}> rimosso dal ticket.`)] });
        await interaction.channel.send({ content: `➖ <@${target.id}> rimosso dal ticket da <@${interaction.user.id}>.` });
      } catch (err) { await interaction.editReply({ embeds: [errorEmbed("Errore", err instanceof Error ? err.message : String(err))] }); }
    },
  },
];

// ============================================================
// GESTIONE BOTTONI
// ============================================================
async function handleButton(interaction) {
  const id = interaction.customId;

  // Poll SSU
  if (id.startsWith("poll_ssu_")) {
    const parts = id.split("_"); const vote = parts[2]; const pollId = parts.slice(3).join("_");
    const poll = activePolls.get(pollId);
    if (!poll) { await interaction.reply({ content: "Questo sondaggio è terminato.", ephemeral: true }); return; }
    if (Date.now() > poll.endsAt) { await interaction.reply({ content: "Il sondaggio è già scaduto.", ephemeral: true }); return; }
    poll.yes.delete(interaction.user.id); poll.no.delete(interaction.user.id);
    if (vote === "yes") poll.yes.add(interaction.user.id); else poll.no.add(interaction.user.id);
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`poll_ssu_yes_${pollId}`).setLabel("✅ Sì").setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId(`poll_ssu_no_${pollId}`).setLabel("❌ No").setStyle(ButtonStyle.Danger));
    await interaction.update({ embeds: [new EmbedBuilder().setColor(Colors.Yellow).setTitle("🗳️ Sondaggio SSU").setDescription("Votate per decidere se effettuare un SSU!").addFields({ name: "✅ Sì", value: `${poll.yes.size} voti`, inline: true }, { name: "❌ No", value: `${poll.no.size} voti`, inline: true }).setTimestamp(poll.endsAt)], components: [row] });
    return;
  }

  // Scontrino
  if (id.startsWith("scontrino_")) {
    const parts = id.split("_");
    const d = loadScontrini();

    if (parts[1] === "pay") {
      const method = parts[2]; const scId = parts[3]; const scontrino = d[scId];
      if (!scontrino) { await interaction.reply({ content: "Scontrino non trovato.", ephemeral: true }); return; }
      if (scontrino.status !== "in_attesa") { await interaction.reply({ content: "Questo scontrino è già stato pagato.", ephemeral: true }); return; }
      if (scontrino.buyerId && interaction.user.id !== scontrino.buyerId) { await interaction.reply({ content: `❌ Solo <@${scontrino.buyerId}> può pagare questo scontrino.`, ephemeral: true }); return; }

      const accPre = getAccount(interaction.guildId, interaction.user.id);
      if (accPre.blocked) { await interaction.reply({ content: "❌ Il tuo conto è bloccato.", ephemeral: true }); return; }
      if (accPre.balance < scontrino.total) { await interaction.reply({ content: `❌ Saldo insufficiente. Hai **${formatEur(accPre.balance)}** ma lo scontrino è **${formatEur(scontrino.total)}**.`, ephemeral: true }); return; }

      const note = `Pagamento ${method === "card" ? "carta" : "contanti"} scontrino #${scId}`;
      const result = withdraw(interaction.guildId, interaction.user.id, scontrino.total, note);
      if (!result.ok) { await interaction.reply({ content: `❌ Pagamento fallito: ${result.error}`, ephemeral: true }); return; }

      scontrino.status = method === "card" ? "pagato_carta" : "pagato_contanti";
      scontrino.paidBy = interaction.user.tag; scontrino.paidAt = new Date().toISOString(); scontrino.saldoRimanente = result.account.balance;
      saveScontrini(d);

      await interaction.update({ content: null, embeds: [buildScontrinoEmbed(scontrino)], components: [] });
      const methodLabel = method === "card" ? "con carta 💳" : "in contanti 💵";
      await interaction.followUp({ content: `✅ <@${interaction.user.id}> ha pagato **${formatEur(scontrino.total)}** ${methodLabel}.\n💰 Saldo rimanente: **${formatEur(result.account.balance)}**`, ephemeral: false });
      await sendScontrinoPaymentLog(interaction.guildId, scontrino, interaction.user, method, result.account.balance);
    }
    return;
  }

  // Ticket: Apri
  if (id.startsWith("ticket_open_")) {
    const guildId = id.replace("ticket_open_", "");
    const config = loadTicketConfig(); const guildConfig = config[guildId];
    if (!guildConfig?.categoryId) { await interaction.reply({ content: "❌ Configurazione ticket non trovata.", ephemeral: true }); return; }
    const tickets = loadTickets(); if (!tickets[guildId]) tickets[guildId] = {};
    const existing = Object.values(tickets[guildId]).find(t => t.userId === interaction.user.id && t.status === "aperto");
    if (existing) { await interaction.reply({ content: `❌ Hai già un ticket aperto: <#${existing.channelId}>`, ephemeral: true }); return; }
    await interaction.deferReply({ ephemeral: true });
    try {
      const category = await interaction.guild.channels.fetch(guildConfig.categoryId).catch(() => null);
      if (!category) { await interaction.editReply({ content: "❌ Categoria non trovata." }); return; }
      const channelName = `ticket-${interaction.user.username.replace(/[^a-z0-9]/gi, "").toLowerCase() || interaction.user.id}`;
      const ticketChannel = await interaction.guild.channels.create({ name: channelName, type: ChannelType.GuildText, parent: guildConfig.categoryId, permissionOverwrites: [{ id: interaction.guild.roles.everyone, deny: [PermissionFlagsBits.ViewChannel] }, { id: STAFF_ROLE_ID, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }, { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }, { id: interaction.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels] }] });
      const ticketId = Date.now().toString(36).toUpperCase();
      tickets[guildId][ticketId] = { id: ticketId, userId: interaction.user.id, userTag: interaction.user.tag, channelId: ticketChannel.id, status: "aperto", claimed: false, claimedBy: null, openedAt: new Date().toISOString() };
      saveTickets(tickets);
      const welcomeEmbed = new EmbedBuilder().setColor(0x5865f2).setTitle(`🎫 Ticket #${ticketId}`).setDescription(`Benvenuto <@${interaction.user.id}>!\n\nIl nostro staff ti risponderà il prima possibile.`).addFields({ name: "Aperto da", value: `<@${interaction.user.id}> (${interaction.user.tag})`, inline: true }, { name: "Stato", value: "⏳ In attesa di staff", inline: true }).setTimestamp().setFooter({ text: `ID: ${ticketId}` });
      await ticketChannel.send({ content: `<@${interaction.user.id}> <@&${STAFF_ROLE_ID}>`, embeds: [welcomeEmbed], components: [buildTicketButtons(ticketId, guildId, false)] });
      await interaction.editReply({ content: `✅ Ticket aperto! Vai in <#${ticketChannel.id}>` });
    } catch (err) { logger.error({ err }, "Errore apertura ticket"); await interaction.editReply({ content: "❌ Errore durante l'apertura del ticket." }); }
    return;
  }

  // Ticket: Claima
  if (id.startsWith("ticket_claim_")) {
    const parts = id.split("_"); const ticketId = parts[2]; const guildId = parts[3];
    const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    if (!member?.roles.cache.has(STAFF_ROLE_ID)) { await interaction.reply({ content: "❌ Non hai il ruolo necessario per claimare.", ephemeral: true }); return; }
    const tickets = loadTickets(); const ticket = tickets[guildId]?.[ticketId];
    if (!ticket) { await interaction.reply({ content: "❌ Ticket non trovato.", ephemeral: true }); return; }
    if (ticket.claimed) { await interaction.reply({ content: `❌ Già claimato da **${ticket.claimedBy}**.`, ephemeral: true }); return; }
    ticket.claimed = true; ticket.claimedBy = interaction.user.tag; ticket.claimedById = interaction.user.id; saveTickets(tickets);
    const updEmbed = new EmbedBuilder().setColor(Colors.Green).setTitle(`🎫 Ticket #${ticketId}`).setDescription(`Benvenuto <@${ticket.userId}>!\n\nIl nostro staff ti risponderà il prima possibile.`).addFields({ name: "Aperto da", value: `<@${ticket.userId}> (${ticket.userTag})`, inline: true }, { name: "Stato", value: `✅ Claimato da <@${interaction.user.id}>`, inline: true }).setTimestamp().setFooter({ text: `ID: ${ticketId}` });
    await interaction.update({ embeds: [updEmbed], components: [buildTicketButtons(ticketId, guildId, true)] });
    await interaction.channel.send({ content: `👋 <@${ticket.userId}>, oggi ti assisterà <@${interaction.user.id}>.` });
    return;
  }

  // Ticket: Chiudi
  if (id.startsWith("ticket_close_")) {
    const parts = id.split("_"); const ticketId = parts[2]; const guildId = parts[3];
    const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    const tickets = loadTickets(); const ticket = tickets[guildId]?.[ticketId];
    const isStaff = member?.roles.cache.has(STAFF_ROLE_ID) || member?.permissions.has(PermissionFlagsBits.ManageMessages);
    const isOwner = ticket?.userId === interaction.user.id;
    if (!isStaff && !isOwner) { await interaction.reply({ content: "❌ Non hai i permessi per chiudere questo ticket.", ephemeral: true }); return; }
    await interaction.deferReply({ ephemeral: false });
    await interaction.editReply({ embeds: [new EmbedBuilder().setColor(Colors.Red).setTitle("🔒 Ticket Chiuso").setDescription(`Chiuso da **${interaction.user.tag}**. Il canale verrà eliminato tra 5 secondi.`).setTimestamp()] });
    if (ticket) { ticket.status = "chiuso"; ticket.closedAt = new Date().toISOString(); ticket.closedBy = interaction.user.tag; saveTickets(tickets); }
    try {
      const transcriptText = await fetchTranscript(interaction.channel);
      const attachment = new AttachmentBuilder(Buffer.from(transcriptText, "utf-8"), { name: `transcript-${ticketId}.txt` });
      const transcriptChannel = await interaction.client.channels.fetch(TRANSCRIPT_CHANNEL_ID).catch(() => null);
      if (transcriptChannel) {
        const trEmbed = new EmbedBuilder().setColor(0x5865f2).setTitle(`📋 Transcript Ticket #${ticketId}`).addFields({ name: "Aperto da", value: ticket ? `<@${ticket.userId}> (${ticket.userTag})` : "N/D", inline: true }, { name: "Chiuso da", value: interaction.user.tag, inline: true }, { name: "Claimato da", value: ticket?.claimedBy ?? "Non claimato", inline: true }, { name: "Aperto il", value: ticket ? new Date(ticket.openedAt).toLocaleString("it-IT") : "N/D", inline: true }, { name: "Chiuso il", value: new Date().toLocaleString("it-IT"), inline: true }).setTimestamp();
        await transcriptChannel.send({ embeds: [trEmbed], files: [attachment] });
      }
    } catch (err) { logger.error({ err }, "Errore invio transcript"); }
    setTimeout(async () => { await interaction.channel.delete().catch(() => {}); }, 5000);
  }
}

// ============================================================
// SETUP BOT
// ============================================================
const TOKEN   = process.env["DISCORD_BOT_TOKEN"];
const CLIENT_ID = process.env["CLIENT_ID"];

if (!TOKEN) throw new Error("Variabile d'ambiente DISCORD_BOT_TOKEN mancante");
if (!CLIENT_ID) throw new Error("Variabile d'ambiente CLIENT_ID mancante");

const commandMap = new Collection();
for (const cmd of commands) commandMap.set(cmd.data.name, cmd);

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildMembers, GatewayIntentBits.MessageContent, GatewayIntentBits.DirectMessages] });

client.once(Events.ClientReady, async (c) => {
  _botClient = c;
  logger.info({ tag: c.user.tag }, "Bot Discord online!");
  const rest = new REST({ version: "10" }).setToken(TOKEN);
  const commandData = commands.map(cmd => cmd.data.toJSON());
  logger.info({ count: commandData.length }, "Registrazione comandi slash...");
  await rest.put(Routes.applicationCommands(c.user.id), { body: commandData });
  logger.info("Comandi slash registrati globalmente.");
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isChatInputCommand()) {
    const cmd = commandMap.get(interaction.commandName);
    if (!cmd) return;
    try { await cmd.execute(interaction); }
    catch (err) { logger.error({ err, command: interaction.commandName }, "Errore esecuzione comando"); const msg = { content: "Si è verificato un errore.", ephemeral: true }; if (interaction.replied || interaction.deferred) await interaction.followUp(msg).catch(() => {}); else await interaction.reply(msg).catch(() => {}); }
  } else if (interaction.isButton()) {
    try { await handleButton(interaction); }
    catch (err) { logger.error({ err, buttonId: interaction.customId }, "Errore gestione bottone"); const msg = { content: "Errore durante l'elaborazione.", ephemeral: true }; if (interaction.replied || interaction.deferred) await interaction.followUp(msg).catch(() => {}); else await interaction.reply(msg).catch(() => {}); }
  }
});

client.login(TOKEN);
