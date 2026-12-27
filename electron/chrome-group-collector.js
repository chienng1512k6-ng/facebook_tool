const { groupUrl, reservedGroupPaths } = require("./validation");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");

function facebookPage(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port &&
      ["facebook.com", "www.facebook.com", "m.facebook.com"].includes(
        parsed.hostname,
      ) &&
      !/^\/(?:login|checkpoint|two_step_verification|challenge)(?:\/|$)/i.test(
        parsed.pathname,
      )
    );
  } catch {
    return false;
  }
}

// Browser-side recognition uses visible structure, not Facebook-specific classes.
function inspectDocument({ operation, expectedAccount, reserved, expectedUrl }) {
  if (expectedUrl && location.href !== expectedUrl) return { navigated: true };
  const normalize = (value) =>
    String(value || "").normalize("NFC").trim().replace(/\s+/g, " ");
  const normalized = (value) => normalize(value).toLowerCase();
  const excluded = 'nav,[role="navigation"],aside,[role="complementary"],[role="menu"],[role="dialog"]';
  const shown = (el) =>
    el.getClientRects().length > 0 &&
    !el.closest('[hidden],[aria-hidden="true"]') &&
    getComputedStyle(el).visibility === "visible";
  const headingSelector = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
  const landmarks = 'section,[role="region"],[role="list"],[role="grid"],ul,ol';
  const full = new Set([
    "tất cả các nhóm bạn đã tham gia",
    "tất cả nhóm bạn đã tham gia",
    "all groups you've joined",
    "all the groups you've joined",
    "all groups you joined",
  ]);
  const known = new Set([
    ...full,
    "groups you joined",
    "groups you've joined",
    "joined groups",
    "nhóm bạn đã tham gia",
    "nhóm đã tham gia",
    "các nhóm bạn đã tham gia",
  ]);
  const titleKey = (value) => normalized(value).replace(/’/g, "'");
  const joins = /^\/groups\/joins\/?$/i.test(location.pathname);
  const mainSelector = 'main,[role="main"]';
  const mains = Array.from(document.querySelectorAll(mainSelector)).filter(shown);
  const label = (el) => {
    const refs = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
    return el.getAttribute("aria-label") ||
      refs.map((id) => document.getElementById(id)?.textContent || "").join(" ");
  };
  const accountSelectors =
    '[role="navigation"] a[href="/me/"],[aria-label="Your profile"],[aria-label="Account"],[aria-label="Tài khoản"],[aria-label="Trang cá nhân của bạn"],[aria-label="Il tuo profilo"]';
  const account = Array.from(document.querySelectorAll(accountSelectors))
    .filter(shown).slice(0, 12).map((el) => [
      label(el),
      el.getAttribute("href"),
      el.querySelector("img")?.getAttribute("src"),
      el.querySelector("image")?.getAttribute("href"),
      (el.innerText || "").trim().slice(0, 160),
    ]);
  // Account indicators are only compared in Main, never returned over IPC.
  if (expectedAccount && JSON.stringify(account) !== expectedAccount)
    return { account, regions: [] };

  const headings = Array.from(document.querySelectorAll(headingSelector)).filter(shown);
  const joinedHeadings = headings.filter((h) => known.has(titleKey(h.textContent)));
  if (joins) {
    // Some layouts style plain text as a title without assigning a heading role.
    for (const el of document.querySelectorAll("span,div")) {
      if (el.childElementCount || el.closest(headingSelector) ||
          !full.has(titleKey(el.textContent)) || !shown(el)) continue;
      joinedHeadings.push(el);
    }
  }
  const reservedGroups = new RegExp(reserved, "i");
  const validLink = (a) => {
    try {
      const url = new URL(a.href);
      const id = url.pathname.match(/^\/groups\/([a-z0-9._-]+)\/?$/i)?.[1];
      if (!id || reservedGroups.test(id) || url.protocol !== "https:" ||
          url.username || url.password || url.port ||
          !["facebook.com", "www.facebook.com", "m.facebook.com"].includes(url.hostname)) return null;
      return "https://www.facebook.com/groups/" + id.toLowerCase();
    } catch { return null; }
  };
  const actionText = /^(?:(?:xem|mở|view|see|open) (?:nhóm|group)(?:[:\s].*)?|xem|view|menu|tùy chọn|options)(?:[.!…]+)?$/i;
  const linksIn = (node) => Array.from(node.querySelectorAll("a[href]")).flatMap((a) => {
    if (a.closest(excluded) || !shown(a)) return [];
    const url = validLink(a);
    return url ? [{ a, url }] : [];
  });
  const unrelatedTitle = /^(?:nhóm (?:gợi ý|được đề xuất|bạn quản lý|đã truy cập(?: gần đây)?)|gợi ý (?:cho bạn|nhóm)|(?:suggested|recommended|recently visited) groups|groups (?:you manage|for you))\s*[:.!…]*$/i;
  function hasOtherSection(node, title, links) {
    if (Array.from(node.querySelectorAll('section,[role="region"],[role="grid"]')).some((el) =>
      !el.closest(excluded) && shown(el) && label(el) && !known.has(titleKey(label(el)))))
      return true;
    if (joins && Array.from(node.querySelectorAll("div,span")).some((el) =>
      !el.childElementCount && unrelatedTitle.test(normalize(el.textContent)) &&
      !el.closest("a," + excluded) && shown(el))) return true;
    return headings.some((h) => {
      if (!node.contains(h) || h.closest(excluded)) return false;
      const key = titleKey(h.textContent);
      if (key === title) return false;
      // A card title may itself be a heading (linked or beside its group's CTA).
      const card = h.closest("a[href]");
      if (links.some(({ a }) => a === card || h.contains(a))) return false;
      if (known.has(key) || unrelatedTitle.test(key)) return true;
      for (let parent = h.parentElement; parent && parent !== node; parent = parent.parentElement) {
        const ids = new Set(links.filter(({ a }) => parent.contains(a)).map(({ url }) => url));
        if (ids.size) return ids.size !== 1;
      }
      return true;
    });
  }
  const candidates = [];
  const seenCandidate = new Map();
  function consider(node, title, via, side = false) {
    if (!node || !shown(node)) return false;
    const prior = seenCandidate.get(node);
    if (prior?.title === title) return !prior.reason;
    const links = linksIn(node);
    const reason = side || node.closest(excluded)
      ? "Thanh bên hoặc vùng điều hướng"
      : joins && mains.length && !node.closest(mainSelector)
        ? "Nằm ngoài nội dung chính"
        : joins && !full.has(title)
          ? "Không phải tiêu đề danh sách đầy đủ trên trang này"
          : hasOtherSection(node, title, links)
            ? "Lẫn tiêu đề hoặc vùng khác"
            : !links.length ? "Chưa có liên kết nhóm hợp lệ" : "";
    const candidate = { node, title, via, links, reason };
    seenCandidate.set(node, candidate);
    candidates.push(candidate);
    return !reason;
  }
  for (const el of document.querySelectorAll(landmarks)) {
    const title = titleKey(label(el));
    if (known.has(title)) consider(el, title, "Vùng có nhãn");
  }
  for (const h of joinedHeadings) {
    const title = titleKey(h.textContent);
    if (h.closest(excluded) || (joins && !full.has(title))) {
      consider(h.closest(excluded) || h.parentElement, title, "Tiêu đề", Boolean(h.closest(excluded)));
      continue;
    }
    const region = h.closest(landmarks);
    if (region) consider(region, title, "Vùng bao tiêu đề");
    for (let node = h; node && !node.matches(mainSelector + ",body,html"); node = node.parentElement) {
      const sibling = node.nextElementSibling;
      if (sibling?.matches(landmarks) || (joins && full.has(title) && sibling?.matches("div"))) {
        // Adjacent grids need not have a list role. Never take a sibling that begins a different section.
        if (consider(sibling, title, "Vùng liền sau tiêu đề")) break;
      }
      if (!joins) break;
      const parent = node.parentElement;
      if (!parent || parent.matches(mainSelector + ",body,html")) break;
      if (joins && full.has(title) && consider(parent, title, "Vùng bao tiêu đề và thẻ")) break;
    }
  }
  const accepted = [...new Map(candidates.filter((item) => !item.reason)
    .map((item) => [item.node, item])).values()];
  const regions = accepted.filter((item) =>
    !accepted.some((outer) => outer !== item && outer.title === item.title &&
      outer.node !== item.node && outer.node.contains(item.node)));
  const selected = regions.length === 1 ? regions[0] : null;
  const result = {
    account,
    regions: regions.map(({ title, links }) => ({ title, links: links.length })),
  };
  if (operation === "inspect" || !selected) {
    result.headings = [...new Set(joinedHeadings.map((h) => normalize(h.textContent)))].slice(0, 12);
    result.candidateCount = candidates.length;
    result.candidates = candidates.slice(0, 12).map(({ title, via, links, reason, node }) => ({
      title, via, links: links.length,
      reason: reason || (regions.some((item) => item.node === node) ? "Phù hợp" : "Cùng vùng, đã hợp nhất"),
    }));
  }
  if (!selected) return result;

  if (operation === "read") {
    const names = new Map();
    for (const { a, url } of selected.links) {
      if (!names.has(url)) names.set(url, "");
      if (names.get(url)) continue;
      const name = [a.innerText, a.getAttribute("aria-label"), a.title]
        .map(normalize).find((value) => value && !actionText.test(value));
      if (name) names.set(url, name.slice(0, 500));
    }
    for (const { a, url } of selected.links) {
      if (names.get(url)) continue;
      for (let card = a.parentElement; card && card !== selected.node; card = card.parentElement) {
        if (selected.links.some((link) => link.url !== url && card.contains(link.a))) break;
        const titles = new Set(Array.from(card.querySelectorAll(headingSelector + ",strong,b"))
          .filter(shown).map((el) => normalize(el.innerText))
          .filter((value) => value && !known.has(titleKey(value)) && !actionText.test(value)));
        if (!titles.size && actionText.test(normalize(a.innerText))) {
          for (const el of card.querySelectorAll("div,span,p")) {
            if (el.childElementCount || !shown(el) ||
                el.closest('a,button,[role="button"],' + excluded) ||
                !(el.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
            const text = normalize(el.innerText);
            if (text && !known.has(titleKey(text)) && !actionText.test(text)) titles.add(text);
          }
        }
        if (titles.size !== 1) continue;
        names.set(url, titles.values().next().value.slice(0, 500));
        break;
      }
    }
    result.rows = Array.from(names, ([url, name]) => ({ url, name }));
  }
  if (operation === "scroll") {
    function scrollParent(node) {
      for (let el = node; el && el !== document.scrollingElement; el = el.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(el).overflowY) &&
            el.scrollHeight > el.clientHeight && el.clientHeight > 0) return el;
      }
      return document.scrollingElement;
    }
    const nearest = scrollParent(selected.links[0].a.parentElement);
    const target = selected.node.contains(nearest) &&
      selected.links.every(({ a }) => nearest.contains(a))
      ? nearest : scrollParent(selected.node);
    if (!target || target === document.scrollingElement) {
      const remaining = selected.node.getBoundingClientRect().bottom - innerHeight;
      if (remaining > 0) window.scrollBy({ top: Math.min(Math.ceil(remaining), Math.floor(innerHeight * 0.7)), behavior: "instant" });
    } else {
      const step = Math.max(1, Math.floor(target.clientHeight * 0.7));
      const remaining = selected.node.contains(target) ? step : selected.node.getBoundingClientRect().bottom -
        (target.getBoundingClientRect().top + target.clientHeight);
      if (remaining > 0) target.scrollTop += Math.min(Math.ceil(remaining), step);
    }
  }
  return result;
}


async function scan({
  read,
  scroll,
  write,
  check,
  signal,
  onProgress = () => {},
  wait = (ms) => delay(ms, undefined, { signal }),
  idleLimit = 8,
  batchSize = 75,
  budgetMs = 15 * 60_000,
}) {
  const totals = { read: 0, added: 0, existing: 0, invalid: 0, duplicate: 0 };
  const seen = new Set(),
    bad = new Set();
  const end = Date.now() + budgetMs;
  let idle = 0,
    pending = [];
  async function flush() {
    if (!pending.length) return;
    if (signal.aborted) return;
    await check();
    if (signal.aborted) return;
    const counts = await write(pending);
    totals.added += counts.new;
    totals.existing += counts.existing + counts.update;
    totals.invalid += counts.error + counts.pending;
    totals.duplicate += counts.duplicate;
    pending = [];
    onProgress({ ...totals, status: "reading" });
  }
  let reason = "Đã hết thời gian đọc.";
  try {
    while (!signal.aborted && Date.now() < end) {
      await check();
      if (signal.aborted) break;
      const rows = await read();
      if (!rows)
        throw Error(
          "Vùng danh sách đã biến mất. Hãy mở lại danh sách và xác nhận nguồn.",
        );
      await check();
      if (signal.aborted) break;
      let added = 0;
      for (const row of rows) {
        let url;
        try {
          url = groupUrl(row.url);
          if (!row.name) throw Error();
        } catch {
          const key = row.url.slice(0, 512);
          if (!bad.has(key)) {
            bad.add(key);
            totals.invalid++;
          }
          continue;
        }
        if (seen.has(url)) {
          totals.duplicate++;
          continue;
        }
        seen.add(url);
        totals.read++;
        added++;
        pending.push({ name: row.name, url });
        if (pending.length >= batchSize) await flush();
        if (signal.aborted) break;
      }
      await flush();
      idle = added ? 0 : idle + 1;
      if (idle >= idleLimit) {
        reason = "Dừng vì không có dữ liệu mới.";
        break;
      }
      if (signal.aborted) break;
      await scroll();
      onProgress({ ...totals, status: "waiting" });
      await wait(1100);
    }
    if (signal.aborted)
      reason = "Người dùng đã dừng. Các đợt đã ghi được giữ lại.";
    return { ...totals, status: "stopped", reason };
  } catch (error) {
    return {
      ...totals,
      status: signal.aborted ? "stopped" : "error",
      reason: signal.aborted
        ? "Người dùng đã dừng. Các đợt đã ghi được giữ lại."
        : error.message,
    };
  }
}

function collector({ poster, write, notify, wake, initialWaitMs = 7000 }) {
  const tabs = new Map();
  let active;
  const safeUrl = (value) => {
    const url = new URL(value);
    return url.origin + url.pathname;
  };
  async function list() {
    if (poster.lease.owner)
      throw Error("Chrome đang bận. Hãy thử lại khi trình duyệt rảnh.");
    tabs.clear();
    const result = [];
    for (const page of poster.chromePages().filter((page) => facebookPage(page.url()))) {
      const id = randomUUID();
      const url = page.url();
      const title = (await page.title().catch(() => "")).slice(0, 180);
      tabs.set(id, { page, url, title });
      result.push({ id, url: safeUrl(url), title });
    }
    return result;
  }
  function start(id, source) {
    const tab = tabs.get(id);
    if (!tab || typeof source !== "string" || !source.trim() || source.length > 120)
      throw Error("Chọn tab Facebook và xác nhận nguồn đang đọc.");
    const release = poster.lease.acquire("collector");
    if (!release)
      throw Error("Chrome đang bận. Không thể đọc cùng lúc với hàng đợi hoặc kết nối.");

    const controller = new AbortController();
    const { signal } = controller;
    active = controller;
    const { page, url, title } = tab;
    const tabInfo = { title, url: safeUrl(url) };
    let signature, diagnostic;
    const timeout = setTimeout(() => controller.abort(new Error("timeout")), 15 * 60_000);

    async function checkedDocument(operation) {
      if (page.isClosed() || page.url() !== url || !facebookPage(page.url()))
        throw Error("Tab đã đóng hoặc chuyển khỏi trang đã chọn.");
      const browserState = await poster.browserState().catch(() => "unavailable");
      if (browserState !== "authenticated")
        throw Error("Phiên Facebook không còn khả dụng hoặc cần xác minh.");
      signal.throwIfAborted();
      if (page.url() !== url) throw Error("Tab đã chuyển khỏi trang đã chọn.");
      const observed = await page.evaluate(inspectDocument, {
        operation, expectedAccount: signature, reserved: reservedGroupPaths.source,
        expectedUrl: url,
      }).catch(() => {
        throw Error("Không kiểm tra được vùng danh sách trên tab đã chọn.");
      });
      if (observed.navigated || page.url() !== url)
        throw Error("Tab đã chuyển khỏi trang đã chọn.");
      if (signature && signature !== JSON.stringify(observed.account))
        throw Error("Tín hiệu danh tính trên tab đã thay đổi. Hãy xác nhận nguồn lại.");
      if (observed.account.length) signature ||= JSON.stringify(observed.account);
      return observed;
    }
    function requireRegion(observed) {
      if (observed.account.length && observed.regions.length === 1) return;
      diagnostic = {
        headings: observed.headings || [],
        candidateCount: observed.candidateCount || 0,
        regions: observed.regions.length,
        candidates: observed.candidates || [],
      };
      if (!observed.account.length)
        throw Error("Không nhận diện được vùng tài khoản trên tab này.");
      throw Error("Không nhận diện được đúng một vùng “nhóm đã tham gia” riêng biệt (" +
        observed.regions.length + " vùng phù hợp). Không nhập thêm dữ liệu.");
    }
    async function waitForRegion(operation, waitMs, onWait, allowAccountLoading = false) {
      const deadline = Date.now() + waitMs;
      for (;;) {
        const state = await checkedDocument(operation);
        if (state.account.length && state.regions.length === 1) return state;
        if (state.regions.length > 1 || Date.now() >= deadline ||
            (!allowAccountLoading && !state.account.length)) requireRegion(state);
        onWait?.();
        await delay(Math.min(350, Math.max(1, deadline - Date.now())), undefined, { signal });
      }
    }
    return (async () => {
      let result;
      try {
        await waitForRegion("inspect", initialWaitMs, () =>
          notify({ tab: tabInfo, status: "waiting", read: 0, added: 0, existing: 0, invalid: 0, duplicate: 0 }),
          true);
        const checkCurrent = (operation) => waitForRegion(operation, 2100);
        result = await scan({
          read: async () => (await checkCurrent("read")).rows,
          scroll: () => checkCurrent("scroll"),
          check: () => checkCurrent("inspect"),
          write: async (rows) => {
            try { return await write(rows, source.trim()); }
            catch { throw Error("Không ghi được đợt nhóm vào SQLite. Các đợt đã ghi vẫn được giữ."); }
          },
          signal,
          onProgress: (progress) => notify({ ...progress, tab: tabInfo }),
        });
      } catch (error) {
        result = {
          read: 0, added: 0, existing: 0, invalid: 0, duplicate: 0,
          status: signal.aborted ? "stopped" : "error",
          reason: signal.aborted
            ? "Người dùng đã dừng. Các đợt đã ghi được giữ lại."
            : error.message,
        };
      } finally {
        clearTimeout(timeout);
        release();
        active = null;
        wake();
      }
      if (signal.reason?.message === "timeout")
        result.reason = "Đã hết thời gian đọc. Các đợt đã ghi vẫn được giữ.";
      return { ...result, tab: tabInfo, diagnostic };
    })();
  }
  return { list, start, stop: () => active?.abort() };
}
module.exports = { collector, scan, inspectDocument };
