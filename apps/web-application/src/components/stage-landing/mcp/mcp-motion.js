const travelEase = 'cubic-bezier(.45,0,.1,1)';
const arrivalEase = 'cubic-bezier(.25,.8,.25,1)';
const finishTimes = {search: 3020, form: 3730, chat: 5500};
const connectionPressTime = 730;
const connectionSettleTime = 1290;
function sceneKind({ agent, step }) {
  if (step === 2) return 'chat';
  if (step === 0) return agent === 'other' ? 'form' : 'search';
  return 'connect';
}
// Let the final state settle before handing off to the next scene.
function duration(ctx) {
  const kind = sceneKind(ctx);
  if (kind === 'connect') {
    if (ctx.agent === 'other') return 3290;
    return connectionPressTime + connectionSettleTime + 540;
  }
  return finishTimes[kind] + 450;
}
const safe=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const lineIcon=paths=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const cursor='<div class="mm-cursor"><span class="mm-click-pulse"></span><svg class="mm-cursor-glyph" viewBox="0 0 20 26" fill="none" aria-hidden="true"><path d="M3 2.5 3.4 20.2 8.2 15.8 11.8 23.2 15 21.6 11.4 14.4 17.8 14Z" fill="currentColor" stroke="var(--pointer-outline)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></div>';
const field=(name,placeholder,label)=>`<div class="mm-field-group"><span class="mm-field-label">${label}</span><div class="mm-field" data-target="${name}"><span class="mm-value" data-type="${name}" data-placeholder="${placeholder}"></span></div></div>`;
function markup(ctx){
  const {agent,name,step,icons}=ctx;
  const app=`<span class="mm-stage-icon">${icons.stage}</span>`;
  let scene,kind;
  if(step===2){
    kind='chat';
    scene=`<div class="mm-chat-world"><div class="mm-chat-brand">${icons[ctx.icon]}<span>${safe(agent==='other'?'Your agent':name)}</span></div><div class="mm-composer"><div class="mm-compose-text"><span class="mm-mention" data-mention>@Stage</span><span class="mm-value" data-type="prompt" data-placeholder="${agent==='claude'?'Reply to Claude…':'Ask anything…'}"></span></div><div class="mm-compose-toolbar"><span class="mm-compose-plus">+</span><span class="mm-tool-chip">${icons.stage}<span>Stage</span></span><span class="mm-send" data-target="send">${icons.up}</span></div></div><div class="mm-suggestion mm-reveal" data-target="suggestion">${app}<span>Stage<small>Use in this chat</small></span><span class="mm-key">↵</span></div>
      <div class="mm-chat-thread">
        <div class="mm-sent mm-reveal">${agent==='chatgpt'?'<span>@Stage</span> ':''}${safe(ctx.prompt)}</div>
        <div class="mm-stage-response mm-reveal">
          ${app}
          <div class="mm-response-copy">
            <span class="mm-response-name">Stage</span>
            <span class="mm-thinking">Thinking<span class="mm-thinking-dots"><i></i><i></i><i></i></span></span>
          </div>
        </div>
      </div>
    </div>`;
  }else if(agent==='other' && step===0){
    kind='form';
    scene=`<div class="mm-form-world"><div class="mm-panel mm-form"><strong>Add remote MCP server</strong>${field('name','e.g. Stage','Name')}${field('url','https://…','Remote MCP server URL')}<div class="mm-form-actions"><span class="mm-cancel">Cancel</span><span class="mm-submit" data-target="submit"><span data-button-label>Add server</span></span></div></div><div class="mm-server-result mm-panel mm-reveal"><strong>MCP servers</strong><div>${app}<span>Stage<small>Remote · HTTP</small></span><span class="mm-server-status">${icons.check}</span></div></div></div>`;
  }else if(step===1){
    kind='connect';
    scene=`<div class="mm-connect-world"><div class="mm-connect-apps"><span class="mm-provider-icon">${icons[ctx.icon]}</span><span class="mm-link-track"><span class="mm-link-fill"></span><span class="mm-link-check mm-reveal">${icons.check}</span></span><span class="mm-stage-app">${icons.stage}</span></div><strong>Stage</strong><div class="mm-connect-button" data-target="connect"><span data-button-label>${agent==='chatgpt'?'Install plugin':'Connect account'}</span></div></div>`;
  }else{
    kind='search';
    const directory = agent === 'claude' ? 'Claude Directory' : 'ChatGPT Plugins';
    scene=`<div class="mm-panel mm-directory"><div class="mm-directory-heading"><strong>${directory}</strong></div><div class="mm-search" data-target="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg><span class="mm-value" data-type="search" data-placeholder="Find a connector"></span></div><div class="mm-search-result mm-reveal" data-target="result">${app}<span><strong>Stage</strong><small>Plan products before building</small></span>${icons.chevron}</div></div>`;
  }
  return `<div class="mcp-motion-stage" data-motion-scene="${kind}" data-motion-phase="start">${scene}${cursor}</div>`;
}
function mount(stage,ctx){
  if(!stage)return ()=>{};
  const timers=new Set(),animations=new Set();
  let disposed=false,pointerAnimation;
  const q=selector=>stage.querySelector(selector);
  const phase=value=>{stage.dataset.motionPhase=value;};
  const at=(time,fn)=>{const id=setTimeout(()=>{timers.delete(id);if(!disposed)fn();},time);timers.add(id);};
  const animate=(el,frames,options={})=>{
    if(!el || disposed)return;
    const animation=el.animate(frames,{duration:360,easing:arrivalEase,fill:'forwards',...options});
    animations.add(animation);return animation;
  };
  const reveal=(selector,{distance=6,...options}={})=>{
    const el=q(selector);
    animate(el,[{opacity:0,transform:`translateY(${distance}px)`},{opacity:1,transform:'translateY(0)'}],options);
  };
  const hide=selector=>animate(q(selector),[{opacity:1},{opacity:0}],{duration:160});
  const focus=name=>{stage.querySelectorAll('.is-focused').forEach(el=>el.classList.remove('is-focused'));q(`[data-target="${name}"]`)?.classList.add('is-focused');};
  const type=(name,text,start,interval=30)=>{const el=q(`[data-type="${name}"]`);if(!el)return;at(start,()=>{el.textContent='';el.classList.add('is-typing');phase('typing');});[...text].forEach((_,i)=>at(start+(i+1)*interval,()=>{el.textContent=text.slice(0,i+1);}));at(start+(text.length+1)*interval,()=>el.classList.remove('is-typing'));};
  const cursor=q('.mm-cursor');
  let position={x:stage.clientWidth*.88,y:stage.clientHeight*.9};
  cursor.style.transform=`translate3d(${position.x}px,${position.y}px,0)`;
  const move=(target,duration=450,ratio=.8)=>{
    const el=q(`[data-target="${target}"]`);if(!el)return;
    const rect=el.getBoundingClientRect(),bounds=stage.getBoundingClientRect();
    const next={x:rect.left-bounds.left+rect.width*ratio,y:rect.top-bounds.top+rect.height*.55};
    const current=getComputedStyle(cursor),matrix=new DOMMatrixReadOnly(current.transform);
    position={x:matrix.m41,y:matrix.m42};
    const opacity=Number(current.opacity),dx=next.x-position.x,dy=next.y-position.y;
    const distance=Math.hypot(dx,dy),bend=Math.min(distance*.045,7);
    const middle={x:position.x+dx*.62-(distance?dy/distance*bend:0),y:position.y+dy*.62+(distance?dx/distance*bend:0)};
    pointerAnimation?.cancel();
    pointerAnimation=animate(cursor,[
      {opacity,transform:`translate3d(${position.x}px,${position.y}px,0)`},
      {opacity:1,transform:`translate3d(${middle.x}px,${middle.y}px,0)`,offset:.62},
      {opacity:1,transform:`translate3d(${next.x}px,${next.y}px,0)`}
    ],{duration,easing:travelEase});position=next;
  };
  const click=(target)=>{
    phase('clicking');
    const control=q(`[data-target="${target}"]`);
    if(control && ['connect','send','submit'].includes(target)){
      animate(control,[{transform:'scale(1)'},{transform:'scale(.97)',offset:.35},{transform:'scale(1)'}],{duration:200});
    }
    animate(q('.mm-cursor-glyph'),[{transform:'scale(1)'},{transform:'scale(.92)',offset:.35},{transform:'scale(1)'}],{duration:240,easing:'cubic-bezier(.2,.8,.2,1)'});
    animate(q('.mm-click-pulse'),[{opacity:0,transform:'scale(.45)'},{opacity:.24,transform:'scale(.75)',offset:.2},{opacity:0,transform:'scale(1.35)'}],{duration:360});
  };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const label = html => {
    const el = q('[data-button-label]');
    if (!el) return;
    if (reduced) {
      el.innerHTML = html;
      return;
    }
    animate(el, [{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(-3px)'}], {duration:90});
    at(90, () => {
      el.innerHTML = html;
      animate(el, [{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}], {duration:210});
    });
  };
  const busy=text=>label(`<span class="mm-spinner"></span>${text}`);
  const ready=text=>label(`${ctx.icons.check}${text}`);
  const retirePointer = () => animate(cursor,[{opacity:Number(getComputedStyle(cursor).opacity)},{opacity:0}],{duration:220});
  const complete = () => { phase('complete'); retirePointer(); };
  const kind=stage.dataset.motionScene;
  if(reduced){
    stage.classList.add('mm-reduced');
    if(kind==='search'){q('[data-type="search"]').textContent='Stage';q('.mm-search-result').style.opacity='1';}
    if(kind==='form'){q('[data-type="name"]').textContent='Stage';q('[data-type="url"]').textContent=ctx.endpoint;ready('Added');}
    if(kind==='connect'){
      ready('Connected');
      q('.mm-link-fill').style.transform='scaleX(1)';
      q('.mm-link-check').style.opacity='1';
    }
    if(kind==='chat'){q('.mm-composer').style.display='none';q('.mm-sent').style.opacity='1';q('.mm-stage-response').style.opacity='1';q('.mm-thinking-dots').hidden=true;}
    phase('complete');
  }else if(kind==='search'){
    at(180,()=>move('search',500,.17));
    at(700,()=>{click('search');focus('search');});
    type('search','Stage',820,88);
    at(1380,()=>{
      phase('results');
      reveal('.mm-search-result',{duration:240});
    });
    at(1550,()=>move('result',430,.91));
    at(2020,()=>{
      click('result');
      q('[data-target="search"]').classList.remove('is-focused');
      q('.mm-search-result').classList.add('is-hovered');
    });
    at(2250,complete);
  }else if(kind==='form'){
    at(180,()=>move('name',430,.3));at(640,()=>{click('name');focus('name');});type('name','Stage',760,78);
    at(1290,()=>move('url',400,.48));at(1710,()=>{click('url');focus('url');});type('url',ctx.endpoint,1780,21);
    at(2670,()=>{stage.querySelectorAll('.is-focused').forEach(el=>el.classList.remove('is-focused'));move('submit',440,.55);});
    at(3150,()=>{click('submit');phase('connecting');busy('Adding');});
    at(finishTimes.form,()=>{ready('Added');q('.mm-submit').classList.add('is-complete');if(ctx.agent==='other'){hide('.mm-form');reveal('.mm-server-result');}complete();});
  }else if(kind==='connect'){
    const isChatGPT = ctx.agent === 'chatgpt';
    const pressTime = connectionPressTime;
    at(190,()=>move('connect',510,.86));
    at(pressTime,()=>{
      click('connect');
      busy(isChatGPT ? 'Installing' : 'Connecting');
      phase('connecting');
    });
    at(pressTime+200,()=>{
      retirePointer();
      animate(q('.mm-link-fill'),[{transform:'scaleX(0)'},{transform:'scaleX(1)'}],{duration:780});
    });
    at(pressTime+900,()=>reveal('.mm-link-check',{distance:2,duration:310}));
    at(pressTime+960,()=>ready('Connected'));
    at(pressTime+connectionSettleTime,()=>phase('complete'));
  }else if(kind==='chat'){
    const isChatGPT=ctx.agent==='chatgpt';
    if(isChatGPT){
      type('prompt','@Stage',280,66);
      at(750,()=>reveal('.mm-suggestion',{duration:280}));
      at(860,()=>move('suggestion',430,.92));
      at(1320,()=>{
        click('suggestion');
        hide('.mm-suggestion');
        q('[data-type="prompt"]').textContent='';
        q('[data-mention]').style.display='inline';
        q('.mm-composer').classList.add('has-tool');
        animate(q('[data-mention]'),[{backgroundColor:'transparent'},{backgroundColor:'var(--ui-soft)'}],{duration:260});
      });
      type('prompt',ctx.prompt,1490,24);
    }else{
      at(320,()=>q('.mm-composer').classList.add('has-tool'));
      type('prompt',ctx.prompt,540,32);
    }
    at(2320,()=>move('send',460,.6));
    at(2800,()=>{click('send');phase('sending');});
    at(2890,()=>{
      animate(q('.mm-composer'),[{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(10px)'}],{duration:300});
      reveal('.mm-sent',{distance:9,duration:440});
      retirePointer();
    });
    at(3400,()=>{reveal('.mm-stage-response',{duration:410});phase('thinking');});
    at(4150,()=>{
      animate(q('.mm-thinking-dots'),[{opacity:1},{opacity:0}],{duration:250});
      phase('complete');
    });
  }
  return (keepFrame = false) => {
    disposed = true;
    timers.forEach(clearTimeout);
    if (keepFrame) {
      stage.getAnimations({subtree:true}).forEach(animation=>animation.pause());
    } else {
      animations.forEach(animation=>animation.cancel());
    }
  };
}

export { markup, mount, duration };
