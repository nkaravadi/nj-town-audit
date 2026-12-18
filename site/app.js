const $=s=>document.querySelector(s), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const status=t=>!t.col?'nc':t.f.some(f=>f.k=='conflict')?'conflict':t.f.length?'tension':'clean';
const label={nc:'Not collected yet',clean:'Audited · 0 findings',tension:'Tension',conflict:'Conflict'};
// random facts, no immediate repeats
const seen={};
function pick(key,facts,n=2){facts=facts.filter(f=>!/cannabis|marijuana|alcohol|liquor|brewery|winery/i.test(f));const long=facts.filter(f=>f.length>55);if(long.length>=4)facts=long;let pool=facts.map((f,i)=>i).filter(i=>!(seen[key]||[]).includes(i));if(pool.length<n)pool=facts.map((f,i)=>i);
 pool.sort(()=>Math.random()-.5);const got=pool.slice(0,Math.min(n,pool.length));seen[key]=got;return got.map(i=>facts[i])}
// map
const svg=$('#map'), HOME=[0,0,760,D.h];let vb=[...HOME];
svg.innerHTML=D.towns.map(t=>`<path class="town ${status(t)}${t.cap||t.par||t.lu?' limited':''}" data-s="${t.s}" d="${t.d}"><title>${esc(t.n)}</title></path>`).join('');
function clampVB(){vb[0]=Math.min(Math.max(vb[0],Math.min(0,760-vb[2])),Math.max(0,760-vb[2]));vb[1]=Math.min(Math.max(vb[1],Math.min(0,D.h-vb[3])),Math.max(0,D.h-vb[3]))}
const setVB=()=>{clampVB();svg.setAttribute('viewBox',vb.join(' '))};setVB();
function zoom(f,cx=vb[0]+vb[2]/2,cy=vb[1]+vb[3]/2){const w=Math.min(760,Math.max(90,vb[2]*f)),r=w/vb[2];vb=[cx-(cx-vb[0])*r,cy-(cy-vb[1])*r,w,vb[3]*r];setVB()}
document.querySelectorAll('[data-z]').forEach(b=>b.onclick=()=>{const z=+b.dataset.z;z?zoom(z>0?.65:1.5):(vb=[...HOME],setVB())});
svg.addEventListener('wheel',e=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();zoom(e.deltaY<0?.82:1.22)},{passive:false});
let drag=null,pinch=null,moved=false;const pointers=new Map();
svg.addEventListener('pointerdown',e=>{pointers.set(e.pointerId,[e.clientX,e.clientY]);try{svg.setPointerCapture(e.pointerId)}catch(_){} 
 if(pointers.size==2){const [a,b]=[...pointers.values()];pinch={d:Math.hypot(a[0]-b[0],a[1]-b[1])||1,vb:[...vb],c:[(a[0]+b[0])/2,(a[1]+b[1])/2]};drag=null;moved=true}
 else if(pointers.size==1){drag=[e.clientX,e.clientY,...vb];moved=false}});
svg.addEventListener('pointermove',e=>{if(pointers.has(e.pointerId))pointers.set(e.pointerId,[e.clientX,e.clientY]);
 if(pinch&&pointers.size>=2){const [a,b]=[...pointers.values()],r=svg.getBoundingClientRect(),d=Math.hypot(a[0]-b[0],a[1]-b[1])||1;
  const w=Math.min(760,Math.max(90,pinch.vb[2]*pinch.d/d)),k=w/pinch.vb[2];
  const cx=pinch.vb[0]+(pinch.c[0]-r.left)/r.width*pinch.vb[2],cy=pinch.vb[1]+(pinch.c[1]-r.top)/r.height*pinch.vb[3];
  vb=[cx-(cx-pinch.vb[0])*k,cy-(cy-pinch.vb[1])*k,w,pinch.vb[3]*k];setVB();return}
 if(!drag)return;const r=svg.getBoundingClientRect(),dx=(e.clientX-drag[0])*vb[2]/r.width,dy=(e.clientY-drag[1])*vb[3]/r.height;
 if(Math.abs(e.clientX-drag[0])+Math.abs(e.clientY-drag[1])>5)moved=true;vb[0]=drag[2]-dx;vb[1]=drag[3]-dy;setVB()});
const endPointer=e=>{pointers.delete(e.pointerId);if(pointers.size<2)pinch=null;if(!pointers.size)drag=null};
svg.addEventListener('pointerup',endPointer);svg.addEventListener('pointercancel',endPointer);
const tip=$('#tip');
svg.addEventListener('pointermove',e=>{const p=e.target.closest('path.town');if(!p||drag){tip.style.display='none';return}const t=D.towns.find(x=>x.s==p.dataset.s);tip.textContent=t.n+' · '+label[status(t)];tip.style.display='block';tip.style.left=Math.min(e.clientX+14,innerWidth-230)+'px';tip.style.top=e.clientY+14+'px'});
svg.addEventListener('click',e=>{const p=e.target.closest('path.town');if(p&&!moved)openTown(p.dataset.s)});
// sheet
function factHTML(key,w){return pick(key,w.facts,2).map(f=>`<div class="fact">✦ ${esc(f)}</div>`).join('')}
let lastFocus=null;function closeTown(restore=true){$('#sheet').classList.remove('open');if(restore)lastFocus?.focus?.()}
document.addEventListener('click',e=>{const s=$('#sheet');if(s.classList.contains('open')&&!s.contains(e.target))closeTown(false)},true);
function openTown(slug){const t=D.towns.find(x=>x.s==slug);if(!t)return;lastFocus=document.activeElement;$('#sheet').setAttribute('aria-label',t.n+' details');
 document.querySelectorAll('path.sel').forEach(p=>p.classList.remove('sel'));svg.querySelector(`[data-s="${slug}"]`)?.classList.add('sel');
 const w=t.w,st=status(t),stats=w.stats||{};
 $('#sheet').innerHTML=`
 <div class="photo">${w.img?`<img src="${esc(w.img.src)}" alt="${esc(t.n)}"> <span class="credit"><a href="${esc(w.img.page)}" target="_blank" rel="noopener">${w.img.map?'Locator/Census map: ':'Photo: '}${esc(w.img.credit)}</a></span>`:''}<button class="close" aria-label="Close town details" onclick="closeTown()">×</button></div>
 <div class="sbody"><span class="tag ${st}">${label[st].toUpperCase()}</span><h2 style="margin-top:10px">${esc(t.n)}</h2><div class="muted">${esc(t.c)} County${t.cap?' · very large code, read in part in the first audit':''}${t.par?' · partial code':''}${t.lu?' · land-use/development-only code':''}</div>
 <div class="legal"><div class="kicker">THE LAW</div>
 ${t.col?(t.f.length?t.f.map(f=>`<div class="finding"><span class="tag ${f.k}">${f.k.toUpperCase()}</span><h3>${esc(f.t)}</h3><div class="vs" style="grid-template-columns:1fr"><div class="side townb"><b>Town · ${esc(f.tc)}</b>“${esc(f.tq)}”</div><div class="side stateb"><b>New Jersey · ${esc(f.sc)}</b>“${esc(f.sq)}”</div></div>${f.x?`<p class="why"><b>Why the audit flagged it.</b> ${esc(f.x)}</p>`:''}</div>`).join(''):`<p><b>Audited${t.cap?' in part':''}.</b> 0 findings in the text read${t.cap?' — the first pass read this code in part, and the record above states what it covered':''}.</p>`)
 :'<p><b>Local code not collected yet.</b><br><span class="muted">We won’t fake the local answer.</span></p>'}
 <a class="cta" href="#ask" onclick="askTown('${esc(t.n)}');return false">Ask about ${esc(t.n.replace(/ (Township|Borough|City|Town)$/,''))} →</a>
 ${t.u?`<a class="ghost" href="${esc(t.u)}" target="_blank" rel="noopener">Official ordinance directory ↗</a>`:``}</div>
 <div class="stats"><div><b>${esc(stats.pop||'—')}</b><span>people ${esc(stats.popyr||'')}</span></div><div><b>${esc(stats.area||'—')}</b><span>area</span></div><div><b>${esc(stats.since||'—')}</b><span>since</span></div></div>
 <div style="display:flex;justify-content:space-between;align-items:center"><b>Town facts</b><button class="shuffle" id="shuf">↻ Another</button></div>
 <div id="facts">${factHTML(slug,w)}</div>
 <div class="muted" style="font-size:11.5px">From <a href="${esc(w.url)}" target="_blank" rel="noopener">Wikipedia</a> / Wikidata · CC BY-SA 4.0 · retrieved Dec 15, 2026. The year may be settlement, not incorporation; area may lag boundary changes.</div>
 </div>`;
 $('#sheet').classList.add('open');$('#sheet').scrollTop=0;$('#sheet .close')?.focus();
 $('#shuf').onclick=()=>$('#facts').innerHTML=factHTML(slug,w);
}
function askTown(n){closeTown();location.hash='ask';routeView();$('#liveq').value='What does the checked evidence say about '+n+', and what state law governs it?';window.scrollTo(0,0)}
// search
$('#search').addEventListener('input',e=>{const q=e.target.value.trim().toLowerCase(),r=$('#results');if(q.length<2){r.innerHTML=q?'<div style="padding:12px 14px">Type at least 2 letters.</div>':'';r.style.display=q?'block':'none';return}
 const rank=t=>t.n.toLowerCase().startsWith(q)?0:t.n.toLowerCase().includes(q)?1:2;
 const hits=D.towns.filter(t=>t.n.toLowerCase().includes(q)||t.c.toLowerCase().includes(q)||(t.n+' '+t.c+' county').toLowerCase().includes(q))
  .sort((a,b)=>rank(a)-rank(b)||a.n.localeCompare(b.n));const shown=hits.slice(0,10);
 r.innerHTML=(hits.length?`<div style="padding:9px 14px;font-size:12px;color:var(--mut)">Showing ${shown.length} of ${hits.length}</div>`+shown.map(t=>`<button data-s="${t.s}">${esc(t.n)} <small>${esc(t.c)} County</small></button>`).join(''):'<div style="padding:12px 14px">No municipality matches. Try a town or county name.</div>');r.style.display='block';
 r.querySelectorAll('button').forEach(b=>b.onclick=()=>{r.style.display='none';openTown(b.dataset.s)})});
$('#search').addEventListener('blur',()=>setTimeout(()=>$('#results').style.display='none',180));
$('#search').addEventListener('keydown',e=>{if(e.key=='Escape')$('#results').style.display='none';
 if(e.key=='Enter'){const f=$('#results button');if(f){e.preventDefault();f.click()}}});
addEventListener('keydown',e=>{if(e.key=='Escape')closeTown()});
addEventListener('keydown',e=>{if(e.key!='Tab')return;const s=$('#sheet');if(!s.classList.contains('open'))return;
 const f=[...s.querySelectorAll('a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter(x=>x.getClientRects().length);if(!f.length)return;
 const a=document.activeElement;if(e.shiftKey&&(a==f[0]||!s.contains(a))){e.preventDefault();f[f.length-1].focus()}
 else if(!e.shiftKey&&(a==f[f.length-1]||!s.contains(a))){e.preventDefault();f[0].focus()}});
const pl=(n,w)=>n+' '+w+(n==1?'':'s');
function townCard(t,note,no){const st=status(t);return `<button class="mini" onclick="openTown('${t.s}')">${t.w.img?`<img src="${esc(t.w.img.src)}" alt="${esc(t.n)}" loading="lazy" decoding="async">`:''}<span class="shade"></span>${no?`<span class="no">Nº ${no}</span>`:``}<span class="cap"><span class="tag ${st}">${label[st].toUpperCase()}</span><b>${esc(t.n)}</b><small>${esc(note||t.c+' County')}${t.cap?' · first pass read in part':t.par?' · partial code':t.lu?' · land-use/development-only':''}</small>${t.w.img?`<small class="cardcredit">${t.w.img.map?'Locator/Census map: ':'Photo: '}${esc(t.w.img.credit)}</small>`:''}</span></button>`}
$('#examples').innerHTML=D.towns.filter(t=>t.f.some(f=>f.k=='conflict')).map((t,i)=>townCard(t,`${t.c} County · ${pl(t.f.filter(f=>f.k=='conflict').length,'conflict')} · ${pl(t.f.filter(f=>f.k=='tension').length,'tension')} · open evidence →`,i+1)).join('');
$('#explorecards').innerHTML=['avalon-borough','beach-haven-borough','bernards-township','edison-township'].map(s=>townCard(D.towns.find(t=>t.s==s))).join('');
const HOOKS={
 'andover-township':['Chicken Advisory Board inside.',''],
 'atlantic-city':['Beach chairs face the ocean.',''],
 'asbury-park-city':['Audited · zero findings this pass.',''],
 'butler-borough':['The 1-vs-4 CFO town.','']};
$('#featured').innerHTML=['andover-township','atlantic-city','asbury-park-city','butler-borough'].map((s,i)=>{const t=D.towns.find(x=>x.s==s),st=status(t);
 const n=t.f.length?['conflict','tension'].map(k=>[k,t.f.filter(f=>f.k==k).length]).filter(x=>x[1]).map(x=>pl(x[1],x[0])).join(' · ') :'0 findings in this audit';
 return `<button class="feat" onclick="openTown('${t.s}')">${t.w.img?`<img src="${esc(t.w.img.src)}" alt="${esc(t.n)}" loading="lazy" decoding="async">`:''}<span class="shade"></span><span class="no">Nº ${i+1}</span><span class="cap"><span class="tag ${st}">${label[st]}</span><h3>${esc(t.n)}</h3><span class="hook">${esc(HOOKS[s][0])}</span>${HOOKS[s][1]?`<span class="also">${esc(HOOKS[s][1])}</span>`:''}<span class="meta">${esc(t.c)} County · ${esc(t.w.stats.pop||'')} people · ${n}${t.cap?' · first pass read in part (capped)':''} →</span>${t.w.img?`<span class="creditline">Photo: ${esc(t.w.img.credit)}</span>`:''}</span></button>`}).join('');
const SUP=D.towns.filter(t=>t.col);
function drawSupported(q=''){q=q.trim().toLowerCase();
 const hits=SUP.filter(t=>!q||t.n.toLowerCase().includes(q)||t.c.toLowerCase().includes(q));
 const by={};hits.forEach(t=>(by[t.c]??=[]).push(t));
 $('#counties').innerHTML=Object.keys(by).sort().map(c=>`<div class="county"><h4>${esc(c)} <span>${by[c].length}</span></h4>`+
  by[c].sort((a,b)=>a.n.localeCompare(b.n)).map(t=>{const st=status(t);
   return `<button onclick="openTown('${t.s}')"><i class="dot ${st}"></i>${esc(t.n)}<small>${t.lu?'land-use/development-only':t.par?'partial':t.f.length?pl(t.f.length,'finding')+(t.cap?' · read in part':''):(t.cap?'read in part · 0 findings':'0 findings')}</small></button>`}).join('')+'</div>').join('')
  ||'<p style="color:#a9bdd1">No audited town matches — try Explore below for all 564 profiles.</p>';
 $('#supcount').textContent=q?`${hits.length} of 63 audited towns`:'63 towns · 20 counties'}
drawSupported();
$('#supsearch').addEventListener('input',e=>drawSupported(e.target.value));
$('#titlebars').innerHTML=[...D.titles].sort((a,b)=>b.char_count-a.char_count).slice(0,6).map(t=>`<div class="tbar"><b>${t.title}</b><div class="track"><div class="fill" style="width:${t.char_count/Math.max(...D.titles.map(x=>x.char_count))*100}%"></div></div><span>${(t.char_count/4.55/1e6).toFixed(1)}M tok.</span></div>`).join('');
const FUN=[{"t": "Jaywalking? The statute doesn't use the word", "c": "New Jersey · N.J.S.A. 39:4-33", "q": "At intersections where traffic is directed by a police officer or traffic signal, no pedestrian shall enter upon or cross the highway at a point other than a crosswalk.", "x": "Current in the official statutes through P.L.2026 c.90."}, {"t": "Keep to the right half", "c": "New Jersey · N.J.S.A. 39:4-33", "q": "Pedestrians shall move, whenever practicable, upon the right half of crosswalks.", "x": "Current in the official statutes through P.L.2026 c.90."}, {"t": "Unbitted horses", "c": "New Jersey · N.J.S.A. 39:4-17", "q": "No horse shall be unbitted in a highway unless secured by a halter.", "x": "Still in the official statutes through P.L.2026 c.90."}, {"t": "No horse racing on the highway", "c": "New Jersey · N.J.S.A. 39:4-21", "q": "No person shall run or race a horse on a highway, whether the running, racing or trotting is for trial of speed or for the purpose of passing another horse or vehicle.", "x": "Municipal permission and a closed road are the stated exception."}, {"t": "Chicken Advisory Board", "c": "Andover Township · §20-40", "q": "A Chicken Advisory Board consisting of five members of the community shall be formed. The Chair will be appointed to a one-year term by the Mayor. The Chair will select the other four members, with approval of the governing body, who will also serve for one-year terms.", "x": "Exact quote from the collected town code; present enforceability not assessed."}, {"t": "Beach chairs must face the ocean, stay put, and clear out by 7:00 p.m.", "c": "Atlantic City · § 203-6", "q": "Such chairs shall be confined to one location, shall face the ocean and shall not be carried or moved from place to place and shall not be put in use or occupied after 7:00 p.m. of any day.", "x": "Exact quote from the collected town code; present enforceability not assessed."}, {"t": "Tricycle ban with federal-employee carve-out", "c": "Harvey Cedars Borough · 3-2.9", "q": "It shall be unlawful for any person, other than those persons in the employ of the Government of the United States of America, to operate a bicycle having more than two wheels on the public streets running northeast and southwest with the territorial limits of the Borough of Harvey Cedars.", "x": "Exact quote from the collected town code; present enforceability not assessed."}, {"t": "Party-line relinquishment mandate", "c": "Bernards Township · § 3-5.24", "q": "No person shall fail to relinquish a telephone party line, consisting of a subscriber line telephone circuit with two or more main telephone stations connected therewith, each having a distinctive ring or telephone number, after he has been requested to do so to permit another to place a call", "x": "Exact quote from the collected town code; present enforceability not assessed."}, {"t": "Rolling-chair passing rules", "c": "Bradley Beach Borough · Ch 369, § 369-8", "q": "It shall be unlawful for chairs to be operated in the same direction abreast of or alongside each other, except when passing each other, and not more than one rolling chair shall pass another rolling chair at the same time and place. No rolling chair shall pass another rolling chair except by passing towards the center.", "x": "Exact quote from the collected town code; present enforceability not assessed."}, {"t": "Barbershop blue-law closing schedule", "c": "Bergenfield Borough · § 107-2", "q": "Barbershops shall be closed all day on Sunday, Wednesday, New Year's Day, Memorial Day, Independence Day, Labor Day, Presidential Election Day, Thanksgiving Day and Christmas Day.", "x": "Exact quote from the collected town code; present enforceability not assessed."}, {"t": "Barking measured by the minute", "c": "Butler Borough · § 160-8G(1)", "q": "(1) Vocalizing (howling, yelping, barking, squawking etc.) for five (5) minutes without interruption, defined as an average of four or more vocalizations per minute in that period; or,", "x": "Exact quote from the collected town code; present enforceability not assessed."}, {"t": "Clerk of Percolation Test Record Results", "c": "Bethlehem Township · § 32-3", "q": "There is hereby created in the Township of Bethlehem the position of Clerk of Percolation Test Record Results, who shall maintain a log of percolation test results which shall be indexed by Tax Map lot and block and street name and shall include all information as stipulated by § 181-1.", "x": "Exact quote from the collected town code; present enforceability not assessed."}];function funCards(){const e=FUN[Math.floor(Math.random()*FUN.length)];$('#fun').innerHTML=`<div class="card"><span class="tag tension">STILL ON THE BOOKS?</span><h3>${esc(e.t)}</h3><div class="side townb"><b>${esc(e.c)}</b>“${esc(e.q)}”</div><p class="muted">${esc(e.x)}</p></div>`}$('#funshuffle').onclick=funCards;funCards();
const P=new URLSearchParams(location.search);
if(P.get('town'))openTown(P.get('town'));

// flip cards
document.querySelectorAll('.flip').forEach(b=>b.onclick=()=>b.setAttribute('aria-pressed',b.getAttribute('aria-pressed')!='true'));
// Real law or made up? Real = FUN (verified, exact quotes). Foils are ours and say so.
const FOILS=["Goldfish need a parade permit","Every town must name a municipal cloud","Pigeons pay a bridge toll","Library books get Sundays off","Umbrellas must match the mayor's"];
let deck=[],cur=null,gs=0,gt=0;
function newDeck(){deck=[...FUN.map(e=>({real:true,e})),...FOILS.map(t=>({real:false,t}))].sort(()=>Math.random()-.5)}
function nextQ(){if(!deck.length)newDeck();cur=deck.pop();
 $('#gameq').textContent=cur.real?cur.e.t:cur.t;$('#gamereveal').innerHTML='';
 $('#guessreal').hidden=$('#guessfake').hidden=false;$('#gamenext').hidden=true}
function guess(saidReal){if(!cur)return;gt++;const ok=saidReal==cur.real;if(ok)gs++;
 $('#gamescore').textContent=`SCORE ${gs} / ${gt}`;
 $('#gamereveal').innerHTML=(ok?'<b style="font-size:20px">Nailed it! §</b> ':'<b style="font-size:20px">Stamper got you.</b> ')+
  (cur.real?`<div class="side townb"><b>${esc(cur.e.c)} · real, exact quote</b>“${esc(cur.e.q)}”</div><span class="muted">${esc(cur.e.x)}</span>`
           :'<span>We invented this one. It is not a law.</span>');
 $('#guessreal').hidden=$('#guessfake').hidden=true;$('#gamenext').hidden=false;cur=null}
$('#guessreal').onclick=()=>guess(true);$('#guessfake').onclick=()=>guess(false);$('#gamenext').onclick=nextQ;nextQ();
// Ask the law: one Savant pass over 11 whole titles + constitution +
// checked 63-town evidence, exact-quote check by code, then Snap scores
// only the verified quotes. Examples cross titles on purpose.
const EXAMPLES=["Can a town set its own parking fines and speed limits, or does New Jersey law limit them?","How much can a town charge for public records, and what must the clerk do when a request comes in?","How long is a municipal CFO's regular term, and when does tenure protect the CFO from removal?","What notice must a town give before changing its zoning rules, and must the rules be uniform?"];
EXAMPLES.forEach(x=>{const b=document.createElement('button');b.type='button';b.textContent=x;b.onclick=()=>{$('#liveq').value=x;$('#livecode').focus()};$('#exq').append(b)});
// Ask the law, submit and poll: the question is saved on the server and
// this page only checks on it, so a dropped connection, a locked phone or
// a reload cannot lose it. Only the job id is kept on this device -- never
// the access code, never the question.
const ASK_KEY='town-audit-live-question-v1';
let askJob=null,askTimer=null,askPolling=false;
function askSave(id){try{if(id)localStorage.setItem(ASK_KEY,id);else localStorage.removeItem(ASK_KEY)}catch(_){}}
function askStop(){clearTimeout(askTimer);$('#livego').disabled=false}
const ASK_STAGES=[['queued','In line'],['savant','Savant reads the law books'],['checking','Every quote checked word for word'],['snap','Snap scores the verified quotes']];
function askStage(d){const ok=ASK_STAGES.map(x=>x[0]);
 if(d&&ok.includes(d.stage))return d.stage;           // backend stage, when it sends one
 if(d)return (d.status=='queued'||d.waiting_for_capacity)?'queued':'savant';  // older answers
 return (askJob&&askJob.stage)||'queued'}
function askWaiting(d,note){let head,body;const stage=askStage(d);
 if(askJob)askJob.stage=stage;
 if(note=='offline'){head='Connection lost — your question is still saved.';body='We will keep checking for your answer.'}
 else if(note=='resuming'){head='Picking up your saved question.';body='Checking where it has got to.'}
 else if(d&&d.status=='queued'&&typeof d.ahead=='number'&&d.position){
  head=d.ahead===0?'Your question is next.':d.ahead===1?'One question is ahead of yours.':d.ahead+' questions are ahead of yours.';
  body='You are number '+d.position+' in line. One question at a time — each one reads the whole municipal-law core.'}
 else if(d&&d.waiting_for_capacity){head='Another large request is finishing first.';
  body='Yours is saved and will start on its own. You do not need to ask again.'}
 else if(stage=='checking'){head='Checking every quote word for word.';body='Ordinary code drops anything that is not exact.'}
 else if(stage=='snap'){head='Snap is scoring the verified quotes.';body='Only quotes that passed the word-for-word check get a score.'}
 else if(stage=='queued'){head='Your question is in line.';body='One question at a time — each one reads the whole municipal-law core.'}
 else{head='Savant is reading the law books now.';body='11 whole titles, the constitution and the checked 63-town evidence, all together.'}
 const at=ASK_STAGES.findIndex(x=>x[0]==stage);
 $('#askout').innerHTML='<p role="status" style="font-weight:850"><b><span class="spin">§</span> '+esc(head)+'</b> '+esc(body)+'</p>'+
  '<div class="askstages">'+ASK_STAGES.map((x,n)=>`<div class="askstage${n<at?' done':n==at?' on':''}"${n==at?' aria-current="step"':''}><i>${n<at?'✓':n+1}</i>${x[1]}</div>`).join('')+'</div>'+
  '<p style="font-weight:800;opacity:.85">Real stages, no made-up percentage. Your question is saved: leave or lock your phone, and we will pick it up again.</p>'}
function askDone(d){askStop();
 // Keep the id, so a reload still shows this answer; a saved answer with
 // no job behind it clears any older id instead of reviving it.
 askSave(d.job_id||null);askJob=d.job_id?{id:d.job_id}:null;
 const quotes=d.quotes||[],snap=d.snap||null,
  scored=quotes.some(x=>typeof x.support=='number'&&isFinite(x.support)),
  tok=d.usage&&d.usage.prompt_tokens?Number(d.usage.prompt_tokens):0;
 const meter=x=>{if(!(typeof x.support=='number'&&isFinite(x.support)))return '';
  const pc=Math.round(Math.min(1,Math.max(0,x.support))*100);
  return `<div class="snapmeter"><span>Snap support</span><div class="track" role="meter" aria-label="Snap support score" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pc}"><div class="fill" style="width:${pc}%"></div></div><span>${pc}%</span></div>`};
 $('#askout').innerHTML='<div class="card" style="color:var(--ink)">'+
  (d.cached?'<p class="muted" style="font-weight:800"><b>This exact question was already answered,</b> so here is that checked answer — no new reading was needed.</p>':'')+
  '<p style="font-size:18px;line-height:1.55;white-space:pre-wrap">'+esc(d.answer||'')+'</p>'+
  quotes.map(x=>`<div class="side townb"><b>${esc(x.source||'Evidence')} · exact quote</b>“${esc(x.quote)}”${meter(x)}</div>`).join('')+
  (scored?'<p class="muted" style="font-size:13px">Snap support is <a class="subq" href="https://subq.ai">SubQ Snap</a>\'s judgment of how well a quote supports the answer — not a truth score. The word-for-word check is what let the quote through.</p>':'')+
  (snap&&snap.status=='unavailable'?'<p class="muted" style="font-size:13px"><a class="subq" href="https://subq.ai">SubQ Snap</a> scoring was unavailable, so the quotes are shown without a support score.</p>':'')+
  `<p class="muted" style="font-weight:800"><a class="subq" href="https://subq.ai">SubQ Savant</a> ${tok?'read '+tok.toLocaleString('en-US')+' tokens (actual)':'read the law books'} · ${quotes.length} quote${quotes.length==1?'':'s'} verified word for word · ${d.dropped||0} dropped${snap&&snap.status=='scored'?' · <a class="subq" href="https://subq.ai">SubQ Snap</a> scored the verified quotes':''}</p></div>`}
function askFail(m){askStop();askJob=null;askSave(null);
 $('#askout').innerHTML='<div role="alert" style="font-weight:850"><b>That question did not finish.</b><p>'+esc(m)+'</p></div>'}
async function askFetch(path,body){const stop=new AbortController(),timer=setTimeout(()=>stop.abort(),20000);
 try{const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:stop.signal});
  let d=null;try{d=await r.json()}catch(_){} return d}
 finally{clearTimeout(timer)}}
function askSchedule(ms){clearTimeout(askTimer);askTimer=setTimeout(askPoll,ms)}
async function askPoll(){if(!askJob||askPolling)return;askPolling=true;let d=null;
 try{d=await askFetch('/api/live-ask-status',{job_id:askJob.id})}
 catch(_){askPolling=false;if(askJob){askWaiting(null,'offline');askSchedule(8000)}return}
 askPolling=false;if(!askJob)return;
 if(!d){askWaiting(null,'offline');askSchedule(10000);return}
 if(d.status=='done'&&typeof d.answer=='string')return askDone(d);
 if(d.status=='failed')return askFail(d.error||'Please try again.');
 if(d.status=='queued'||d.status=='running'){$('#livego').disabled=true;askWaiting(d);askSchedule(5000);return}
 askFail(typeof d.error=='string'&&d.error.length<300?d.error:'We could not find that question any more. Please ask it again.')}
async function askSubmit(){
 const q=$('#liveq').value.trim(),code=$('#livecode').value.trim(),out=$('#askout');
 if(!q){out.innerHTML='<b>Type a question first.</b>';return}
 if(!code){out.innerHTML='<b>Enter your access code.</b>';return}
 $('#livego').disabled=true;clearTimeout(askTimer);
 out.innerHTML='<p role="status" style="font-weight:850"><b>Saving your question…</b></p>';
 let d=null;
 try{d=await askFetch('/api/live-ask',{question:q,code})}
 catch(_){askStop();out.innerHTML='<b>Your question could not be sent.</b> Check your connection and try again.';return}
 if(!d||(d.error&&!(typeof d.error=='string'&&d.error.length<300))){askStop();out.innerHTML='<b>Live questions are not available right now.</b> Please try again later.';return}
 if(d.error){askStop();out.innerHTML='<b>'+esc(d.error)+'</b>';return}
 if(d.status=='done'&&typeof d.answer=='string')return askDone(d);
 if(!d.job_id){askStop();out.innerHTML='<b>Live questions are not available right now.</b> Please try again later.';return}
 askJob={id:d.job_id};askSave(d.job_id);
 askWaiting(d);askSchedule(3000)}
$('#livego').onclick=askSubmit;
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&askJob&&$('#livego').disabled)askPoll()});
(function(){let id=null;try{id=localStorage.getItem(ASK_KEY)}catch(_){}
 if(!id||!/^[0-9a-f-]{36}$/i.test(id))return;
 askJob={id};$('#livego').disabled=true;askWaiting(null,'resuming');askPoll()})();

// Plan a whole-state question: a preview, never a live answer. The law
// map and planner.js load only when the preview is opened; if either is
// not on the shelf, the preview says so and live questions are
// unaffected. Contract: window.TownPlanner.plan(map, question) -- the
// part size lives in planner.js alone, so the page cannot drift from it.
let plannerLoad=null,atlasData=null;
const planTok=n=>{n=Number(n)||0;return n>=1e6?'~'+(n/1e6).toFixed(2)+'M':n>=1000?'~'+Math.round(n/1000)+'k':'~'+n};
function plannerMissing(){$('#planout').innerHTML='<p class="muted" style="font-weight:800">The law map is not on this shelf yet, so the preview cannot draft a list here. Live questions are unaffected — they read the 11-title core.</p>'}
function loadPlanner(){if(plannerLoad)return plannerLoad;
 plannerLoad=(async()=>{
  if(!(window.TownPlanner&&window.TownPlanner.plan))await new Promise((res,rej)=>{
   const t=document.createElement('script');t.src='planner.js';t.onload=res;t.onerror=rej;document.head.append(t)});
  const r=await fetch('law-atlas.json');if(!r.ok)throw new Error('atlas');
  atlasData=await r.json();
  if(!(window.TownPlanner&&window.TownPlanner.plan))throw new Error('planner')})();
 plannerLoad.catch(()=>{plannerLoad=null});
 return plannerLoad}
const planName=x=>x.title=='Constitution'?'The constitution':'Title '+esc(x.title)+(x.name?' · '+esc(x.name):'');
function planRow(x,tag){const whole=x.title=='Constitution'?'whole constitution, 11 articles':'whole title'+(x.sections?', '+Number(x.sections).toLocaleString('en-US')+' section citations':'');
 return `<div class="planrow"><span class="plantag">${tag}</span><b>${planName(x)}</b> — ${whole} · ${planTok(x.est_tokens)} tokens, estimated${(x.why||[]).length?`<small>Why: ${(x.why||[]).map(esc).join(' · ')}</small>`:''}</div>`}
function renderPlan(pl){
 const sel=pl.selected||[],clo=pl.closure||[],trip=pl.tripwires||[],parts=pl.shards||[],cov=pl.coverage||{};
 const hits=h=>esc(h??0)+' matching heading'+(Number(h)==1?'':'s');
 $('#planout').innerHTML=
  `<p style="font-weight:900;font-size:18px">${parts.length>1?'Too big for one read — '+parts.length+' big parts.':'Fits in one big read.'} ${planTok(pl.total_est_tokens)} tokens, estimated. <span class="muted">A preview of the whole-state design.</span></p>`+
  ((pl.question_terms||[]).length?`<p class="muted" style="font-weight:800">Words the rules listened for: ${(pl.question_terms||[]).map(esc).join(' · ')}</p>`:'')+
  '<h3>Whole books picked — never snippets</h3>'+(sel.length?sel.map(x=>planRow(x,'PICKED')).join(''):'<p class="muted">No book matched strongly enough. Try naming the topic — parking, zoning, records.</p>')+
  '<h3>Pulled in by cross-references</h3>'+(clo.length?clo.map(x=>planRow(x,'PULLED IN')).join(''):'<p class="muted">No extra books pulled in.</p>')+
  '<h3>Also worth a look</h3>'+(trip.length?trip.map(x=>`<div class="planrow"><span class="plantag">CHECK</span><b>${planName(x)}</b> — ${hits(x.hits)}<small>Checked, not read whole. A human or a second read decides if it belongs.</small></div>`).join(''):'<p class="muted">No matches in the books left out.</p>')+
  (parts.length>1?'<h3>The big parts</h3>'+parts.map((x,n)=>`<div class="planrow"><b>Part ${n+1}</b> — ${(x.titles||[]).map(t=>t=='Constitution'?'the constitution':'Title '+esc(t)).join(', ')} · ${planTok(x.est_tokens)} tokens, estimated</div>`).join(''):'')+
  `<p style="font-weight:900">Coverage receipt: ${cov.read_titles??sel.length+clo.length} books read whole · ${cov.scanned_titles??'the rest'} checked for matches · ${cov.skipped_titles??pl.skipped_count??0} skipped, of 69 titles and the constitution.</p>`+
  `<p class="muted" style="font-size:13px">${esc(pl.estimate_note||'')} Section citations are counted where a citation starts a line in the official file — a count of these files, not an official total. The rules match section headings, which do not carry every section, so a book can be missed; that is why the books left out are named above.</p>`+
  '<p class="muted" style="font-weight:800">Drafted by plain, repeatable rules. <a class="subq" href="https://subq.ai">SubQ Snap</a> helping choose, and <a class="subq" href="https://subq.ai">SubQ Savant</a> reading the list, are the design — not this preview.</p>'}
async function draftPlan(){const q=$('#planq').value.trim();
 if(!q){$('#planout').innerHTML='<p><b>Type a question first.</b></p>';return}
 $('#planout').innerHTML='<p class="muted" style="font-weight:800">Unfolding the law map…</p>';
 try{await loadPlanner()}catch(_){return plannerMissing()}
 try{renderPlan(window.TownPlanner.plan(atlasData,q))}
 catch(_){$('#planout').innerHTML='<p class="muted" style="font-weight:800">The preview could not draft a list for that question. Live questions are unaffected.</p>'}}
$('#plannerbox').addEventListener('toggle',e=>{if(e.target.open&&!atlasData)
 loadPlanner().then(()=>{if(!$('#planout').innerHTML)$('#planout').innerHTML='<p class="muted" style="font-weight:800">Law map ready. Draft away.</p>'}).catch(plannerMissing)});
$('#planform').onsubmit=e=>{e.preventDefault();draftPlan()};
