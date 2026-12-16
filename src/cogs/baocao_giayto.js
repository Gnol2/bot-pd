import { WindowCheck } from '../core/WindowCheck.js';
import { ROOMS, BAO_CAO } from '../config.js';
import { sendViolation } from '../violation.js';
import { S, toVN, money, cleanMoney, parseBillEmbed, loadMomoResolver } from '../utils.js';

const splitId = (v) => {
  const m = /^(.*?)\s*\(ID:\s*(\d+)\)/i.exec(v);
  return m ? [m[1].trim(), m[2]] : [v, ''];
};

// Giấy tờ mới (ROOMS.GIAY_TO) phải có hóa đơn cùng người lập -> cùng người nhận trong ±BAO_CAO.HOA_DON_MIN phút.
// Có -> báo hợp lệ, không có -> cảnh báo + tag người lập. Cả hai gửi vào ROOMS.BAO_CAO_GIAY_TO.
// Không xét tiêu đề hóa đơn vì PD gõ rất tuỳ ý ("ccd", "glx", "35165"...), chỉ hiện ra để người xem đối chiếu.
export default class BaoCaoGiayTo extends WindowCheck {
  constructor(bot) {
    super(bot, {
      label: 'BaoCaoGiayTo',
      sourceRoom: ROOMS.GIAY_TO,
      logRoom: ROOMS.HOA_DON,
      reportRoom: ROOMS.BAO_CAO_GIAY_TO,
      windowMin: BAO_CAO.HOA_DON_MIN,
    });
  }

  parse(message) {
    const items = [];
    for (const embed of message.embeds) {
      const get = (label) =>
        S(embed.fields?.find((f) => f.name.toLowerCase().includes(label))?.value).replace(/\*/g, '').trim();
      const loai = get('loại tài liệu');
      const [byName, byId] = splitId(get('người tạo'));
      if (!loai || !byId) continue;

      const fullName = get('tên đầy đủ');
      let [, toId] = splitId(get('người nhận'));
      let toName = fullName;
      if (!toId) {
        // Property Deed không có "Người nhận", momo nằm cuối tên: "Nguyên Già 24247"
        const m = /^(.*?)\s*(\d+)$/.exec(fullName);
        if (m) [toName, toId] = [m[1], m[2]];
      }
      const diaChi = get('địa chỉ'); // Property Deed: tên giấy phép thật nằm ở đây
      items.push({ loai: diaChi ? `${loai} (${diaChi})` : loai, byName, byId, toName, toId });
    }
    return items;
  }

  parseLog(message) {
    const row = parseBillEmbed(message); // chỉ nhận "Chưa thanh toán" = lúc hóa đơn được tạo
    return row && { title: row[1], from: row[2], to: row[4], amount: Number(cleanMoney(row[6])) || 0 };
  }

  async evaluate(item, bills, expired) {
    // Giấy tờ không ghi momo người nhận thì chỉ đối chiếu được theo người lập
    const bill = bills.find((b) => b.from === item.byId && (!item.toId || b.to === item.toId));
    if (!bill && !expired) return false;

    const member = (await loadMomoResolver(this.bot, ROOMS.BAO_CAO_GIAY_TO))(item.byId);
    const lines = {
      'Người lập': `${item.byName} (ID: ${item.byId})${member ? ` ${member}` : ''}`,
      'Người nhận': `${item.toName}${item.toId ? ` (ID: ${item.toId})` : ''}`,
      'Giấy tờ': item.loai,
      'Hóa đơn': bill ? `${bill.title} - $${money(bill.amount)}` : 'Không có',
      'Ghi chú': bill ? '' : `Người lập giấy tờ chưa ghi hóa đơn (quá ${BAO_CAO.HOA_DON_MIN} phút)`,
      Log: `[Xem giấy tờ](${item.url})`,
    };
    const sent = await sendViolation(this.bot, bill ? 'GIAY_TO_HOP_LE' : 'GIAY_TO_THIEU_HD', lines, {
      time: toVN(item.t),
      pings: !bill && member ? [member.toString()] : [],
    });
    return !!sent;
  }
}
