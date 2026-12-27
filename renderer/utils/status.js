export const navigation = [
  ["home", "Tổng quan", "grid"],
  ["groups", "Nhóm Facebook", "users"],
  ["compose", "Bài viết", "pen"],
  ["templates", "Mẫu nội dung", "copy"],
  ["schedule", "Lịch đăng bài", "calendar"],
  ["queue", "Hàng đợi", "layers"],
  ["history", "Lịch sử", "clock"],
  ["settings", "Cài đặt", "settings"],
];
export const facebook = {
  closed: "Chưa kết nối",
  connecting: "Đang mở trình duyệt",
  login_required: "Cần đăng nhập",
  verification: "Cần xác minh",
  unknown: "Chưa xác định đăng nhập",
  authenticated: "Đã đăng nhập",
};
export const states = {
  queued: "Chờ xử lý",
  filling: "Đang điền",
  ready: "Đã chuẩn bị",
  failed: "Thất bại",
  confirmed_posted: "Đã xác nhận đăng",
};
export const reasons = {
  invalid_group: "URL nhóm không hợp lệ hoặc trùng.",
  session_unavailable: "Phiên Facebook không khả dụng.",
  fill_failed: "Không điền được nội dung. Kiểm tra tab Facebook.",
};
export function errorText(error, fallback) {
  const msg = String(error?.message || "").replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    "",
  );
  return /[À-ỹ]/.test(msg) ? msg : fallback;
}

export function localTimestamp(ms, timezone, withSeconds = false) {
  const date = new Date(ms),
    options = { timeZone: timezone };
  return (
    date.toLocaleDateString("vi-VN", {
      ...options,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }) +
    " · " +
    date.toLocaleTimeString("vi-VN", {
      ...options,
      hour: "2-digit",
      minute: "2-digit",
      second: withSeconds ? "2-digit" : undefined,
      hourCycle: "h23",
    })
  );
}
