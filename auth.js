(function () {
  const ALLOWED_EMAIL = "lihuany635@gmail.com";
  const client = window.supabase.createClient(
    window.LIZHI_SUPABASE_URL,
    window.LIZHI_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }
  );

  let currentUser = null;
  const allowedRoutes = new Set(["home","knowledge","weave","finance","engineering","media","chat","study","english","a4","licut","cad","imagegraph","model3d","hew3d","animationflow","dualai","phoneagent","usage","trash","settings","uploads","library","ai"]);
  function returnURL() {
    const target = new URL(location.origin + location.pathname), requested = new URLSearchParams(location.search).get("open");
    if (allowedRoutes.has(requested)) target.searchParams.set("open", requested);
    return target.href;
  }
  function disconnectWorkbenches() {
    document.querySelectorAll('iframe').forEach(frame => frame.contentWindow?.postMessage({type:"lizhi-account-logout"}, location.origin));
  }

  function renderGate(message = "請使用核准的 Google 帳號登入。") {
    document.body.innerHTML = `<main style="min-height:100vh;display:grid;place-items:center;background:#f3ead9;color:#2d2925;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;padding:24px"><section style="width:min(440px,100%);background:#fffaf0;border:1px solid #d8c9b3;border-radius:20px;padding:32px;box-shadow:0 18px 60px #6b513522;text-align:center"><div style="font-size:14px;letter-spacing:.16em;color:#8f6d4c">PRIVATE CLOUD ARCHIVE</div><h1 style="margin:12px 0 8px">立之雲端庫</h1><p style="line-height:1.7;color:#65594e">${message}</p><button id="lizhi-google-login" style="border:0;border-radius:999px;padding:12px 20px;background:#2d2925;color:#fffaf0;font-size:16px;cursor:pointer">使用 Google 登入</button><p style="font-size:12px;color:#887a6c;margin-top:18px">只允許核准帳號存取個人資料</p></section></main>`;
    document.querySelector("#lizhi-google-login")?.addEventListener("click", async () => {
      const button = document.querySelector("#lizhi-google-login");
      button.disabled = true;
      button.textContent = "正在前往 Google…";
      const { error } = await client.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: returnURL() }
      });
      if (error) renderGate(`登入設定尚未完成：${error.message}`);
    });
  }

  function mountAccountControl(user) {
    if (document.querySelector("#lizhi-account-control")) return;
    const el = document.createElement("div");
    el.id = "lizhi-account-control";
    el.style.cssText = "position:fixed;right:16px;top:14px;z-index:30;display:flex;align-items:center;gap:8px;background:#fffaf0ee;border:1px solid #d8c9b3;border-radius:999px;padding:6px 8px 6px 12px;font:12px system-ui;color:#51473f;box-shadow:0 6px 20px #6b513522";
    el.innerHTML = `<span>${user.email}</span><button type="button" style="border:0;border-radius:999px;padding:6px 10px;background:#2d2925;color:#fffaf0;cursor:pointer">登出</button>`;
    el.querySelector("button").addEventListener("click", () => { disconnectWorkbenches(); client.auth.signOut().then(() => location.reload()); });
    document.body.append(el);
  }

  async function requireUser() {
    const { data, error } = await client.auth.getSession();
    if (error) { renderGate(`無法取得登入狀態：${error.message}`); return null; }
    const user = data.session?.user || null;
    if (!user || String(user.email || "").toLowerCase() !== ALLOWED_EMAIL) {
      if (user) await client.auth.signOut();
      renderGate(user ? "此 Google 帳號未被核准使用本網站。" : undefined);
      return null;
    }
    currentUser = user;
    // Resume a pending OAuth consent only after an authenticated session exists.
    // The target path is fixed to this site's consent page (never user-controlled).
    const pending=sessionStorage.getItem('lizhi_mobile_pending_oauth_authorization_v1');
    if(pending && /^[a-zA-Z0-9_-]{12,256}$/.test(pending)) {
      sessionStorage.removeItem('lizhi_mobile_pending_oauth_authorization_v1');
      const target=new URL('./oauth/consent/',location.origin+location.pathname);
      target.searchParams.set('authorization_id',pending);
      location.replace(target.href);
      return null;
    }
    return user;
  }

  // 右上角的帳號／登出按鈕已拿掉（會擋到畫面）；需要登出時可呼叫 LizhiAuth.signOut()
  const signOut = () => { disconnectWorkbenches(); return client.auth.signOut().then(() => location.reload()); };
  window.LizhiAuth = { client, allowedEmail: ALLOWED_EMAIL, requireUser, signOut, get user() { return currentUser; } };
})();
