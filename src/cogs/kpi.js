import { EmbedBuilder } from 'discord.js';
import { Cog } from '../core/Cog.js';
import { ROOMS, SHEET_IDS } from '../config.js';
import {
  S, at, toInt, cleanMoney, isDigits, money, fmtG, nowVN, addMs, DAY_MS, parseDMY, parseYMDHMS, weekSheetName, currentWeekStartVN, isBotAdmin, callsignOf, layMemberTheoCallsign, csToMemberMap, COLORS, NO_PERM,
} from '../utils.js';

const MEDALS = ['🥇', '🥈', '🥉', '**#4**', '**#5**', '**#6**', '**#7**', '**#8**', '**#9**', '**#10**'];
const EXEMPT_ROLES = ['Hội Đồng Ủy Ban', 'Giảng Viên', 'Tòa Thị Chính', 'Uỷ Viên Chính Phủ', 'FTO'];
const THIEUKPI_SKIP_CS = ['464', '777']; // Callsign không xét trong /thieukpi

// Nhận diện form tab tuần theo số cột tiêu đề:
//  v1 = 12 cột (form rất cũ), v2 = 25 cột, v3 = 32 cột (form hiện tại: Chức vụ, Lập/Tham gia MDT, Thưởng OT, FTO, Đền bù bay...)
const kpiFormat = (header) => (!header ? 'v1' : header.length >= 30 ? 'v3' : header.length >= 15 ? 'v2' : 'v1');
const KPI_COL = { v1: 6, v2: 12, v3: 5 }; // cột tổng vụ án / KPI tuần
const TONG_COL = { v1: 11, v2: 24, v3: 31 }; // cột tổng thưởng
const GIO_COL = { v1: 4, v2: 10, v3: 13 }; // cột tổng giờ trực tuần

// Chỉ tiêu tuần: 14 giờ + 10 vụ (D.P.U.N 20 vụ), sĩ quan nữ được giảm 50%
function weeklyTarget(isNu, isDpun) {
  const vu = isDpun ? 20 : 10;
  return { gio: isNu ? 14 * 0.5 : 14, vu: isNu ? Math.trunc(vu * 0.5) : vu, ngay: isNu ? 5 * 0.5 : 5 };
}

function moneyNum(row, idx) {
  const clean = [...String(row[idx] ?? '')].filter((c) => /[0-9-]/.test(c)).join('');
  const val = parseInt(clean, 10);
  return Number.isNaN(val) ? 0 : val;
}
const fmtMoney = (val) => (val >= 0 ? `$${money(val)}` : `-$${money(Math.abs(val))}`);

function parseMoneyFromRow(row, idx) {
  if (row.length > idx) {
    const clean = [...String(row[idx])].filter((c) => /[0-9-]/.test(c)).join('');
    if (clean && clean !== '-') {
      const val = parseInt(clean, 10);
      if (!Number.isNaN(val)) return val >= 0 ? `$${money(val)}` : `-$${money(Math.abs(val))}`;
    }
  }
  return '$0';
}

function parseWeeklyTime(v) {
  v = S(v);
  if (!v || ['00:00', '0:00', '0', '-'].includes(v)) return '0';
  if (v.includes(':')) {
    const [h, rest] = [v.slice(0, v.indexOf(':')), v.slice(v.indexOf(':') + 1)];
    return `${isDigits(h) ? parseInt(h, 10) : 0}.${rest}`;
  }
  return v;
}

// KPI tuần: /top, /kpi, /lamviec + tự gửi bảng xếp hạng tuần vào TOP_113 lúc 23:59
export default class KPI extends Cog {
  constructor(bot) {
    super(bot);
    this.lastTopTime = 0;
    this.kpiCache = new Map();
    this.hoadonCache = [];
    this.hoadonCacheTime = 0;
    this.commands = {
      top: (ctx, s) => this.top(ctx, s),
      kpi: (ctx, a, b) => this.kpi(ctx, a, b),
      lamviec: (ctx) => this.lamviec(ctx),
      thieukpi: (ctx) => this.thieukpi(ctx),
    };
    // 23:59 giờ VN = 16:59 UTC: gửi bảng xếp hạng tuần vào TOP_113 (cùng giờ bảng top 113)
    this.dailyAtUTC('auto_top_kpi', 16, 59, () => this.autoTop());
  }

  async fetchKpiData(sheetName) {
    const c = this.kpiCache.get(sheetName);
    if (c && Date.now() - c.t < 60_000) return c.data;
    const ws = await this.bot.gs.worksheet(SHEET_IDS.MAIN, sheetName);
    const data = await ws.getAllValues();
    this.kpiCache.set(sheetName, { data, t: Date.now() });
    return data;
  }

  async fetchHoadonData() {
    if (this.hoadonCache.length && Date.now() - this.hoadonCacheTime < 60_000) return this.hoadonCache;
    this.hoadonCache = await this.bot.sheets.hoadon.getAllValues();
    this.hoadonCacheTime = Date.now();
    return this.hoadonCache;
  }

  // Trả về { sheetName, start, currSheet } hoặc null nếu sai định dạng tuần
  weekInfo(sheetNameArg) {
    const currStart = currentWeekStartVN();
    const currSheet = weekSheetName(currStart);
    if (!sheetNameArg) return { sheetName: currSheet, start: currStart, currSheet };
    const start = parseDMY(`${sheetNameArg.split('-')[0]}/${nowVN().getUTCFullYear()}`);
    if (!start) return null;
    return { sheetName: sheetNameArg, start, currSheet };
  }

  // ==========================================
  // BẢNG XẾP HẠNG TUẦN (KPI hóa đơn gửi người ngoài PD + KPI vụ án)
  // Tự gửi vào kênh TOP_113 lúc 23:59 mỗi ngày (cùng lúc bảng top 113); /top xem tay trong kênh KPI
  // ==========================================
  async autoTop() {
    const ch = this.bot.channels.cache.get(ROOMS.TOP_113);
    if (!ch) return console.error('[KPI] LỖI: không thấy kênh TOP_113');
    try {
      const embed = await this.buildTopEmbed(ch.guild, this.weekInfo());
      await ch.send({ embeds: [embed] });
      console.log('[KPI] Đã gửi bảng xếp hạng tuần vào TOP_113');
    } catch (e) {
      console.error('[KPI] LỖI gửi bảng xếp hạng tuần:', e.message);
    }
  }

  // Tập momo người trong PD (cột momo: tab KPI tuần = B, Online = C, GCPD HOME = C)
  // Online / GCPD HOME: B callsign, C momo, D tên -> trả thêm callsign + tên theo momo (dùng khi tab KPI thiếu người)
  async pdMomoSet(kpiRows) {
    const set = new Set();
    const cs = new Map();
    const name = new Map();
    const add = (v) => {
      const m = S(v).replace(/^'/, '');
      if (isDigits(m)) set.add(m);
      return m;
    };
    for (const r of kpiRows.slice(1)) add(at(r, 1));
    for (const ws of [this.bot.sheets.online, this.bot.sheets.role]) {
      try {
        for (const r of (await ws.getAllValues()).slice(1)) {
          const m = add(at(r, 2));
          if (!m) continue;
          if (!cs.has(m) && S(at(r, 1))) cs.set(m, S(at(r, 1)));
          if (!name.has(m) && S(at(r, 3))) name.set(m, S(at(r, 3)).replace(/^[.\s]+/, ''));
        }
      } catch (e) {
        console.error('[KPI] LỖI đọc danh sách PD:', e.message);
      }
    }
    return { set, cs, name };
  }

  // /top [tuần] — xem bảng xếp hạng trong kênh KPI hoặc TOP_113 (PD bot admin)
  async top(ctx, sheetNameArg) {
    if (![ROOMS.KPI, ROOMS.TOP_113].includes(ctx.channel.id)) {
      return ctx.send(`⚠️ Lệnh này chỉ dùng trong <#${ROOMS.KPI}> hoặc <#${ROOMS.TOP_113}>.`);
    }
    if (!isBotAdmin(ctx.author)) return ctx.send(NO_PERM);
    const nowMs = Date.now();
    if (this.lastTopTime && nowMs - this.lastTopTime < 10_000) {
      return ctx.send(`⚠️ Bot đang tải dữ liệu, thử lại sau **${Math.trunc(10 - (nowMs - this.lastTopTime) / 1000)}s**.`);
    }
    this.lastTopTime = nowMs;
    const w = this.weekInfo(sheetNameArg);
    if (!w) return ctx.send('❌ Tuần không hợp lệ. Ví dụ: `/top 31/8-6/9`');
    try {
      await ctx.send({ embeds: [await this.buildTopEmbed(ctx.guild, w)] });
    } catch (e) {
      await ctx.send(`❌ Lỗi: ${e.message}`);
    }
  }

  async buildTopEmbed(guild, w) {
    const reqEnd = addMs(w.start, 7 * DAY_MS - 1000);
    const momoToCurrentCs = new Map();
    try {
      if (w.sheetName !== w.currSheet) {
        const cur = await this.fetchKpiData(w.currSheet);
        for (const row of cur.slice(1)) if (row.length >= 2) momoToCurrentCs.set(S(row[1]), S(row[0]));
      }
    } catch {
      /* bỏ qua */
    }

    // Hiển thị "callsign - Tên", không tag người
    const momoToCs = new Map();
    const momoToName = new Map(); // tên theo tab KPI tuần (cột C), thiếu thì lấy tên người gửi hóa đơn
    const label = (mid) => {
      const cs = momoToCurrentCs.get(mid) ?? momoToCs.get(mid) ?? '';
      const name = momoToName.get(mid) ?? '';
      return `**${[cs, name].filter(Boolean).join(' - ') || `Momo ${mid}`}**`;
    };
    const topKpi = [];
    const k = await this.fetchKpiData(w.sheetName);
    const kCol = KPI_COL[kpiFormat(k[0])];

    for (const row of k.slice(1)) {
      const cn = S(at(row, 0));
      const mid = S(at(row, 1));
      const kn = toInt(at(row, kCol));
      if (mid && cn) momoToCs.set(mid, cn);
      if (mid && S(at(row, 2))) momoToName.set(mid, S(at(row, 2)));
      if (kn > 0) topKpi.push([mid, kn]);
    }
    topKpi.sort((a, b) => b[1] - a[1]);

    // Momo của người trong PD: tab KPI tuần + sheet Online + GCPD HOME (cột momo)
    const pd = await this.pdMomoSet(k);
    const pdMomos = pd.set;
    for (const [m, c] of pd.cs) if (!momoToCs.has(m)) momoToCs.set(m, c);
    for (const [m, n] of pd.name) if (!momoToName.has(m)) momoToName.set(m, n);

    // Sheet Hoa-Don: A thời gian, C momo người gửi (PD), E momo người nhận, G số tiền
    const hd = await this.fetchHoadonData();
    const outside = new Map(); // momo PD -> { n: số hóa đơn gửi người ngoài PD, sum }
    for (const h of hd.slice(1)) {
      if (h.length < 7) continue;
      const d = parseYMDHMS(String(h[0]).replace(/'/g, ''));
      if (!d || d < w.start || d > reqEnd) continue;
      const mid = S(h[2]);
      const v = cleanMoney(h[6]);
      if (!isDigits(v)) continue;
      if (!momoToName.has(mid) && S(h[3])) momoToName.set(mid, S(h[3]));
      const recv = S(h[4]);
      if (recv && !pdMomos.has(recv)) {
        const o = outside.get(mid) ?? { n: 0, sum: 0 };
        o.n++;
        o.sum += parseInt(v, 10);
        outside.set(mid, o);
      }
    }

    const topHd = [...outside.entries()]
      .map(([mid, o]) => [mid, o.n, Math.trunc(o.sum / 1.05)])
      .sort((a, b) => b[1] - a[1] || b[2] - a[2]);
    const descHd = topHd.length
      ? topHd.slice(0, 10).map(([m, n, t], i) => `${MEDALS[i]} ${label(m)} - **${n} hóa đơn** ($${money(t)})`).join('\n') + '\n'
      : '📭 Chưa có dữ liệu.\n';

    const descKpi = topKpi.length
      ? topKpi.slice(0, 10).map(([m, n], i) => `${MEDALS[i]} ${label(m)} - **${n} vụ**`).join('\n') + '\n'
      : '📭 Chưa có dữ liệu.\n';

    return new EmbedBuilder()
      .setTitle(`🏆 Bảng xếp hạng tuần ${w.sheetName}`)
      .setColor(COLORS.gold)
      .addFields(
        { name: '🧾 Top 10 KPI hóa đơn', value: descHd.slice(0, 1024), inline: false },
        { name: '🕵️ Top 10 KPI vụ án', value: descKpi.slice(0, 1024), inline: false },
      )
      .setFooter({ text: 'GCPD • Dữ liệu tự động' });
  }

  // ==========================================
  // /kpi | /kpi <tuần> | /kpi <momo> | /kpi <momo> <tuần>
  // ==========================================
  async kpi(ctx, arg1, arg2) {
    if (ctx.channel.id !== ROOMS.KPI) return;

    let targetMomo = null;
    let sheetNameArg = null;
    if (arg1) {
      if (arg1.includes('/') && arg1.includes('-')) sheetNameArg = arg1;
      else if (isDigits(arg1)) {
        targetMomo = arg1;
        if (arg2) sheetNameArg = arg2;
      }
    }

    if (targetMomo && !isBotAdmin(ctx.author)) {
      return ctx.reply(NO_PERM);
    }

    const w = this.weekInfo(sheetNameArg);
    if (!w) return ctx.reply('❌ Tuần không hợp lệ. Ví dụ: `/kpi 31/8-6/9`');

    const prevStart = addMs(w.start, -7 * DAY_MS);
    const prevEnd = addMs(prevStart, 6 * DAY_MS);
    const [d1, m1, d2, m2] = [prevStart.getUTCDate(), prevStart.getUTCMonth() + 1, prevEnd.getUTCDate(), prevEnd.getUTCMonth() + 1];
    const pad = (n) => String(n).padStart(2, '0');
    const prevSheets = [
      `${d1}/${m1}-${d2}/${m2}`,
      `${pad(d1)}/${pad(m1)}-${pad(d2)}/${pad(m2)}`,
      `${d1}/${m1} - ${d2}/${m2}`,
      `${pad(d1)}/${pad(m1)} - ${pad(d2)}/${pad(m2)}`,
    ];

    try {
      let searchKey, searchValue, targetDisplay, roles;
      if (!targetMomo) {
        searchKey = 'CALLSIGN';
        searchValue = callsignOf(ctx.author.displayName);
        targetDisplay = ctx.author.displayName;
        roles = ctx.author.roles.cache.map((r) => r.name);
      } else {
        searchKey = 'MOMO';
        searchValue = targetMomo;
        targetDisplay = 'Chưa rõ';
        roles = [];
      }

      const k = await this.fetchKpiData(w.sheetName);
      const form = kpiFormat(k[0]);
      const newFmt = form === 'v2';

      for (const row of k.slice(1)) {
        const match =
          (searchKey === 'CALLSIGN' && S(at(row, 0)) === searchValue) ||
          (searchKey === 'MOMO' && row.length > 1 && S(row[1]) === searchValue);
        if (!match) continue;

        const cn = S(row[0]);
        const mid = S(row[1]);

        if (searchKey === 'MOMO') {
          const ten = row.length > 2 ? S(row[2]) : 'Không rõ';
          const chucVu = row.length > 3 ? S(row[3]) : 'Không rõ';
          targetDisplay = `${cn} | ${chucVu} | ${ten}`;
          if (chucVu.toUpperCase().includes('DPUN')) roles.push('D.P.U.N');
        }

        const gioiTinhRaw = row.length > 4 ? S(row[4]).toUpperCase() : '';
        const gioiTinh = gioiTinhRaw === 'NỮ' ? 'Nữ ♀️' : 'Nam ♂️';

        let gioTrucRaw, ngayTruc, kNum, mdtMatDat, blhtTong, blhtLap, blhtHtro;
        if (form === 'v3') {
          gioTrucRaw = S(at(row, 13)).replace(',', '.') || '0';
          ngayTruc = toInt(at(row, 14));
          kNum = toInt(at(row, 5));
        } else if (newFmt) {
          gioTrucRaw = row.length > 10 ? S(row[10]).replace(',', '.') : '0';
          ngayTruc = toInt(at(row, 11));
          kNum = toInt(at(row, 12));
          mdtMatDat = row.length > 5 ? S(row[5]) : '0';
          blhtTong = row.length > 7 ? S(row[7]) : '0';
          blhtLap = row.length > 8 ? S(row[8]) : '0';
          blhtHtro = row.length > 9 ? S(row[9]) : '0';
        } else {
          gioTrucRaw = row.length > 4 ? S(row[4]).replace(',', '.') : '0';
          ngayTruc = toInt(at(row, 5));
          kNum = toInt(at(row, 6));
          mdtMatDat = blhtTong = blhtLap = blhtHtro = 'N/A';
        }
        let gioTruc = Number(gioTrucRaw);
        if (!gioTrucRaw || Number.isNaN(gioTruc)) gioTruc = 0;

        const wtStart = form === 'v3' ? 15 : 13;
        const wt = form !== 'v1'
          ? Array.from({ length: 7 }, (_, i) => parseWeeklyTime(at(row, wtStart + i) || '0'))
          : Array(7).fill('0');

        const moneyIdx = newFmt ? [20, 21, 22, 23, 24] : [7, 8, 9, 10, 11];
        const [thuongKpi, thuong113, thuongBay, thuongBoSung, thuongTong] = moneyIdx.map((i) => parseMoneyFromRow(row, i));

        let thuongTuanTruoc = '$0';
        let prevDisplay = prevSheets[0];
        for (const sName of prevSheets) {
          try {
            const prev = await this.fetchKpiData(sName);
            if (prev && prev.length) {
              prevDisplay = sName;
              const prevTong = TONG_COL[kpiFormat(prev[0])];
              for (const p of prev.slice(1)) {
                if (p.length > 1 && S(p[1]) === mid) {
                  thuongTuanTruoc = parseMoneyFromRow(p, prevTong);
                  break;
                }
              }
              break;
            }
          } catch {
            continue;
          }
        }

        // Ưu ái 50% chỉ tiêu cho Sĩ quan nữ
        const { vu: targetVu, gio: targetGio, ngay: targetNgay } = weeklyTarget(gioiTinhRaw === 'NỮ', roles.includes('D.P.U.N'));

        let desc = `👮 Sĩ quan: **${targetDisplay}**\n`;
        if (form === 'v3' && S(at(row, 3))) desc += `🎖️ Chức vụ: **${S(at(row, 3))}**\n`;
        desc += `🆔 Momo: **${mid}**\n`;
        desc += `🚻 Giới tính: ${gioiTinh}\n\n`;
        desc += '📋 **Chỉ tiêu tuần**\n';
        desc += `• Giờ trực: \`${fmtG(gioTruc)} / ${fmtG(targetGio)}\` giờ\n`;
        if (form !== 'v1') desc += `  *(T2: ${wt[0]} | T3: ${wt[1]} | T4: ${wt[2]} | T5: ${wt[3]} | T6: ${wt[4]} | T7: ${wt[5]} | CN: ${wt[6]})*\n`;
        desc += `• Ngày trực: \`${ngayTruc} / ${fmtG(targetNgay)}\` ngày\n`;
        desc += `• Vụ án MDT: \`${kNum} / ${targetVu}\` vụ\n`;
        if (form === 'v3') {
          const n = (i) => toInt(at(row, i));
          desc += `  ↳ *Lập MDT: ${n(6)} - Hỗ trợ: ${n(7)}*\n`;
          desc += `  ↳ *BLHT: ${n(10)} (Lập: ${n(11)}, Hỗ trợ: ${n(12)})*\n`;
          desc += `  ↳ *Mặt đất: ${n(8) + n(9)} (Lập: ${n(8)}, Hỗ trợ: ${n(9)})*\n`;
        } else if (newFmt) {
          desc += `  ↳ *BLHT: ${blhtTong} (Lập: ${blhtLap}, Hỗ trợ: ${blhtHtro})*\n`;
          desc += `  ↳ *Mặt đất: ${mdtMatDat}*\n`;
        }
        desc += '\n';
        desc += '💰 **Lương thưởng**\n';
        if (form === 'v3') {
          const m = (i) => fmtMoney(moneyNum(row, i));
          desc += `• Chuyên cần: \`${m(23)}\`\n`;
          desc += `• Thưởng OT: \`${m(22)}\`\n`;
          desc += `• Trách nhiệm + Phụ cấp: \`${fmtMoney(moneyNum(row, 24) + moneyNum(row, 27))}\`\n`;
          desc += `• Thưởng KPI: \`${m(25)}\`\n`;
          if (moneyNum(row, 26)) desc += `• Thưởng FTO: \`${m(26)}\`\n`;
          desc += `• Thưởng MDT BLHT: \`${m(28)}\`\n`;
          desc += `• Bồi thường BLHT: \`${m(29)}\`\n`;
          desc += `• Bổ sung: \`${m(30)}\`\n`;
          desc += '────────────────────\n';
          desc += `💵 Tổng nhận (${w.sheetName}): **${m(31)}**\n`;
          desc += `📆 Thưởng tuần trước (${prevDisplay}): **${thuongTuanTruoc}**\n\n`;
        } else {
          desc += `• Chuyên cần + Trách nhiệm + KPI: \`${thuongKpi}\`\n`;
          desc += `• Thưởng 113: \`${thuong113}\`\n`;
          desc += `• Thưởng Đội Bay: \`${thuongBay}\`\n`;
          desc += `• Bổ sung: \`${thuongBoSung}\`\n`;
          desc += '────────────────────\n';
          desc += `💵 Tổng nhận (${w.sheetName}): **${thuongTong}**\n`;
          desc += `📆 Lương tuần trước (${prevDisplay}): **${thuongTuanTruoc}**\n\n`;
        }

        const embed = new EmbedBuilder()
          .setTitle(`📊 KPI tuần ${w.sheetName}` + (searchKey === 'MOMO' ? ' (tra cứu)' : ''))
          .setColor(COLORS.blurple)
          .setDescription(desc)
          .setFooter({ text: 'MDT Database • GCPD' });

        return ctx.reply({ embeds: [embed] });
      }

      if (searchKey === 'CALLSIGN') await ctx.reply(`📭 Không tìm thấy callsign **${searchValue}** trong tuần **${w.sheetName}**.`);
      else await ctx.reply(`📭 Không tìm thấy momo **${searchValue}** trong tuần **${w.sheetName}**.`);
    } catch (e) {
      await ctx.reply(`❌ Lỗi: ${e.message}`);
    }
  }

  // ==========================================
  // /thieukpi - danh sách Sĩ quan không đủ giờ trực hoặc không đủ KPI vụ án ở 1 trong 2 tuần trước tuần hiện tại
  // Xét mọi người có trong tab tuần, chỉ bỏ qua người có role EXEMPT_ROLES và callsign trong THIEUKPI_SKIP_CS.
  // Không tìm thấy trên Discord / không có role GCPD, D.P.U.N vẫn liệt kê, kèm ghi chú. Không tag ai.
  // ==========================================
  async thieukpi(ctx) {
    if (![ROOMS.KPI, ROOMS.BOT_COMMAND].includes(ctx.channel.id)) {
      return ctx.send(`⚠️ Lệnh này chỉ dùng trong <#${ROOMS.KPI}> hoặc <#${ROOMS.BOT_COMMAND}>.`);
    }
    if (!isBotAdmin(ctx.author)) return ctx.send(NO_PERM);

    const curStart = currentWeekStartVN();
    const weeks = [14, 7].map((d) => weekSheetName(addMs(curStart, -d * DAY_MS)));
    const csMap = csToMemberMap(ctx.guild);
    const people = new Map(); // momo -> { cs, name, stats: [tuần 1, tuần 2] } (null = không có trong tab tuần đó)

    for (const [wi, sheetName] of weeks.entries()) {
      let data;
      try {
        data = await this.fetchKpiData(sheetName);
      } catch (e) {
        return ctx.send(`❌ Không đọc được tab tuần **${sheetName}**: ${e.message}`);
      }
      const form = kpiFormat(data[0]);
      for (const row of data.slice(1)) {
        const cs = S(at(row, 0));
        const momo = S(at(row, 1));
        if (!cs || !isDigits(momo) || THIEUKPI_SKIP_CS.includes(cs)) continue;
        const member = csMap.get(cs);
        const roles = member ? member.roles.cache.map((x) => x.name) : [];
        if (EXEMPT_ROLES.some((x) => roles.includes(x))) continue;
        const note = !member ? 'không thấy trên Discord' : !roles.includes('D.P.U.N') && !roles.includes('GCPD') ? 'không có role GCPD/D.P.U.N' : '';

        const isDpun = roles.includes('D.P.U.N') || (form === 'v3' && S(at(row, 3)).toUpperCase().includes('DPUN'));
        const target = weeklyTarget(S(at(row, 4)).toUpperCase() === 'NỮ', isDpun);
        const gio = Number(S(at(row, GIO_COL[form])).replace(',', '.')) || 0;
        const vu = toInt(at(row, KPI_COL[form]));

        if (!people.has(momo)) people.set(momo, { cs, name: S(at(row, 2)), note, stats: [null, null] });
        const p = people.get(momo);
        p.cs = cs; // Lấy callsign / ghi chú theo tuần gần nhất
        p.note = note;
        p.stats[wi] = { gio, vu, target, ok: gio >= target.gio && vu >= target.vu };
      }
    }

    const fmtWeek = (st) => {
      if (!st) return '*không có trong tab*';
      if (st.ok) return '✅';
      // Sheet ghi giờ dạng giờ,phút: "5,38" = 5 giờ 38 phút
      const [h, mm = ''] = String(st.gio).split('.');
      const g = `${h}h${mm ? mm.padEnd(2, '0') : ''}/${fmtG(st.target.gio)}h`;
      const v = `${st.vu}/${st.target.vu} vụ`;
      return `${st.gio < st.target.gio ? `**${g}**` : g} · ${st.vu < st.target.vu ? `**${v}**` : v}`;
    };
    const failed = [...people.values()]
      .map((p) => ({ ...p, fails: p.stats.filter((st) => st && !st.ok).length }))
      .filter((p) => p.fails > 0)
      .sort((a, b) => b.fails - a.fails || (parseInt(a.cs, 10) || 0) - (parseInt(b.cs, 10) || 0));

    const both = failed.filter((p) => p.fails === 2).length;
    const head =
      `Tuần **${weeks[0]}** và **${weeks[1]}** · chỉ tiêu mỗi tuần: **14 giờ + 10 vụ** ` +
      '(D.P.U.N 20 vụ, nữ giảm 50%).\n' +
      (failed.length
        ? `**${failed.length}** người thiếu, trong đó **${both}** người thiếu cả 2 tuần. Mỗi tuần ghi: giờ trực · số vụ, phần **in đậm** là phần thiếu.\n\n`
        : '✅ Không ai thiếu chỉ tiêu.\n');
    const lines = failed.map(
      (p) => `${p.fails === 2 ? '🔴' : '🟠'} **${p.cs}** ${p.name}${p.note ? ` *(${p.note})*` : ''}\n  ↳ ${weeks[0]}: ${fmtWeek(p.stats[0])} | ${weeks[1]}: ${fmtWeek(p.stats[1])}`,
    );

    // API nhận embed tới 4096 ký tự, nhưng ứng dụng Discord chỉ hiển thị một phần embed dài
    // (tin 33 người chỉ hiện 20) -> mỗi trang tối đa 15 người / 2000 ký tự, mỗi tin 1 embed
    const PER_PAGE = 15;
    const pages = [{ text: head, n: 0 }];
    for (const l of lines) {
      const p = pages.at(-1);
      if (p.n >= PER_PAGE || p.text.length + l.length + 1 > 2000) pages.push({ text: '', n: 0 });
      pages.at(-1).text += `${l}\n`;
      pages.at(-1).n++;
    }
    for (const [i, { text: desc }] of pages.entries()) {
      const embed = new EmbedBuilder()
        .setTitle(`📉 Thiếu giờ trực / KPI 2 tuần trước${pages.length > 1 ? ` (${i + 1}/${pages.length})` : ''}`)
        .setColor(failed.length ? COLORS.red : COLORS.green)
        .setDescription(desc)
        .setFooter({ text: '🔴 thiếu cả 2 tuần · 🟠 thiếu 1 tuần • MDT Database • GCPD' });
      await ctx.send({ embeds: [embed] });
    }
  }

  // ==========================================
  // /lamviec - ping Sĩ quan 0 KPI tuần này
  // ==========================================
  async lamviec(ctx) {
    if (ctx.channel.id !== ROOMS.KPI) return;
    if (!isBotAdmin(ctx.author)) return ctx.send(NO_PERM);

    const currSheet = weekSheetName(currentWeekStartVN());
    try {
      await ctx.send(`⏳ Đang tìm người 0 KPI tuần **${currSheet}**...`);
      const data = await this.fetchKpiData(currSheet);
      const kCol = KPI_COL[kpiFormat(data[0])];

      const slackers = [];
      for (const row of data.slice(1)) {
        // FIX: bản Python dùng lại giá trị của dòng trước khi dòng hiện tại thiếu cột
        if (row.length <= kCol) continue;
        const cn = S(row[0]);
        const kn = toInt(row[kCol]);
        if (!cn || kn !== 0) continue;
        const m = layMemberTheoCallsign(ctx.guild, cn);
        if (!m) continue;
        const r = m.roles.cache.map((x) => x.name);
        if ((r.includes('D.P.U.N') || r.includes('GCPD')) && !EXEMPT_ROLES.some((x) => r.includes(x))) {
          slackers.push(`<@${m.id}>`);
        }
      }

      if (!slackers.length) await ctx.send('✅ Không có ai 0 KPI tuần này.');
      else await ctx.send(`🚨 **0 KPI TUẦN ${currSheet}** (**${slackers.length}** người)\n` + slackers.join(' '));
    } catch (e) {
      await ctx.send(`❌ Lỗi: ${e.message}`);
    }
  }
}
