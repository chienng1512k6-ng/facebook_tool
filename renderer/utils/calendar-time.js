const formatters = new Map();
function localParts(ms, zone) {
  if (!formatters.has(zone))
    formatters.set(
      zone,
      new Intl.DateTimeFormat("sv-SE", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }),
    );
  const fields = formatters.get(zone).formatToParts(ms);
  const p = Object.fromEntries(fields.map(({ type, value }) => [type, value]));
  return {
    date: p.year + "-" + p.month + "-" + p.day,
    time: p.hour + ":" + p.minute,
  };
}

function localInstant(date, time, zone) {
  if (
    typeof date !== "string" ||
    typeof time !== "string" ||
    !/^\d{4}-\d\d-\d\d$/.test(date) ||
    !/^\d\d:\d\d$/.test(time)
  )
    throw new Error("Ngày hoặc giờ không hợp lệ.");
  const local = date + "T" + time;
  const base = Date.parse(local + "Z");
  if (
    !Number.isFinite(base) ||
    new Date(base).toISOString().slice(0, 16) !== local
  )
    throw new Error("Ngày hoặc giờ không hợp lệ.");
  if (typeof zone !== "string" || !zone || /^[+-]/.test(zone))
    throw new Error("Múi giờ không hợp lệ.");
  const offsets = new Set();
  for (const shift of [-86400000, 0, 86400000]) {
    const probe = base + shift;
    const parts = localParts(probe, zone);
    offsets.add(Date.parse(parts.date + "T" + parts.time + "Z") - probe);
  }
  const matches = [...offsets]
    .map((offset) => base - offset)
    .filter((ms) => {
      const p = localParts(ms, zone);
      return p.date + "T" + p.time === local;
    });
  if (matches.length !== 1)
    throw new Error(
      "Giờ này không tồn tại hoặc không duy nhất trong múi giờ đã chọn.",
    );
  return matches[0];
}

function dateKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}
function shiftDay(date, days) {
  return dateKey(Date.parse(date + "T00:00Z") + days * 86400000);
}
module.exports = { localParts, localInstant, shiftDay, dateKey };
