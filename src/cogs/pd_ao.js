import { Cog } from '../core/Cog.js';
import { ROOMS, SHEET_IDS, PD_AO } from '../config.js';
import { S, fmt, toVN, roleByName } from '../utils.js';

// ==========================================
// PD ẢO
// Kênh ROOMS.ACTIVE_BOT có embed "Chỉnh số PD ảo":
//   ID: 8 | Tên: ... | PD thật: 0 | PD ảo: 3 | Tổng PD on duty: 3
// -> ghi 1 hàng vào tab PD_AO.TAB (file GCPD DATA): Thời gian | ID | Tên | PD thật | PD ảo | Tổng PD on duty
// -> khi Tổng PD on duty vượt lên TRÊN PD_AO.THRESHOLD (lần trước <= ngưỡng, lần này > ngưỡng)
//    thì tag role PD_AO.ROLE ở ROOMS.CHAT_CHUNG. Còn ở trên ngưỡng thì không báo lặp lại.
// ==========================================
const HEADER = ['Thời gian', 'ID', 'Tên', 'PD thật', 'PD ảo', 'Tổng PD on duty'];

const textOf = (embed) =>
  [embed.title, embed.author?.name, embed.description, ...(embed.fields ?? []).flatMap((f) => [`${f.name}: ${f.value}`])]
    .filter(Boolean)
    .join('\n')
    .replace(/[*`_]/g, '');

const grab = (text, label) => {
  // Chỉ khớp dòng dạng "Nhãn: giá trị" (tránh khớp "PD ảo" trong tiêu đề "Chỉnh số PD ảo")
  const m = new RegExp(`^\\s*${label}\\s*:\\s*(.*)$`, 'im').exec(text);
  return m ? S(m[1]) : '';
};
const num = (v) => {
  const m = /-?\d+/.exec(S(v));
  return m ? parseInt(m[0], 10) : null;
};

export default class PdAo extends Cog {
  async sheet() {
    const [ws] = await this.bot.gs.ensureWorksheet(SHEET_IDS.MAIN, PD_AO.TAB, { cols: HEADER.length });
    const rows = await ws.getAllValues();
    if (!rows.length || S(rows[0][0]) !== HEADER[0]) {
      await ws.updateRange('A1', [HEADER]);
      if (!rows.length) rows.push([...HEADER]);
      else rows[0] = [...HEADER];
    }
    return { ws, rows };
  }

  async onMessage(message) {
    if (this.isSelf(message) || message.channel.id !== ROOMS.ACTIVE_BOT || !message.embeds.length) return;

    for (const embed of message.embeds) {
      const text = textOf(embed);
      if (!/chỉnh số pd ảo/i.test(text)) continue;

      const id = grab(text, 'ID');
      const ten = grab(text, 'Tên');
      const that = num(grab(text, 'PD thật'));
      const ao = num(grab(text, 'PD ảo'));
      const tong = num(grab(text, 'Tổng PD on duty'));
      if (tong === null) {
        console.error('[PdAo] LỖI: không đọc được "Tổng PD on duty" từ embed:', text);
        continue;
      }
      const time = fmt(toVN(message.createdAt), 'DD/MM/YYYY HH:mm:ss');

      let prevTotal = null;
      try {
        const { ws, rows } = await this.sheet();
        const last = rows.length > 1 ? rows[rows.length - 1] : null;
        prevTotal = last ? num(last[5]) : null;
        await ws.appendRow([time, id, ten, that ?? '', ao ?? '', tong], 'RAW');
        console.log(`[PdAo] ${time} ID ${id} (${ten}): thật ${that}, ảo ${ao}, tổng ${tong}`);
      } catch (e) {
        console.error('[PdAo] LỖI ghi sheet:', e.message);
      }

      if (tong > PD_AO.THRESHOLD && (prevTotal === null || prevTotal <= PD_AO.THRESHOLD)) {
        await this.notify(tong, that, ao);
      }
    }
  }

  async notify(tong, that, ao) {
    if (!ROOMS.CHAT_CHUNG) return;
    const ch = this.bot.channels.cache.get(ROOMS.CHAT_CHUNG);
    if (!ch) return console.error(`[PdAo] LỖI: không thấy kênh chat chung ${ROOMS.CHAT_CHUNG}`);
    const role = roleByName(ch.guild, PD_AO.ROLE);
    if (!role) console.error(`[PdAo] LỖI: không thấy role "${PD_AO.ROLE}" -> gửi không tag`);
    try {
      await ch.send({
        content:
          `${role ? `${role} ` : ''}Số lượng PD on thực tế: **${that ?? '?'}**. ` +
          `Ban giám đốc quyết định kích hoạt **${ao ?? '?'}** PD ảo. ` +
          `Đã đủ số lượng PD tối thiểu để các sĩ quan tiến hành truy đuổi.`,
        allowedMentions: { roles: role ? [role.id] : [] },
      });
      console.log(`[PdAo] Tổng PD on duty ${tong} > ${PD_AO.THRESHOLD} -> đã báo chat chung`);
    } catch (e) {
      console.error(`[PdAo] LỖI gửi thông báo vào kênh ${ROOMS.CHAT_CHUNG}: ${e.message}`);
    }
  }
}
