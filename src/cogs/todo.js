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
import { S, fmt, nowVN, isBotAdmin, NO_PERM, Mutex, callsignOf, csToMemberMap } from '../utils.js';

// ==========================================
// TO-DO LIST (kênh ROOMS.NHAC_VIEC)
// Bảng việc cần làm luôn nằm cuối kênh, xếp theo Priority 🔴 Cao → 🟡 Trung bình → 🟢 Thấp, rồi theo hạn.
// Nút trên bảng: ➕ Thêm việc (form) · ✅ Hoàn thành · ✏️ Đổi Priority · 🗑️ Xoá · 🔄 Làm mới
// Lệnh: /todopanel (PD bot admin, đặt bảng) · /todo [cao|tb|thap] <nội dung> [@tag] (thêm nhanh)
// Giao việc -> tag người phụ trách. Có hạn -> nhắc trước 30 phút + nhắc khi quá hạn.
// Quyền: Hoàn thành = người tạo / người phụ trách / admin · Xoá, đổi Priority = người tạo / admin
// Lưu ở tab "Todo" của GCPD DATA (tự tạo).
// ==========================================
const TAB = 'Todo';
const HEADER = [
  'ID', 'Việc', 'Priority', 'Người phụ trách', 'Hạn', 'Trạng thái', 'Người tạo', 'ID người tạo',
  'Tạo lúc', 'Người hoàn thành', 'Xong lúc', 'Đã nhắc',
];
const C = { ID: 0, TEXT: 1, PRIO: 2, ASSIGN: 3, DUE: 4, STATUS: 5, BY: 6, BY_ID: 7, AT: 8, DONE_BY: 9, DONE_AT: 10, REMIND: 11 };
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
const BOARD_TITLE = '📋 VIỆC CẦN LÀM';
const VN = 7 * 3600_000;
const nowText = () => fmt(nowVN(), 'DD/MM/YYYY HH:mm:ss');
// "30/11/2026 21:00" (giờ VN) <-> ms thật
const parseVN = (s) => {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})/.exec(S(s));
  return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) - VN : null;
};
const vnText = (ms) => fmt(new Date(ms + VN), 'DD/MM/YYYY HH:mm');

// Hạn người dùng nhập -> ms. Hỗ trợ: "21:00" · "mai 20:00" · "30/11" · "30/11 21h" · "30/11/2026 21:00". Rỗng -> null, sai -> NaN
function parseDue(raw) {
  let s = S(raw).toLowerCase().replace(/(\d)\s*h\s*(\d{2})/, '$1:$2').replace(/(\d)\s*h\b/, '$1:00');
  if (!s) return null;
  const now = nowVN();
  let y = now.getUTCFullYear();
  let mo = now.getUTCMonth();
  let d = now.getUTCDate();
  let hasDate = false;
  if (/\b(mai|ngay mai|ngày mai)\b/.test(s)) {
    d += 1;
    hasDate = true;
    s = s.replace(/ngày mai|ngay mai|mai/, '');
  } else if (/\b(nay|hôm nay|hom nay)\b/.test(s)) {
    hasDate = true;
    s = s.replace(/hôm nay|hom nay|nay/, '');
  }
  const dm = /(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/.exec(s);
  if (dm) {
    d = +dm[1];
    mo = +dm[2] - 1;
    if (dm[3]) y = dm[3].length === 2 ? 2000 + +dm[3] : +dm[3];
    hasDate = true;
    s = s.replace(dm[0], '');
  }
  const tm = /(\d{1,2}):(\d{2})/.exec(s);
  if (!tm && !hasDate) return NaN;
  const [hh, mm] = tm ? [+tm[1], +tm[2]] : [23, 59];
  if (hh > 23 || mm > 59 || mo > 11 || d < 1 || d > 32) return NaN;
  let ms = Date.UTC(y, mo, d, hh, mm) - VN;
  // Chỉ ghi giờ mà giờ đó đã qua -> hiểu là ngày mai. Ghi ngày/tháng đã qua (không ghi năm) -> năm sau
  if (ms < Date.now() && !hasDate) ms += 86400_000;
  else if (ms < Date.now() - 86400_000 && dm && !dm[3]) ms = Date.UTC(y + 1, mo, d, hh, mm) - VN;
  return ms;
}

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
    this.boardId = null;
    this.lastMemberFetch = 0;
    this.commands = {
      todopanel: (ctx) => this.postPanel(ctx),
      todo: (ctx, ...a) => this.quickAdd(ctx, a.join(' ')),
    };
    // Nhắc hạn (kiểm tra mỗi 2 phút)
    this.loop('todo_remind', 2 * 60_000, () => this.remind(), { before: () => this.sleep(30_000) });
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

  toTask(r, i) {
    const get = (c) => S(r[c]).replace(/^'/, '');
    return {
      row: i + 1,
      id: Number(get(C.ID)),
      text: get(C.TEXT),
      prio: prioOfName(get(C.PRIO)),
      assign: get(C.ASSIGN).split(/[\s,]+/).filter(Boolean),
      due: parseVN(get(C.DUE)),
      status: get(C.STATUS),
      by: get(C.BY),
      byId: get(C.BY_ID),
      reminded: get(C.REMIND),
    };
  }

  async tasks() {
    const { ws, rows } = await this.sheet();
    const all = rows.map((r, i) => (i ? this.toTask(r, i) : null)).filter((t) => t && t.id);
    return { ws, all, open: this.sortTasks(all.filter((t) => t.status === OPEN)) };
  }

  sortTasks(list) {
    return list.sort((a, b) => a.prio - b.prio || (a.due ?? Infinity) - (b.due ?? Infinity) || a.id - b.id);
  }

  async members(guild) {
    if (Date.now() - this.lastMemberFetch > 10 * 60_000) {
      this.lastMemberFetch = Date.now();
      await guild.members.fetch().catch((e) => console.error('[Todo] LỖI tải thành viên:', e.message));
    }
    return csToMemberMap(guild);
  }

  // Callsign hoặc tag <@id> -> danh sách callsign hợp lệ + những cái không tìm thấy
  async resolveAssignees(guild, raw) {
    const csMap = await this.members(guild);
    const ok = [];
    const bad = [];
    for (const tok of S(raw).split(/[\s,;]+/).filter(Boolean)) {
      const id = /^<@!?(\d+)>$/.exec(tok)?.[1];
      const m = id ? guild.members.cache.get(id) : csMap.get(tok);
      if (m) ok.push(callsignOf(m.displayName) || m.displayName);
      else bad.push(tok);
    }
    return { ok: [...new Set(ok)], bad };
  }

  async mentionsOf(guild, task) {
    const csMap = await this.members(guild);
    const list = task.assign.length ? task.assign.map((cs) => csMap.get(cs)?.toString()).filter(Boolean) : [];
    if (!list.length && task.byId) list.push(`<@${task.byId}>`);
    return list;
  }

  isMine(member, task) {
    return member.id === task.byId || task.assign.includes(callsignOf(member.displayName));
  }

  // ==========================================
  // BẢNG VIỆC
  // ==========================================
  taskLine(t, csMap) {
    const who = t.assign.length ? ` · 👤 ${t.assign.map((cs) => (csMap?.get(cs) ? csMap.get(cs).toString() : cs)).join(', ')}` : '';
    let due = '';
    if (t.due) {
      const left = t.due - Date.now();
      due = ` · ⏰ ${fmt(new Date(t.due + VN), 'HH:mm DD/MM')}${left < 0 ? ' **⚠️ quá hạn**' : left < 3600_000 ? ' *(sắp tới hạn)*' : ''}`;
    }
    return `**#${t.id}** ${clip(t.text, 200)}${who}${due}`;
  }

  async boardPayload(guild) {
    const { open } = await this.tasks();
    const csMap = await this.members(guild);
    const embed = new EmbedBuilder()
      .setTitle(BOARD_TITLE)
      .setColor(open.some((t) => t.prio === 1) ? 0xe74c3c : open.length ? 0xf1c40f : 0x2ecc71)
      .setFooter({ text: `${open.length} việc đang làm · cập nhật ${fmt(nowVN(), 'HH:mm DD/MM')}` });
    if (!open.length) embed.setDescription('✅ Không còn việc nào. Bấm **➕ Thêm việc** để tạo việc mới.');
    let total = 0;
    for (const p of [1, 2, 3]) {
      const list = open.filter((t) => t.prio === p);
      if (!list.length) continue;
      let value = '';
      let shown = 0;
      for (const t of list) {
        const line = this.taskLine(t, csMap);
        if (value.length + line.length + 40 > 1024 || total + line.length > 5000) break;
        value += `${line}\n`;
        total += line.length;
        shown++;
      }
      if (shown < list.length) value += `*… và ${list.length - shown} việc nữa*`;
      embed.addFields({ name: `${PRIOS[p].icon} ${PRIOS[p].name} (${list.length})`, value: value || '—' });
    }
    const components = [
      row(
        btn('add', 'Thêm việc', ButtonStyle.Success, '➕'),
        btn('done', 'Hoàn thành', ButtonStyle.Primary, '✅'),
        btn('prio', 'Đổi Priority', ButtonStyle.Secondary, '✏️'),
        btn('del', 'Xoá', ButtonStyle.Danger, '🗑️'),
        btn('refresh', 'Làm mới', ButtonStyle.Secondary, '🔄'),
      ),
    ];
    return { embeds: [embed], components, allowedMentions: { parse: [] } };
  }

  // Tìm bảng cũ của bot trong kênh (sau khi restart)
  async findBoard(ch) {
    if (this.boardId) {
      const m = await ch.messages.fetch(this.boardId).catch(() => null);
      if (m) return m;
    }
    const recent = await ch.messages.fetch({ limit: 50 }).catch(() => null);
    const m = recent?.find((x) => x.author.id === this.bot.user.id && x.embeds[0]?.title === BOARD_TITLE) ?? null;
    this.boardId = m?.id ?? null;
    return m;
  }

  // repost = xoá bảng cũ, gửi bảng mới xuống cuối kênh (sau khi bot gửi thông báo khác)
  async refreshBoard({ repost = false } = {}) {
    const ch = this.channel();
    if (!ch) return;
    const payload = await this.boardPayload(ch.guild);
    const old = await this.findBoard(ch);
    if (old && !repost) return old.edit(payload).catch((e) => console.error('[Todo] LỖI sửa bảng:', e.message));
    if (old) await old.delete().catch(() => {});
    const m = await ch.send(payload).catch((e) => console.error('[Todo] LỖI gửi bảng:', e.message));
    this.boardId = m?.id ?? null;
  }

  // /todopanel
  async postPanel(ctx) {
    if (!isBotAdmin(ctx.author)) return ctx.reply(NO_PERM);
    if (!ROOMS.NHAC_VIEC) return ctx.reply('⚠️ Chưa cấu hình ROOMS.NHAC_VIEC trong config.js.');
    if (ctx.channel.id !== ROOMS.NHAC_VIEC) return ctx.reply(`⚠️ Lệnh này chỉ dùng trong <#${ROOMS.NHAC_VIEC}>.`);
    await this.refreshBoard({ repost: true });
    return ctx.reply('✅ Đã đặt bảng việc cần làm.');
  }

  // ==========================================
  // THÊM VIỆC
  // ==========================================
  async addTask(member, { text, prio, assign, due }) {
    return this.lock.run(async () => {
      const { ws, all } = await this.tasks();
      const id = Math.max(0, ...all.map((t) => t.id)) + 1;
      await ws.appendRow(
        [id, text, PRIOS[prio].name, assign.join(' '), due ? vnText(due) : '', OPEN, member.displayName, member.id, nowText(), '', '', ''],
        'RAW',
      );
      return { id, text, prio, assign, due, byId: member.id };
    });
  }

  // Thông báo việc mới (tag người phụ trách) rồi đưa bảng xuống cuối
  async announceNew(member, task) {
    const ch = this.channel();
    if (!ch) return;
    const csMap = await this.members(ch.guild);
    const tags = task.assign.map((cs) => csMap.get(cs)?.toString()).filter(Boolean);
    const line = this.taskLine({ ...task, assign: [] }, csMap);
    await ch
      .send({
        content: `${PRIOS[task.prio].icon} **Việc mới** (${PRIOS[task.prio].name}) do ${member} tạo: ${line}${tags.length ? `\n👤 Giao cho: ${tags.join(' ')}` : ''}`,
        allowedMentions: { users: tags.map((t) => t.replace(/\D/g, '')) },
      })
      .catch((e) => console.error('[Todo] LỖI báo việc mới:', e.message));
    await this.refreshBoard({ repost: true });
  }

  // /todo [cao|tb|thap] <nội dung> [@tag ...]
  async quickAdd(ctx, raw) {
    if (ROOMS.NHAC_VIEC && ctx.channel.id !== ROOMS.NHAC_VIEC) return ctx.reply(`⚠️ Lệnh này chỉ dùng trong <#${ROOMS.NHAC_VIEC}>.`);
    let words = S(raw).split(/\s+/).filter(Boolean);
    let prio = parsePrio(words[0]);
    if (prio) words = words.slice(1);
    const tags = words.filter((w) => /^<@!?\d+>$/.test(w));
    const text = words.filter((w) => !/^<@!?\d+>$/.test(w)).join(' ');
    if (!text) return ctx.reply('⚠️ Cú pháp: `/todo [cao|tb|thap] <nội dung> [@tag]`. Vd: `/todo cao Họp Sở 21h @609`. Muốn đặt hạn thì bấm **➕ Thêm việc** trên bảng.');
    const { ok } = await this.resolveAssignees(ctx.guild, tags.join(' '));
    const task = await this.addTask(ctx.author, { text: clip(text, 500), prio: prio ?? 2, assign: ok, due: null });
    await ctx.reply(`✅ Đã thêm việc **#${task.id}**.`);
    await this.announceNew(ctx.author, task);
  }

  addModal() {
    const input = (id, label, style, opts = {}) => {
      const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(!!opts.required);
      if (opts.placeholder) t.setPlaceholder(opts.placeholder);
      if (opts.value) t.setValue(opts.value);
      if (opts.max) t.setMaxLength(opts.max);
      return row(t);
    };
    return new ModalBuilder()
      .setCustomId(`${ID}:addm`)
      .setTitle('➕ Thêm việc cần làm')
      .addComponents(
        input('text', 'Nội dung công việc', TextInputStyle.Paragraph, { required: true, max: 500 }),
        input('prio', 'Priority (1 Cao · 2 Trung bình · 3 Thấp)', TextInputStyle.Short, { required: true, value: '2', max: 12 }),
        input('assign', 'Người phụ trách (callsign)', TextInputStyle.Short, { placeholder: 'vd: 609 234 — bỏ trống = không giao', max: 200 }),
        input('due', 'Hạn (bỏ trống = không có hạn)', TextInputStyle.Short, { placeholder: 'vd: 21:00 · mai 20:00 · 30/11 21:00', max: 30 }),
      );
  }

  async submitAdd(i) {
    const text = S(i.fields.getTextInputValue('text'));
    const prio = parsePrio(i.fields.getTextInputValue('prio'));
    const due = parseDue(i.fields.getTextInputValue('due'));
    if (!prio) return i.reply(eph('⚠️ Priority không hợp lệ. Nhập **1** (Cao), **2** (Trung bình) hoặc **3** (Thấp).'));
    if (Number.isNaN(due)) return i.reply(eph('⚠️ Hạn không đọc được. Ví dụ: `21:00`, `mai 20:00`, `30/11 21:00`.'));
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const { ok, bad } = await this.resolveAssignees(i.guild, i.fields.getTextInputValue('assign'));
    const task = await this.addTask(i.member, { text, prio, assign: ok, due });
    await i.editReply(
      `✅ Đã thêm việc **#${task.id}**.` + (bad.length ? `\n⚠️ Không tìm thấy trên Discord: ${bad.join(', ')} (không được giao).` : ''),
    );
    await this.announceNew(i.member, task);
  }

  // ==========================================
  // CHỌN VIỆC (Hoàn thành / Đổi Priority / Xoá)
  // ==========================================
  async pickTask(i, action) {
    const { open } = await this.tasks();
    const admin = isBotAdmin(i.member);
    const allowed = open.filter((t) => admin || (action === 'done' ? this.isMine(i.member, t) : t.byId === i.member.id));
    if (!allowed.length) {
      const why = action === 'done' ? 'bạn tạo hoặc được giao' : 'bạn tạo';
      return i.reply(eph(open.length ? `ℹ️ Không có việc nào ${why} đang mở.` : 'ℹ️ Không có việc nào đang mở.'));
    }
    const label = { done: 'hoàn thành', prio: 'đổi Priority', del: 'xoá' }[action];
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`${ID}:pick:${action}`)
      .setPlaceholder(`Chọn việc cần ${label}`)
      .setMinValues(1)
      .setMaxValues(action === 'prio' ? 1 : Math.min(allowed.length, 25))
      .addOptions(
        allowed.slice(0, 25).map((t) => ({
          label: clip(`#${t.id} ${t.text}`, 100),
          value: String(t.id),
          emoji: PRIOS[t.prio].icon,
          description: clip([t.assign.length ? `👤 ${t.assign.join(', ')}` : '', t.due ? `⏰ ${vnText(t.due)}` : ''].filter(Boolean).join(' · ') || 'Không giao, không hạn', 100),
        })),
      );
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
      const admin = isBotAdmin(i.member);
      const targets = open.filter((t) => ids.includes(t.id) && (admin || (action === 'done' ? this.isMine(i.member, t) : t.byId === i.member.id)));
      if (!targets.length) return [];
      const cells = targets.flatMap((t) =>
        action === 'done'
          ? [
              { row: t.row, col: C.STATUS + 1, value: DONE },
              { row: t.row, col: C.DONE_BY + 1, value: i.member.displayName },
              { row: t.row, col: C.DONE_AT + 1, value: nowText() },
            ]
          : [
              { row: t.row, col: C.STATUS + 1, value: DELETED },
              { row: t.row, col: C.DONE_BY + 1, value: i.member.displayName },
              { row: t.row, col: C.DONE_AT + 1, value: nowText() },
            ],
      );
      await ws.updateCells(cells, 'RAW');
      return targets;
    });
    if (!done.length) return i.editReply({ content: 'ℹ️ Việc đã được xử lý trước đó hoặc bạn không có quyền.', components: [] });
    const list = done.map((t) => `**#${t.id}** ${clip(t.text, 80)}`).join('\n');
    await i.editReply({ content: `${action === 'done' ? '✅ Đã hoàn thành' : '🗑️ Đã xoá'}:\n${list}`, components: [] });
    if (action === 'done') {
      await this.channel()
        ?.send({ content: `✅ ${i.member} đã hoàn thành:\n${list}`, allowedMentions: { parse: [] } })
        .catch(() => {});
      return this.refreshBoard({ repost: true });
    }
    return this.refreshBoard();
  }

  async setPrio(i, id, prio) {
    await i.deferUpdate();
    const t = await this.lock.run(async () => {
      const { ws, open } = await this.tasks();
      const task = open.find((x) => x.id === id);
      if (!task || (!isBotAdmin(i.member) && task.byId !== i.member.id)) return null;
      await ws.updateCell(task.row, C.PRIO + 1, PRIOS[prio].name, 'RAW');
      return task;
    });
    if (!t) return i.editReply({ content: 'ℹ️ Việc không còn mở hoặc bạn không có quyền.', components: [] });
    await i.editReply({ content: `✏️ Việc **#${id}**: ${PRIOS[t.prio].icon} ${PRIOS[t.prio].name} → ${PRIOS[prio].icon} **${PRIOS[prio].name}**`, components: [] });
    return this.refreshBoard();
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
    if (['done', 'prio', 'del'].includes(action)) return this.pickTask(i, action);
    if (action === 'setp') return this.setPrio(i, Number(a), Number(b));
    if (action === 'refresh') {
      await i.deferUpdate();
      return this.refreshBoard();
    }
  }

  // ==========================================
  // NHẮC HẠN: trước 30 phút + khi quá hạn (mỗi việc mỗi mốc nhắc 1 lần, lưu cột "Đã nhắc")
  // ==========================================
  async remind() {
    const ch = this.channel();
    if (!ch) return;
    const { ws, open } = await this.tasks();
    const now = Date.now();
    let sent = false;
    for (const t of open) {
      if (!t.due) continue;
      const flags = new Set(t.reminded.split(',').filter(Boolean));
      let kind = null;
      if (now >= t.due && !flags.has('qh')) kind = 'qh';
      else if (now < t.due && t.due - now <= 30 * 60_000 && !flags.has('30p') && !flags.has('qh')) kind = '30p';
      if (!kind) continue;
      const tags = await this.mentionsOf(ch.guild, t);
      const head = kind === 'qh' ? '⚠️ **Việc đã quá hạn**' : '⏰ **Còn dưới 30 phút tới hạn**';
      await ch
        .send({
          content: `${head} ${tags.join(' ')}\n${PRIOS[t.prio].icon} ${this.taskLine({ ...t, assign: [] })}`,
          allowedMentions: { users: tags.map((x) => x.replace(/\D/g, '')) },
        })
        .catch((e) => console.error('[Todo] LỖI nhắc hạn:', e.message));
      flags.add(kind);
      if (kind === 'qh') flags.add('30p');
      await ws.updateCell(t.row, C.REMIND + 1, [...flags].join(','), 'RAW');
      sent = true;
    }
    if (sent) await this.refreshBoard({ repost: true });
  }
}
