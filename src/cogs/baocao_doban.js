import { WindowCheck } from '../core/WindowCheck.js';
import { ROOMS, BAO_CAO } from '../config.js';
import { sendViolation } from '../violation.js';
import { DAY_MS, toVN, uniq, loadMomoResolver } from '../utils.js';
import { SQ_RE } from './log_incident.js';

const clean = (s) => String(s ?? '').replace(/[*_`]/g, '');

// MDT (ROOMS.INCIDENT) có thêm tội phạm thì phải có log thu đồ bẩn của tội phạm đó trong ±BAO_CAO.DO_BAN_MIN phút.
// Không có -> tag tác giả + sĩ quan liên quan ở ROOMS.BAO_CAO_DO_BAN.
// Mỗi tội phạm trong 1 MDT chỉ kiểm tra 1 lần, lúc mới được thêm vào (MDT được cập nhật nhiều lần).
export default class BaoCaoDoBan extends WindowCheck {
  constructor(bot) {
    super(bot, {
      label: 'BaoCaoDoBan',
      sourceRoom: ROOMS.INCIDENT,
      logRoom: ROOMS.LOG_DO_BAN,
      reportRoom: ROOMS.BAO_CAO_DO_BAN,
      windowMin: BAO_CAO.DO_BAN_MIN,
      lookbackMs: 3 * DAY_MS, // Để biết MDT cũ đã có sẵn tội phạm nào
    });
    this.suspects = new Map(); // Incident ID -> Set(CID tội phạm đã có)
  }

  parse(message) {
    const items = [];
    for (const embed of message.embeds) {
      const desc = clean(embed.description);
      const incId = /Incident ID:\s*#?(\d+)/i.exec(desc)?.[1];
      if (!incId) continue;

      // MDT lập từ trước lúc bot bắt đầu theo dõi: không biết ai mới thêm -> chỉ ghi nhận, không báo
      const baseline = !this.suspects.has(incId) && /cập nhật/i.test(embed.title ?? '');
      if (!this.suspects.has(incId)) this.suspects.set(incId, new Set());
      const known = this.suspects.get(incId);

      const added = [];
      const section = /Tội phạm liên quan([\s\S]*?)(?:Dữ liệu liên quan|$)/i.exec(desc)?.[1] ?? '';
      for (const line of section.split('\n')) {
        // "1. Cường Kun (ID: 35689 | CID: JIR30551)"
        const m = /^\s*(?:\d+\.\s*)?(.*?)\s*\(\s*ID\s*:\s*(\w+)\s*\|\s*CID\s*:\s*(\w+)/i.exec(line);
        if (!m || !/^\d+$/.test(m[2])) continue; // Offline: không có ID để đối chiếu với log
        if (known.has(m[3])) continue;
        known.add(m[3]);
        added.push({ name: m[1], id: m[2] });
      }
      if (baseline || !added.length) continue;

      const tacGia = /Tác giả:\s*([^\n]+)/i.exec(desc)?.[1].trim() ?? '';
      const officers = [...tacGia.matchAll(/ID:\s*(\d+)/gi)].map((m) => m[1]);
      for (const block of desc.matchAll(SQ_RE)) officers.push(...[...block[1].matchAll(/ID:\s*(\d+)/gi)].map((m) => m[1]));
      items.push({ incId, tieuDe: /Tiêu đề:[ \t]*([^\n]*)/i.exec(desc)?.[1].trim() ?? '', tacGia, officers: uniq(officers), added });
    }
    return items;
  }

  parseLog(message) {
    const to = /Đối tượng ID:\s*(\d+)/i.exec(clean(message.embeds[0]?.description))?.[1];
    return to ? { to } : null;
  }

  async evaluate(item, logs, expired) {
    const missing = item.added.filter((s) => !logs.some((l) => l.to === s.id));
    if (!missing.length) return true;
    if (!expired) return false;

    const resolve = await loadMomoResolver(this.bot, ROOMS.BAO_CAO_DO_BAN);
    const people = item.officers.map((id) => ({ id, member: resolve(id) }));
    const sent = await sendViolation(
      this.bot,
      'THIEU_DO_BAN',
      {
        MDT: `#${item.incId}${item.tieuDe ? ` (${item.tieuDe})` : ''}`,
        'Tác giả': item.tacGia || 'Không rõ',
        'PD trong MDT': people.map((p) => (p.member ? `${p.member} (ID: ${p.id})` : `ID: ${p.id}`)).join(', '),
        'Tội phạm': missing.map((s) => `${s.name} (ID: ${s.id})`).join(', '),
        'Ghi chú': `Quên báo cáo thu đồ bẩn (không có log trong ${BAO_CAO.DO_BAN_MIN} phút)`,
        Log: `[Xem MDT](${item.url})`,
      },
      { time: toVN(item.t), pings: uniq(people.filter((p) => p.member).map((p) => p.member.toString())) },
    );
    return !!sent;
  }
}
