// Lệnh dùng dạng slash command (/lệnh) — mô tả từng lệnh ở src/slash.js

// Role được dùng toàn bộ lệnh quản lý của bot (đổi tên role trên Discord thì sửa ở đây)
export const BOT_ADMIN_ROLE = 'PD bot admin';

// ==========================================
// GOOGLE SPREADSHEET IDs
// ==========================================
export const SHEET_IDS = {
  MAIN: '1e_TIX1_MSlVKtt1TIV3GEhUY4juOpGPe6Wwptpkt-yY', // File chính "GCPD DATA" (Online, Hoa-Don, Incident, tab KPI tuần...)
  HOME: '1WiN4rD5YEyQLHyCbShYnvvSPHqRI0K6drdlcbhZjB9U', // GCPD HOME, Dispatch
  PHONGVAN: '18sRWnDVttvBC26iKukbwgBgoEEQLCh4GhAavIIz0DDI', // Form tuyển dụng
  LUONG: '1BaGq__14HqVT8VcSsP2ZGH0kmuQEsIm4TKkNiQCjDHc', // File Lương GCPD: tab tuần "d/m-d/m", bot ghi giờ ON-OFF vào cột E..K
  LUAT: '1uLpKViLYlzhyBDO7lzoNydiWr77WO3WAkRBypFbVP0I', // "Tội phạm phải đọc" (tab luatpd + tricklobicam) — /ai tra cứu từ file này
};

// ==========================================
// DISCORD ROOM IDs (snowflake luôn để dạng chuỗi)
// ==========================================
export const ROOMS = {
  HOA_DON: '1414149636704305162',
  HOA_DON_BV: '1453116362468622538',
  TRA_LOI: '1571029495689777213',
  KPI: '1575491436281987102',
  BOT_COMMAND: '1575546254233051287', // Kênh bot-command: dùng được /thieukpi
  INCIDENT: '1414548826118684752',
  TAM_GIAM: '1446691326828740718',
  GIAY_TO: '1466646649563517221',
  GPLMB_CMD: '1575491908799696937',
  DOI_BAY: '1575494258872295444',
  DUTY: '1452729913172955287',
  RADIO: '1486234519416864910',
  ROLE: '1516858802081759415',
  CHECK_DAM: '1575491317256163378',
  TOP_113: '1444337300019613850',
  VI_PHAM: '1575495177861074944',
  HANDCUFF: '1471744834581827708',
  CLOCKOUT: '1414548963247390770',
  DISPATCH: '1518939026391040050',
  BANGIAO: '1373960361832878150',

  DIEM_DANH: '1459604562947346736', // Log chấm công: mỗi lần ghi giờ OFF DUTY vào sheet Lương. Để trống '' = tắt
  DANG_KY_CA: '1575566198559613077', // Kênh dùng lệnh đăng ký ca trực (/dangky, /huyca, /lichtruc...). Để trống '' = dùng ở mọi kênh
  AI: '1572130947216838756', // Kênh trợ lý luật: /ai hoặc @tag bot (module ai)
  NHAC_VIEC: '1576770907484197056', // To-do list có Priority: bảng nút bấm + xem danh sách (module todo, /todopanel để đặt bảng)
  CHAT_CHUNG: '1373959467950932068', // Dispatch có "all unit" -> tag tất cả PD đang onduty vào đây (module all_unit)
  ACTIVE_BOT: '1581539709954424983', // Log "Chỉnh số PD ảo" (ID, Tên, PD thật, PD ảo, Tổng PD on duty) -> lưu sheet + báo chat chung (module pd_ao)
  THEO_DOI: '1576104663898521793', // Theo dõi đặc biệt: momo trong danh sách nhận dispatch hàng trắng máy bay/trực thăng -> tag các PD được giao theo dõi (module theodoi)
  BAO_CAO_GIAY_TO: '1582641567657631919', // Giấy tờ mới có / chưa có hóa đơn (module baocao_giayto)
  BAO_CAO_DO_BAN: '1582641868699869365', // Nhắc PD quên báo cáo thu đồ bẩn (module baocao_doban)
  LOG_DO_BAN: '1430269542977765578', // Log "Thu Giữ Đồ Bất Hợp Pháp" (Cảnh sát ID, Đối tượng ID, Đồ thu giữ)

  // Cảnh báo vi phạm gửi chung vào VI_PHAM, mỗi loại 1 màu (xem src/violation.js):
  // momo lạ OnDuty, người ngoài dùng còng, còng khi OFF DUTY, sửa MDT trái phép.
  // Riêng cảnh báo đàm (113 trống / quá tải, vi phạm đàm cuối ngày) gửi vào CHECK_DAM (kênh giám sát đàm)
};

// Cấp được gọi điều đàm khi đàm 113 trống / quá tải (check_dam), xếp từ CAO xuống THẤP.
// Giá trị khớp đúng cột E (chức vụ) của sheet Online. Bot ping TẤT CẢ người onduty thuộc các cấp này,
// thứ tự tag theo thứ tự cấp bên dưới. Ngang cấp thì để chung một mảng, vd: ['GD', 'PGD'].
export const DIEU_DAM_RANKS = [['GD'], ['S-PGD'], ['PGD'], ['ST', 'GSDPUN', 'GSDB'], ['SP', 'TKDPUN', 'PGSDB'], ['DTDPUN']];

// ==========================================
// ỨNG TUYỂN PD (module ungtuyen): nút "Nộp đơn" -> form -> kênh ticket riêng
// ==========================================
export const UNG_TUYEN = {
  CATEGORY: '', // ID danh mục (category) chứa kênh ticket. Để trống '' = cùng danh mục với kênh đặt nút
  // Các role dưới đây + PD bot admin đều xem và nhắn tin được trong kênh đơn
  FTO_ROLES: ['FTO'], // Nhận dạy (/nhanday); đóng ticket khi chưa ai nhận dạy hoặc đã bàn giao
  SO_ROLES: ['Sở Trưởng Cảnh Sát', 'Sở Phó Cảnh Sát'], // Được tag khi /bangiao và trong thông báo kênh BANGIAO lúc đóng ticket
  TEACH_TAB: 'Nhan-Day', // Tab lưu nhận dạy trong file tuyển dụng (SHEET_IDS.PHONGVAN), tự tạo nếu chưa có
  CSV_RANKS: ['CSV'], // /bangiao <momo> chỉ chạy khi momo có chức vụ này (cột E GCPD HOME)
  REMIND_MIN: 30, // Nhắc Sở trong kênh BANGIAO mỗi N phút nếu chưa ai /nhanbangiao
};

// ==========================================
// PD ẢO (module pd_ao): log "Chỉnh số PD ảo" ở kênh ROOMS.ACTIVE_BOT
// ==========================================
export const PD_AO = {
  TAB: 'PD-Ao', // Tab lưu log trong file GCPD DATA (SHEET_IDS.MAIN), tự tạo nếu chưa có
  THRESHOLD: 5, // Tổng PD on duty TỪ số này trở lên (>=) -> báo vào CHAT_CHUNG
  ROLE: 'GCPD', // Role được tag trong thông báo
};

// ==========================================
// BÁO CÁO GIẤY TỜ / THU ĐỒ BẨN (module baocao_giayto, baocao_doban): số phút cho phép lệch, tính cả trước lẫn sau
// ==========================================
export const BAO_CAO = {
  HOA_DON_MIN: 10, // Giấy tờ mới phải có hóa đơn trong ±N phút
  DO_BAN_MIN: 15, // Tội phạm mới thêm vào MDT phải có log thu đồ bẩn trong ±N phút
};

export const FIREBASE_URL =
  'https://dispatch-gcpd-default-rtdb.asia-southeast1.firebasedatabase.app/new_dispatch.json';

// Các module tự load khi khởi động (giống cogs_list trong main.py).
// hoadonbv có file nhưng không có trong danh sách gốc -> bật bằng lệnh `/load hoadonbv`.
export const COGS = [
  'kpi',
  'gplmb',
  'log_giayto',
  'log_tamgiam',
  'log_incident',
  'hoadon',
  'log_hoadon_113',
  'checker_blht',
  'checker_gplmb_bill',
  'check_dam',
  'log_clockout',
  'log_handcuff',
  'CCCDGPLX',
  'check_giayto',
  'dispatch',
  'role',
  'ungtuyen', // Đơn ứng tuyển PD qua nút Discord (thay cho phongvan theo dõi Google Form, bật lại bằng /load phongvan)
  'sync_gcpd',
  'dispatch_gcpd',
  'theodoi', // Báo khi momo bị theo dõi nhận dispatch hàng trắng máy bay/trực thăng
  'pd_ao', // Log "Chỉnh số PD ảo" -> sheet PD-Ao; tổng PD on duty >= PD_AO.THRESHOLD -> tag GCPD ở chat chung
  'baocao_giayto', // Giấy tờ mới -> kiểm tra hóa đơn ±10 phút, báo vào BAO_CAO_GIAY_TO
  'baocao_doban', // MDT thêm tội phạm -> kiểm tra log thu đồ bẩn ±15 phút, thiếu thì tag PD ở BAO_CAO_DO_BAN
  'all_unit', // Dispatch "all unit" -> tag tất cả PD onduty ở kênh chat chung
  'todo', // To-do list có Priority ở kênh Nhắc việc
  'log_nhansu',
  'dangky_ca',
  'cham_cong',
  'ai', // Trợ lý luật Gemini (/ai), chuyển từ bot "PD AI" cũ. Cần GEMINI_API_KEY trong .env
];
