/* 离线镜头教学模型：原生HTML控件；OpenMoji仅作可替换主体，不是摄影或AI输出。 */
(function(){
'use strict';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const frames={far:['远景',1,'环境多，主体小：先交代在哪里。'],medium:['中景',3.2,'拉近看动作：周围环境减少，主体的前半部分更醒目。'],close:['近景',5.2,'靠近头部：突出表情或局部，环境和完整动作可能看不见。'],full:['全景',1.65,'进阶：尽量保留主体的完整外形，也看见部分环境。'],detail:['特写',9,'进阶：只保留很小的局部；信息更少，细节更突出。']};
const formats={
 story:{name:'故事',steps:[['谁','谁是主体？'],['想完成什么','只选一件小事。'],['遇到什么小问题','什么还没完成、没弄明白？'],['做了什么','一个具体的尝试或动作。'],['结果怎样','发生了什么变化？']],sentence:'____想____；遇到____；于是____；最后____。'},
 explain:{name:'说明',steps:[['问题','我想让观众弄明白什么？'],['要点','只保留一到两个可看见的证据。'],['结论','用一句话回答开头的问题。']],sentence:'我们想知道____；看到____；所以____。'},
 process:{name:'步骤',steps:[['准备','先需要什么？'],['步骤','先____，再____；只留必要动作。'],['完成','怎样看出这件小事完成了？']],sentence:'先准备____；接着____；最后看到____。'}
};
function buttons(values,attr,selected){return values.map(([key,label])=>`<button type="button" ${attr}="${key}" aria-pressed="${key===selected}">${esc(label)}</button>`).join('');}
function scene(id,{subtitle=false,blocked=false,warm=false,cool=false,flip=false,dim=false}={}){
 return `<div class="model-window${warm?' is-warm':''}${cool?' is-cool':''}${dim?' is-dim':''}${blocked?' caption-blocked':''}" id="${id}" role="img" aria-label="同一场景的网页示意：墙、窗、地面和一只作为可替换主体的猫。不是实拍。"><div class="model-world" aria-hidden="true"><div class="model-room-window"></div><div class="model-background-block"></div><div class="model-subject" style="--subject-flip:${flip?-1:1}"><img src="assets/cat.png" alt="" draggable="false"></div></div>${subtitle?'<span class="model-subtitle" aria-hidden="true">在这里放一句字幕</span>':''}</div>`;
}
function notice(){return '<p class="model-notice">网页示意 · OpenMoji猫可替换，主题自选；非实拍、非AI生成图。</p>';}
function feedback(text){return `<p class="model-feedback" id="model-feedback" role="status" aria-live="polite">${esc(text)}</p>`;}
function camera(p){
 if(p.model==='angle')return `<section class="film-model" data-model="angle"><div class="camera-layout"><figure>${scene('angle-scene')}<figcaption>保持中景不变；右图只说明相机与主体的高低关系。</figcaption></figure><div class="model-controls"><div class="model-buttons" role="group" aria-label="比较拍摄角度">${buttons([['level','平视'],['high','俯拍'],['low','仰拍']],'data-angle','level')}</div><div class="angle-diagram" role="img" aria-label="平视：相机与主体差不多高" id="angle-diagram"><span class="angle-camera">相机</span><span class="angle-ray" aria-hidden="true"></span><span class="angle-target">主体</span><span class="angle-ground">地面</span></div>${feedback('平视：相机与主体差不多高。景别说大小，角度说从哪里看。')}<p class="model-note">机位关系图，不是透视仿真；不把缩放或拉近叫作俯拍。</p></div></div>${notice()}</section>`;
 return `<section class="film-model" data-model="framing"><div class="camera-layout"><figure>${scene('framing-scene')}<figcaption id="framing-label">远景 · 看见环境与完整主体</figcaption></figure><div class="model-controls"><span class="model-kicker">同一场景，改变取景范围</span><div class="model-buttons" role="group" aria-label="比较远中近景">${buttons([['far','远景'],['medium','中景'],['close','近景']],'data-framing','far')}</div>${feedback(frames.far[2])}<details class="model-advanced"><summary>进阶：全景 / 特写</summary><div class="model-buttons" role="group" aria-label="进阶景别">${buttons([['full','全景'],['detail','特写']],'data-framing','far')}</div><p>景别改变看见的范围；平视、俯拍、仰拍改变观看角度。</p></details><p class="model-note">先预测，再切换：哪些信息进了画面？哪些出去了？本模型用固定视点裁切示意取景，不模拟镜头透视。</p></div></div>${notice()}</section>`;
}
function visual(p){
 if(p.model==='composition')return `<section class="film-model" data-model="composition"><div class="model-comparison"><figure>${scene('composition-before',{subtitle:true,blocked:true})}<figcaption><strong>字幕挤在主体上</strong><span>背景、主体和文字抢同一块位置。</span></figcaption></figure><figure>${scene('composition-after',{subtitle:true})}<figcaption><strong>给字幕留一块空间</strong><span>拖动主体位置，再判断是否遮挡。</span></figcaption></figure></div><div class="model-control-row"><label for="subject-position">右图主体位置 <input id="subject-position" type="range" min="20" max="75" value="30" step="1"></label>${feedback('主体靠左，右侧留白可放字幕；留白也可以服务动作或视线。')}</div>${notice()}</section>`;
 if(p.model==='light')return `<section class="film-model" data-model="light"><div class="model-comparison"><figure>${scene('light-before',{dim:true})}<figcaption><strong>偏暗：细节不容易看清</strong><span>观察主体能否与背景区分。</span></figcaption></figure><figure>${scene('light-after',{warm:true})}<figcaption><strong>试着调到清楚，再比较冷暖</strong><span>清晰是目标，冷暖没有统一好坏。</span></figcaption></figure></div><div class="model-control-row"><label for="scene-brightness">右图明暗 <input id="scene-brightness" type="range" min="35" max="110" value="100" step="5"></label><div class="model-buttons" role="group" aria-label="比较画面冷暖">${buttons([['warm','暖色'],['cool','冷色']],'data-tone','warm')}</div></div>${feedback('先让主体看清楚，再说冷暖让你感受到什么。明暗、色调为网页显示示意，不是实际布光效果。')}${notice()}</section>`;
 return `<section class="film-model" data-model="continuity"><div class="model-comparison"><figure>${scene('continuity-a',{warm:true})}<figcaption><strong>镜头A：朝左 ← · 暖色</strong><span>记住主体朝向与色调。</span></figcaption></figure><figure>${scene('continuity-b',{cool:true,flip:true})}<figcaption><strong id="continuity-label">镜头B：朝右 → · 冷色</strong><span>同一主体，相邻镜头如何接上？</span></figcaption></figure></div><div class="model-control-row continuity-controls"><label><input id="keep-direction" type="checkbox"> 保持主体朝向</label><label><input id="keep-tone" type="checkbox"> 保持色调</label>${feedback('两处都变了：先逐项试，再说明哪些线索需要连续。')}</div>${notice()}</section>`;
}
function story(){return `<section class="film-model story-model" data-model="story"><div class="story-scaffold"><div class="model-buttons" role="group" aria-label="选择内容结构">${buttons([['story','故事'],['explain','说明'],['process','步骤']],'data-structure','story')}</div><ol id="structure-steps">${formats.story.steps.map(x=>`<li><strong>${esc(x[0])}</strong><span>${esc(x[1])}</span></li>`).join('')}</ol></div><div class="story-draft"><label for="story-draft">先口述，再记下一件小事</label><p id="structure-sentence" class="story-sentence">${esc(formats.story.sentence)}</p><textarea id="story-draft" rows="5" aria-describedby="draft-hint" placeholder="不用写真名；先把你们的想法说给队友听。"></textarea><p id="draft-hint" class="model-note">本页临时草稿，不保存、不上传，离页清空。也可以只口述、画图或写在打印卡上。</p><p class="model-note">不想讲故事，就选“说明”或“步骤”；不强加冲突、角色或统一题目。</p></div></section>`;}
function render(p){return p.kind==='cameraLab'?camera(p):p.kind==='visualLab'?visual(p):story();}
function bind(root,cleanups){
 const model=root.querySelector('.film-model');if(!model)return;
 const find=s=>model.querySelector(s);
 const pressed=(attr,value)=>model.querySelectorAll(`[${attr}]`).forEach(b=>b.setAttribute('aria-pressed',String(b.getAttribute(attr)===value)));
 const message=text=>{const el=find('#model-feedback');if(el)el.textContent=text;};
 const click=e=>{
  const button=e.target.closest('button');if(!button||!model.contains(button))return;
  if(button.hasAttribute('data-framing')){const key=button.dataset.framing,[name,zoom,meaning]=frames[key],view=find('#framing-scene');view.style.setProperty('--shot-zoom',zoom);view.setAttribute('aria-label',`${name}取景网页示意：${meaning}`);pressed('data-framing',key);find('#framing-label').textContent=`${name} · ${meaning}`;message(meaning);}
  if(button.hasAttribute('data-angle')){const key=button.dataset.angle,diagram=find('#angle-diagram');const text=key==='high'?'俯拍：相机比主体高，向下看。':key==='low'?'仰拍：相机比主体低，向上看。':'平视：相机与主体差不多高。';diagram.dataset.angle=key;diagram.setAttribute('aria-label',text);pressed('data-angle',key);message(text+' 景别仍然可以是远景、中景或近景。');}
  if(button.hasAttribute('data-tone')){const key=button.dataset.tone,view=find('#light-after');view.classList.toggle('is-warm',key==='warm');view.classList.toggle('is-cool',key==='cool');pressed('data-tone',key);message(`现在是${key==='warm'?'暖色':'冷色'}示意。先描述感受，再解释它是否适合你们的内容；冷暖不代表好坏。`);}
  if(button.hasAttribute('data-structure')){const key=button.dataset.structure,f=formats[key];pressed('data-structure',key);find('#structure-steps').innerHTML=f.steps.map(x=>`<li><strong>${esc(x[0])}</strong><span>${esc(x[1])}</span></li>`).join('');find('#structure-sentence').textContent=f.sentence;find('#story-draft').setAttribute('aria-label',f.name+'临时草稿');}
 };
 const input=e=>{
  if(e.target.id==='subject-position'){const n=Number(e.target.value);find('#composition-after').style.setProperty('--subject-x',n+'%');message(n<43?'主体靠左，字幕有空间；说说留白怎样帮助表达。':'主体与字幕靠近或重叠了；试着移开，再让同伴判断。');}
  if(e.target.id==='scene-brightness'){find('#light-after').style.setProperty('--model-brightness',Number(e.target.value)/100);message(Number(e.target.value)<65?'变暗后更难辨认主体；请指出一个看不清的细节。':'主体较容易辨认；再比较哪一种明暗更能表达你们的内容。');}
  if(e.target.id==='keep-direction'||e.target.id==='keep-tone'){const direction=find('#keep-direction').checked,tone=find('#keep-tone').checked,view=find('#continuity-b');view.querySelector('.model-subject').style.setProperty('--subject-flip',direction?1:-1);view.classList.toggle('is-warm',tone);view.classList.toggle('is-cool',!tone);find('#continuity-label').textContent=`镜头B：${direction?'朝左 ←':'朝右 →'} · ${tone?'暖色':'冷色'}`;message(direction&&tone?'朝向、色调都接上了。也可有意改变，但要让观众明白原因。':`还可检查${!direction?'主体朝向':''}${!direction&&!tone?'和':''}${!tone?'色调':''}：哪些变化是有意的？`);}
 };
 const key=e=>{if(e.target.closest('button,input,textarea,select,summary')&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' ','Enter','d','D','n','N','f','F'].includes(e.key))e.stopPropagation();};
 for(const [event,handler] of [['click',click],['input',input],['keydown',key]]){model.addEventListener(event,handler);cleanups.push(()=>model.removeEventListener(event,handler));}
 if(model.dataset.model==='angle')find('#angle-scene').style.setProperty('--shot-zoom',3.2);
 if(model.dataset.model==='composition')find('#composition-after').style.setProperty('--subject-x','30%');
}
window.CAMP_FILM_MODELS={render,bind};
})();
