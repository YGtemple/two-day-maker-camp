/* 本地课程控制器。无 fetch、ESM、CDN、服务器或账户依赖。 */
(() => {
'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const pages=window.CAMP_SCREENS, sections=window.CAMP_SECTIONS;
const stage=$('#stage'); let index=0,cleanups=[],toastId;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const asset=name=>'assets/'+name+'.png';
const img=(name,cls='',alt='')=>`<img src="${asset(name)}" alt="${esc(alt)}" class="${cls}" loading="eager" draggable="false">`;
const rowList=items=>`<div class="line-list">${items.map(x=>`<div class="line-item"><strong>${esc(x[0])}</strong><p>${esc(x[1])}</p></div>`).join('')}</div>`;
const taskList=items=>`<div class="task-list">${items.map((x,i)=>`<div class="task-row"><span class="counter">${String(i+1).padStart(2,'0')}</span><div><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div></div>`).join('')}</div>`;
const challenges=p=>p.base?`<div class="challenge-pair"><div class="challenge"><span class="challenge-label">基础闯关 · 做到就通过</span><p>${esc(p.base)}</p></div>${p.stretch?`<div class="challenge stretch"><span class="challenge-label">进阶挑战 · 自愿选择</span><p>${esc(p.stretch)}</p></div>`:''}</div>`:'';
const code=txt=>`<div class="code-pane"><div class="code-top"><i></i><i></i><i></i><span>index.html · UTF-8</span></div><pre><code>${esc(txt)}</code></pre></div>`;
const reveal=p=>`<button class="reveal-button" id="reveal" aria-expanded="false" aria-controls="answer">先想一想，再揭晓 ↓</button><div class="answer" id="answer" hidden>${esc(p.answer)}</div>`;
const commonMeta=p=>`<div class="screen-meta"><span class="section-marker"></span><span>${sections[p.sec].mark}</span><span class="chapter-label">${esc(sections[p.sec].name)}</span></div>`;
const lessonTop=p=>`${commonMeta(p)}<h1>${esc(p.title)}</h1><p class="lead">${esc(p.lead)}</p>`;
const sampleNotice=()=>'<p class="sample-notice"><strong>可替换技术演示</strong><span>作品主题由孩子自选；角色、内容与规则都可以换。</span></p>';
function comparisonLesson(p){
 const figures=p.items.map(x=>`<figure class="comparison-figure">${x[2]?img(x[2],'comparison-image',`${x[0]}：${x[1]}`):''}<figcaption><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></figcaption></figure>`).join('');
 return `<div class="visual-lesson"><div class="visual-comparison visual-${esc(p.kind)}" style="--comparison-count:${Math.max(1,Math.min(3,p.items.length))}">${figures}</div>${challenges(p)}</div>`;
}
function bodyFor(p){
 switch(p.kind){
 case 'cameraLab':case 'visualLab':case 'storyLab':return window.CAMP_FILM_MODELS.render(p);
  case 'shots':case 'composition':return comparisonLesson(p);
 case 'mission':case 'safety':return `<div class="mission-layout">${rowList(p.items)}<div class="mission-visual">${img(p.icon||'robot')}<span class="mission-number">${p.sec==='web'?'01':p.sec==='game'?'02':p.sec==='film'?'03':'04'}</span></div></div>`;
 case 'map':return `<div class="map-grid">${p.items.map((x,i)=>`<article class="map-stop"><span class="num">0${i+1}</span>${x[2]?img(x[2]):''}<h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></article>`).join('')}</div>`;
 case 'statement':return `<div class="statement-grid">${p.items.map((x,i)=>`<section class="statement"><div class="giant">0${i+1}</div><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></section>`).join('')}</div>`;
 case 'roles':return `<div class="role-grid">${p.items.map((x,i)=>`<article class="role">${img(x[2]||['rocket','planet','tools','technologist'][i%4])}<h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></article>`).join('')}</div>`;
 case 'rotation':return `<table class="rotation-table"><tbody>${p.items.map(x=>`<tr><th scope="row">${esc(x[0])}</th><td>${esc(x[1])}</td></tr>`).join('')}</tbody></table><p class="rotation-note">甲、乙、丙、丁换成小队昵称。双人一机：操作与记录，每20分钟换手。</p>`;
 case 'flow':return `<div class="flow-line">${p.items.map((x,i)=>`<div class="flow-step"><span class="step-dot">${i+1}</span><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div>`).join('')}</div>${p.tail?`<p class="tail-message">${esc(p.tail)}</p>`:''}${p.base?challenges(p):''}`;
 case 'stars':return `<div class="star-grid">${p.items.map(x=>`<div><span class="star-symbol" aria-hidden="true">✦</span><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div>`).join('')}</div><p class="rotation-note">每次点星，要说出“谁，做了什么”。</p>`;
 case 'timeline':return `<div class="timeline">${p.items.map(x=>`<div class="timeline-row ${x[1]==='休息'?'rest':''}"><time>${esc(x[0])}</time><strong>${esc(x[1])}</strong><span>${esc(x[2])}</span></div>`).join('')}</div>`;
 case 'palette':return `<div class="palette-grid">${p.items.map(x=>{let c=x[1].split('|');return `<div><div class="palette-sample" style="background:${c[0]};color:${c[2]}"><h3>${esc(x[0])}</h3><span style="background:${c[1]};color:${c[0]}">出发，去创作</span></div><div class="swatch-line">${c.map(v=>`<i style="background:${v}"></i>`).join('')}</div><p class="palette-title">背景 / 强调 / 文字</p></div>`}).join('')}</div>`;
 case 'path':return `<div class="path-layout"><div><div class="path-tree">${p.items.map((x,i)=>`<span class="file ${i?'indent':'root'}">${i?'└ ':''}${esc(x[0])}</span><p class="path-caption">${esc(x[1])}</p>`).join('')}</div>${p.code?`<div style="margin-top:15px">${code(p.code)}</div>`:''}</div>${challenges(p)}</div>`;
 case 'code':return `<div class="code-layout">${code(p.code)}${challenges(p)}</div>`;
 case 'task':return `<div class="two-col ${p.sec==='film'&&p.items.length===4?'film-four-step':''}">${taskList(p.items)}${challenges(p)}</div>`;
 case 'quiz':return `${p.items.length?`<div class="quiz-options">${p.items.map((x,i)=>`<button class="quiz-option" aria-pressed="false" data-choice="${i}"><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></button>`).join('')}</div>`:''}${p.question?`<p class="quiz-question">${esc(p.question)}</p>`:''}${reveal(p)}`;
 case 'bug':return `<div class="bug-layout"><div>${p.code?code(p.code):'<div class="bug-mark" aria-hidden="true">?!</div>'}${p.items.length?`<div class="bug-head">${p.items.map(x=>`<p><strong>${esc(x[0])}：</strong>${esc(x[1])}</p>`).join('')}</div>`:''}${reveal(p)}</div>${challenges(p)}</div>`;
 case 'check':return `<div class="check-grid">${p.items.map(x=>`<div class="check-item"><span class="check-box" aria-hidden="true">✓</span><div><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div></div>`).join('')}</div>${p.base?`<p class="rotation-note"><strong>完成标准：</strong>${esc(p.base)}</p>`:''}`;
 case 'share':return `<div class="two-col">${taskList(p.items)}${p.base?challenges(p):`<div class="mission-visual">${img('technologist')}</div>`}</div>`;
 case 'break':return `<div class="break-layout"><div><div class="break-time">10<span style="color:var(--orange)">:</span>00</div><p class="break-label">SAVE / STAND UP / LOOK FAR</p><button class="primary break-action" id="break-start">开始10分钟休息</button></div>${taskList(p.items)}</div>`;
 case 'themes':case 'choices':return `<div class="map-grid" style="grid-template-columns:repeat(3,1fr)">${p.items.map((x,i)=>`<article class="map-stop"><span class="num">0${i+1}</span>${x[2]?img(x[2]):''}<h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></article>`).join('')}</div>`;
 case 'scratch':return `<div class="two-col"><div class="scratch-diagram"><div class="scratch-zone"><strong>积木区</strong><div class="scratch-mini-block"></div><div class="scratch-mini-block" style="background:#B98216"></div><div class="scratch-mini-block" style="background:#AF5A26"></div><small>运动 / 控制 / 变量</small></div><div class="scratch-zone"><strong>脚本区</strong><div class="scratch-block event">当绿旗被点击</div><div class="scratch-block control">重复执行</div><div class="scratch-block motion">将 x 坐标增加 8</div></div><div><div class="scratch-stage">${img('cat')}</div><div class="sprite-strip">角色区：篮子 · 苹果</div></div></div>${rowList(p.items)}</div><p class="block-footnote">原创工作区示意，实际位置以老师现场演示为准。</p>`;
 case 'coord':return `<div class="coord-layout"><div class="coordinate-plane"><div class="axis-x"></div><div class="axis-y"></div><span class="coord-label coord-center">(0,0)</span><span class="coord-label coord-x">x →</span><span class="coord-label coord-y">y ↑</span><span class="coord-apple" aria-label="苹果">●</span><div class="coord-basket" title="篮子在y=-140附近"></div><span class="coord-label" style="left:12px;top:12px">-240 ≤ x ≤ 240</span><span class="coord-label" style="left:12px;bottom:12px">-180 ≤ y ≤ 180</span></div>${rowList(p.items)}</div>`;
 case 'blocks':return `<div class="block-layout"><div><div class="block-stack">${p.items.map(x=>`<div class="scratch-block ${x[0]}">${esc(x[1])}</div>`).join('')}</div><p class="block-footnote">积木逻辑示意：缩进表示放进“如果/重复执行”内部；在Scratch里拖入相应槽位。</p></div>${challenges(p)}</div>`;
 case 'game':return `<div class="game-layout"><div id="game-area"><div class="game-board"><div class="game-status"><span>得分 <b id="game-score">0</b> / 10</span><span id="game-message">准备好了吗？</span><span>生命 <b id="game-lives">3</b></span></div><canvas id="game-canvas" width="620" height="300" tabindex="0" aria-label="接水果游戏。聚焦后使用左右方向键移动篮子，空格暂停。接到10分胜利，漏接3次结束。"></canvas></div><div class="game-controls"><button id="game-left" aria-label="向左移动">←</button><button id="game-start" class="primary">开始游戏</button><button id="game-reset">重置</button><button id="game-right" aria-label="向右移动">→</button></div></div><div class="game-instructions">${sampleNotice()}<strong>接住它，得分＋1。</strong><p>左右移动篮子。<br>漏掉一个，生命－1。<br>得分10胜利，生命0结束。</p><p class="game-hint">先点“开始游戏”，游戏会获得焦点。空格暂停；点击课堂空白处，再用方向键翻页。HTML教学演示，非Scratch导出。</p></div></div>`;
 case 'story':return `<div class="statement-grid" style="grid-template-columns:repeat(${p.items.length},1fr)">${p.items.map((x,i)=>`<div class="statement"><div class="giant">${['WHO','WANT','END','RESULT'][i]||i+1}</div><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div>`).join('')}</div>${p.base?`<p class="rotation-note"><strong>基础：</strong>${esc(p.base)}<br><strong>挑战：</strong>${esc(p.stretch)}</p>`:''}`;
 case 'editing':if(p.items.length!==5)return `<div class="two-col">${taskList(p.items)}${challenges(p)}</div>`;
 case 'storyboard':return `<div class="storyboard">${p.items.map((x,i)=>`<div class="story-frame"><div class="frame-art"><div class="storyboard-placeholder"><strong>自选画面</strong><span>主体 · 动作 · 景别</span></div></div><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div>`).join('')}</div><div class="timeline-ruler"><span>0秒</span><span>3秒</span><span>6秒</span><span>9秒</span><span>12秒</span><span>15秒</span></div><p class="rotation-note">可替换技术演示，作品主题由孩子自选。示范练习：5个镜头 × 3秒，素材可按需要裁剪。</p>`;
 case 'prompt':return `<div class="prompt-layout"><div><blockquote class="prompt-quote">${esc(p.prompt)}</blockquote><p class="prompt-question">${esc(p.question)}</p></div><div class="prompt-illustration">${img('cat')}<span class="prompt-note">OpenMoji示意 · 非AI实际生成结果</span></div></div>`;
 case 'prompts':return `<div class="prompt-compare">${p.items.map((x,i)=>`<div class="prompt-column"><div class="prompt-n">VERSION 0${i+1}</div><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div>`).join('')}</div><p class="prompt-warning">描述更清楚有助沟通，AI仍会出错。对照目标检查，再决定改哪里。</p>${p.question?`<p class="quiz-question">${esc(p.question)}</p>`:''}${reveal(p)}`;
 case 'film':return `<div class="film-player"><div><div class="film-scene" id="film-scene">${img('cat')}<span class="little-star">✦</span>${img('child','film-friend')}<span class="film-caption" id="film-caption">小猫发现一颗迷路的星星。</span></div><div class="film-progress">${[0,1,2,3,4].map(i=>`<span data-frame="${i}"></span>`).join('')}</div><div class="film-status" id="film-status">00:00 / 00:15 · 镜头1 / 5</div><div class="film-play-actions"><button class="primary" id="film-play">播放15秒</button><button id="film-restart" class="secondary">重新开始</button></div><p class="film-label">本地图标分镜示例 · 每格3秒 · 非AI生成成片</p></div><div class="film-lesson">${sampleNotice()}<h3>一个镜头，<br>只说一件事。</h3><p id="film-detail">发现 → 困难 → 帮助 → 行动 → 结果</p><p>孩子做分镜与检查，老师在合规工具中提交AI生成。</p></div></div>`;
 case 'road':return `<div class="roadshow">${p.items.map(x=>`<div class="road-part"><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div>`).join('')}</div>`;
 case 'awards':return `<div class="award-list">${p.items.map(x=>`<div class="award-item"><span class="award-star" aria-hidden="true">✦</span><div><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div></div>`).join('')}</div>`;
 case 'evaluation':return `<table class="evaluation-table"><thead><tr><th>我练习的能力</th><th>我的自评</th><th>老师评价</th></tr></thead><tbody>${p.items.map((x,i)=>`<tr><td>${esc(x[0])}<small style="display:block;font-weight:normal;font-size:15px;color:var(--muted);margin-top:5px">${esc(x[1])}</small></td>${['self','teacher'].map(w=>`<td><div class="star-choice" data-group="${w}-${i}">${[1,2,3].map(n=>`<button data-rating="${n}" aria-label="${esc(x[0])}${w==='self'?'自评':'老师评价'}${n}颗星" aria-pressed="false">☆</button>`).join('')}</div></td>`).join('')}</tr>`).join('')}</tbody></table><p class="evaluation-note">每项3颗星，以具体行为为证据。不公开排名，不记录个人资料。完整表格见“工具 → 打印”。</p>`;
 case 'scripts':return `<div class="scripts-list">${p.items.map(x=>`<div class="script-line"><span>${esc(x[0])}</span><p>“${esc(x[1])}”</p></div>`).join('')}</div>`;
 case 'materials':case 'emergency':return `<div class="emergency-grid">${p.items.map(x=>`<div class="emergency-item"><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div>`).join('')}</div>`;
 case 'demoWeb':return p.mode==='edit'?`<div class="editor-layout"><div class="editor-wrap"><label class="sr-only" for="code-editor">修改网页代码</label><textarea id="code-editor" spellcheck="false" aria-label="网页HTML代码"></textarea><div class="editor-controls"><button id="run-code" class="primary">运行预览 →</button><button id="reset-code" class="secondary">恢复示例</button></div><p class="editor-note">可替换技术演示，作品主题由孩子自选。仅允许教学标签与按钮变色；不联网、不读取本机文件、不保留输入。</p></div><div class="browser"><div class="browser-chrome"><i></i><i></i><i></i><span>本地安全预览 / preview</span></div><iframe id="web-preview" title="网页运行预览" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe></div></div>`:`<div class="demo-view"><div class="browser"><div class="browser-chrome"><i></i><i></i><i></i><span>星球小队 · 可替换示范 / index.html</span></div><iframe id="web-preview" title="可点击的网页成品示例" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe></div><div class="demo-callout"><span class="big-arrow" aria-hidden="true">↖</span>找到大标题、介绍、图片。<br>再点一下“点亮太空站”。<p class="muted">可替换技术演示，作品主题由孩子自选。点击仅发生在隔离的本地示例中。</p></div></div>`;
 default:return rowList(p.items);
 }
}
function render(){
 cleanups.forEach(f=>f());cleanups=[];
 const p=pages[index];stage.style.setProperty('--section-color',sections[p.sec].color);
 if(p.kind==='hero')stage.innerHTML=`<article class="hero"><div class="hero-copy">${commonMeta(p)}<h1>${esc(p.title)}</h1><p class="subtitle">${esc(p.subtitle)}</p><p class="cover-line">${esc(p.lead)}</p><p class="cover-choice-note">从你喜欢的事情出发，<br>把想法做成自己的作品。</p><div class="cover-bottom"><span>8–15岁 · 按能力选任务</span><span>4人一组 · 两天12小时</span></div><button class="launch" id="launch">开始第一场任务 →</button></div><section class="cover-visual" aria-label="看看三种创作方式"><div class="cover-visual-head"><span class="cover-live">CREATOR CLUB · READY</span><span class="cover-sticker">想法不设限</span></div><div class="cover-demo"><span class="cover-work-kicker">01 / MAKE A WEBSITE</span>${img('laptop','cover-work-image','网页创作示意')}<h2 class="cover-work-title">把喜欢的，做成网页。</h2><p class="cover-work-description" aria-live="polite">写介绍、放图片，再让按钮动起来。</p></div><div class="cover-work-options" role="group" aria-label="切换作品示意"><button type="button" data-cover-work="web" aria-pressed="true">01 网页</button><button type="button" data-cover-work="game" aria-pressed="false">02 游戏</button><button type="button" data-cover-work="film" aria-pressed="false">03 短片</button></div><p class="cover-sample-caption">点击换一种作品 · 图标仅作示意，题材由你决定</p></section></article>`;
 else if(p.kind==='closing')stage.innerHTML=`<article class="closing">${commonMeta(p)}<h1>${esc(p.title)}</h1><p class="lead">${esc(p.lead)}</p><div class="closing-outputs">${p.items.map(x=>`<div><strong>${esc(x[0])}</strong><span>${esc(x[1])}</span></div>`).join('')}</div></article>`;
 else stage.innerHTML=`<article class="screen" data-kind="${p.kind}" data-screen="${index+1}">${lessonTop(p)}<div class="screen-content">${bodyFor(p)}</div>${p.time?`<div class="time-tag">${esc(p.time)}</div>`:''}</article>`;
 stage.scrollTop=0;
 $('#page-number').textContent=index+1;$('#page-total').textContent=pages.length;
 $('#course-progress-bar').style.width=`${((index+1)/pages.length*100).toFixed(2)}%`;
 $('#prev').disabled=index===0;$('#next').disabled=index===pages.length-1;
 $('#current-time').textContent=p.time||sections[p.sec].name;
 $('#notes-list').innerHTML=p.notes.map(n=>`<li>${esc(n)}</li>`).join('');
 $$('.chapter-nav button').forEach(b=>{const active=b.dataset.sec===p.sec;b.classList.toggle('active',active);b.setAttribute('aria-current',active?'step':'false')});
 document.title=`${index+1}/${pages.length} · ${p.title} · 两天造物营`;
 bindPage(p);
}
function goTo(n,{updateHash=true,focus=false}={}){
 const v=Math.max(0,Math.min(pages.length-1,Math.floor(Number(n)||0)));index=v;
 try{localStorage.setItem('makerCamp.lastScreen.v1',String(index))}catch{}
 if(updateHash){try{history.replaceState(null,'',`#screen/${index+1}`)}catch{location.hash=`screen/${index+1}`}}
 render();if(focus)stage.focus({preventScroll:true});return index;
}
function toast(message){clearTimeout(toastId);$('#toast').textContent=message;$('#toast').classList.add('show');toastId=setTimeout(()=>$('#toast').classList.remove('show'),2600)}
function openDialog(id){const d=$(id);if(!d.open)d.showModal()}
function setNotes(open){$('#teacher-notes').hidden=!open;document.body.classList.toggle('notes-open',open);$('#notes-toggle').setAttribute('aria-expanded',String(open))}
function directory(query=''){
 const q=query.trim().toLowerCase();const grouped=[];
 for(const [key,s] of Object.entries(sections)){
  const found=pages.map((p,i)=>({...p,index:i})).filter(p=>p.sec===key&&(!q||(p.title+' '+p.lead+' '+p.items.flat().join(' ')).toLowerCase().includes(q)));
  if(found.length)grouped.push(`<section class="directory-group"><h3>${esc(s.name)} <small style="font-weight:normal;color:var(--muted);font-size:12px">${found.length}屏</small></h3><div class="directory-pages">${found.map(p=>`<button data-goto="${p.index}" class="${p.index===index?'current':''}"><span>${String(p.index+1).padStart(3,'0')}</span>${esc(p.title)}</button>`).join('')}</div></section>`)
 }
 $('#directory-list').innerHTML=grouped.join('')||'<p class="muted">没有找到。试试“得分”“提示词”或“路演”。</p>';
 $$('#directory-list [data-goto]').forEach(b=>b.onclick=()=>{$('#directory-dialog').close();goTo(b.dataset.goto,{focus:true})});
}
const starter=`<!doctype html>\n<html lang="zh-CN">\n<meta charset="UTF-8">\n<title>星球小队</title>\n<body style="background:#101D35;color:#F3F1E9;\n font-family:sans-serif;padding:24px">\n<h1>欢迎来到我们的太空站</h1>\n<p>四个人，一起探索。</p>\n<img src="images/earth.jpg" alt="地球" width="125">\n<p><button style="background:#85C8B5;color:#101D35;padding:12px;\n border:0;border-radius:6px;cursor:pointer"\n onclick="this.style.background='#F4C95D'">\n 点亮太空站</button></p>\n</body>\n</html>`;
function previewSource(input){
 // 教学白名单 + CSP + 唯一sandbox能力。允许本地data图，不允许外部URL、任意脚本或导航。
 const parsed=new DOMParser().parseFromString(input,'text/html');
 const allowed=new Set(['HTML','HEAD','BODY','TITLE','H1','H2','H3','H4','P','IMG','BUTTON','DIV','SPAN','BR','STRONG','EM','B','I','UL','OL','LI','STYLE']);
 const all=[...parsed.querySelectorAll('*')];
 for(const el of all){
  if(!allowed.has(el.tagName)){el.remove();continue}
  for(const attr of [...el.attributes]){
   const name=attr.name.toLowerCase(), val=attr.value;
   if(name==='onclick'){
    if(el.tagName!=='BUTTON'||!/^this\.style\.(background|backgroundColor)\s*=\s*['"]#[0-9a-fA-F]{3,8}['"]\s*;?\s*$/.test(val))el.removeAttribute(attr.name);
   }else if(name.startsWith('on')||!['style','class','id','lang','alt','width','height','src','type'].includes(name))el.removeAttribute(attr.name);
  }
  if(el.tagName==='IMG'){
   const src=el.getAttribute('src')||'';
   if(src==='images/earth.jpg'||src==='assets/earth.jpg')el.setAttribute('src',window.CAMP_EARTH_DATA||'');
   else if(!/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(src))el.removeAttribute('src');
  }
  if(el.tagName==='BUTTON')el.setAttribute('type','button');
 }
 const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
 const bodyAttrs=[...parsed.body.attributes].map(a=>' '+a.name+'="'+esc(a.value)+'"').join('');
  return '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><meta name="referrer" content="no-referrer"><style>body{margin:0;padding:24px;background:#FFFDF8;color:#182A36;font-family:sans-serif}h1{font-size:27px;line-height:1.4}p{font-size:18px;line-height:1.6}img{max-width:100%;height:auto}button{font-size:17px;color:#101D35;background:#85C8B5}</style><title>本地安全预览</title></head><body'+bodyAttrs+'>'+parsed.body.innerHTML+'</body></html>';
}
function bindPage(p){
 $('#launch')?.addEventListener('click',()=>goTo(index+1));
 const coverWorks={web:['laptop','01 / MAKE A WEBSITE','把喜欢的，做成网页。','写介绍、放图片，再让按钮动起来。'],game:['game','02 / MAKE A GAME','定规则，做一个能玩的游戏。','换角色、设得分，邀请同伴来试玩。'],film:['movie','03 / TELL YOUR STORY','让你的故事，变成短片。','从一句故事到五个镜头，讲给大家看。']};
 $$('[data-cover-work]').forEach(button=>button.addEventListener('click',()=>{
  const item=coverWorks[button.dataset.coverWork];if(!item)return;
  $$('[data-cover-work]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
  const picture=$('.cover-work-image');picture.src=asset(item[0]);picture.alt=button.textContent.trim()+'创作示意';
  $('.cover-work-kicker').textContent=item[1];$('.cover-work-title').textContent=item[2];$('.cover-work-description').textContent=item[3];
 }));
 $('#reveal')?.addEventListener('click',e=>{const open=$('#answer').hidden;$('#answer').hidden=!open;e.currentTarget.setAttribute('aria-expanded',String(open));e.currentTarget.textContent=open?'收起答案 ↑':'先想一想，再揭晓 ↓'});
 $$('.quiz-option').forEach(b=>b.onclick=()=>{$$('.quiz-option').forEach(x=>x.setAttribute('aria-pressed',String(x===b)))});
 $$('.star-choice button').forEach(b=>b.onclick=()=>{const n=Number(b.dataset.rating);[...b.parentElement.children].forEach((x,i)=>{x.classList.toggle('on',i<n);x.textContent=i<n?'★':'☆';x.setAttribute('aria-pressed',String(i<n))})});
 $('#break-start')?.addEventListener('click',()=>{timer.set(10);timer.start();openDialog('#timer-dialog')});
 if(p.kind==='demoWeb'){
  const frame=$('#web-preview');frame.srcdoc=previewSource(starter);
  if(p.mode==='edit'){
   $('#code-editor').value=starter;
   $('#run-code').onclick=()=>{frame.srcdoc=previewSource($('#code-editor').value);toast('预览已运行。看看你改的地方。')};
   $('#reset-code').onclick=()=>{$('#code-editor').value=starter;frame.srcdoc=previewSource(starter);toast('已恢复本地示例。')};
  }
 }
 if(p.kind==='game')initGame();
 if(p.kind==='film')initFilm();
 if(['cameraLab','visualLab','storyLab'].includes(p.kind))window.CAMP_FILM_MODELS.bind(stage,cleanups);
}
function initGame(){
 const canvas=$('#game-canvas'),ctx=canvas.getContext('2d'),W=620,H=300;
 let x=W/2,ax=90+Math.random()*440,ay=-20,score=0,lives=3,state='ready',left=false,right=false,last=performance.now(),raf=0;
 function appleReset(){ax=25+Math.random()*(W-50);ay=-20}
 function ui(){ $('#game-score').textContent=score;$('#game-lives').textContent=lives;$('#game-message').textContent=({ready:'准备好了吗？',running:'接住水果',paused:'已暂停',won:'10分，胜利！',lost:'再试一次！'})[state];$('#game-start').textContent=state==='running'?'暂停':state==='paused'?'继续':'开始游戏'}
 function draw(){
  ctx.fillStyle='#132D3C';ctx.fillRect(0,0,W,H);ctx.fillStyle='#375565';
  for(let i=0;i<15;i++){ctx.beginPath();ctx.arc((i*97+25)%W,(i*53+21)%220,1.2,0,Math.PI*2);ctx.fill()}
  ctx.strokeStyle='#55776F';ctx.setLineDash([5,8]);ctx.beginPath();ctx.moveTo(0,272);ctx.lineTo(W,272);ctx.stroke();ctx.setLineDash([]);
  ctx.fillStyle='#E87652';ctx.beginPath();ctx.moveTo(x-43,253);ctx.lineTo(x+43,253);ctx.lineTo(x+32,279);ctx.quadraticCurveTo(x,289,x-32,279);ctx.closePath();ctx.fill();ctx.fillStyle='#F1BB88';ctx.fillRect(x-46,248,92,8);
  ctx.fillStyle='#ECBE55';ctx.beginPath();ctx.arc(ax-6,ay,13,0,Math.PI*2);ctx.arc(ax+6,ay,13,0,Math.PI*2);ctx.fill();ctx.strokeStyle='#D4E7AD';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(ax,ay-11);ctx.quadraticCurveTo(ax+1,ay-24,ax+9,ay-23);ctx.stroke();
  if(state!=='running'){ctx.fillStyle='#102334B3';ctx.fillRect(0,0,W,H);ctx.fillStyle='#FFF6D8';ctx.font='bold 29px "Microsoft YaHei", sans-serif';ctx.textAlign='center';ctx.fillText(({ready:'让篮子接住水果',paused:'暂停一下，想想规则',won:'我们赢了！',lost:'这次结束，下次再试！'})[state],W/2,H/2);ctx.font='17px "Microsoft YaHei", sans-serif';ctx.fillStyle='#C1D6D2';ctx.fillText(state==='ready'?'点击开始，再用左右键':state==='paused'?'点继续，或按空格':'点开始重新来一局',W/2,H/2+36)}
 }
 function loop(t){const dt=Math.min((t-last)/1000,.05);last=t;if(state==='running'){
  x=Math.max(45,Math.min(W-45,x+((right?1:0)-(left?1:0))*360*dt));ay+=128*dt;
  if(ay>=234&&ay<272&&Math.abs(ax-x)<53){score++;appleReset();if(score>=10)state='won';ui()}
  else if(ay>H+18){lives--;appleReset();if(lives<=0)state='lost';ui()}
 }draw();raf=requestAnimationFrame(loop)}
 function start(){if(state==='running')state='paused';else if(state==='paused')state='running';else{score=0;lives=3;x=W/2;appleReset();state='running'}ui();canvas.focus({preventScroll:true})}
 $('#game-start').onclick=start;
 $('#game-reset').onclick=()=>{score=0;lives=3;x=W/2;appleReset();state='ready';left=right=false;ui()};
 canvas.onkeydown=e=>{if(['ArrowLeft','ArrowRight',' '].includes(e.key)){e.preventDefault();e.stopPropagation();if(e.key==='ArrowLeft')left=true;if(e.key==='ArrowRight')right=true;if(e.key===' '&&!e.repeat)start()}};
 canvas.onkeyup=e=>{if(e.key==='ArrowLeft')left=false;if(e.key==='ArrowRight')right=false};canvas.onblur=()=>{left=right=false};
 for(const [id,dir] of [['game-left','left'],['game-right','right']]){
  const b=$('#'+id);b.onpointerdown=e=>{e.preventDefault();if(dir==='left')left=true;else right=true;b.setPointerCapture(e.pointerId)};b.onpointerup=b.onpointercancel=()=>{if(dir==='left')left=false;else right=false};
 }
 ui();draw();raf=requestAnimationFrame(loop);cleanups.push(()=>cancelAnimationFrame(raf));
}
function initFilm(){
 let elapsed=0,playing=false,last=0,raf=0;
 const captions=['小猫发现一颗迷路的星星。','星星失去光芒，找不到回家的路。','朋友带来了温暖的灯笼。','他们一起照亮回家的方向。','星星回到天空，向朋友们眨眼。'];
 function update(){const frame=Math.min(4,Math.floor(elapsed/3));$('#film-scene').dataset.frame=String(frame);$('#film-caption').textContent=captions[frame];$('#film-status').textContent=`00:${String(Math.floor(elapsed)).padStart(2,'0')} / 00:15 · 镜头${frame+1} / 5`;$$('.film-progress span').forEach((x,i)=>x.classList.toggle('active',i<=frame));$('#film-scene').classList.toggle('playing',playing);$('#film-play').textContent=playing?'暂停':elapsed>=15?'再播放一次':'播放15秒';$('#film-scene').style.background=['#183846','#34334C','#344F49','#5B453E','#283F51'][frame]}
 function tick(t){if(playing&&last)elapsed=Math.min(15,elapsed+(t-last)/1000);last=t;if(elapsed>=15)playing=false;update();raf=requestAnimationFrame(tick)}
 $('#film-play').onclick=()=>{if(elapsed>=15)elapsed=0;playing=!playing;last=0;update()};$('#film-restart').onclick=()=>{elapsed=0;playing=false;last=0;update()};
 update();raf=requestAnimationFrame(tick);cleanups.push(()=>cancelAnimationFrame(raf));
}
const timer=(()=>{
 let duration=600,remaining=600,running=false,end=0,interval;
 const format=n=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
 function update(){if(running){remaining=Math.max(0,Math.ceil((end-Date.now())/1000));if(!remaining){running=false;clearInterval(interval);$('#timer-announcement').textContent='时间到。先保存，再看看下一步。';toast('时间到。先保存，再看看下一步。')}}$('#timer-face').textContent=format(remaining);$('#timer-label').textContent=(running||remaining!==duration)?format(remaining):'计时';$('#timer-toggle').classList.toggle('running',running);$('#timer-start').textContent=running?'暂停':remaining===duration?'开始':'继续'}
 function set(minutes){duration=Math.max(60,Math.min(10800,Math.round(Number(minutes)||10)*60));remaining=duration;running=false;clearInterval(interval);$('#timer-minutes').value=duration/60;$('#timer-announcement').textContent='';update()}
 function start(){if(running){remaining=Math.max(0,Math.ceil((end-Date.now())/1000));running=false;clearInterval(interval)}else{if(!remaining)remaining=duration;end=Date.now()+remaining*1000;running=true;interval=setInterval(update,200)}update()}
 $('#timer-start').onclick=start;$('#timer-reset').onclick=()=>set($('#timer-minutes').value);$('#timer-minutes').onchange=()=>set($('#timer-minutes').value);$$('[data-minutes]').forEach(b=>b.onclick=()=>set(b.dataset.minutes));update();return{set,start};
})();
// 壳层交互与无障碍键盘。所有动态事件均在当前页重建，无累积监听器。
$('.chapter-nav').innerHTML=Object.entries(sections).map(([k,s])=>`<button data-sec="${k}">${esc(k==='start'?'开营':k==='kit'?'工具箱':s.name.split(' · ')[1])}</button>`).join('');
$$('.chapter-nav button').forEach(b=>b.onclick=()=>goTo(pages.findIndex(p=>p.sec===b.dataset.sec),{focus:true}));
$('#prev').onclick=()=>goTo(index-1,{focus:true});$('#next').onclick=()=>goTo(index+1,{focus:true});
$('#directory').onclick=()=>{directory();openDialog('#directory-dialog');$('#search').focus()};$('#search').oninput=e=>directory(e.target.value);
$('#start-over').onclick=()=>{$('#directory-dialog').close();goTo(0,{focus:true});toast('已回到第一屏。')};
$('#notes-toggle').onclick=()=>setNotes($('#teacher-notes').hidden);$('#close-notes').onclick=()=>{setNotes(false);$('#notes-toggle').focus()};
$('#timer-toggle').onclick=()=>openDialog('#timer-dialog');$('#more').onclick=()=>openDialog('#help-dialog');
$$('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$('#source-toggle').onclick=()=>{$('#help-dialog').close();openDialog('#source-dialog')};
function toggleFocus(){document.body.classList.toggle('is-focused');toast(document.body.classList.contains('is-focused')?'专注授课已开启，按F或Esc退出。':'已回到完整授课视图。')}
$('#focus-toggle').onclick=()=>{$('#help-dialog').close();toggleFocus()};
async function fullscreen(){try{if(document.fullscreenElement)await document.exitFullscreen();else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();else toggleFocus()}catch{toggleFocus()}}
$('#fullscreen').onclick=fullscreen;
window.addEventListener('keydown',e=>{
 if(e.isComposing||e.keyCode===229||e.ctrlKey||e.metaKey||e.altKey)return;
 const t=e.target;if(t&&((t.closest&&t.closest('input,textarea,select,button,a,summary,[contenteditable="true"],#game-area,iframe,.film-model'))||t.isContentEditable))return;
 if($$('dialog').some(d=>d.open))return;
 if(e.key==='Escape'&&document.body.classList.contains('is-focused')){document.body.classList.remove('is-focused');return}
 if(e.key==='ArrowRight'||e.key==='PageDown'||(e.key===' '&&!(t?.closest?.('button,a')))){e.preventDefault();goTo(index+1)}
 if(e.key==='ArrowLeft'||e.key==='PageUp'){e.preventDefault();goTo(index-1)}
 if(e.key.toLowerCase()==='d'){e.preventDefault();directory();openDialog('#directory-dialog')}
 if(e.key.toLowerCase()==='n'){e.preventDefault();setNotes($('#teacher-notes').hidden)}
 if(e.key.toLowerCase()==='f'){e.preventDefault();fullscreen()}
});
window.addEventListener('hashchange',()=>{const n=location.hash.match(/^#screen\/(\d+)$/);if(n)goTo(Number(n[1])-1,{updateHash:false})});
window.__CAMP_QA__={total:pages.length,goTo:n=>goTo(n),getIndex:()=>index,getPage:()=>({index,title:pages[index].title,section:pages[index].sec,notes:[...pages[index].notes]}),getPages:()=>pages.map((p,i)=>({index:i,title:p.title,section:p.sec,kind:p.kind,notes:p.notes.length}))};
let initial=0;const hash=location.hash.match(/^#screen\/(\d+)$/);if(hash)initial=Number(hash[1])-1;else try{initial=Number(localStorage.getItem('makerCamp.lastScreen.v1'))||0}catch{}
goTo(initial);
})();
