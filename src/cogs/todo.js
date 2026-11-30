import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  Events,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { Cog } from '../core/Cog.js';
import { ROOMS, SHEET_IDS } from '../config.js';
import { S, fmt, nowVN, Mutex } from '../utils.js';

// ==========================================
// TO-DO LIST (kênh ROOMS.NHAC_VIEC)
// Bảng điều khiển cố định (/todopanel) với các nút:
//   ➕ Thêm việc (form: nội dung + Priority) · 📋 Xem danh sách · 📜 Đã hoàn thành (ai, lúc nào)
//   ✅ Hoàn thành · ✏️ Đổi Priority · 🗑️ Xoá
// Danh sách xếp theo Priority 🔴 Cao → 🟡 Trung bình → 🟢 Thấp (bấm nút: chỉ người bấm thấy).
// Lệnh: /todopanel (đặt bảng) · /todo [cao|tb|thap] <nội dung> (thêm nhanh) · /todolist (xem danh sách, công khai)
// Quyền: không giới hạn, ai xem được kênh cũng dùng được mọi lệnh / nút
// Lưu ở tab "Todo" của GCPD DATA (tự tạo). Cột "Người phụ trách", "Hạn", "Đã nhắc" giữ lại cho khớp dữ liệu cũ, không dùng nữa.
// ==========================================
const TAB = 'Todo';
const HEADER = [
  'ID', 'Việc', 'Priority', 'Người phụ trách', 'Hạn', 'Trạng thái', 'Người tạo', 'ID người tạo',
  'Tạo lúc', 'Người hoàn thành', 'Xong lúc', 'Đã nhắc',
];
const C = { ID: 0, TEXT: 1, PRIO: 2, STATUS: 5, BY: 6, BY_ID: 7, AT: 8, DONE_BY: 9, DONE_AT: 10 };
const OPEN = 'Đang làm';
const DONE = 'Xong';
const DELETED = 'Đã xoá';

const PRIOS = {
  1: { name: 'Cao', icon: '🔴', style: ButtonStyle.Danger },
  2: { name: 'Trung bình', icon: '🟡', style: ButtonStyle.Primary },
  3: { name: 'Thấp', icon: '🟢', style: ButtonStyle.Success },
};
const prioOfName = (name) => Number(Object.keys(PRIOS).find((k) => PRIOS[k].name === S(name))) || 2;
// "1" / "cao" / "c" / "high" / "!1" ... -> 1..3, không hiểu -> null
function parsePrio(raw) {
  const s = S(raw).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/^!/, '');
  if (!s) return null;
  if (['1', 'cao', 'c', 'high', 'h', 'gap', 'khan'].includes(s)) return 1;
  if (['2', 'tb', 'trung binh', 'trungbinh', 'vua', 'medium', 'm', 'binh thuong'].includes(s)) return 2;
  if (['3', 'thap', 't', 'low', 'l'].includes(s)) return 3;
  return null;
}

const ID = 'td'; // tiền tố customId
const BOARD_TITLE = '📋 TO-DO LIST GCPD'; // bảng điều khiển (nút bấm)
const LIST_TITLE = '📋 VIỆC CẦN LÀM'; // danh sách việc (và tiêu đề bảng cũ để /todopanel dọn)
const DONE_TITLE = '📜 VIỆC ĐÃ HOÀN THÀNH';
const nowText = () => fmt(nowVN(), 'DD/MM/YYYY HH:mm:ss');
// "30/11/2026 08:27:13" -> số để sắp xếp (không cần đúng múi giờ)
const parseVN = (s) => {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(S(s));
  return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] ?? 0)) : null;
};

const btn = (id, label, style, emoji) => {
  const b = new ButtonBuilder().setCustomId(`${ID}:${id}`).setLabel(label).setStyle(style);
  if (emoji) b.setEmoji(emoji);
  return b;
};
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const eph = (content, components = []) => ({ content, components, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export default class Todo extends Cog {
  constructor(bot) {
    super(bot);
    this.lock = new Mutex();
    this.commands = {
      todopanel: (ctx) => this.postPanel(ctx),
      todo: (ctx, ...a) => this.quickAdd(ctx, a.join(' ')),
      todolist: (ctx, arg) => this.listCmd(ctx, arg),
    };
    this.onInteraction = (i) =>
      this.handle(i).catch(async (e) => {
        console.error('[Todo] LỖI xử lý:', e);
        if (i.isRepliable() && !i.replied && !i.deferred) await i.reply(eph(`❌ Lỗi: ${e.message}`)).catch(() => {});
      });
    bot.on(Events.InteractionCreate, this.onInteraction);
  }

  unload() {
    this.bot.off(Events.InteractionCreate, this.onInteraction);
    super.unload();
  }

  channel() {
    return ROOMS.NHAC_VIEC ? this.bot.channels.cache.get(ROOMS.NHAC_VIEC) ?? null : null;
  }

  inChannel(ctx) {
    return !ROOMS.NHAC_VIEC || ctx.channel.id === ROOMS.NHAC_VIEC;
  }

  // ==========================================
  // DỮ LIỆU (tab Todo)
  // ==========================================
  async sheet() {
    const [ws] = await this.bot.gs.ensureWorksheet(SHEET_IDS.MAIN, TAB, { cols: HEADER.length });
    const rows = await ws.getAllValues();
    if (!rows.length || S(rows[0][0]) !== HEADER[0]) {
      await ws.updateRange('A1', [HEADER]);
      if (!rows.length) rows.push([...HEADER]);
      else rows[0] = [...HEADER];
    }
    return { ws, rows };
  }

  async tasks() {
    const { ws, rows } = await this.sheet();
    const all = rows
      .map((r, i) => {
        if (!i) return null;
        const get = (c) => S(r[c]).replace(/^'/, '');
        return {
          row: i + 1, id: Number(get(C.ID)), text: get(C.TEXT), prio: prioOfName(get(C.PRIO)), status: get(C.STATUS), byId: get(C.BY_ID),
          by: get(C.BY), at: get(C.AT), doneBy: get(C.DONE_BY), doneAt: get(C.DONE_AT),
        };
      })
      .filter((t) => t && t.id);
    const open = all.filter((t) => t.status === OPEN).sort((a, b) => a.prio - b.prio || a.id - b.id);
    return { ws, all, open };
  }

  // Không giới hạn quyền: ai xem được kênh cũng hoàn thành / xoá / đổi Priority được
  canEdit() {
    return true;
  }

  // ==========================================
  // BẢNG ĐIỀU KHIỂN + DANH SÁCH
  // ==========================================
  async listEmbed() {
    const { open } = await this.tasks();
    const embed = new EmbedBuilder()
      .setTitle(LIST_TITLE)
      .setColor(open.some((t) => t.prio === 1) ? 0xe74c3c : open.length ? 0xf1c40f : 0x2ecc71)
      .setFooter({ text: `${open.length} việc đang làm · ${fmt(nowVN(), 'HH:mm DD/MM/YYYY')}` });
    if (!open.length) embed.setDescription('✅ Không còn việc nào. Bấm **➕ Thêm việc** để tạo việc mới.');
    let total = 0;
    for (const p of [1, 2, 3]) {
      const list = open.filter((t) => t.prio === p);
      if (!list.length) continue;
      let value = '';
      let shown = 0;
      for (const t of list) {
        const line = `**#${t.id}** ${clip(t.text, 200)}`;
        if (value.length + line.length + 40 > 1024 || total + line.length > 5000) break;
        value += `${line}\n`;
        total += line.length;
        shown++;
      }
      if (shown < list.length) value += `*… và ${list.length - shown} việc nữa*`;
      embed.addFields({ name: `${PRIOS[p].icon} ${PRIOS[p].name} (${list.length})`, value: value || '—' });
    }
    return embed;
  }

  // Việc đã hoàn thành gần nhất (mới nhất trước): ai hoàn thành, lúc nào
  async doneEmbed(limit = 25) {
    const { all } = await this.tasks();
    const done = all.filter((t) => t.status === DONE).sort((a, b) => (parseVN(b.doneAt) ?? 0) - (parseVN(a.doneAt) ?? 0) || b.id - a.id);
    const embed = new EmbedBuilder()
      .setTitle(DONE_TITLE)
      .setColor(0x2ecc71)
      .setFooter({ text: `${done.length} việc đã hoàn thành${done.length > limit ? ` · hiện ${limit} việc gần nhất` : ''}` });
    if (!done.length) return embed.setDescription('Chưa có việc nào hoàn thành.');
    let desc = '';
    for (const t of done.slice(0, limit)) {
      const line =
        `${PRIOS[t.prio].icon} **#${t.id}** ${clip(t.text, 120)}\n` +
        `　✅ \`${t.doneAt.slice(0, 16) || '?'}\` bởi **${t.doneBy || '?'}**${t.at ? ` · tạo \`${t.at.slice(0, 16)}\`` : ''}\n`;
      if (desc.length + line.length > 4000) break;
      desc += line;
    }
    return embed.setDescription(desc);
  }

  panelPayload() {
    const embed = new EmbedBuilder()
      .setTitle(BOARD_TITLE)
      .setColor(0x5865f2)
      .setDescription(
        [
          '**➕ Thêm việc** — nhập nội dung và Priority',
          '**📋 Xem danh sách** — tất cả việc đang làm (xếp theo Priority)',
          '**📜 Đã hoàn thành** — việc đã xong, ai làm, lúc nào',
          '**✅ Hoàn thành** · **✏️ Đổi Priority** · **🗑️ Xoá** — chọn việc trong danh sách',
          '',
          `Priority: ${[1, 2, 3].map((p) => `${PRIOS[p].icon} ${PRIOS[p].name}`).join(' · ')}`,
          'Lệnh: `/todo [cao|tb|thap] <nội dung>` thêm nhanh · `/todolist` xem danh sách · `/todolist xong` việc đã hoàn thành',
        ].join('\n'),
      )
      .setFooter({ text: 'Danh sách hiện khi bấm nút, chỉ người bấm thấy' });
    const components = [
      row(
        btn('add', 'Thêm việc', ButtonStyle.Success, '➕'),
        btn('list', 'Xem danh sách', ButtonStyle.Primary, '📋'),
        btn('history', 'Đã hoàn thành', ButtonStyle.Secondary, '📜'),
      ),
      row(
        btn('done', 'Hoàn thành', ButtonStyle.Success, '✅'),
        btn('prio', 'Đổi Priority', ButtonStyle.Secondary, '✏️'),
        btn('del', 'Xoá', ButtonStyle.Danger, '🗑️'),
      ),
    ];
    return { embeds: [embed], components, allowedMentions: { parse: [] } };
  }

  // /todopanel: xoá bảng cũ (nếu có) rồi đặt bảng điều khiển mới
  async postPanel(ctx) {
    if (!ROOMS.NHAC_VIEC) return ctx.reply('⚠️ Chưa cấu hình ROOMS.NHAC_VIEC trong config.js.');
    if (!this.inChannel(ctx)) return ctx.reply(`⚠️ Lệnh này chỉ dùng trong <#${ROOMS.NHAC_VIEC}>.`);
    const recent = await ctx.channel.messages.fetch({ limit: 100 }).catch(() => null);
    const olds = recent?.filter((x) => x.author.id === this.bot.user.id && [BOARD_TITLE, LIST_TITLE].includes(x.embeds[0]?.title)) ?? [];
    for (const m of olds.values()) await m.delete().catch(() => {});
    await ctx.channel.send(this.panelPayload());
    return ctx.reply('✅ Đã đặt bảng To-do list.');
  }

  // /todolist [xong]: hiện danh sách (hoặc việc đã hoàn thành) công khai trong kênh
  async listCmd(ctx, arg) {
    if (!this.inChannel(ctx)) return ctx.reply(`⚠️ Lệnh này chỉ dùng trong <#${ROOMS.NHAC_VIEC}>.`);
    const done = /^(xong|da ?xong|đã ?xong|hoan ?thanh|hoàn ?thành|done)$/i.test(S(arg));
    return ctx.reply({ embeds: [done ? await this.doneEmbed() : await this.listEmbed()], allowedMentions: { parse: [] } });
  }

  // ==========================================
  // THÊM VIỆC
  // ==========================================
  async addTask(member, text, prio) {
    return this.lock.run(async () => {
      const { ws, all } = await this.tasks();
      const id = Math.max(0, ...all.map((t) => t.id)) + 1;
      await ws.appendRow([id, text, PRIOS[prio].name, '', '', OPEN, member.displayName, member.id, nowText(), '', '', ''], 'RAW');
      return id;
    });
  }

  // /todo [cao|tb|thap] <nội dung>
  async quickAdd(ctx, raw) {
    if (!this.inChannel(ctx)) return ctx.reply(`⚠️ Lệnh này chỉ dùng trong <#${ROOMS.NHAC_VIEC}>.`);
    let words = S(raw).split(/\s+/).filter(Boolean);
    const prio = parsePrio(words[0]);
    if (prio) words = words.slice(1);
    const text = words.join(' ');
    if (!text) return ctx.reply('⚠️ Cú pháp: `/todo [cao|tb|thap] <nội dung>`. Vd: `/todo cao Họp Sở tối nay`');
    const id = await this.addTask(ctx.author, clip(text, 500), prio ?? 2);
    return ctx.reply(`✅ Đã thêm việc **#${id}** (${PRIOS[prio ?? 2].icon} ${PRIOS[prio ?? 2].name}).`);
  }

  addModal() {
    const input = (id, label, style, opts = {}) => {
      const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(true);
      if (opts.value) t.setValue(opts.value);
      if (opts.max) t.setMaxLength(opts.max);
      return row(t);
    };
    return new ModalBuilder()
      .setCustomId(`${ID}:addm`)
      .setTitle('➕ Thêm việc cần làm')
      .addComponents(
        input('text', 'Nội dung công việc', TextInputStyle.Paragraph, { max: 500 }),
        input('prio', 'Priority (1 Cao · 2 Trung bình · 3 Thấp)', TextInputStyle.Short, { value: '2', max: 12 }),
      );
  }

  async submitAdd(i) {
    const text = S(i.fields.getTextInputValue('text'));
    const prio = parsePrio(i.fields.getTextInputValue('prio'));
    if (!prio) return i.reply(eph('⚠️ Priority không hợp lệ. Nhập **1** (Cao), **2** (Trung bình) hoặc **3** (Thấp).'));
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const id = await this.addTask(i.member, text, prio);
    return i.editReply(`✅ Đã thêm việc **#${id}** (${PRIOS[prio].icon} ${PRIOS[prio].name}).`);
  }

  // ==========================================
  // CHỌN VIỆC (Hoàn thành / Đổi Priority / Xoá)
  // ==========================================
  allowedFor(member, action, open) {
    return action === 'done' ? open : open.filter((t) => this.canEdit(member, t));
  }

  async pickTask(i, action) {
    const { open } = await this.tasks();
    const allowed = this.allowedFor(i.member, action, open);
    if (!allowed.length) return i.reply(eph(open.length ? 'ℹ️ Không có việc nào bạn tạo đang mở.' : 'ℹ️ Không có việc nào đang mở.'));
    const label = { done: 'hoàn thành', prio: 'đổi Priority', del: 'xoá' }[action];
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`${ID}:pick:${action}`)
      .setPlaceholder(`Chọn việc cần ${label}`)
      .setMinValues(1)
      .setMaxValues(action === 'prio' ? 1 : Math.min(allowed.length, 25))
      .addOptions(allowed.slice(0, 25).map((t) => ({ label: clip(`#${t.id} ${t.text}`, 100), value: String(t.id), emoji: PRIOS[t.prio].icon })));
    return i.reply(eph(`Chọn việc cần **${label}**${allowed.length > 25 ? ' (hiện 25 việc đầu)' : ''}:`, [row(menu)]));
  }

  async onPick(i, action) {
    const ids = i.values.map(Number);
    if (action === 'prio') {
      const id = ids[0];
      return i.update({
        content: `Chọn Priority mới cho việc **#${id}**:`,
        components: [row(...[1, 2, 3].map((p) => btn(`setp:${id}:${p}`, PRIOS[p].name, PRIOS[p].style, PRIOS[p].icon)))],
      });
    }
    await i.deferUpdate();
    const done = await this.lock.run(async () => {
      const { ws, open } = await this.tasks();
      const targets = this.allowedFor(i.member, action, open).filter((t) => ids.includes(t.id));
      if (!targets.length) return [];
      const status = action === 'done' ? DONE : DELETED;
      await ws.updateCells(
        targets.flatMap((t) => [
          { row: t.row, col: C.STATUS + 1, value: status },
          { row: t.row, col: C.DONE_BY + 1, value: i.member.displayName },
          { row: t.row, col: C.DONE_AT + 1, value: nowText() },
        ]),
        'RAW',
      );
      return targets;
    });
    if (!done.length) return i.editReply({ content: 'ℹ️ Việc đã được xử lý trước đó hoặc bạn không có quyền.', components: [] });
    const list = done.map((t) => `**#${t.id}** ${clip(t.text, 80)}`).join('\n');
    await i.editReply({ content: `${action === 'done' ? '✅ Đã hoàn thành' : '🗑️ Đã xoá'}:\n${list}`, components: [] });
    if (action === 'done') {
      await this.channel()
        ?.send({ content: `✅ **${i.member.displayName}** đã hoàn thành:\n${list}`, allowedMentions: { parse: [] } })
        .catch(() => {});
    }
  }

  async setPrio(i, id, prio) {
    await i.deferUpdate();
    const t = await this.lock.run(async () => {
      const { ws, open } = await this.tasks();
      const task = open.find((x) => x.id === id);
      if (!task || !this.canEdit(i.member, task)) return null;
      await ws.updateCell(task.row, C.PRIO + 1, PRIOS[prio].name, 'RAW');
      return task;
    });
    if (!t) return i.editReply({ content: 'ℹ️ Việc không còn mở hoặc bạn không có quyền.', components: [] });
    return i.editReply({ content: `✏️ Việc **#${id}**: ${PRIOS[t.prio].icon} ${PRIOS[t.prio].name} → ${PRIOS[prio].icon} **${PRIOS[prio].name}**`, components: [] });
  }

  // ==========================================
  // ĐIỀU PHỐI INTERACTION — customId "td:..."
  // ==========================================
  async handle(i) {
    if (!(i.isButton() || i.isModalSubmit() || i.isStringSelectMenu()) || !i.customId.startsWith(`${ID}:`) || !i.inGuild()) return;
    const [, action, a, b] = i.customId.split(':');
    if (i.isModalSubmit() && action === 'addm') return this.submitAdd(i);
    if (i.isStringSelectMenu() && action === 'pick') return this.onPick(i, a);
    if (!i.isButton()) return;
    if (action === 'add') return i.showModal(this.addModal());
    if (action === 'list' || action === 'history') {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const embed = action === 'list' ? await this.listEmbed() : await this.doneEmbed();
      return i.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
    }
    if (['done', 'prio', 'del'].includes(action)) return this.pickTask(i, action);
    if (action === 'setp') return this.setPrio(i, Number(a), Number(b));
    // Nút của bảng kiểu cũ (Làm mới / Việc của tôi)
    return i.reply(eph('ℹ️ Bảng này đã cũ. PD bot admin gõ `/todopanel` để đặt bảng mới.'));
  }
}
