const { setTimeout: delay } = require("node:timers/promises");
const { groupUrl } = require("./validation");
const { postingRestricted } = require("./publish");

const joinLabel = /^(?:Join Group|Tham gia nhóm|Tham gia ngay)$/iu;
const pendingLabel = /^(?:Cancel request|Hủy yêu cầu|Request sent|Đã gửi yêu cầu)$/iu;
const joinedLabel = /^(?:Joined|Đã tham gia|Leave group|Rời nhóm)$/iu;
const unsupported = /^(?:Pages can.t join this group|Trang không thể tham gia nhóm này)[.!]?$/iu;

async function activePageId(page, describe = false) {
  // Only an explicit active-Page affordance in the site header counts.
  const link = page.getByRole("banner").getByRole("navigation").getByRole("link",{
    name:/^(?:Acting as Page|Đang hoạt động với tư cách Trang)$/iu,
  });
  if (await link.count()!==1 || !await link.isVisible()) return null;
  const href=await link.getAttribute("href",{timeout:500});
  if (!href) return null;
  const url=new URL(href,page.url());
  if (!["https://www.facebook.com","https://facebook.com","https://m.facebook.com"].includes(url.origin)
      || url.username || url.password) return null;
  const id=url.pathname==="/profile.php" && url.searchParams.getAll("id").length===1
    ? url.searchParams.get("id") : url.pathname.replace(/^\/|\/$/g,"");
  if (!/^\d{1,24}$/.test(id)) return null;
  if (!describe) return id;
  const name = (await link.getAttribute("title",{timeout:500}))?.trim().slice(0,150) || null;
  return {id, type:"Page", name};
}

async function restricted(page) {
  if (/^https:\/\/(?:www\.|m\.)?facebook\.com\/(?:checkpoint|two_step_verification|challenge)(?:[/?#]|$)/i.test(page.url()))
    return "verification";
  if (await page.getByRole("alert").filter({hasText:/confirm your identity|xác minh danh tính/iu}).count())
    return "verification";
  if (await postingRestricted(page) || await page.getByRole("alert").filter({
    hasText: /temporarily blocked from joining|tạm thời bị chặn tham gia/iu,
  }).count()) return "posting_restricted";
  return null;
}

function safeGroup(value) {
  try { return groupUrl(value); } catch { return null; }
}

function safeLocation(value) {
  const group = safeGroup(value);
  if (group) return group;
  const route = /^https:\/\/(?:www\.|m\.)?facebook\.com\/(login|checkpoint|two_step_verification|challenge)(?:[/?#]|$)/i.exec(value);
  return route ? "https://www.facebook.com/" + route[1].toLowerCase() : null;
}

async function joinAsPage(context, job, beforeClick, registerTab, wait = 8000, readOnly = false) {
  if (!context) return ["manual","session_unavailable"];
  const page = await context.newPage();
  registerTab(page);
  let attempted = false;
  let button;
  let step = "navigation", actualPage=null;
  const requested = groupUrl(job.url);
  const result = (status, reason) => [status, reason, {
    step, expectedPage:job.page_id, actualPage, requestedUrl: requested, finalUrl: safeLocation(page.url()),
  }];
  try {
    const response = await page.goto(requested,{waitUntil:"domcontentloaded",timeout:30000});
    const landed = safeGroup(page.url());
    let original = response?.request();
    const redirected = !!original?.redirectedFrom();
    while (original?.redirectedFrom()) original = original.redirectedFrom();
    const alias = redirected && safeGroup(original?.url()) === requested && landed &&
      (/\/\d+$/.test(requested) !== /\/\d+$/.test(landed));
    const main = page.getByRole("main");
    const verify = async () => {
      const blocked = await restricted(page);
      if (blocked) return blocked;
      if (safeLocation(page.url()) === "https://www.facebook.com/login") return "login_redirect";
      const actual = safeGroup(page.url());
      if (!actual) return "group_unverified";
      if (actual !== requested) {
        const canonical = page.locator('head link[rel="canonical"]');
        const href = alias && actual === landed && await canonical.count() === 1 &&
          await canonical.getAttribute("href",{timeout:500});
        if (safeGroup(href) !== actual) return "group_mismatch";
      }
      if (await main.count() !== 1 || !await main.isVisible()) return "page_not_ready";
      actualPage=await activePageId(page);
      if (!actualPage) return "page_identity_missing";
      if (actualPage!==job.page_id) return "page_identity_mismatch";
      if (safeGroup(page.url())!==actual) return "group_mismatch";
      return null;
    };
    step = "readiness";
    const readyBy = Date.now() + Math.min(5000, wait);
    let invalid;
    do {
      invalid = await verify();
      if (!invalid && !await main.getByRole("button",{name:new RegExp(
        [joinLabel,pendingLabel,joinedLabel].map(label=>label.source).join("|"),"iu"
      )}).count() && !await main.getByText(unsupported).count()) invalid = "page_not_ready";
      if (!["page_not_ready","group_mismatch","group_unverified","page_identity_missing"].includes(invalid) ||
          Date.now() >= readyBy) break;
      await delay(150);
    } while (true);
    if (invalid) return result("manual", invalid);
    const present = async re => {
      const buttons = main.getByRole("button",{name:re});
      return await buttons.count()===1 && await buttons.isVisible();
    };
    const membership = async () => {
      const joined = await present(joinedLabel), pending = await present(pendingLabel);
      return joined && pending ? "ambiguous" : joined ? "joined" : pending ? "requested" : null;
    };
    step = "membership";
    const current = await membership();
    if (current==="ambiguous") return result("manual","controls_unverified");
    if (current) return result(current,null);
    if (await main.getByText(unsupported,{exact:true}).count()) return result("unsupported","page_not_supported");
    const join = main.getByRole("button",{name:joinLabel});
    if (!(await present(joinLabel)) || !await join.isEnabled()) return result("manual","controls_unverified");
    if (readOnly) return result("join_available",null);
    step = "before_click";
    button = await join.elementHandle({timeout:2000});
    await button.click({trial:true,timeout:2000});
    if (await join.count() !== 1 ||
        !await join.evaluate((current, approved) => current === approved, button, {timeout:500}))
      return ["manual","controls_unverified"];
    const changed = await verify();
    if (changed) return result("manual",changed);
    if (!beforeClick()) return [null,null];
    attempted = true;
    step = "click";
    await button.click({timeout:1500});
    step = "observe";
    const deadline = Date.now()+wait;
    do {
      const changedAfter = await verify();
      if (changedAfter) return result("unknown",changedAfter);
      const observed = await membership();
      if (observed==="ambiguous") return ["unknown","controls_unverified"];
      if (observed) return [observed,null];
      if (await main.getByText(unsupported,{exact:true}).count()) return ["unsupported","page_not_supported"];
      if (await page.getByRole("dialog").count()) return ["manual","form_requires_user"];
      if (Date.now() < deadline) await delay(250);
    } while (Date.now()<deadline);
    return result("unknown","no_membership_signal");
  } catch (error) {
    const blocked = await restricted(page).catch(()=>null);
    return result(attempted ? "unknown" : "failed",blocked ?? (attempted ? "click_uncertain" :
      error?.name === "TimeoutError" ? "page_not_ready" : "navigation_failed"));
  } finally {
    await button?.dispose().catch(()=>{});
  }
}
module.exports = { joinAsPage, activePageId };
