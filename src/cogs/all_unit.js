import { Cog } from '../core/Cog.js';
import { ROOMS } from '../config.js';
import { S, fmt, toVN, csToMemberMap } from '../utils.js';

// ==========================================
// ALL UNIT
// Log dispatch có "all unit" (vd "10-36A - Tấn công PD cần all unit hỗ trợ")
// -> tag TẤT CẢ PD đang onduty (sheet Online, cột H) vào kênh chat chung (ROOMS.CHAT_CHUNG),
//    yêu cầu bỏ nhiệm vụ đang làm, toàn lực hỗ trợ lực lượng.
// Nhiều PD bấm cùng 1 vụ liên tiếp -> trong COOLDOWN_MS chỉ tag 1 lần.
// ==========================================
const COOLDOWN_MS = 5 * 60_000;
const ALL_UNIT_RE = /all\s*-?\s*units?/i;

const textOf = (embed) =>
  [embed.title, embed.author?.name, embed.description, ...(embed.fields ?? []).flatMap((f) => [f.name, f.value])].filter(Boolean).join('\n');

export default class AllUnit extends Cog {
  constructor(bot) {
    super(bot);
    this.lastAlert = 0;
    this.lastMemberFetch = 0;
  }

  async members(guild) {
    if (Date.now() - this.lastMemberFetch > 10 * 60_000) {
      this.lastMemberFetch = Date.now();
      await guild.members.fetch().catch((e) => console.error('[AllUnit] LỖI tải thành viên:', e.message));
    }
    return csToMemberMap(guild);
  }

  // Callsign các PD đang onduty (sheet Online: B callsign, H trạng thái)
  async ondutyCallsigns() {
    const rows = await this.bot.sheets.online.getAllValues();
    return [...new Set(rows.slice(1).filter((r) => S(r[7]).toLowerCase() === 'đang onduty').map((r) => S(r[1])).filter(Boolean))];
  }

  async onMessage(message) {
    if (message.channel.id !== ROOMS.DISPATCH || !message.embeds.length || !ROOMS.CHAT_CHUNG) return;
    const embed = message.embeds[0];
    const text = textOf(embed);
    if (!ALL_UNIT_RE.test(text)) return;
    if (Date.now() - this.lastAlert < COOLDOWN_MS) return;
    this.lastAlert = Date.now();

    const ch = this.bot.channels.cache.get(ROOMS.CHAT_CHUNG);
    if (!ch) return console.error(`[AllUnit] LỖI: không thấy kênh chat chung ${ROOMS.CHAT_CHUNG}`);

    const title = S(embed.title || embed.author?.name || 'All Unit').replace(/[*`]/g, '');
    let mentions = [];
    try {
      const [cs, csMap] = await Promise.all([this.ondutyCallsigns(), this.members(ch.guild)]);
      mentions = [...new Set(cs.map((c) => csMap.get(c)?.toString()).filter(Boolean))];
    } catch (e) {
      console.error('[AllUnit] LỖI đọc danh sách onduty:', e.message);
    }
    if (!mentions.length) return console.log(`[AllUnit] "${title}" nhưng không có PD nào onduty -> không tag`);

    const head =
      `🚨🚨 **ALL UNIT** — **${title}** lúc \`${fmt(toVN(message.createdAt), 'HH:mm:ss')}\`\n` +
      `Yêu cầu **tất cả PD đang online bỏ nhiệm vụ đang làm, toàn lực hỗ trợ lực lượng!**\n`;
    // Chia tin nếu tag quá dài (giới hạn 2000 ký tự)
    const chunks = [];
    let cur = head;
    for (const m of mentions) {
      if (cur.length + m.length + 1 > 1900) {
        chunks.push(cur);
        cur = m;
      } else cur += `${cur.endsWith('\n') ? '' : ' '}${m}`;
    }
    chunks.push(cur);
    try {
      for (const c of chunks) await ch.send({ content: c, allowedMentions: { parse: ['users'] } });
      console.log(`[AllUnit] "${title}" -> tag ${mentions.length} PD onduty`);
    } catch (e) {
      // Gửi lỗi (thường do thiếu quyền kênh) -> không tính cooldown để lần all unit sau thử lại ngay
      this.lastAlert = 0;
      console.error(`[AllUnit] LỖI gửi tag vào kênh ${ROOMS.CHAT_CHUNG}: ${e.message}` + (/Missing (Access|Permissions)/.test(e.message) ? ' -> cấp cho bot quyền Xem kênh + Gửi tin nhắn ở kênh chat chung' : ''));
    }
  }
}
