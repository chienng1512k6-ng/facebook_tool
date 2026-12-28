function pageJoinWorker(jobs, poster, onError = () => {}) {
  let working = false, stopped = false;
  return {
    async kick() {
      if (working || stopped) return;
      const job = jobs.next();
      if (!job) return;
      const release = poster.lease.acquire("page-join");
      if (!release) return;
      working = true;
      let tab;
      try {
        const state = await poster.browserState();
        if (stopped) return;
        if (state !== "authenticated") {
          console.info("[page-join]",{step:"session",
            requestedUrl:job.url,finalUrl:null,reason:state==="verification"?"verification":"session_unavailable"});
          if (state === "verification") return jobs.block("verification");
          return jobs.control(job.batch_id,"pause","session_unavailable");
        }
        if (!jobs.claim(job)) return;
        const [status,reason,diagnostic] = await poster.joinAsPage(job,()=>!stopped && jobs.beforeClick(job),page=>{tab=page;});
        if (stopped) return;
        jobs.finish(job,status ?? jobs.unclaimedStatus(job),reason);
        if (diagnostic && reason) console.info("[page-join]",{...diagnostic,status,reason});
        if (["login_redirect","page_identity_missing","page_identity_mismatch"].includes(reason))
          jobs.control(job.batch_id,"pause",reason);
      } catch {
        // Keep the durable pre-click marker if writing the outcome failed.
        if (!stopped) {
          jobs.control(job.batch_id,"pause","execution_error");
          jobs.failClaim(job);
          onError();
        }
      } finally {
        await tab?.close().catch(()=>{});
        working = false;
        release();
      }
    },
    stop() { stopped = true; },
  };
}
module.exports = { pageJoinWorker };
