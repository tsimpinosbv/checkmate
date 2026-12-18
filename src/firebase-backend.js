/* Firebase backend for GitHub Pages.
   Provides the same claude.use("db" | "user" | "downloads") interface the app was written against,
   backed by Firebase Authentication (email/password or Google) and Cloud Firestore.
   Also: the sign-in / sign-up screen and the "install on phone" button.
   Admins: users/<email> with role "admin" (or admins/<uid>) — see README and firestore.rules. */
(function(){
  const cfg = window.FIREBASE_CONFIG || {};
  const configured = !!(cfg.apiKey && cfg.projectId && window.firebase);
  let fs = null, auth = null;

  const css = `
  #cm-auth{--ink:#14213a;--muted:#5d6b84;--line:#d9dfea;--surface:#fff;--accent:#f0821e;--blue:#2a7fd4;--bad:#c43a2c;--good:#1d8a52;
    box-sizing:border-box;width:min(420px,100% - 32px);margin:48px auto 90px;padding:26px 22px 22px;font:15px "Commissioner",system-ui,sans-serif;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:16px}
  #cm-auth *{box-sizing:border-box}
  body.cm-signin{background:radial-gradient(120% 70% at 50% 0%,#24375e 0%,#14213a 55%,#0b1222 100%) fixed!important;min-height:100vh}
  body.cm-signin header,body.cm-signin .top-bar{display:none!important}
  #cm-hero{text-align:center;color:#fff;margin:44px auto 0;padding:0 16px;font-family:"Commissioner",system-ui,sans-serif}
  #cm-hero img{width:92px;height:92px;border-radius:22px;filter:drop-shadow(0 8px 22px rgba(0,0,0,.35))}
  #cm-hero h1{font:800 40px/1 "Fira Sans Extra Condensed",system-ui,sans-serif;margin:14px 0 0;text-transform:uppercase;letter-spacing:.02em;color:#fff}
  #cm-hero h1 span{color:#f0821e}
  #cm-hero .sub{color:#b9c6dd;font-size:14px;margin-top:6px;letter-spacing:.04em}
  #cm-hero .tag{display:inline-block;margin-top:10px;padding:4px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.22);color:#fff;font:700 11px "Commissioner",system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase}
  body.cm-signin #cm-auth{margin-top:22px;box-shadow:0 18px 50px rgba(0,0,0,.35);border-color:transparent}
  body.cm-signin #cm-credit{color:#b9c6dd}
  #cm-auth .brand{display:flex;align-items:center;gap:12px;margin-bottom:18px}
  #cm-auth .brand img{width:48px;height:48px}
  #cm-auth h1{font:800 30px/1 "Fira Sans Extra Condensed",system-ui,sans-serif;margin:0;text-transform:uppercase;letter-spacing:.01em}
  #cm-auth h1 span{color:var(--accent)}
  #cm-auth .sub{color:var(--muted);font-size:13px;margin-top:3px}
  #cm-auth .tabs{display:grid;grid-template-columns:1fr 1fr;border:1px solid var(--line);border-radius:10px;overflow:hidden;margin-bottom:16px}
  #cm-auth .tabs button{border:0;background:none;padding:10px;font:600 14px "Commissioner",system-ui,sans-serif;color:var(--muted);cursor:pointer}
  #cm-auth .tabs button[aria-selected="true"]{background:var(--ink);color:#fff}
  #cm-auth form{display:flex;flex-direction:column;gap:12px}
  #cm-auth label{display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
  #cm-auth input{font:16px "Commissioner",system-ui,sans-serif;padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--ink);width:100%;text-transform:none;letter-spacing:0}
  #cm-auth input:focus{outline:2px solid var(--blue);outline-offset:1px;border-color:transparent}
  #cm-auth .primary{font:600 16px "Commissioner",system-ui,sans-serif;padding:12px 18px;border-radius:10px;border:0;background:var(--accent);color:#fff;cursor:pointer;margin-top:4px}
  #cm-auth .primary:disabled{opacity:.6;cursor:default}
  #cm-auth .link{border:0;background:none;color:var(--blue);font:500 14px "Commissioner",system-ui,sans-serif;cursor:pointer;padding:4px 0;align-self:flex-start}
  #cm-auth .or{display:flex;align-items:center;gap:10px;color:var(--muted);font-size:13px;margin:16px 0}
  #cm-auth .or::before,#cm-auth .or::after{content:"";flex:1;height:1px;background:var(--line)}
  #cm-auth .google{width:100%;display:flex;align-items:center;justify-content:center;gap:10px;font:600 15px "Commissioner",system-ui,sans-serif;padding:11px;border-radius:10px;border:1px solid var(--line);background:var(--surface);color:var(--ink);cursor:pointer}
  #cm-auth .help{display:flex;align-items:center;justify-content:center;gap:8px;margin-top:12px;padding:11px;border-radius:10px;border:1px dashed var(--line);color:var(--blue);font:600 15px "Commissioner",system-ui,sans-serif;text-decoration:none}
  #cm-auth .help:hover{border-style:solid;border-color:var(--blue)}
  #cm-auth .msg{font-size:14px;line-height:1.45;border-radius:8px;padding:9px 11px}
  #cm-auth .msg.err{color:var(--bad);background:#fbe9e7}
  #cm-auth .msg.ok{color:var(--good);background:#e3f4ea}
  #cm-auth .hint{color:var(--muted);font-size:13px;line-height:1.45;margin:0}
  #cm-auth p.lead{color:var(--muted);margin:0 0 14px;line-height:1.5}
  /* account menu (v165): round button with the initials, top right of the header — theme, colours, install, about, sign-out */
  #cm-me{order:1;position:relative;flex:none;margin-left:auto}
  #cm-me>button{width:40px;height:40px;border-radius:50%;border:2px solid color-mix(in srgb,var(--head-ink,#fff) 55%,transparent);background:var(--accent,#f0821e);color:var(--accent-ink,#14213a);font:700 14px "Commissioner",system-ui,sans-serif;letter-spacing:.02em;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
  #cm-me>button:focus-visible{outline:3px solid var(--head-ink,#fff);outline-offset:2px}
  #cm-mepop{position:absolute;right:0;top:48px;z-index:70;width:min(290px,calc(100vw - 24px));background:var(--surface,#fff);color:var(--ink,#14213a);border:1px solid var(--line,#d9dfea);border-radius:14px;box-shadow:0 14px 40px rgba(10,18,34,.28);padding:8px;font:14px "Commissioner",system-ui,sans-serif;text-align:left}
  #cm-mepop[hidden]{display:none}
  #cm-mepop .who{padding:8px 10px 10px;border-bottom:1px solid var(--line,#d9dfea);margin-bottom:6px}
  #cm-mepop .who b{display:block;font-size:15px}#cm-mepop .who small{color:var(--muted,#526078);font-size:12.5px;overflow-wrap:anywhere}
  #cm-mepop .lbl{font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--muted,#526078);padding:8px 10px 4px}
  #cm-mepop .seg{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin:0 6px 4px;padding:3px;border-radius:10px;background:var(--sq,#e6eaf2)}
  #cm-mepop .seg button{border:0;border-radius:8px;padding:7px;background:none;color:var(--ink,#14213a);font:600 13px "Commissioner",system-ui,sans-serif;cursor:pointer}
  #cm-mepop .seg button[aria-pressed="true"]{background:var(--surface,#fff);box-shadow:0 1px 3px rgba(10,18,34,.18)}
  #cm-mepop .pals{display:flex;gap:10px;padding:4px 12px 8px}
  #cm-mepop .pals button{width:30px;height:30px;border-radius:50%;border:0;padding:0;cursor:pointer;box-shadow:0 0 0 1px rgba(0,0,0,.15)}
  #cm-mepop .pals button[aria-pressed="true"]{box-shadow:0 0 0 2px var(--surface,#fff),0 0 0 4px var(--blue,#2a7fd4)}
  #cm-mepop .it{display:flex;align-items:center;gap:10px;width:100%;border:0;background:none;padding:10px;border-radius:9px;color:var(--ink,#14213a);font:500 14px "Commissioner",system-ui,sans-serif;cursor:pointer;text-align:left}
  #cm-mepop .it:hover,#cm-mepop .it:focus-visible{background:var(--sq,#e6eaf2);outline:none}
  #cm-mepop .it[hidden]{display:none}
  #cm-mepop .it svg{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;opacity:.8}
  #cm-mepop hr{border:0;border-top:1px solid var(--line,#d9dfea);margin:6px 0}
  #cm-mepop .out{color:var(--bad,#c43a2c)}
  body.cm-hasme #cm-credit{display:none!important}
  body.cm-hasme{padding-bottom:calc(48px + env(safe-area-inset-bottom,0px))}
  @media (min-width:721px){#cm-me{order:3;margin-left:0}}
  @media (max-width:720px){header.cm-hasme{position:relative;padding-right:66px!important}header.cm-hasme #cm-me{position:absolute;top:14px;right:14px;margin:0}}
  header.cm-hasme>.brand,header.cm-hasme>.brandcol,header.cm-hasme>:first-child{margin-right:auto}
  header.cm-hasme{justify-content:flex-start}
  #cm-dock{position:static;display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap;margin:28px auto 4px;padding:0 16px}
  #cm-dock button{font:600 12px "Commissioner",system-ui,sans-serif;padding:7px 11px;border-radius:999px;border:1px solid #d9dfea;background:#fff;color:#14213a;cursor:pointer;box-shadow:0 1px 4px rgba(20,33,58,.12)}
  #cm-dock button.install{background:#f0821e;color:#fff;border-color:#f0821e}
  #cm-dock button[hidden]{display:none}
  #cm-dock #cm-pal{width:34px;height:34px;padding:0;border-radius:50%;font-size:16px;line-height:1}
  #cm-palbox{position:fixed;bottom:calc(124px + env(safe-area-inset-bottom,0px));left:50%;transform:translateX(-50%);z-index:60;display:grid;grid-template-columns:1fr 1fr;gap:6px;width:min(300px,calc(100vw - 32px));padding:10px;background:#fff;border:1px solid #d9dfea;border-radius:14px;box-shadow:0 8px 28px rgba(20,33,58,.18)}
  #cm-palbox[hidden]{display:none}
  #cm-dock #cm-palbox button{display:flex;align-items:center;gap:8px;justify-content:flex-start;box-shadow:none;border-radius:10px;padding:8px 10px;font-size:13px}
  #cm-dock #cm-palbox button[aria-pressed="true"]{border-color:#2a7fd4;box-shadow:0 0 0 2px #2a7fd4 inset}
  #cm-palbox i{width:20px;height:20px;border-radius:50%;flex:none;box-shadow:0 0 0 1px rgba(0,0,0,.12)}
  #cm-palbox small{grid-column:1/-1;text-align:center;color:#5d6b84;font:12px system-ui,sans-serif}
  :root[data-theme="dark"] #cm-palbox{background:#1f2633;border-color:#3d4658}
  :root[data-theme="dark"] #cm-palbox small{color:#c4cbd7}
  #cm-ios{position:fixed;left:12px;right:12px;bottom:calc(60px + env(safe-area-inset-bottom,0px));z-index:51;max-width:420px;margin:0 auto;background:#14213a;color:#fff;border-radius:14px;padding:14px 16px;font:14px/1.5 "Commissioner",system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25)}
  #cm-ios[hidden]{display:none}
  #cm-ios b{color:#f0821e}
  #cm-ios button{float:right;border:0;background:none;color:#fff;font-size:20px;line-height:1;cursor:pointer;margin:-4px -6px 0 8px}
  @media (prefers-color-scheme: dark){
    :root:not([data-theme="light"]) #cm-auth{--ink:#eef2f8;--muted:#a9b4c8;--line:#33405a;--surface:#1b2436}
    :root:not([data-theme="light"]) #cm-auth .tabs button[aria-selected="true"]{background:#eef2f8;color:#14213a}
    :root:not([data-theme="light"]) #cm-auth .msg.err{background:#3a1f1f}
    :root:not([data-theme="light"]) #cm-auth .msg.ok{background:#16301f}
    :root:not([data-theme="light"]) #cm-dock button:not(.install){background:#1b2436;color:#eef2f8;border-color:#33405a}
  }
  :root[data-theme="dark"] #cm-auth{--ink:#eef2f8;--muted:#c4cbd7;--line:#3d4658;--surface:#1f2633}
  :root[data-theme="dark"] #cm-auth .tabs button[aria-selected="true"]{background:#eef2f8;color:#14213a}
  :root[data-theme="dark"] #cm-auth .msg.err{background:#3a1f1f}
  :root[data-theme="dark"] #cm-auth .msg.ok{background:#16301f}
  :root[data-theme="dark"] #cm-dock button:not(.install){background:#1f2633;color:#eef2f8;border-color:#3d4658}`;
  const st = document.createElement("style"); st.textContent = css + `
  .ic{width:1.15em;height:1.15em;flex:none;vertical-align:-.2em;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}`; document.head.appendChild(st);
  /* one set of line icons for Check Mate and Ημερολόγιο (instead of emoji, which look different on every phone) */
  const ICONS = {dl:'<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',ul:'<path d="M12 21V9M7 14l5-5 5 5M5 3h14"/>',cal:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',pin:'<path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',warn:'<path d="M12 3.5 22 20.5H2z"/><path d="M12 10v4.5M12 17.6v.1"/>',video:'<rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 11l5-3v8l-5-3"/>',save:'<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',map:'<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',book:'<path d="M12 6c-2-1.5-5-2-8-2v15c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2z"/><path d="M12 6v15"/>',doc:'<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',print:'<path d="M7 9V3h10v6"/><path d="M7 17H4v-7h16v7h-3"/><path d="M7 14h10v7H7z"/>',lock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',pen:'<path d="M4 20h4L19 9l-4-4L4 16z"/>',phone:'<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>',eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'};
  window.cmIcon = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]||""}</svg>`;

  const esc = s => String(s??"").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  /* the same code serves two apps: the main Check Mate app and the personal diary (imerologio.html) */
  const DIARY = window.CM_APP === "diary";
  function rootEl(){ return document.getElementById("root") || document.body; }

  /* ---------- instant view: the last screen of this app on this device is shown at once while the app opens
     (on mobile the sign-in check and the data take a moment) and is swapped for the live screen as soon as it is
     ready. It cannot be tapped meanwhile; a thin line at the top shows it is updating. Kept per account on this
     device only, removed on sign-out. ---------- */
  const SNAP = "cm.snap." + (DIARY ? "di" : "cm"), LASTU = "cm.lastUid";
  /* sign-out on a shared device: the personal data kept on this device go too (only the look — theme, palette, view — stays) */
  const KEEP = /^(cm-theme|cm-palette|cm\.(view|tab|pastOrder|diaryOrder))$/;
  const wipeLocal = () => { try{ Object.keys(localStorage).filter(k=>/^cm[.-]/.test(k) && !KEEP.test(k)).forEach(k=>localStorage.removeItem(k)); }catch{} };
  const pendingOut = () => { let n=0; for(const k of ["cm.kitOut","cm.outbox"]){ try{ const v=JSON.parse(localStorage.getItem(k)||"null"); n += Array.isArray(v) ? v.length : (v && typeof v==="object" ? Object.keys(v).length : 0); }catch{} } return n; };
  const snapClear = () => { try{ localStorage.removeItem("cm.snap.cm"); localStorage.removeItem("cm.snap.di"); localStorage.removeItem(LASTU); }catch{} };
  const liveReady = () => { const r = document.getElementById("root"); if(!r) return false;
    if(r.querySelector("#cm-auth")) return "auth";
    return !r.querySelector("#boot,.skel,[aria-busy=true]") && r.children.length > 0 && !/Φόρτωση[^\n]*…/.test(r.innerText || ""); };
  function snapSave(){
    try{
      const r = document.getElementById("root"), uid = localStorage.getItem(LASTU);
      if(!r || !uid || document.getElementById("cm-snap") || liveReady() !== true) return;
      const html = r.innerHTML.replace(/<dialog([^>]*?)\sopen(="[^"]*")?/g, "<dialog$1");
      if(html.length < 1500000) localStorage.setItem(SNAP, JSON.stringify({uid, at: Date.now(), y: scrollY, html}));
    }catch{}
  }
  (function snapShow(){
    let s = null; try{ s = JSON.parse(localStorage.getItem(SNAP) || "null"); if(s && s.uid !== localStorage.getItem(LASTU)) s = null; }catch{}
    const r = document.getElementById("root");
    if(!s || !s.html || !r) return;
    const st = document.createElement("style"); st.id = "cm-snap-css";
    st.textContent = "html.cm-snapping #root{display:none!important}#cm-snap{pointer-events:none;user-select:none}" +
      "#cm-snap-bar{position:fixed;left:0;top:0;height:3px;width:100%;z-index:2147482500;background:linear-gradient(90deg,transparent,#f0821e,transparent);" +
      "background-size:40% 100%;background-repeat:no-repeat;animation:cmsnap 1.1s linear infinite}@keyframes cmsnap{from{background-position:-40% 0}to{background-position:140% 0}}" +
      "@media (prefers-reduced-motion:reduce){#cm-snap-bar{animation:none;background:#f0821e;opacity:.5}}";
    document.head.appendChild(st);
    const v = document.createElement("div"); v.id = "cm-snap"; v.setAttribute("aria-hidden", "true"); v.innerHTML = s.html;
    const bar = document.createElement("div"); bar.id = "cm-snap-bar";
    r.after(v); document.body.appendChild(bar);   // after #root, so the app's own elements are always found first
    document.documentElement.classList.add("cm-snapping");
    let gone = false;
    const done = () => { if(gone) return; gone = true; mo.disconnect(); clearTimeout(tm); v.remove(); bar.remove(); document.documentElement.classList.remove("cm-snapping"); };
    const mo = new MutationObserver(() => { const k = liveReady(); if(k === "auth"){ done(); try{ localStorage.removeItem(SNAP); }catch{} } else if(k) requestAnimationFrame(done); });
    mo.observe(r, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["aria-busy", "class"]});
    const tm = setTimeout(done, 12000);   // never longer than this
  })();
  addEventListener("pagehide", snapSave);
  document.addEventListener("visibilitychange", () => { if(document.visibilityState === "hidden") snapSave(); });
  setTimeout(function first(){ if(liveReady() === true) snapSave(); else setTimeout(first, 2000); }, 4000);

  /* ---------- install on phone / computer ---------- */
  const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  let deferredPrompt = null;
  if("serviceWorker" in navigator){ addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(()=>{})); }
  addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredPrompt = e; updateDock(); });
  addEventListener("appinstalled", () => { deferredPrompt = null; updateDock(); });

  function dock(){
    let d = document.getElementById("cm-dock");
    if(!d){
      d = document.createElement("div"); d.id = "cm-dock";
      d.innerHTML = `<button type="button" class="install" id="cm-install" hidden><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/></svg> Εγκατάσταση</button><button type="button" id="cm-pal" title="Χρώματα εφαρμογής" aria-label="Χρώματα εφαρμογής" aria-expanded="false">🎨</button><button type="button" id="cm-signout" hidden>Αποσύνδεση</button><div id="cm-palbox" hidden role="dialog" aria-label="Χρώματα εφαρμογής"></div>`;
      document.body.appendChild(d);
      const tip = document.createElement("div"); tip.id = "cm-ios"; tip.hidden = true; tip.setAttribute("role","dialog");
      tip.innerHTML = `<button type="button" aria-label="Κλείσιμο" id="cm-ios-x">×</button><b>Εγκατάσταση στο iPhone</b><br>1. Πάτησε το κουμπί <b>Κοινοποίηση</b> (το τετράγωνο με το βέλος ↑) στο Safari.<br>2. Επίλεξε <b>Προσθήκη στην οικία</b>.<br>3. Πάτησε <b>Προσθήκη</b>.`;
      document.body.appendChild(tip);
      document.getElementById("cm-ios-x").onclick = () => { tip.hidden = true; };
      document.getElementById("cm-install").onclick = async () => {
        if(deferredPrompt){ deferredPrompt.prompt(); try{ await deferredPrompt.userChoice; }catch{} deferredPrompt = null; updateDock(); }
        else if(isIOS()) tip.hidden = !tip.hidden;
      };
      /* colour palette (light and dark): A navy + orange (default), B petrol + amber, C royal blue + yellow, D graphite + red-orange */
      const PALS = [["a","Κλασικό","#14213a","#f0821e"],["b","Γήπεδο","#0f3d3e","#e8890c"],["c","Βόλεϊ","#1d3a8a","#f5b400"],["d","Γραφίτης","#24282f","#e4572e"]];
      const pb = document.getElementById("cm-palbox"), pbtn = document.getElementById("cm-pal");
      const palNow = () => document.documentElement.getAttribute("data-palette") || "a";
      const palDraw = () => { pb.innerHTML = PALS.map(([k,l,c1,c2]) => `<button type="button" data-pal="${k}" aria-pressed="${palNow()===k}"><i style="background:linear-gradient(135deg,${c1} 50%,${c2} 50%)"></i>${l}</button>`).join("") + `<small>Ισχύει και στο φωτεινό και στο σκούρο (☾)</small>`; };
      pbtn.onclick = e => { e.stopPropagation(); pb.hidden = !pb.hidden; pbtn.setAttribute("aria-expanded", String(!pb.hidden)); if(!pb.hidden) palDraw(); };
      pb.onclick = e => { const b = e.target.closest("[data-pal]"); if(!b) return; const k = b.dataset.pal;
        if(k === "a") document.documentElement.removeAttribute("data-palette"); else document.documentElement.setAttribute("data-palette", k);
        try{ k === "a" ? localStorage.removeItem("cm-palette") : localStorage.setItem("cm-palette", k); }catch{}
        palDraw(); };
      document.addEventListener("click", e => { if(!pb.hidden && !e.target.closest("#cm-palbox,#cm-pal")){ pb.hidden = true; pbtn.setAttribute("aria-expanded","false"); } });
      document.addEventListener("keydown", e => { if(e.key === "Escape" && !pb.hidden){ pb.hidden = true; pbtn.setAttribute("aria-expanded","false"); pbtn.focus(); } });
      document.getElementById("cm-signout").onclick = async () => {
        if(pendingOut() && !confirm("Υπάρχουν μηνύματα που δεν έχουν σταλεί ακόμα (χωρίς internet). Με την αποσύνδεση θα χαθούν. Αποσύνδεση;")) return;
        if(window.cmPush && cmPush.on()) await Promise.race([cmPush.disable(), new Promise(r => setTimeout(r, 3000))]);
        snapClear(); wipeLocal(); await auth.signOut();
        try{ await fs.terminate(); await fs.clearPersistence(); }catch{}   // the copy of the database kept on this device
        location.reload(); };
    }
    return d;
  }
  /* ---------- account menu (top right): replaces the 🎨 / Αποσύνδεση / theme row at the bottom ---------- */
  const ME_IC = {
    inst:'<svg viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/></svg>',
    bell:'<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/></svg>',
    about:'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v6M12 7.5v.5"/></svg>',
    out:'<svg viewBox="0 0 24 24"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/></svg>'};
  const initials = u => { const n=(u.displayName||u.email||"?").trim(); const w=n.split(/[\s@._-]+/).filter(Boolean);
    return ((w[0]||"?")[0] + (w.length>1 ? w[w.length-1][0] : "")).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleUpperCase("el-GR"); };
  function meMenu(){
    const u = auth && auth.currentUser, hd = document.querySelector(".wrap > header") || document.querySelector("header");
    let me = document.getElementById("cm-me");
    if(!u || !hd || document.body.classList.contains("cm-signin")){ if(me){ me.remove(); document.body.classList.remove("cm-hasme"); } return; }
    if(!me){
      me = document.createElement("div"); me.id = "cm-me";
      me.innerHTML = `<button type="button" aria-haspopup="true" aria-expanded="false" aria-controls="cm-mepop"></button><div id="cm-mepop" role="menu" hidden></div>`;
      hd.appendChild(me); hd.classList.add("cm-hasme"); document.body.classList.add("cm-hasme");
      const btn = me.firstChild, pop = me.lastChild;
      const close = () => { pop.hidden = true; btn.setAttribute("aria-expanded","false"); };
      btn.onclick = e => { e.stopPropagation(); if(!pop.hidden) return close(); draw(); pop.hidden = false; btn.setAttribute("aria-expanded","true"); pop.querySelector("button")?.focus(); };
      document.addEventListener("click", e => { if(!pop.hidden && !me.contains(e.target)) close(); });
      document.addEventListener("keydown", e => { if(e.key === "Escape" && !pop.hidden){ close(); btn.focus(); } });
      const PALS = [["a","Κλασικό","#14213a","#f0821e"],["b","Γήπεδο","#0f3d3e","#e8890c"],["c","Βόλεϊ","#1d3a8a","#f5b400"],["d","Γραφίτης","#24282f","#e4572e"]];
      const draw = () => {
        const cu = auth.currentUser || u, dark = document.documentElement.getAttribute("data-theme") === "dark", pal = document.documentElement.getAttribute("data-palette") || "a";
        const canInstall = !isStandalone() && (deferredPrompt || isIOS()) && getComputedStyle(document.getElementById("cm-install") || document.body).display !== "none";
        pop.innerHTML = `<div class="who"><b>${escH(cu.displayName||"Ο λογαριασμός μου")}</b><small>${escH(cu.email||"")}</small></div>
          <div class="lbl">Θέμα</div><div class="seg"><button type="button" data-th="light" aria-pressed="${!dark}">☀ Φωτεινό</button><button type="button" data-th="dark" aria-pressed="${dark}">☾ Σκοτεινό</button></div>
          <div class="lbl">Χρώματα</div><div class="pals">${PALS.map(([k,l,c1,c2])=>`<button type="button" data-pal="${k}" title="${l}" aria-label="Χρώματα: ${l}" aria-pressed="${pal===k}" style="background:linear-gradient(135deg,${c1} 50%,${c2} 50%)"></button>`).join("")}</div>
          ${DIARY ? "" : `<button type="button" class="it" role="menuitem" data-me="push" aria-pressed="${pushOn()}">${ME_IC.bell}${pushOn() ? "Ειδοποιήσεις: <b>ενεργές</b>" : "Ενεργοποίηση ειδοποιήσεων"}</button>`}
          <hr><button type="button" class="it" role="menuitem" data-me="inst"${canInstall?"":" hidden"}>${ME_IC.inst}Εγκατάσταση εφαρμογής</button>
          <button type="button" class="it" role="menuitem" data-me="about"${document.querySelector("#cm-credit button")?"":" hidden"}>${ME_IC.about}Σχετικά</button>
          <button type="button" class="it out" role="menuitem" data-me="out">${ME_IC.out}Αποσύνδεση</button>`;
      };
      pop.onclick = async e => {
        const t = e.target.closest("button"); if(!t) return; e.stopPropagation();
        if(t.dataset.th){ try{ localStorage.setItem("cm-theme", t.dataset.th); }catch{} document.documentElement.setAttribute("data-theme", t.dataset.th); draw(); return; }
        if(t.dataset.pal){ const k=t.dataset.pal; if(k==="a") document.documentElement.removeAttribute("data-palette"); else document.documentElement.setAttribute("data-palette", k);
          try{ k==="a" ? localStorage.removeItem("cm-palette") : localStorage.setItem("cm-palette", k); }catch{} draw(); return; }
        if(t.dataset.me === "push"){ t.disabled = true;
          try{ if(pushOn()){ if(confirm("Να σταματήσουν οι ειδοποιήσεις σε αυτή τη συσκευή;")) await pushDisable(); }
               else if(await pushEnable()) (await navigator.serviceWorker.ready).showNotification("Check Mate", {body: "Οι ειδοποιήσεις είναι ενεργές σε αυτή τη συσκευή.", icon: "icons/icon-192.png", tag: "cm-test"}).catch(() => {}); }
          catch(err){ console.warn(err); alert("Δεν έγινε. Δοκίμασε ξανά σε λίγο."); }
          draw(); return; }
        close();
        if(t.dataset.me === "inst") document.getElementById("cm-install")?.click();
        if(t.dataset.me === "about") document.querySelector("#cm-credit button")?.click();
        if(t.dataset.me === "out") document.getElementById("cm-signout")?.click();
      };
    }
    me.firstChild.textContent = initials(u);
    me.firstChild.title = "Λογαριασμός: " + (u.displayName || u.email || ""); me.firstChild.setAttribute("aria-label", me.firstChild.title);
  }
  const escH = s => String(s??"").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  function updateDock(){
    const d = dock();
    d.querySelector("#cm-install").hidden = isStandalone() || !(deferredPrompt || isIOS());
    d.querySelector("#cm-signout").hidden = !(auth && auth.currentUser);
    /* sit in the same bottom row as «Σχετικά» (from /suite-back.js) when it is there */
    const credit = document.getElementById("cm-credit");
    if(credit && d.parentNode !== credit){ credit.appendChild(d); d.style.margin = "0"; d.style.padding = "0"; }
    try{ meMenu(); }catch(e){ console.warn(e); }
  }
  addEventListener("load", () => setTimeout(updateDock, 700));
  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", updateDock); else updateDock();

  /* ---------- sign-in / sign-up screen ---------- */
  const ERR = {
    "auth/invalid-email":"Το email δεν είναι σωστό.",
    "auth/missing-password":"Γράψε τον κωδικό σου.",
    "auth/invalid-credential":"Λάθος email ή κωδικός.",
    "auth/invalid-login-credentials":"Λάθος email ή κωδικός.",
    "auth/wrong-password":"Λάθος email ή κωδικός.",
    "auth/user-not-found":"Λάθος email ή κωδικός.",
    "auth/user-disabled":"Ο λογαριασμός έχει απενεργοποιηθεί. Μίλησε με τον διαχειριστή.",
    "auth/email-already-in-use":"Υπάρχει ήδη λογαριασμός με αυτό το email. Κάνε είσοδο, ή «Ξέχασα τον κωδικό».",
    "auth/weak-password":"Ο κωδικός θέλει τουλάχιστον 6 χαρακτήρες.",
    "auth/too-many-requests":"Πολλές προσπάθειες. Περίμενε λίγο και δοκίμασε ξανά.",
    "auth/network-request-failed":"Δεν υπάρχει σύνδεση στο διαδίκτυο.",
    "auth/operation-not-allowed":"Η είσοδος με email δεν είναι ενεργή ακόμα. Μίλησε με τον διαχειριστή.",
    "auth/account-exists-with-different-credential":"Αυτό το email χρησιμοποιεί άλλο τρόπο εισόδου. Δοκίμασε «Συνέχεια με Google»."
  };
  const errText = e => ERR[e && e.code] || "Κάτι πήγε στραβά. Δοκίμασε ξανά.";
  const googleSvg = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;
  let pendingSignup = null;

  function showSetup(){
    rootEl().innerHTML = `<div id="cm-auth"><h1>Check <span>Mate</span></h1><p class="lead" style="margin-top:12px">Η εφαρμογή δεν έχει ρυθμιστεί ακόμα. Συμπλήρωσε τα στοιχεία Firebase στο αρχείο <code>firebase-config.js</code>.</p></div>`;
  }
  function showAuth(view="login", msg=null, email=""){
    const head = DIARY
      ? `<div id="cm-hero"><img src="icons/diary-192.png" alt=""><h1>Check <span>Mate</span></h1><div class="tag">Ημερολόγιο</div><div class="sub">Το προσωπικό αρχείο αγώνων σου</div></div>`
      : `<div id="cm-hero"><img src="icons/icon-192.png" alt=""><h1>Check <span>Mate</span></h1><div class="tag">Video Check</div><div class="sub">Αγώνες &amp; αναθέσεις</div></div>`;
    document.body.classList.add("cm-signin");
    const note = msg ? `<div class="msg ${msg.ok?"ok":"err"}" role="${msg.ok?"status":"alert"}">${esc(msg.text)}</div>` : "";
    let body;
    if(view==="reset"){
      body = `<p class="lead">Γράψε το email σου και θα σου στείλουμε σύνδεσμο για νέο κωδικό.</p>
      <form id="cm-f" novalidate>
        <label>Email<input id="cm-email" type="email" autocomplete="email" inputmode="email" required value="${esc(email)}"></label>
        ${note}
        <button class="primary" type="submit">Αποστολή συνδέσμου</button>
        <button class="link" type="button" data-view="login">← Πίσω στην είσοδο</button>
      </form>`;
    } else {
      const reg = view==="register";
      body = `<div class="tabs" role="tablist">
        <button type="button" role="tab" aria-selected="${!reg}" data-view="login">Είσοδος</button>
        <button type="button" role="tab" aria-selected="${reg}" data-view="register">Εγγραφή</button></div>
      <form id="cm-f" novalidate>
        ${reg?`<label>Ονοματεπώνυμο<input id="cm-name" autocomplete="name" required placeholder="π.χ. Γιάννης Παπαδόπουλος"></label>`:""}
        <label>Email<input id="cm-email" type="email" autocomplete="email" inputmode="email" required value="${esc(email)}"></label>
        <label>Κωδικός<input id="cm-pass" type="password" autocomplete="${reg?"new-password":"current-password"}" required minlength="6"></label>
        ${reg?`<label>Επανάληψη κωδικού<input id="cm-pass2" type="password" autocomplete="new-password" required minlength="6"></label><p class="hint">Τουλάχιστον 6 χαρακτήρες.</p>`:""}
        ${note}
        <button class="primary" type="submit">${reg?"Δημιουργία λογαριασμού":"Είσοδος"}</button>
        ${reg?"":`<button class="link" type="button" data-view="reset">Ξέχασα τον κωδικό</button>`}
      </form>
      <div class="or">ή</div>
      <button type="button" class="google" id="cm-google">${googleSvg} Συνέχεια με Google</button>`;
    }
    const help = `<a class="help" href="${DIARY ? "help/imerologio.html" : "help/"}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6c-2-1.5-5-2-8-2v15c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2z"/><path d="M12 6v15"/></svg> Οδηγίες χρήσης</a>`;
    rootEl().innerHTML = `${head}<div id="cm-auth">${body}${help}</div>`;
    const box = document.getElementById("cm-auth");
    box.querySelectorAll("[data-view]").forEach(b => b.onclick = () => showAuth(b.dataset.view, null, (document.getElementById("cm-email")||{}).value||email));
    const g = document.getElementById("cm-google"); if(g) g.onclick = google;
    const f = document.getElementById("cm-f");
    f.onsubmit = async e => {
      e.preventDefault();
      const val = id => (document.getElementById(id)||{}).value || "";
      const em = val("cm-email").trim();
      const btn = f.querySelector(".primary"); btn.disabled = true;
      try{
        if(view==="reset"){
          if(!em) throw {code:"auth/invalid-email"};
          await auth.sendPasswordResetEmail(em);
          showAuth("login", {ok:true, text:"Αν υπάρχει λογαριασμός με αυτό το email, θα λάβεις σύνδεσμο για νέο κωδικό. Κοίτα και στα ανεπιθύμητα."}, em);
          return;
        }
        if(view==="register"){
          const name = val("cm-name").trim(), p1 = val("cm-pass"), p2 = val("cm-pass2");
          if(!name){ showAuth("register", {text:"Γράψε το ονοματεπώνυμό σου."}, em); return; }
          if(p1 !== p2){ showAuth("register", {text:"Οι δύο κωδικοί δεν είναι ίδιοι."}, em); return; }
          let finish; pendingSignup = new Promise(r => finish = r);
          try{
            const cred = await auth.createUserWithEmailAndPassword(em, p1);
            try{ await cred.user.updateProfile({displayName:name}); }catch{}
          } finally { finish(); pendingSignup = null; }
          return;
        }
        await auth.signInWithEmailAndPassword(em, val("cm-pass"));
      }catch(err){
        showAuth(view, {text:errText(err)}, em);
      }
    };
    updateDock();
  }
  async function google(){
    const provider = new firebase.auth.GoogleAuthProvider();
    try{ await auth.signInWithPopup(provider); }
    catch(e){
      if(e && (e.code==="auth/popup-blocked" || e.code==="auth/operation-not-supported-in-this-environment")){
        try{ await auth.signInWithRedirect(provider); return; }catch(e2){ e = e2; }
      }
      if(e && e.code!=="auth/popup-closed-by-user" && e.code!=="auth/cancelled-popup-request") showAuth("login", {text:errText(e)});
    }
  }

  /* resolves with the signed-in Firebase user (waits on the sign-in screen until then) */
  const ready = new Promise(resolve => {
    if(!configured){ document.addEventListener("DOMContentLoaded", showSetup); if(document.readyState!=="loading") showSetup(); return; }
    firebase.initializeApp(cfg);
    auth = firebase.auth(); fs = firebase.firestore();
    /* keep a copy of the data on the device: the next opening shows it at once and updates it from the server */
    try{ fs.enablePersistence({synchronizeTabs:true}).catch(()=>{}); }catch{}
    auth.languageCode = "el";   // password-reset emails in Greek
    let done = false;
    auth.onAuthStateChanged(async u => {
      if(!u){ snapClear(); if(done) location.reload(); else showAuth(); return; }
      try{ localStorage.setItem(LASTU, u.uid); }catch{}
      if(done) return;
      if(pendingSignup) await pendingSignup;   // wait for the name to be saved on sign-up
      done = true;
      document.body.classList.remove("cm-signin"); if(document.getElementById("cm-auth")) rootEl().innerHTML = `<div id="boot">Φόρτωση…</div>`;
      const joined = Date.parse(u.metadata && u.metadata.creationTime) || Date.now();
      const via = (u.providerData||[]).map(p=>p.providerId==="google.com"?"google":"email")[0] || "email";
      /* the diary is not linked to Check Mate: it never writes a profile, so using it does not register you there */
      if(!DIARY) fs.doc(`profiles/${u.uid}`).set({name:u.displayName||"", email:u.email||"", joinedAt:joined, via, seenAt:Date.now()}, {merge:true}).catch(()=>{});   // not awaited: the app does not wait for it
      updateDock();
      resolve(u);
      pushRefresh();
    });
  });


  /* ---------- notifications on the phone (v167): web push through Firebase Cloud Messaging ----------
     Each device that turns them on (account menu) gets a token, kept in profiles/<uid>.pushTokens (and, for an
     administrator, in pushAdmin/<uid>). The mail service (Apps Script) sends: a new «Ερώτηση» → the administrators,
     an answer → that user. The notification itself is shown by sw.js. Nothing changes for anyone who leaves them off. */
  const VAPID = "BCafw_IDJ3pg-3TmC2W6BcLUNhOe94vgwvptsCU88h4S00jLDdJSAfQBMOq2MGC_JNWdwm0h29Zikqmm6BqVMYY";
  const PUSHK = "cm.push";
  const pushOK = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const pushOn = () => { try{ return localStorage.getItem(PUSHK) === "1" && Notification.permission === "granted"; }catch{ return false; } };
  let msgLib = null;
  const loadMsg = () => msgLib || (msgLib = new Promise((ok, no) => { if(firebase.messaging) return ok();
    const sc = document.createElement("script"); sc.src = "https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js"; sc.onload = () => ok(); sc.onerror = () => { msgLib = null; no(new Error("lib")); }; document.head.appendChild(sc); }));
  async function pushToken(){
    await loadMsg();
    const reg = (await navigator.serviceWorker.getRegistration("./")) || (await navigator.serviceWorker.register("sw.js"));
    await navigator.serviceWorker.ready;
    return firebase.messaging().getToken({vapidKey: VAPID, serviceWorkerRegistration: reg});
  }
  async function pushStore(tok, add){
    const u = await ready, ref = fs.doc(`profiles/${u.uid}`), s = await ref.get().catch(() => null);
    let list = ((s && s.exists && s.data().pushTokens) || []).filter(x => x !== tok);
    if(add) list = [tok, ...list].slice(0, 5);
    await ref.set({pushTokens: list}, {merge: true});
    if(await isAdmin()) await fs.doc(`pushAdmin/${u.uid}`).set({tokens: list, email: u.email || "", at: Date.now()}, {merge: true}).catch(() => {});
  }
  async function pushEnable(){
    if(!pushOK()){ alert(isIOS() ? "Στο iPhone οι ειδοποιήσεις δουλεύουν μόνο όταν το Check Mate είναι εγκατεστημένο στην αρχική οθόνη (Safari → Κοινοποίηση → «Προσθήκη στην οθόνη Αφετηρίας») και ανοίγει από εκεί." : "Αυτός ο browser δεν υποστηρίζει ειδοποιήσεις."); return false; }
    const perm = await Notification.requestPermission();
    if(perm !== "granted"){ alert("Οι ειδοποιήσεις δεν επιτράπηκαν. Μπορείς να τις επιτρέψεις από τις ρυθμίσεις του browser ή του κινητού για αυτή τη σελίδα."); return false; }
    const tok = await pushToken(); await pushStore(tok, true);
    try{ localStorage.setItem(PUSHK, "1"); }catch{}
    return true;
  }
  async function pushDisable(){
    try{ const tok = await pushToken(); await pushStore(tok, false); await firebase.messaging().deleteToken(); }catch(e){ console.warn("push off", e); }
    try{ localStorage.removeItem(PUSHK); }catch{}
  }
  /* each opening: the token can change (browser update, reinstall), so it is refreshed quietly */
  const pushRefresh = () => { if(!DIARY && pushOn()) setTimeout(() => pushToken().then(t => pushStore(t, true)).catch(e => console.warn("push", e)), 4000); };
  window.cmPush = { ok: pushOK, on: pushOn, enable: pushEnable, disable: pushDisable };

  let adminP = null;
  /* admin or not: both checks run together; the answer last seen on this device is used at once and checked in
     the background (the page reloads if it changed). The Firestore rules still decide what anyone can read or write. */
  const isAdmin = () => adminP || (adminP = ready.then(async u => {
    const check = async () => {
      const a = fs.doc(`admins/${u.uid}`).get().then(s => s.exists, () => null);
      const b = (u.email && u.emailVerified) ? fs.doc(`users/${u.email.toLowerCase()}`).get().then(s => s.exists && s.data().role === "admin", () => null) : false;
      const ra = await a, rb = await b;
      const r = ra || rb ? true : (ra === null || rb === null ? null : false);   // null = could not check (e.g. offline)
      if(r !== null) try{ localStorage.setItem("cm.admin." + u.uid, r ? "1" : "0"); }catch{}
      return r;
    };
    let c = null; try{ c = localStorage.getItem("cm.admin." + u.uid); }catch{}
    if(c !== "1" && c !== "0") return !!(await check());
    check().then(r => { if(r !== null && r !== (c === "1")) location.reload(); });
    return c === "1";
  }));

  const userApi = {
    canEdit: () => isAdmin(),
    idToken: async () => (await ready).getIdToken(),
    can: async () => true,
    me: async () => { const u = await ready; return {id:u.uid, name:u.displayName||"", email:u.email||""}; },
    profiles: async (ids) => {
      await ready; const out = {};
      await Promise.all(ids.map(async id => { try{ const s = await fs.doc(`profiles/${id}`).get(); if(s.exists) out[id] = {id, ...s.data()}; }catch{} }));
      return out;
    }
  };

  const downloadsApi = {
    save: async ({filename, data, mimeType}) => {
      const blob = data instanceof Blob ? data : new Blob([data], {type: mimeType || (/\.csv$/i.test(filename) ? "text/csv;charset=utf-8" : "application/octet-stream")});
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = filename || "download";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
  };

  /* email via the admin's Google Apps Script web app (URL in config/notify.endpoint).
     The script checks the Firebase ID token and that the caller is an admin before sending.
     Exception: {kind:"cant"} from any signed-in user, which the script sends only to the admin address in config/notify. */
  const mailApi = {
    send: async (endpoint, messages, opts = {}) => {
      const u = await ready;
      const idToken = await u.getIdToken();
      const res = await fetch(endpoint, {method:"POST", headers:{"Content-Type":"text/plain;charset=utf-8"}, body:JSON.stringify({...(opts.extra||{}), idToken, messages, senderName:opts.senderName, replyTo:opts.replyTo})});
      let j = null; try{ j = await res.json(); }catch{}
      if(!j || !j.ok) throw new Error((j && j.error) || ("HTTP " + res.status));
      return j;
    }
  };

  window.claude = {
    use: async (name) => {
      if(!configured) return new Promise(() => {}); // stays on the setup message
      await ready;
      if(name === "db") return fs;
      if(name === "user") return userApi;
      if(name === "downloads") return downloadsApi;
      if(name === "mail") return mailApi;
      return null;
    }
  };
})();

/* «📵 Χωρίς σύνδεση»: a small label at the top while there is no internet (e.g. data off at the venue),
   with the time the app last had a connection, so it is clear the information may not be the latest */
(function(){
  const K = "cm.lastOnline";
  const mark = () => { if(navigator.onLine) try{ localStorage.setItem(K, String(Date.now())); }catch{} };
  const pad = n => String(n).padStart(2, "0"), DAYS = ["Κυρ","Δευ","Τρι","Τετ","Πεμ","Παρ","Σαβ"];
  function label(){
    let t = 0; try{ t = +localStorage.getItem(K) || 0; }catch{}
    if(!t) return "📵 Χωρίς σύνδεση";
    const d = new Date(t), now = new Date(), hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
    const same = d.toDateString() === now.toDateString();
    return "📵 Χωρίς σύνδεση · ενημέρωση " + (same ? hm : DAYS[d.getDay()] + " " + pad(d.getDate()) + "/" + pad(d.getMonth()+1) + " " + hm);
  }
  function show(){
    let el = document.getElementById("cm-off");
    if(navigator.onLine){ if(el) el.remove(); mark(); return; }
    if(!document.body) return;
    if(!document.getElementById("cm-off-css")){
      const st = document.createElement("style"); st.id = "cm-off-css";
      st.textContent = "#cm-off{position:fixed;left:50%;top:calc(6px + env(safe-area-inset-top,0px));transform:translateX(-50%);z-index:2147482000;" +
        "background:rgba(20,33,58,.92);color:#fff;border-radius:999px;padding:5px 12px;font:600 12.5px/1.3 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;" +
        "white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.25);pointer-events:none;max-width:calc(100vw - 24px);overflow:hidden;text-overflow:ellipsis}" +
        "@media print{#cm-off{display:none}}";
      document.head.appendChild(st);
    }
    if(!el){ el = document.createElement("div"); el.id = "cm-off"; el.setAttribute("role", "status"); document.body.appendChild(el); }
    el.textContent = label();
  }
  addEventListener("online", show); addEventListener("offline", show);
  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", show); else show();
  setInterval(mark, 60000);
})();
