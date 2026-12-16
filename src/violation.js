import { EmbedBuilder } from 'discord.js';
import { ROOMS } from './config.js';
import { fmt, nowVN, roleMention } from './utils.js';

// ==========================================
// CẢNH BÁO VI PHẠM DÙNG CHUNG
// Mặc định gửi vào ROOMS.VI_PHAM (loại có `room` thì gửi kênh đó), embed gọn: tiêu đề + các dòng "**Nhãn:** giá trị"
// + footer "<Hệ thống> • YYYY-MM-DD HH:mm:ss". Mỗi loại 1 màu để nhìn là phân biệt.
// ==========================================
export const VIOLATION_TYPES = {
  MOMO_LA: { title: 'Momo lạ OnDuty', color: 0xe67e22, system: 'Duty System' }, // cam
  CONG_NGOAI: { title: 'Người ngoài dùng còng tay', color: 0x9b59b6, system: 'Handcuff System' }, // tím
  CONG_OFFDUTY: { title: 'Còng tay khi OFF DUTY', color: 0xf1c40f, system: 'Handcuff System' }, // vàng
  SUA_MDT: { title: 'Sửa MDT trái phép', color: 0xe74c3c, system: 'MDT System' }, // đỏ
  // room: gửi vào kênh riêng thay vì VI_PHAM (các cảnh báo đàm -> kênh giám sát đàm CHECK_DAM)
  DAM_113_TRONG: { title: 'Đàm 113 không có người trực', color: 0x3498db, system: 'Radio System', room: ROOMS.CHECK_DAM }, // xanh dương
  DAM_113_QUA_TAI: { title: 'Đàm 113 quá số lượng quy định', color: 0x1abc9c, system: 'Radio System', room: ROOMS.CHECK_DAM }, // xanh ngọc
  VI_PHAM_DAM: { title: 'Vi phạm đàm cuối ngày', color: 0xe91e63, system: 'Radio System', room: ROOMS.CHECK_DAM }, // hồng, kênh giám sát đàm
  GIAY_TO_HOP_LE: { title: 'Giấy tờ hợp lệ', color: 0x2ecc71, system: 'Giấy Tờ System', room: ROOMS.BAO_CAO_GIAY_TO }, // xanh lá
  GIAY_TO_THIEU_HD: { title: 'Giấy tờ chưa ghi hóa đơn', color: 0xe74c3c, system: 'Giấy Tờ System', room: ROOMS.BAO_CAO_GIAY_TO }, // đỏ
  THIEU_DO_BAN: { title: 'Quên báo cáo thu đồ bẩn', color: 0xe67e22, system: 'MDT System', room: ROOMS.BAO_CAO_DO_BAN }, // cam
};

/**
 * @param bot     client
 * @param type    khoá trong VIOLATION_TYPES
 * @param lines   { 'Nhãn': 'giá trị' } theo thứ tự hiển thị, giá trị rỗng thì bỏ dòng
 * @param opts.time      thời điểm vi phạm: Date giờ VN (toVN/nowVN) hoặc chuỗi đã định dạng
 * @param opts.pingSo    tag Sở Trưởng + Sở Phó
 * @param opts.pings     tag thêm (vd "<@id>")
 * @param opts.title     tiêu đề riêng (mặc định = tiêu đề của loại)
 * lines có thể là chuỗi: dùng nguyên làm nội dung embed (danh sách dài nhiều dòng)
 * Trả về tin nhắn đã gửi (hoặc undefined nếu lỗi)
 */
export async function sendViolation(bot, type, lines, { time, pingSo = false, pings = [], title } = {}) {
  const t = VIOLATION_TYPES[type];
  const roomId = t?.room || ROOMS.VI_PHAM;
  const ch = bot.channels.cache.get(roomId);
  if (!t || !ch) return console.error(`[ViPham] LỖI: không gửi được cảnh báo ${type} (kênh ${roomId})`);

  const desc =
    typeof lines === 'string'
      ? lines
      : Object.entries(lines)
          .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
          .map(([k, v]) => `**${k}:** ${v}`)
          .join('\n');
  const when = typeof time === 'string' && time ? time : fmt(time ?? nowVN(), 'YYYY-MM-DD HH:mm:ss');
  const embed = new EmbedBuilder()
    .setTitle(title || t.title)
    .setColor(t.color)
    .setDescription(desc.slice(0, 4096) || '—')
    .setFooter({ text: `${t.system} • ${when}` });

  const tags = [...(pingSo ? [roleMention(ch.guild, 'Sở Trưởng Cảnh Sát'), roleMention(ch.guild, 'Sở Phó Cảnh Sát')] : []), ...pings];
  const content = tags.join(' ').slice(0, 2000) || undefined;
  return ch
    .send({ content, embeds: [embed], allowedMentions: { parse: ['roles', 'users'] } })
    .catch((e) => console.error(`[ViPham] LỖI gửi cảnh báo ${type}:`, e.message));
}
