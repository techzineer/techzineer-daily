"use strict";
/* broken images (e.g. a publisher removed a photo): hide them, the illustrated art shows instead */
document.addEventListener("error", e=>{ const t=e.target; if(t && t.tagName==="IMG" && t.classList.contains("photo")) t.remove(); }, true);

/* ---------------- Config ---------------- */
const CATS = ["PLCs & Controls","Drives & Motors","Robotics","AI & Software","Electrical & Power","Cybersecurity","Products","Business","Events"];
const CAT_STYLE = {
  "Events":         {g:["#7c3aed","#2e1065"], i:"cal"},
  "PLCs & Controls":{g:["#0ea5e9","#0c2a4a"], i:"chip"},
  "Electrical & Power": {g:["#f59e0b","#4a2a05"], i:"bolt"},
  "Robotics":       {g:["#ef4444","#450a0a"], i:"robot"},
  "Business":       {g:["#64748b","#111827"], i:"chart"},
  "Drives & Motors":{g:["#22c55e","#052e16"], i:"motor"},
  "AI & Software":  {g:["#ec4899","#3b0a24"], i:"spark"},
  "Products":       {g:["#14b8a6","#042f2e"], i:"box"},
  "Cybersecurity":  {g:["#6366f1","#1e1b4b"], i:"shield"}
};
const CAT_CLASS = {"PLCs & Controls":"plc","Drives & Motors":"drv","Robotics":"rob","AI & Software":"ai","Electrical & Power":"pwr","Cybersecurity":"cyb","Products":"prd","Business":"biz","Events":"evt"};
const catClass = c => "cat-" + (CAT_CLASS[c] || "biz");
const ICONS = {
  cal:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/><circle cx="12" cy="15" r="1.5" fill="currentColor"/>',
  chip:'<rect x="6" y="6" width="12" height="12" rx="1.5"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  bolt:'<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  robot:'<rect x="5" y="8" width="14" height="11" rx="2"/><path d="M12 4v4M9 13h.01M15 13h.01M9 16.5h6M2 12v4M22 12v4"/><circle cx="12" cy="3" r="1"/>',
  chart:'<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 6-7"/><path d="M17 7h3v3"/>',
  motor:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/><circle cx="12" cy="12" r="7.5"/>',
  spark:'<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  box:'<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
  shield:'<path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5z"/><path d="m9 12 2 2 4-4"/>'
};
const I_SAVE='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';
const I_SAVED='<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';
const I_PLAY='<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>';
const I_MUTED='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z" fill="currentColor"/><path d="m23 9-6 6M17 9l6 6"/></svg>';
const I_SOUND='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>';
const I_SHARE='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>';

const I_HEAD='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z"/></svg>';
const I_PAUSE='<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
const I_NEXT='<svg viewBox="0 0 24 24"><path d="M5 5v14l10-7zM16 5h3v14h-3z"/></svg>';
const I_PREV='<svg viewBox="0 0 24 24"><path d="M19 5v14L9 12zM5 5h3v14H5z"/></svg>';
const I_X='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';

/* Plain-English explanations for jargon (tap a dotted word in a story) */
const GLOSSARY = {
  "IT/OT":"Where office networks (IT) meet the plant's control networks (OT). A common target for attackers.",
  "safe torque off":"A safety function (STO) that cuts a motor's torque instantly without removing power from the drive.",
  "EtherNet/IP":"An industrial Ethernet protocol, widely used with Rockwell (Allen-Bradley) controllers and devices.",
  "TIA Portal":"Siemens' engineering software for programming PLCs, drives and HMIs in one place.",
  "EcoStruxure":"Schneider Electric's platform that connects its devices to monitoring and analytics software.",
  "ladder logic":"The classic PLC programming language. It looks like relay wiring diagrams.",
  "power factor":"How efficiently a load uses electricity. A low power factor wastes supply capacity.",
  "microgrids":"Local power networks with their own generation that can run independently of the main grid.",
  "microgrid":"A local power network with its own generation that can run independently of the main grid.",
  "PLCopen":"A standards group that defines common PLC building blocks, such as motion control functions.",
  "SCADA":"Supervisory control and data acquisition: software that monitors and controls a whole site.",
  "PLCs":"Programmable logic controllers: the industrial computers that run machines and processes.",
  "PLC":"Programmable logic controller: the industrial computer that runs a machine or process.",
  "VFDs":"Variable frequency drives: they control motor speed by changing the frequency of the power.",
  "VFD":"Variable frequency drive: controls a motor's speed by changing the frequency of the power.",
  "MCC":"Motor control centre: a line-up of starters and drives that controls many motors from one place.",
  "HMI":"Human-machine interface: the touchscreen operators use to run a machine.",
  "UPS":"Uninterruptible power supply: keeps equipment running through a power cut.",
  "OT":"Operational technology: the control systems that run plants, as opposed to office IT."
};
const GL_KEYS = Object.keys(GLOSSARY).sort((a,b)=>b.length-a.length);
const GL_RE = new RegExp("\\b(" + GL_KEYS.map(k=>k.replace(/[.*+?^${}()|[\]\\\/]/g,"\\$&")).join("|") + ")\\b","gi");
function withTerms(html){            // html is already escaped text
  const used=new Set();
  return html.replace(GL_RE, m=>{
    const key = GL_KEYS.find(k=>k.toLowerCase()===m.toLowerCase());
    if(!key) return m;
    if(key.toUpperCase()===key && m!==key) return m;               // acronyms must match exactly (OT, not "ot")
    const base = key.replace(/s$/,""); if(used.has(base)) return m; used.add(base);
    return `<button class="term" data-term="${esc(key)}">${m}</button>`;
  });
}

/* Illustrated fallback art: used when a story has no image or the image fails to load */
function art(cat, seed, tint){
  const st = CAT_STYLE[cat] || CAT_STYLE.Business;
  const hex=/^#[0-9a-f]{6}$/i, g = Array.isArray(tint) && hex.test(tint[0]) && hex.test(tint[1]) ? tint : st.g;   // company colours when known
  let h=0; for(const c of seed) h=(h*31+c.charCodeAt(0))>>>0;
  const rnd=()=>{h=(h*1664525+1013904223)>>>0;return h/4294967296};
  let shapes="";
  for(let i=0;i<7;i++){
    const x=rnd()*400,y=rnd()*220,r=20+rnd()*70,o=(0.06+rnd()*0.12).toFixed(2);
    shapes+=`<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${r.toFixed(0)}" fill="#fff" opacity="${o}"/>`;
  }
  let lines="";
  for(let i=0;i<5;i++){
    const y=30+i*40+rnd()*10;
    lines+=`<path d="M0 ${y.toFixed(0)} H${(80+rnd()*120).toFixed(0)} l20 20 H400" stroke="#fff" stroke-opacity=".12" stroke-width="2" fill="none"/>`;
  }
  return `<svg class="art" viewBox="0 0 400 220" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
    <defs><radialGradient id="g${h}" cx="20%" cy="10%" r="120%"><stop offset="0" stop-color="${g[0]}"/><stop offset="1" stop-color="${g[1]}"/></radialGradient></defs>
    <rect width="400" height="220" fill="url(#g${h})"/>${lines}${shapes}
    <g transform="translate(158 66) scale(3.5)" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" opacity=".95">${ICONS[st.i]}</g>
  </svg>`;
}

/* ---------------- State ---------------- */
const store = {
  get(k,d){ try{ const v=localStorage.getItem(k); return v?JSON.parse(v):d }catch(e){ return d } },
  set(k,v){ try{ localStorage.setItem(k,JSON.stringify(v)) }catch(e){} }
};
let NEWS=[], updatedAt=null, filter="All", CONFIG={};
let mode=store.get("as_mode","read");   // read | watch
let tab=mode;                            // read | watch | saved
let saved=new Set(store.get("as_saved",[]));
const REGIONS = {na:"North America", in:"India", asia:"Asia", global:"Global"};
const COUNTRIES = {CA:{n:"Canada",f:"🇨🇦",r:"na"}, US:{n:"United States",f:"🇺🇸",r:"na"}, MX:{n:"Mexico",f:"🇲🇽",r:"na"}, IN:{n:"India",f:"🇮🇳",r:"in"}, ASIA:{n:"Asia",f:"🌏",r:"asia"}};
const CC_LABEL = {CA:"🇨🇦 Canada", US:"🇺🇸 US", MX:"🇲🇽 Mexico", IN:"🇮🇳 India", GB:"🇬🇧 UK", DE:"🇩🇪 Germany", CN:"🇨🇳 China", JP:"🇯🇵 Japan", FR:"🇫🇷 France", IT:"🇮🇹 Italy"};
function guessCountry(){ try{ const tz=Intl.DateTimeFormat().resolvedOptions().timeZone||"";
  if(/^America\/(Toronto|Montreal|Vancouver|Edmonton|Calgary|Winnipeg|Regina|Halifax|St_Johns|Moncton|Glace_Bay|Goose_Bay|Whitehorse|Yellowknife|Iqaluit|Swift_Current|Dawson_Creek|Dawson|Fort_Nelson|Creston|Atikokan|Thunder_Bay|Nipigon|Rainy_River|Rankin_Inlet|Resolute|Cambridge_Bay|Inuvik)$/.test(tz)) return "CA";
  if(/^America\/(Mexico_City|Monterrey|Cancun|Merida|Tijuana|Chihuahua|Hermosillo|Mazatlan|Matamoros|Ojinaga|Bahia_Banderas|Ciudad_Juarez)$/.test(tz)) return "MX";
  if(/^America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Boise|Indiana|Kentucky|North_Dakota|Juneau|Sitka|Nome|Adak|Menominee|Metlakatla|Yakutat)/.test(tz) || tz==="Pacific/Honolulu") return "US";
  if(/^Asia\/(Kolkata|Calcutta)$/.test(tz)) return "IN"; if(/^Asia\//.test(tz)) return "ASIA"; }catch(e){} return ""; }
function guessRegion(){
  try{ const tz=Intl.DateTimeFormat().resolvedOptions().timeZone||"";
    if(/^Asia\/(Kolkata|Calcutta)$/.test(tz)) return "in";
    if(/^Asia\//.test(tz)) return "asia";
    if(/^America\//.test(tz)) return "na";
  }catch(e){}
  return "na";                                                       // North America is the launch market
}
let prefs=Object.assign({topics:[], size:"m", theme:"auto", region:guessRegion(), country:guessCountry()}, store.get("tz_prefs",{}));
if(prefs.country===undefined) prefs.country=guessCountry();
const prevVisit=store.get("tz_last_visit",0);
let ADS={enabled:false,ads:[]};          // ads from the Control room; off unless ADS.enabled is true
let lead=0;                              // 1 when the "Today's brief" card is the first slide
const savePrefs=()=>store.set("tz_prefs",prefs);

const $=id=>document.getElementById(id);
const feed=$("feed"), chipsEl=$("chips"), counter=$("counter");
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtDate=d=>new Date(d.length===10?d+"T12:00:00":d).toLocaleDateString("en-CA",{month:"short",day:"numeric",year:"numeric"});
const isNew=n=>n.addedAt && (Date.now()-new Date(n.addedAt))<36*3600*1000 && n.date && (Date.now()-new Date(n.date))<48*3600*1000;
const fmtDur=d=>{ d=Math.round(d||0); return `${Math.floor(d/60)}:${String(d%60).padStart(2,"0")}`; };
const ownMedia=u=>/^videos\/[a-z0-9-]+\.(mp4|jpg)$/.test(u||"") ? u : "";   // only our own video files
const safeUrl=u=>/^https?:\/\//i.test(u||"")?u:"#";

function list(){
  let base = tab==="saved" ? NEWS.filter(n=>saved.has(n.id)) : NEWS.filter(n=>!n.region || n.region==="global" || n.region===prefs.region);
  if(mode==="watch") base = base.filter(n=>ownMedia(n.video));
  if(filter.startsWith("co:")) base = base.filter(n=>n.co===filter.slice(3));
  else if(filter!=="All") base = base.filter(n=>n.cat===filter);
  if(prefs.topics.length){                                            // your topics first, newest first within each group
    const pick=new Set(prefs.topics);
    base = [...base.filter(n=>pick.has(n.cat)), ...base.filter(n=>!pick.has(n.cat))];
  }
  if(prefs.country && tab!=="saved"){                                // local first, not local only
    base = [...base.filter(n=>n.country===prefs.country), ...base.filter(n=>n.country!==prefs.country)];
  }
  const br=breakingId(); if(br && tab!=="saved"){ const b=base.find(n=>n.id===br); if(b) base=[b,...base.filter(n=>n!==b)]; }
  return base;
}
function breakingId(){ const b=CONFIG.breaking; return b && typeof b.id==="string" && (!b.until || Date.parse(b.until)>Date.now()) ? b.id : ""; }
function chips(){
  const present=new Set(NEWS.map(n=>n.cat));
  const cats=["All",...CATS.filter(c=>present.has(c))];
  const coOn = filter.startsWith("co:") ? filter.slice(3) : "";
  const clear = coOn ? `<button class="chip co on" data-c="All" aria-label="Clear ${esc(coOn)} filter">${esc(coOn)} only <span aria-hidden="true">✕</span></button>` : "";
  // companies with stories right now, most stories first, each in its own colour
  const count={}, sample={};
  for(const n of NEWS){ if(n.co && n.co!=="Industry"){ count[n.co]=(count[n.co]||0)+1; sample[n.co]=sample[n.co]||n; } }
  const cos=Object.keys(count).sort((a,b)=>count[b]-count[a]||a.localeCompare(b));
  chipsEl.innerHTML=clear+cats.map(c=>`<button class="chip ${c==="All"?"all":catClass(c)} ${c===filter?'on':''}" data-c="${esc(c)}" aria-pressed="${c===filter}">${c==="All"?"All topics":esc(c)}</button>`).join("")
    +(cos.length?`<span class="chipsep" aria-hidden="true">Companies</span>`+cos.map(co=>`<button class="chip cochip ${coOn===co?'on':''}" style="${plateStyle(sample[co])}" data-c="co:${esc(co)}" aria-pressed="${coOn===co}" aria-label="Show only ${esc(co)} news">${esc(co)}</button>`).join(""):"");
}
/* company colour on the name tag, with white or black text, whichever reads better */
function plateStyle(n){
  const hex=/^#[0-9a-f]{6}$/i, bg=Array.isArray(n.tint)&&hex.test(n.tint[0])?n.tint[0]:"#0057a6";
  const [r,g,b]=[1,3,5].map(i=>parseInt(bg.slice(i,i+2),16)/255).map(c=>c<=.03928?c/12.92:((c+.055)/1.055)**2.4);
  const L=.2126*r+.7152*g+.0722*b, fg=(L+.05)/.05 > 1.05/(L+.05) ? "#111" : "#fff";   // pick the higher-contrast text colour
  return `--pb:${bg};--pf:${fg}`;
}
function card(n,i){
  const on=saved.has(n.id);
  const thumb = ownMedia(n.thumb), poster = ownMedia(n.poster);
  const src = thumb || poster;                     // only our own images: never a publisher's photo
  const img = "";   // design D: the card shows clean topic artwork; the video's own frames (with our logo) appear only when it plays
  const play = ownMedia(n.video) ? `<button class="play" data-play="${i}" aria-label="Play video report, ${fmtDur(n.videoDur)}"><span class="disc">${I_PLAY}</span></button><span class="dur">${fmtDur(n.videoDur)}</span>` : "";
  const date = esc(n.label||(n.date?fmtDate(n.date):""));
  return `<section class="slide ${catClass(n.cat)}" data-i="${i}"><article class="card">
    <div class="screen" data-hero="${i}"><div class="view">${art(n.cat,n.id,n.tint)}${img}</div>${play}
      ${n.id===breakingId()?'<span class="new breaking">Breaking</span>':isNew(n)?'<span class="new">New</span>':''}
      <span class="brandtag" aria-hidden="true"><i></i>TechZineer</span>
      <div class="cardacts">
        <button class="ib ${on?'saved':''}" data-save="${esc(n.id)}" aria-label="${on?'Remove from saved':'Save'}">${on?I_SAVED:I_SAVE}</button>
        <button class="ib" data-share="${i}" aria-label="Share">${I_SHARE}</button>
      </div>
    </div>
    <div class="body">
      <div class="tagline"><span class="lamp" aria-hidden="true"></span><span class="catname">${esc(n.cat)}</span>${CC_LABEL[n.country]?`<span class="cc ${n.country===prefs.country?"home":""}">${CC_LABEL[n.country]}</span>`:""}${n.co&&n.co!=="Industry"?`<span class="plate tinted" style="${plateStyle(n)}">${esc(n.co)}</span>`:n.src?`<span class="plate tinted" style="${plateStyle(n)}">${esc(String(n.src).split(/[\/|·]/)[0].trim().slice(0,28))}</span>`:""}</div>
      <h2>${esc(n.title)}</h2>
      <p>${withTerms(esc(n.body))}</p>
      ${n.why?`<details class="caution"><summary><span class="stripe" aria-hidden="true"></span><strong>Why it matters</strong></summary><div>${esc(n.why)}</div></details>`:""}
    </div>
    ${sponsLine(i)}
    <div class="foot">
      <div class="meta"><b>${esc(n.src)}</b>${date}</div>
      <div class="acts">
        <a class="more" href="${esc(safeUrl(n.url))}" target="_blank" rel="noopener">Full story</a>
      </div>
    </div>
  </article></section>`;
}
function render(){
  const items=list();
  if(!items.length){
    feed.innerHTML=`<section class="slide msg"><div class="card"><div><h2>${tab==="saved"?"No saved stories yet":"Nothing in this topic yet"}</h2><p>${tab==="saved"?"Tap the bookmark on a story to keep it here.":mode==="watch"?"No video reports in this topic yet. Try All topics.":"New stories arrive every few hours. Try All topics for now."}</p>${tab==="saved"?'<button class="btn" data-tab="read">Browse stories</button>':'<button class="btn" data-c="All">Show all topics</button>'}</div></div></section>`;
    counter.textContent=""; return;
  }
  lead = (tab==="read" && mode==="read" && filter==="All") ? 1 : 0;
  if(lead){ const h=$("hint"); if(h) h.remove(); }   // the Today card already says "Swipe up to begin"
  const upd = updatedAt ? `Updated ${new Date(updatedAt).toLocaleString("en-CA",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}. ` : "";
  const cardAds = (tab==="read" && mode==="read") ? adsFor("card") : [], every=Math.max(3,+ADS.cardEvery||7);
  const storiesHtml = items.map((n,i)=>card(n,i) + (cardAds.length && (i+1)%every===0 && i<items.length-1 ? adSlide(cardAds[((i+1)/every-1)%cardAds.length], i) : "")).join("");
  feed.innerHTML=(lead?briefCard(items):"")+storiesHtml+`<section class="slide end"><div class="card"><div>
    <div class="lamps" aria-hidden="true"><span class="cat-drv"></span><span class="cat-drv"></span><span class="cat-drv"></span></div>
    <h2>You're all caught up</h2>
    <p>${upd}New shorts land every few hours.</p>
    <button class="btn" id="toTop">Back to the top</button></div></div></section>`;
  feed.scrollTop=0; updateCounter(); markLive();
  feed.querySelectorAll(".body").forEach(fadeCheck);
}
const slideAt=()=>feed.querySelectorAll(":scope > .slide")[Math.round(feed.scrollTop/feed.clientHeight)];
const slideIdx=()=>{ const s=slideAt(); if(!s) return 0; if(s.dataset.i!==undefined) return +s.dataset.i;
  if(s.classList.contains("adslide")) return +s.dataset.after;   // an ad card counts as the story before it
  return s.classList.contains("brief") ? -1 : Math.round(feed.scrollTop/feed.clientHeight)-lead; };
function updateCounter(){
  const n=list().length; if(!n) return; const k=slideIdx();
  if(slideAt()?.classList.contains("adslide")){ counter.textContent="Ad"; return; }
  counter.textContent = k<0 ? "Today" : `${Math.min(n,k+1)} of ${n}`;
}
function briefCard(items){
  const d=new Date(); const day=d.toLocaleDateString("en-CA",{weekday:"long"}); const date=d.toLocaleDateString("en-CA",{month:"long",day:"numeric"});
  const fresh = prevVisit ? items.filter(n=>n.addedAt && new Date(n.addedAt).getTime()>prevVisit).length : 0;
  const sub = prevVisit ? (fresh? `${fresh} new since your last visit` : "No new stories since your last visit") : `${items.length} stories to catch up on`;
  const top = items.slice(0,3).map((n,i)=>`<button class="brow ${catClass(n.cat)}" data-jump="${i}"><span class="lamp" aria-hidden="true"></span><span>${esc(n.title)}</span></button>`).join("");
  return `<section class="slide brief"><article class="card"><div class="bwrap">
    <p class="bday">${day} · ${esc((COUNTRIES[prefs.country]&&prefs.country!=="ASIA"?COUNTRIES[prefs.country].n:REGIONS[prefs.region])||"")} edition</p><h2 class="bdate">${date}</h2>
    <p class="bsub">${sub}</p>
    <div class="blist">${top}</div>
    <div class="bacts"><button class="btn" data-jump="0">Start reading</button><button class="btn ghost" data-listen>${I_HEAD}Listen to all</button></div>
    <p class="bnote">Swipe up to begin</p>
  </div></article></section>`;
}
/* fade the bottom of a story only while there's more to read */
function fadeCheck(b){ b.classList.toggle("end-reached", b.scrollTop + b.clientHeight >= b.scrollHeight - 4); }
document.addEventListener("scroll", e=>{ const t=e.target; if(t.classList && t.classList.contains("body")) fadeCheck(t); }, true);
function markLive(){
  const idx=slideIdx();
  feed.querySelectorAll(".slide.live").forEach(s=>s.classList.remove("live"));
  const s=feed.querySelector(`.slide[data-i="${idx}"]`); if(s) requestAnimationFrame(()=>s.classList.add("live"));
}
function savedBadge(){ const b=$("savedCount"); if(!b) return; b.textContent=saved.size; b.hidden=!saved.size; }
function setTab(t){
  tab=t; if(t!=="saved"){ mode=t; store.set("as_mode",mode); }
  document.body.classList.toggle("watch",mode==="watch");
  document.querySelectorAll(".tab").forEach(b=>{ b.classList.toggle("on",b.dataset.tab===t); b.setAttribute("aria-current",b.dataset.tab===t?"page":"false"); });
  stopVideo(); chips(); render(); if(mode==="watch") setTimeout(onSettle,300);
}
function jumpTo(i){ const s=feed.querySelector(`.slide[data-i="${i}"]`); if(s) feed.scrollTo({top:s.offsetTop,behavior:"smooth"}); }
function toast(m){ const t=$("toast"); t.textContent=m; t.classList.add("show"); clearTimeout(toast._t); toast._t=setTimeout(()=>t.classList.remove("show"),1700); }

/* privacy-friendly counting (GoatCounter): no cookies, no personal data, only page + story counts */
const counted=new Set();
function count(path, title){
  const code=CONFIG.goatcounter; if(!code || !/^[a-z0-9-]{2,40}$/.test(code) || counted.has(path)) return;
  if(navigator.doNotTrack==="1" || /localhost|127\.0\.0\.1/.test(location.hostname)) return;
  counted.add(path);
  const q=new URLSearchParams({p:path, t:title||document.title, e:path!=="/"?"true":"false", rnd:Math.random().toString(36).slice(2)});
  const img=new Image(); img.referrerPolicy="no-referrer"; img.src=`https://${code}.goatcounter.com/count?${q}`;
}
/* message banner set from the Control room */
function showBanner(){
  const b=CONFIG.banner; if(!b || !b.on || !b.text) return;
  const id="b:"+String(b.text).slice(0,60); if(store.get("tz_banner_closed","")===id) return;
  const el=document.createElement("div"); el.className="banner "+(b.kind==="alert"?"alert":""); el.setAttribute("role","status");
  const link=/^https:\/\//i.test(b.link||"")?b.link:"";
  el.innerHTML=`<span>${esc(String(b.text).slice(0,160))}</span>${link?`<a href="${esc(link)}" target="_blank" rel="noopener">Open</a>`:""}<button aria-label="Close message">✕</button>`;
  el.querySelector("button").addEventListener("click",()=>{ store.set("tz_banner_closed",id); el.remove(); });
  document.body.appendChild(el);
  const place=()=>{ el.style.top=(document.querySelector(".top").offsetHeight+6)+"px"; }; place(); window.addEventListener("resize",place);
}
async function load(){
  try{
    const r=await fetch("news.json",{cache:"no-cache"});
    if(!r.ok) throw new Error(r.status);
    const data=await r.json();
    NEWS=data.items||[]; updatedAt=data.updatedAt||null;
    try{ const c=await fetch("config.json",{cache:"no-cache"}); if(c.ok) CONFIG=await c.json(); }catch(e){}
    try{ const a=await fetch("ads.json",{cache:"no-cache"}); if(a.ok) ADS=await a.json(); }catch(e){}
    showAdBanner();
    savedBadge(); setTab(mode); showBanner(); count("/"); loadLearn();
  }catch(e){
    feed.innerHTML=`<section class="slide msg"><div class="card"><div><h2>Couldn't load news</h2><p>Check your connection and try again.</p><button class="btn" id="retry">Retry</button></div></div></section>`;
  }
}

/* ---------------- Video (Instagram-style player) ---------------- */
let current=null;
let muted=store.get("as_muted",false);
const I_FS='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
function stopVideo(){
  if(!current) return;
  try{ current.video.pause(); }catch(e){}
  clearTimeout(current.idleT); current.video.remove(); current.ctl.remove(); current.hero.classList.remove("playing","live-video");
  document.body.classList.remove("theater");
  current.hero.querySelectorAll(".play,.dur").forEach(el=>el.hidden=false);
  current=null;
}
function setMuted(m){
  muted=m; store.set("as_muted",m);
  if(current){ current.video.muted=m; const b=current.ctl.querySelector(".mute"); b.innerHTML=m?I_MUTED:I_SOUND; b.setAttribute("aria-label",m?"Turn sound on":"Mute"); }
}
function playAt(i, auto){
  const n=list()[i]; if(!n) return;
  const src=ownMedia(n.video); if(!src) return;
  const hero=feed.querySelector(`[data-hero="${i}"]`); if(!hero) return;
  if(current && current.hero===hero) return;
  stopVideo(); if(L.on && !L.audio.paused) L.audio.pause();
  const v=document.createElement("video");
  v.src=src; v.poster=ownMedia(n.poster); v.playsInline=true; v.setAttribute("playsinline",""); v.preload="auto"; v.muted=muted;
  const ctl=document.createElement("div"); ctl.className="vctl";
  ctl.innerHTML=`<button class="tap" aria-label="Pause or play"><span class="disc">${I_PLAY}</span></button>
    <button class="vbtn full" aria-label="Full screen">${I_FS}</button>
    <button class="vbtn mute" aria-label="${muted?'Turn sound on':'Mute'}">${muted?I_MUTED:I_SOUND}</button>
    <div class="vbar" aria-hidden="true"><i></i></div>`;
  const bar=ctl.querySelector(".vbar i");
  const wake=()=>{ ctl.classList.remove("idle"); clearTimeout(current&&current.idleT); if(current) current.idleT=setTimeout(()=>ctl.classList.add("idle"),2500); };
  ctl.querySelector(".tap").onclick=()=>{
    if(ctl.classList.contains("idle") && !v.paused){ wake(); return; }   // first tap just shows the controls
    if(v.paused){ v.play().catch(()=>{}); } else v.pause(); wake(); };
  ctl.querySelector(".mute").onclick=e=>{ e.stopPropagation(); setMuted(!v.muted); wake(); };
  ctl.querySelector(".full").onclick=async e=>{ e.stopPropagation();
    try{ if(v.requestFullscreen) await v.requestFullscreen(); else if(v.webkitEnterFullscreen) v.webkitEnterFullscreen(); }catch(err){}
    try{ await screen.orientation.lock("landscape"); }catch(err){} };
  v.addEventListener("play",()=>{ ctl.classList.remove("paused"); wake(); const n=list()[i]; if(n) count("/video/"+n.id, n.title); });
  v.addEventListener("pause",()=>ctl.classList.add("paused"));
  v.addEventListener("timeupdate",()=>{ if(v.duration) bar.style.width=(v.currentTime/v.duration*100)+"%"; });
  v.addEventListener("ended",()=>{ if(mode==="watch"){ const nx=feed.querySelector(`.slide[data-i="${i+1}"]`); if(nx) feed.scrollTo({top:nx.offsetTop,behavior:"smooth"}); } });
  hero.classList.add("playing","live-video"); hero.querySelectorAll(".play,.dur").forEach(el=>el.hidden=true);
  const view=hero.querySelector(".view"); view.appendChild(v); view.appendChild(ctl);
  current={video:v, hero, ctl, i, idleT:null};
  document.body.classList.add("theater");
  if(!store.get("as_rotate_tip",false) && window.matchMedia("(orientation:portrait)").matches){ store.set("as_rotate_tip",true); setTimeout(()=>toast("Turn your phone sideways for a bigger view"),1200); }
  const p=v.play();
  if(p&&p.catch) p.catch(()=>{ setMuted(true); v.play().catch(()=>ctl.classList.add("paused")); if(auto) toast("Tap the speaker for sound"); });
}
// pause when scrolled away; in Watch mode autoplay the story in view
let vt=null;
function onSettle(){
  const sl=slideAt();
  if(sl?.classList.contains("adslide")){ stopVideo(); count("/ad/"+sl.dataset.ad+"/view"); return; }
  if(sl?.querySelector(".spons")) count("/ad/"+sl.querySelector(".spons").dataset.ad+"/view");
  const idx=slideIdx();
  const n=list()[idx]; if(n) count("/story/"+n.id, n.title);
  if(current && current.i!==idx) stopVideo();
  markLive();
  if(mode==="watch") playAt(idx,true);
}

/* ---------------- Events ---------------- */
document.addEventListener("click", async e=>{
  const tb=e.target.closest("[data-tab]"); if(tb){ if(tb.dataset.tab==="listen"){ startListen(); return; } if(tb.dataset.tab==="events"){ openEvents(); return; } if(tb.dataset.tab==="learn"){ openLearn(); return; } setTab(tb.dataset.tab); return; }
  const tm=e.target.closest("[data-term]"); if(tm){ showTip(tm); return; }
  hideTip();
  const co=e.target.closest("[data-co]"); if(co){ filter="co:"+co.dataset.co; stopVideo(); chips(); render(); toast(`Showing ${co.dataset.co} news only`); return; }
  const jp=e.target.closest("[data-jump]"); if(jp){ jumpTo(+jp.dataset.jump); return; }
  if(e.target.closest("[data-listen]")){ startListen(0); return; }
  if(e.target.closest("[data-settings]")){ openSettings(); return; }
  const pl=e.target.closest("[data-play]"); if(pl){ playAt(+pl.dataset.play,false); return; }
  const c=e.target.closest("[data-c]"); if(c){ filter=c.dataset.c; stopVideo(); chips(); render(); if(filter.startsWith("co:")) toast(`Showing ${filter.slice(3)} news only. Tap All topics to see everything.`); if(mode==="watch") setTimeout(onSettle,300); return; }
  const s=e.target.closest("[data-save]");
  if(s){
    const k=s.dataset.save; saved.has(k)?saved.delete(k):saved.add(k); store.set("as_saved",[...saved]);
    const on=saved.has(k); s.classList.toggle("saved",on); s.innerHTML=on?I_SAVED:I_SAVE; s.setAttribute("aria-label",on?"Remove from saved":"Save");
    s.classList.remove("pop"); void s.offsetWidth; if(on) s.classList.add("pop");
    savedBadge(); toast(on?"Saved":"Removed from saved"); if(tab==="saved"&&!on) render(); return;
  }
  const sh=e.target.closest("[data-share]");
  if(sh){
    shareStory(list()[+sh.dataset.share]); return;
  }
  if(e.target.id==="toTop") feed.scrollTo({top:0,behavior:"smooth"});
  if(e.target.id==="retry") load();
  if(e.target.closest("[data-close]")) document.querySelectorAll(".sheet.show").forEach(s=>s.classList.remove("show"));
});
let hinted=store.get("as_hinted",false);
if(hinted) $("hint").remove(); else { store.set("as_hinted",true); setTimeout(()=>{ hinted=true; const h=$("hint"); if(h) h.style.opacity=0; }, 4000); }
feed.addEventListener("scroll",()=>{ updateCounter(); clearTimeout(vt); vt=setTimeout(onSettle,180); if(!hinted&&feed.scrollTop>40){hinted=true;const h=$("hint"); if(h) h.style.opacity=0;} },{passive:true});
document.addEventListener("keydown",e=>{
  if(e.key==="ArrowDown"||e.key==="j"){feed.scrollBy({top:feed.clientHeight,behavior:"smooth"});e.preventDefault();}
  if(e.key==="ArrowUp"||e.key==="k"){feed.scrollBy({top:-feed.clientHeight,behavior:"smooth"});e.preventDefault();}
});

/* ---------------- Install (PWA) ---------------- */
let deferredPrompt=null;
const installBtn=$("installBtn");
const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
window.addEventListener("beforeinstallprompt",e=>{ e.preventDefault(); deferredPrompt=e; if(!standalone) installBtn.hidden=false; });
const isIOS=/iphone|ipad|ipod/i.test(navigator.userAgent);
installBtn.hidden = standalone || !(isIOS || deferredPrompt);
installBtn.addEventListener("click",async()=>{
  if(deferredPrompt){ deferredPrompt.prompt(); await deferredPrompt.userChoice.catch(()=>{}); deferredPrompt=null; installBtn.hidden=true; }
  else if(isIOS){ $("settings").classList.remove("show"); $("iosSheet").classList.add("show"); }
});
if("serviceWorker" in navigator){
  window.addEventListener("load",()=>{ navigator.serviceWorker.register("sw.js").catch(()=>{}); });
}

/* ---------------- Settings: text size, night mode, topics ---------------- */
const darkMQ = window.matchMedia("(prefers-color-scheme: dark)");
/* ---------------- Trade shows & events ---------------- */
/* ---------------- Learn: short explainer lessons ---------------- */
let LEARN=[], lnTopic="";
const lessonFile=u=>/^learn\/[a-z0-9-]+\.(mp4|jpg)$/.test(u||"") ? u : "";   // only our own lesson files
async function loadLearn(){
  try{ const r=await fetch("learn.json",{cache:"no-cache"}); LEARN=r.ok?((await r.json()).items||[]).filter(l=>l&&lessonFile(l.video)&&lessonFile(l.poster)&&l.title):[]; }catch(e){ LEARN=[]; }
  $("learnTab").hidden=!LEARN.length;
}
function renderLearn(){
  const topics=[...new Set(LEARN.map(l=>String(l.topic||"Basics")))];
  $("lnChips").innerHTML=topics.length>1?["",...topics].map(t=>`<button class="chip ${t===lnTopic?"on":""}" data-lnt="${esc(t)}">${t?esc(t):"All"}</button>`).join(""):"";
  const list=LEARN.filter(l=>!lnTopic||l.topic===lnTopic);
  $("lnList").innerHTML=list.length?list.map(l=>`<article class="ln${l.portrait?" tall":""}">
    <div class="lnv" data-lnplay="${esc(l.id)}"><img src="${esc(l.poster)}" alt="" loading="lazy"><span class="disc">${I_PLAY}</span><span class="dur">${fmtDur(l.dur)}</span></div>
    <p class="lnt">${esc(String(l.topic||""))}</p><h5>${esc(String(l.title).slice(0,120))}</h5>${l.about?`<p class="lna">${esc(String(l.about).slice(0,400))}</p>`:""}</article>`).join("")
    :`<p class="evsub">No lessons yet.</p>`;
}
function openLearn(){ $("learnSheet").classList.add("show"); renderLearn(); count("/learn"); }
document.addEventListener("click",e=>{
  const t=e.target.closest("[data-lnt]"); if(t){ lnTopic=t.dataset.lnt; renderLearn(); return; }
  const p=e.target.closest("[data-lnplay]"); if(!p||p.querySelector("video")) return;
  const l=LEARN.find(x=>x.id===p.dataset.lnplay); if(!l) return;
  document.querySelectorAll("#lnList video").forEach(v=>v.pause());
  const v=document.createElement("video"); v.src=lessonFile(l.video); v.poster=lessonFile(l.poster); v.controls=true; v.playsInline=true; v.autoplay=true;
  p.replaceChildren(v); v.play().catch(()=>{}); count("/learn/"+l.id, l.title);
});
document.addEventListener("click",e=>{ if(e.target.closest("[data-close]")) document.querySelectorAll("#lnList video").forEach(v=>v.pause()); });

let EVENTS=null;
const PROV={ON:"Ontario",QC:"Quebec",BC:"British Columbia",AB:"Alberta",MB:"Manitoba",SK:"Saskatchewan",NS:"Nova Scotia",NB:"New Brunswick",NL:"Newfoundland and Labrador",PE:"Prince Edward Island"};
function evGroups(items){
  const c=prefs.country, groups=[];
  const add=(title,f)=>{ const g=items.filter(x=>!x._used&&f(x)); g.forEach(x=>x._used=true); if(g.length) groups.push([title,g]); };
  if(c==="CA"){ add("Canada",x=>x.country==="CA"); add("United States & Mexico",x=>x.country==="US"||x.country==="MX"); }
  else if(c==="US"){ add("United States",x=>x.country==="US"); add("Canada & Mexico",x=>x.country==="CA"||x.country==="MX"); }
  else if(c==="MX"){ add("Mexico",x=>x.country==="MX"); add("United States & Canada",x=>x.country==="US"||x.country==="CA"); }
  else if(c==="IN"){ add("India",x=>x.country==="IN"); add("North America",x=>["CA","US","MX"].includes(x.country)); }
  else add("North America",x=>["CA","US","MX"].includes(x.country));
  add("Around the world",()=>true);
  items.forEach(x=>delete x._used);
  return groups;
}
function evDate(a,b){
  const o={month:"short",day:"numeric",timeZone:"UTC"}, A=new Date(a+"T12:00:00Z"), B=new Date((b||a)+"T12:00:00Z");
  const sameM=A.getUTCMonth()===B.getUTCMonth();
  return {m:A.toLocaleDateString("en-CA",{month:"short",timeZone:"UTC"}), d:A.getUTCDate()+(b&&b!==a?"–"+(sameM?B.getUTCDate():B.toLocaleDateString("en-CA",o)):""), y:A.getUTCFullYear()};
}
async function openEvents(){
  $("eventsSheet").classList.add("show");
  if(!EVENTS){ try{ const r=await fetch("events.json",{cache:"no-cache"}); EVENTS=r.ok?(await r.json()).items||[]:[]; }catch(e){ EVENTS=[]; } }
  const today=new Date().toISOString().slice(0,10);
  const up=EVENTS.filter(x=>x.status==="live" && /^\d{4}-\d{2}-\d{2}$/.test(x.start||"") && (x.end||x.start)>=today).sort((a,b)=>a.start.localeCompare(b.start));
  const where=COUNTRIES[prefs.country];
  $("evSub").textContent = up.length ? `${up.length} upcoming${where&&prefs.country!=="ASIA"?`, ${where.n} first`:""}` : "";
  $("evList").innerHTML = up.length ? evGroups(up).map(([t,g])=>`<h4 class="evgroup">${esc(t)}</h4>`+g.map(x=>{
    const d=evDate(x.start,x.end), url=safeUrl(x.url), live=x.start<=today;
    const place=[x.city, x.country==="CA"?PROV[x.region]||x.region:x.region, x.country==="CA"||x.country==="US"?"":(CC_LABEL[x.country]||x.country)].filter(Boolean).join(", ");
    return `<article class="ev"><div class="evd"><b>${esc(d.m)}</b><span>${esc(d.d)}</span><small>${d.y}</small></div>
      <div class="evb"><h5>${esc(x.name)}</h5><p class="evp">${CC_LABEL[x.country]?CC_LABEL[x.country].split(" ")[0]+" ":""}${esc(place)}${x.venue?` · ${esc(x.venue)}`:""}</p>
      ${x.about?`<p class="eva">${esc(x.about)}</p>`:""}${x.note?`<p class="evw">${esc(x.note)}</p>`:""}
      ${live?`<span class="evlive">Happening now</span>`:""}${url?`<a class="evlink" href="${esc(url)}" target="_blank" rel="noopener">Organizer's site</a>`:""}</div></article>`;}).join("")).join("")
    : `<p class="evsub">No upcoming events listed yet.</p>`;
}

function applyPrefs(){ const gt=document.getElementById("globeTag"); if(gt) gt.textContent=(COUNTRIES[prefs.country]?COUNTRIES[prefs.country].f:"")+" "+(({CA:"CA",US:"US",MX:"MX",IN:"IN",ASIA:"ASIA"})[prefs.country]||({na:"NA",in:"IN",asia:"ASIA"})[prefs.region]||""); document.querySelectorAll("#gmenu [data-loc]").forEach(b=>b.setAttribute("aria-checked",String(b.dataset.loc===prefs.country))); document.querySelectorAll("#gmenu [data-set]").forEach(b=>b.setAttribute("aria-checked",String(b.dataset.set==="region:"+prefs.region)));
  const root=document.documentElement;
  root.dataset.size=prefs.size;
  root.dataset.theme = prefs.theme==="auto" ? (darkMQ.matches?"dark":"light") : prefs.theme;
  document.querySelector('meta[name="theme-color"]').setAttribute("content", root.dataset.theme==="dark" ? "#12171b" : "#d9ddd8");
  document.querySelectorAll("[data-set]").forEach(b=>{ const [k,v]=b.dataset.set.split(":"); b.classList.toggle("on", prefs[k]===v); b.setAttribute("aria-pressed", prefs[k]===v); });
}
darkMQ.addEventListener && darkMQ.addEventListener("change",()=>{ if(prefs.theme==="auto") applyPrefs(); });
function openSettings(){ applyPrefs(); $("settings").classList.add("show"); }
document.addEventListener("click",e=>{
  const gb=e.target.closest("#globeBtn"); if(gb){ const m=$("gmenu"); m.hidden=!m.hidden; gb.setAttribute("aria-expanded",String(!m.hidden)); return; }
  if(!e.target.closest("#gmenu")){ const m=$("gmenu"); if(m && !m.hidden){ m.hidden=true; $("globeBtn").setAttribute("aria-expanded","false"); } }
  const lc=e.target.closest("[data-loc]"); if(lc){ const c=COUNTRIES[lc.dataset.loc]; if(!c) return; $("gmenu").hidden=true;
    prefs.country=lc.dataset.loc; prefs.region=c.r; savePrefs(); applyPrefs(); stopVideo(); chips(); render(); toast(`${c.f} ${c.n} first`); return; }
  const s=e.target.closest("[data-set]"); if(s){ if(s.closest("#gmenu")) $("gmenu").hidden=true; const [k,v]=s.dataset.set.split(":"); const changed=prefs[k]!==v; prefs[k]=v; savePrefs(); applyPrefs(); if(k==="region"&&changed){ stopVideo(); chips(); render(); toast(`${REGIONS[v]} edition`); } return; }
  if(e.target.closest("[data-topics]")){ $("settings").classList.remove("show"); openWelcome(); }
});

/* ---------------- Welcome: pick your topics (first visit) ---------------- */
function openWelcome(){ applyPrefs();
  const w=$("welcome"); const pick=new Set(prefs.topics);
  w.querySelector(".wchips").innerHTML = CATS.map(c=>`<button class="chip ${catClass(c)} ${pick.has(c)?'on':''}" data-pick="${esc(c)}" aria-pressed="${pick.has(c)}">${esc(c)}</button>`).join("");
  w.classList.add("show");
}
document.addEventListener("click",e=>{
  const p=e.target.closest("[data-pick]"); if(p){ const on=!p.classList.contains("on"); p.classList.toggle("on",on); p.setAttribute("aria-pressed",on); return; }
  const done=e.target.closest("[data-welcome]"); if(done){
    if(done.dataset.welcome==="save") prefs.topics=[...document.querySelectorAll("#welcome [data-pick].on")].map(b=>b.dataset.pick);
    prefs.welcomed=true; savePrefs(); $("welcome").classList.remove("show"); stopVideo(); render();
    if(done.dataset.welcome==="save" && prefs.topics.length) toast("Your topics come first");
  }
});

/* ---------------- Jargon tooltips ---------------- */
function showTip(btn){
  const tip=$("tip"); tip.innerHTML=`<b>${esc(btn.dataset.term)}</b>${esc(GLOSSARY[btn.dataset.term]||"")}`;
  tip.hidden=false; const r=btn.getBoundingClientRect(), tw=Math.min(300, window.innerWidth-24);
  tip.style.width=tw+"px"; tip.style.left=Math.max(12, Math.min(r.left+r.width/2-tw/2, window.innerWidth-tw-12))+"px";
  const below = r.bottom + 10 + tip.offsetHeight < window.innerHeight - 80;
  tip.style.top = (below ? r.bottom+8 : r.top-tip.offsetHeight-8)+"px";
}
function hideTip(){ const t=$("tip"); if(t) t.hidden=true; }
feed.addEventListener("scroll",hideTip,{passive:true});
document.addEventListener("scroll",hideTip,true);

/* ---------------- Listen mode: the stories as audio, one after another ---------------- */
const L={on:false, i:0, audio:new Audio()};
L.audio.preload="auto";
function listenable(){ return list().map((n,i)=>({n,i})).filter(x=>ownMedia(x.n.video)); }
function startListen(from){
  const q=listenable(); if(!q.length){ toast("No audio stories here yet"); return; }
  if(from===undefined){ const k=Math.max(0,slideIdx()); const at=q.find(x=>x.i>=k); from=at?at.i:q[0].i; }
  stopVideo(); L.on=true; $("player").hidden=false; document.body.classList.add("listening"); playListen(from);
}
function playListen(i){
  const n=list()[i]; if(!n||!ownMedia(n.video)) { const nx=listenable().find(x=>x.i>i); if(nx) return playListen(nx.i); return stopListen(); }
  L.i=i; L.audio.src=ownMedia(n.video); L.audio.play().catch(()=>updPlayer());
  $("ptitle").textContent=n.title; $("pcat").textContent=n.cat; $("player").className="player "+catClass(n.cat);
  jumpTo(i); updPlayer();
  if("mediaSession" in navigator){
    try{
      navigator.mediaSession.metadata=new MediaMetadata({title:n.title, artist:"TechZineer", album:n.cat,
        artwork: ownMedia(n.thumb)?[{src:n.thumb, sizes:"640x360", type:"image/jpeg"}]:[{src:"icons/icon-512.png",sizes:"512x512",type:"image/png"}]});
      navigator.mediaSession.setActionHandler("play",()=>L.audio.play());
      navigator.mediaSession.setActionHandler("pause",()=>L.audio.pause());
      navigator.mediaSession.setActionHandler("nexttrack",()=>stepListen(1));
      navigator.mediaSession.setActionHandler("previoustrack",()=>stepListen(-1));
    }catch(e){}
  }
}
function stepListen(d){ const q=listenable(); const k=q.findIndex(x=>x.i===L.i); const nx=q[k+d]; if(nx) playListen(nx.i); else if(d>0){ stopListen(); toast("That's all for today"); } }
function stopListen(){ L.on=false; L.audio.pause(); $("player").hidden=true; document.body.classList.remove("listening"); }
function updPlayer(){ const b=$("ptoggle"); const playing=!L.audio.paused; b.innerHTML=playing?I_PAUSE:I_PLAY; b.setAttribute("aria-label",playing?"Pause":"Play"); }
L.audio.addEventListener("play",updPlayer); L.audio.addEventListener("pause",updPlayer);
L.audio.addEventListener("ended",()=>stepListen(1));
L.audio.addEventListener("timeupdate",()=>{ if(L.audio.duration) $("pbar").style.width=(L.audio.currentTime/L.audio.duration*100)+"%"; });
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-p]"); if(!b) return;
  const a=b.dataset.p; if(a==="toggle"){ L.audio.paused?L.audio.play().catch(()=>{}):L.audio.pause(); } if(a==="next") stepListen(1); if(a==="prev") stepListen(-1); if(a==="close") stopListen();
});

/* ---------------- Share: a branded image for LinkedIn and WhatsApp ---------------- */
function loadImg(src){ return new Promise(r=>{ const im=new Image(); im.onload=()=>r(im); im.onerror=()=>r(null); im.src=src; }); }
function wrapLines(ctx, text, maxW){ const w=text.split(" "), out=[]; let cur=""; for(const x of w){ const t=cur?cur+" "+x:x; if(ctx.measureText(t).width<=maxW) cur=t; else { if(cur) out.push(cur); cur=x; } } if(cur) out.push(cur); return out; }
function rr(ctx,x,y,w,h,r){ ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }
async function makeShareImage(n){
  await Promise.all(["700 56px Fira","600 30px Fira","500 30px Fira","34px Plate"].map(f=>document.fonts.load(f).catch(()=>{})));
  const W=1080,H=1350, c=document.createElement("canvas"); c.width=W; c.height=H; const x=c.getContext("2d");
  const lamp=getComputedStyle(feed.querySelector(".slide."+catClass(n.cat))||document.body).getPropertyValue("--c").trim()||"#5d6970";
  x.fillStyle="#d9ddd8"; x.fillRect(0,0,W,H);
  for(let i=0;i<W;i+=3){ x.fillStyle=`rgba(255,255,255,${(i%9===0)?0.18:0.08})`; x.fillRect(i,0,1,H); }
  // header
  rr(x,64,60,64,64,16); x.fillStyle="#f6c324"; x.fill();
  x.fillStyle="#1e262c"; x.beginPath(); x.moveTo(100,72); x.lineTo(80,98); x.lineTo(94,98); x.lineTo(91,114); x.lineTo(111,88); x.lineTo(97,88); x.closePath(); x.fill();
  x.font="34px Plate"; x.fillStyle="#1e262c"; x.fillText("TechZineer",148,106);
  // card
  rr(x,48,160,W-96,H-260,36); x.fillStyle="#f7f8f5"; x.shadowColor="rgba(30,38,44,.25)"; x.shadowBlur=40; x.shadowOffsetY=16; x.fill(); x.shadowColor="transparent";
  const th=await loadImg(ownMedia(n.thumb)||ownMedia(n.poster)||"icons/icon-512.png");
  rr(x,80,192,W-160,(W-160)*9/16,24); x.save(); x.clip();
  if(th){ x.drawImage(th,80,192,W-160,(W-160)*9/16); } else { x.fillStyle="#141a1f"; x.fillRect(80,192,W-160,(W-160)*9/16); }
  x.restore();
  let y=192+(W-160)*9/16+64;
  x.fillStyle=lamp; x.beginPath(); x.arc(96,y-10,11,0,7); x.fill();
  x.font="600 30px Fira"; x.fillText(n.cat,120,y);
  y+=70; x.fillStyle="#1e262c"; x.font="700 54px Fira";
  for(const line of wrapLines(x,n.title,W-176).slice(0,4)){ x.fillText(line,88,y); y+=64; }
  if(n.why){
    y+=10; x.font="500 30px Fira"; const wl=wrapLines(x,n.why,W-240).slice(0,4); const bh=70+wl.length*40;
    rr(x,80,y,W-160,bh,20); x.fillStyle="#fff4c9"; x.fill(); x.strokeStyle="#f0d77a"; x.lineWidth=2; x.stroke();
    x.save(); rr(x,80,y,W-160,bh,20); x.clip(); x.fillStyle="#f6c324"; x.fillRect(80,y,18,bh); x.fillStyle="#2b2712";
    for(let k=-bh;k<bh;k+=18){ x.beginPath(); x.moveTo(80,y+k); x.lineTo(98,y+k-18); x.lineTo(98,y+k-9); x.lineTo(80,y+k+9); x.fill(); } x.restore();
    x.fillStyle="#7a5d00"; x.font="700 24px Fira"; x.fillText("Why it matters",124,y+42);
    x.fillStyle="#2b2712"; x.font="500 30px Fira"; wl.forEach((l,k)=>x.fillText(l,124,y+86+k*40));
  }
  x.fillStyle="#5d6970"; x.font="500 26px Fira"; x.fillText(`Source: ${n.src}`,88,H-138);
  x.fillStyle="#1e262c"; x.font="600 28px Fira"; const tag="Industrial automation news in 60 seconds"; x.fillText(tag,(W-x.measureText(tag).width)/2,H-48);
  return c;
}
async function shareStory(n){
  const text=`${n.title}${n.why?`\n\nWhy it matters: ${n.why}`:""}\n\nvia TechZineer\n${n.url}`;
  toast("Making your share image…");
  let canvas=null; try{ canvas=await makeShareImage(n); }catch(e){}
  if(canvas){
    const blob=await new Promise(r=>canvas.toBlob(r,"image/png"));
    const file=blob && new File([blob],"techzineer-daily.png",{type:"image/png"});
    if(file && navigator.canShare && navigator.canShare({files:[file]})){
      try{ await navigator.share({files:[file], title:n.title, text}); return; }catch(err){ if(err.name==="AbortError") return; }
    }
    $("shareImg").src=canvas.toDataURL("image/png"); $("shareText").value=text; $("shareSheet").classList.add("show"); return;
  }
  if(navigator.share){ try{ await navigator.share({title:n.title,text,url:n.url}); return; }catch(err){ if(err.name==="AbortError") return; } }
  try{ await navigator.clipboard.writeText(text); toast("Copied, ready to paste"); }catch(err){ toast("Sharing isn't available here"); }
}
document.addEventListener("click",async e=>{
  if(e.target.closest("[data-copytext]")){ try{ await navigator.clipboard.writeText($("shareText").value); toast("Text copied"); }catch(err){ $("shareText").select(); toast("Select the text and copy it"); } }
});

/* remember this visit for "new since your last visit" */
document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="hidden") store.set("tz_last_visit",Date.now()); });
window.addEventListener("pagehide",()=>store.set("tz_last_visit",Date.now()));

applyPrefs();
load().then(()=>{
  // links shared on social media open straight to their story: ?story=<id>
  let sid=null; try{ sid=new URLSearchParams(location.search).get("story"); }catch(e){}
  if(sid && /^[a-z0-9-]{1,80}$/.test(sid)){
    const i=list().findIndex(n=>n.id===sid);
    if(i>=0){ prefs.welcomed=true; savePrefs(); setTimeout(()=>jumpTo(i),350); return; }
  }
  if(!prefs.welcomed) setTimeout(openWelcome,600);
});

// "Why it matters": when opened, slide it into view inside the card
document.addEventListener("toggle",e=>{const d=e.target; if(d.matches&&d.matches("details.caution")&&d.open) setTimeout(()=>d.scrollIntoView({block:"nearest",behavior:"smooth"}),30);},true);

/* ---------- ads (managed in the Control room → Ads). Nothing shows unless the main Ads switch is on. ---------- */
const AD_IMG=/^ads\/[a-z0-9-]+\.(jpg|jpeg|png|webp)$/;
const AD_HEX=/^#[0-9a-f]{6}$/i;
function adLive(a){
  if(!a||!a.on) return false; const now=Date.now();
  if(a.start && now<Date.parse(a.start)) return false;
  if(a.end && now>=Date.parse(a.end)) return false;
  if(Array.isArray(a.regions) && a.regions.length && !a.regions.includes(prefs.region)) return false;
  if(a.design==="image" ? !AD_IMG.test(a.image||"") : !(a.headline||a.advertiser)) return false;
  return !!safeUrl(a.link||"");
}
function adsFor(place){ return ADS&&ADS.enabled===true ? (ADS.ads||[]).filter(a=>a.placement===place&&adLive(a)) : []; }
function adLink(a,cls,inner){ return `<a class="${cls}" href="${esc(safeUrl(a.link))}" target="_blank" rel="sponsored noopener noreferrer" data-adclick="${esc(a.id)}">${inner}</a>`; }
function adLogo(a){ return AD_IMG.test(a.logo||"") ? `<img class="adlogo" src="${esc(a.logo)}" alt="">` : `<i class="adlogo">${esc((a.advertiser||"A").trim().charAt(0).toUpperCase())}</i>`; }
function adSlide(a,after){
  const c=AD_HEX.test(a.color||"")?a.color:"#0d3b66";
  if(a.design==="image") return `<section class="slide adslide" data-ad="${esc(a.id)}" data-after="${after}"><article class="card adcard adimgonly" style="--adc:${c}">
    ${adLink(a,"adfill",`<img src="${esc(a.image)}" alt="Ad from ${esc(a.advertiser||"a sponsor")}">`)}<span class="adtag">Sponsored</span></article></section>`;
  const pic=AD_IMG.test(a.image||"")?`<img src="${esc(a.image)}" alt="">`:`<div class="adbig">${adLogo(a)}</div>`;
  return `<section class="slide adslide" data-ad="${esc(a.id)}" data-after="${after}"><article class="card adcard" style="--adc:${c}">
    <div class="adpic">${pic}<span class="adtag">Sponsored</span></div>
    <div class="adb"><div class="adv">${adLogo(a)}${esc(a.advertiser||"")}</div><h2>${esc(a.headline||"")}</h2>${a.text?`<p>${esc(a.text)}</p>`:""}</div>
    <div class="adfoot"><small>Ad · Swipe up for the next story</small>${adLink(a,"cta",esc(a.button||"Learn more"))}</div></article></section>`;
}
function sponsLine(i){
  const ads=(tab==="read")?adsFor("line"):[]; if(!ads.length) return "";
  const every=Math.max(2,+ADS.lineEvery||4); if((i+1)%every) return "";
  const a=ads[((i+1)/every-1)%ads.length];
  return `<div class="spons" data-ad="${esc(a.id)}">${adLogo(a)}<span>Sponsored by <b>${esc(a.advertiser||"")}</b></span>${adLink(a,"svisit",esc(a.button||"Visit"))}</div>`;
}
function showAdBanner(){
  document.getElementById("adbanner")?.remove(); document.body.classList.remove("has-adbanner");
  const ads=adsFor("banner"); if(!ads.length) return;
  const a=ads[Math.floor(Math.random()*ads.length)];
  const c=AD_HEX.test(a.color||"")?a.color:"#0d3b66";
  const el=document.createElement("div"); el.id="adbanner"; el.className="adbanner"+(a.design==="image"?" adbimg":""); el.style.setProperty("--adc",c);
  el.innerHTML = a.design==="image"
    ? adLink(a,"adbfill",`<img src="${esc(a.image)}" alt="Ad from ${esc(a.advertiser||"a sponsor")}">`)+`<em>Ad</em>`
    : `<em>Ad</em>${adLogo(a)}<div><b>${esc(a.advertiser||"")}</b><span>${esc(a.headline||"")}</span></div>${adLink(a,"bcta",esc(a.button||"Learn more"))}`;
  document.body.appendChild(el); document.body.classList.add("has-adbanner"); count("/ad/"+a.id+"/view");
}
document.addEventListener("click",e=>{ const l=e.target.closest("[data-adclick]"); if(l) count("/ad/"+l.dataset.adclick+"/click"); },true);
