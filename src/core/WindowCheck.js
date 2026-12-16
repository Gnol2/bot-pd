import { Cog } from './Cog.js';
import { history } from '../utils.js';

const MIN = 60_000;
const GRACE_MS = 10_000; // Chờ thêm chút cho log về trễ trước khi kết luận
const RETRY_MS = 30 * MIN; // Quá hạn mà vẫn chưa gửi được báo cáo (lỗi kênh...) thì bỏ

// ==========================================
// LỚP NỀN: "có tin A thì phải có log B trong ±N phút"
// Tin ở sourceRoom -> parse() ra các mục cần kiểm tra -> mỗi phút đọc logRoom trong ±windowMin quanh mục đó
// -> evaluate() quyết định báo vào reportRoom. Bot restart: đọc lại tin gần đây, tin đã báo (có link trong reportRoom) thì bỏ qua.
// Lớp con viết: parse(message) -> [item], parseLog(message) -> entry|null, evaluate(item, entries, expired) -> true nếu xong
// ==========================================
export class WindowCheck extends Cog {
  constructor(bot, { label, sourceRoom, logRoom, reportRoom, windowMin, lookbackMs = 0 }) {
    super(bot);
    Object.assign(this, { label, sourceRoom, logRoom, reportRoom, windowMs: windowMin * MIN });
    // Tin cũ hơn thời gian này không báo bù khi khởi động (chỉ đọc để biết trạng thái)
    this.freshMs = this.windowMs + 20 * MIN;
    this.lookbackMs = Math.max(lookbackMs, this.freshMs);
    this.pending = new Set();
    this.seenMessages = new Set();
    this.loaded = new Promise((r) => (this.markLoaded = r));
    this.loop(`${label}_loop`, MIN, () => this.tick(), { before: () => this.backfill() });
  }

  async backfill() {
    try {
      const source = this.bot.channels.cache.get(this.sourceRoom);
      const report = this.bot.channels.cache.get(this.reportRoom);
      if (!source || !report) throw new Error(`không thấy kênh ${source ? this.reportRoom : this.sourceRoom}`);

      const now = Date.now();
      let reported = '';
      for await (const m of history(report, { limit: 100 })) reported += m.embeds.map((e) => e.description ?? '').join('\n');
      for await (const m of history(source, { limit: null, after: new Date(now - this.lookbackMs) })) {
        this.take(m, now - m.createdTimestamp <= this.freshMs && !reported.includes(m.url));
      }
    } catch (e) {
      console.error(`[${this.label}] LỖI đọc lại tin cũ khi khởi động:`, e.message);
    } finally {
      this.markLoaded();
    }
  }

  // enqueue = false: chỉ parse để ghi nhận trạng thái, không kiểm tra
  take(message, enqueue = true) {
    if (this.seenMessages.has(message.id)) return;
    this.seenMessages.add(message.id);
    for (const item of this.parse(message)) {
      if (enqueue) this.pending.add({ ...item, t: message.createdTimestamp, url: message.url });
    }
  }

  async onMessage(message) {
    if (message.channel.id !== this.sourceRoom || this.isSelf(message) || !message.embeds.length) return;
    await this.loaded;
    this.take(message);
  }

  async tick() {
    if (!this.pending.size) return;
    const logCh = this.bot.channels.cache.get(this.logRoom);
    if (!logCh) return console.error(`[${this.label}] LỖI: không thấy kênh log ${this.logRoom}`);

    const now = Date.now(); // Lấy trước khi đọc log: chỉ kết luận "thiếu" khi đã đọc đủ khoảng thời gian
    const items = [...this.pending];
    const oldest = Math.min(...items.map((i) => i.t));
    const entries = [];
    for await (const m of history(logCh, { limit: null, after: new Date(oldest - this.windowMs) })) {
      const entry = this.parseLog(m);
      if (entry) entries.push({ ...entry, t: m.createdTimestamp });
    }

    for (const item of items) {
      const near = entries
        .filter((e) => Math.abs(e.t - item.t) <= this.windowMs)
        .sort((a, b) => Math.abs(a.t - item.t) - Math.abs(b.t - item.t));
      const deadline = item.t + this.windowMs + GRACE_MS;
      let done = false;
      try {
        done = await this.evaluate(item, near, now > deadline);
      } catch (e) {
        console.error(`[${this.label}] LỖI kiểm tra:`, e.message);
      }
      if (done || now > deadline + RETRY_MS) this.pending.delete(item);
    }
  }
}
