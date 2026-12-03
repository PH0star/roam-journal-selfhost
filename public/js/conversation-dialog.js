import {S,api} from "./store.js";
import {uid,hasCoords,coordsFrom,dateFor,dailySchedules} from "./model.js";
import {canInteract,canManagePost} from "./permissions.js";
import {esc,opts,ico} from "./ui.js";
import {currentPost,postTypes,refreshFeed,changeFeedPage} from "./conversation.js";
import {microphone,audioData,maxVoiceSeconds} from "./voice.js";

export function managePost(action,seq,ui) {
  const row=currentPost(seq),trip=S.id;
  if(!row||!canManagePost(S.role,S.member,row))return;
  if(action==="edit-post")return compose(row.kind,ui,row);
  const type=postTypes[row.kind],summary=row.detail.text||row.detail.place||("長度 "+Math.ceil(row.detail.seconds)+" 秒");
  const form=ui.modal("刪除"+type,'<p>確定刪除'+esc(row.author)+'的'+type+'？</p><p class="formnote">'+esc(summary)+'</p>',{
    submit:"確認刪除",onSubmit:async()=>{
      if(trip!==S.id)throw Error("旅程已切換");
      try{await api("delete-post",{id:trip,seq:row.seq,version:row.version});}
      finally{if(trip===S.id)refreshFeed();}
      if(form.isConnected)ui.okay("已刪除"+type);
    }
  });
}

export function compose(kind,ui,row=null) {
  if(!canInteract(S.role))throw Error("請以旅伴身分加入後再留言");
  function checkVoice() {
    if(kind==="voice" && S.session?.voiceEnabled!==true)throw Error("本站目前無法傳送語音留言");
  }
  checkVoice();
  const {modal,field,inp,op,okay}=ui, trip=S.id;
  let lastPayload="", requestId=uid();
  async function post(payload) {
    checkVoice();
    if(trip!==S.id || !canInteract(S.role))throw Error("旅程身分已變更，請重新開啟留言");
    const data=JSON.stringify(payload);
    if(lastPayload && data!==lastPayload) requestId=uid();
    lastPayload=data;
    if(row) {
      try{await api("edit-post",{id:trip,seq:row.seq,version:row.version,...payload},{timeout:45000});}
      finally{if(trip===S.id)refreshFeed();}
    } else await api("post",{id:trip,requestId,kind,...payload},{timeout:45000});
    if(form.isConnected) {
      okay(row?"已更新"+postTypes[kind]:kind==="meet"?"已發布會合約定":"留言已送出");
      if(!row)changeFeedPage(kind==="meet"?"meetings":"messages",0);
    }
  }
  let form;
  if(kind==="text") {
    form=modal(row?"修改文字留言":"文字留言",field("給旅伴的話",'<textarea name="message" maxlength="2000" rows="4" required placeholder="留言給這趟旅程的夥伴">'+esc(row?.detail.text)+'</textarea>'),
      {submit:row?"儲存變更":"送出留言",onSubmit:f=>post({text:f.elements.message.value.trim()})});
    form.elements.message.focus();return;
  }
  if(kind==="meet") {
    const doc=S.doc, day=ui.day, dayDate=dateFor(doc.start,day).toISOString().slice(0,10);
    const stops=dailySchedules(doc).flat();
    const stopSelect='<select name="spot">'+opts([["","自行輸入地點"],...stops.map(p=>[p.id,"Day "+(p.day+1)+" · "+p.name])],"")+'</select>';
    const details=row?.detail, date=details?.when.slice(0,10)||dayDate, time=details?.when.slice(11)||"";
    const body='<div class="formgrid">'+field("會合日期",inp("date",date,"date","required"))+
      field("當地時間",inp("time",time,"time","required"))+'</div>'+field("從行程帶入地點",stopSelect)+
      field("會合地點或地址",inp("place",details?.place||"","text",'maxlength="200" required placeholder="例如：花蓮車站東出口"'))+
      field("導航座標（選填）",inp("coords",hasCoords(details)?details.lat+", "+details.lng:"","text",'placeholder="緯度, 經度"'))+
      '<p class="formnote">所有旅伴都會看到會合地的當地時間。填寫座標可將導航定位到指定入口。</p>';
    form=modal(row?"修改會合約定":"約定會合",body,{submit:row?"儲存變更":"發布會合約定",onSubmit:f=>{
      const raw=f.elements.coords.value.trim(), location=coordsFrom(raw);
      if(raw&&!location)throw Error("請輸入有效的緯度與經度");
      return post({place:f.elements.place.value.trim(),when:f.elements.date.value+"T"+f.elements.time.value,lat:location?.lat??null,lng:location?.lng??null});
    }});
    let linkedPlace=form.elements.place.value,linkedCoords=form.elements.coords.value;
    form.elements.spot.onchange=()=>{
      const selected=stops.find(p=>p.id===form.elements.spot.value);
      form.elements.place.value=selected?.name||"";
      form.elements.coords.value=hasCoords(selected)?selected.lat+", "+selected.lng:"";
      linkedPlace=form.elements.place.value;linkedCoords=form.elements.coords.value;
      if(selected)form.elements.date.value=dateFor(doc.start,selected.day).toISOString().slice(0,10);
    };
    form.elements.place.oninput=()=>{
      if(form.elements.place.value===linkedPlace)return;
      form.elements.spot.value="";
      if(form.elements.coords.value===linkedCoords)form.elements.coords.value="";
    };
    return;
  }
  let source=null,blob=null,previewUrl="",limit=0,ticker=0,started=0,stopping=false;
  const instruction="每則最長 "+maxVoiceSeconds+" 秒，錄完可先試聽。";
  form=modal(row?"重新錄製語音留言":"錄製語音留言",'<div class="voice-studio"><div class="record-symbol">'+ico("mic",29)+'</div><strong class="record-clock">00:00</strong>'+
    '<p class="record-status" role="status">'+instruction+'</p><div class="record-buttons">'+op("開始錄音","record","mic","btn primary")+
    '</div><audio controls hidden aria-label="試聽錄音"></audio></div>',
    {submit:row?"儲存新錄音":"送出語音",onClose:cleanup,onOp:async key=>{if(key==="record")await start();else if(key==="stop")await stop();},
      onSubmit:()=>{if(!blob)throw Error("請先完成錄音");return audioData(blob).then(audio=>post({audio}));}});
  const submit=form.querySelector('[type="submit"]'), commands=form.querySelector(".record-buttons"), status=form.querySelector(".record-status"),
    clock=form.querySelector(".record-clock"), audio=form.querySelector("audio");
  submit.disabled=true;
  function cleanup() {clearInterval(ticker);clearTimeout(limit);source?.dispose();if(previewUrl)URL.revokeObjectURL(previewUrl);}
  async function start() {
    checkVoice();
    source?.dispose();source=microphone();submit.disabled=true;
    audio.pause();audio.hidden=true;status.textContent="正在請求麥克風權限…";
    try {
      if(!await source.start()||!form.isConnected)return;
      blob=null;started=Date.now();clock.textContent="00:00";status.textContent="錄音中";form.querySelector(".voice-studio").classList.add("recording");
      commands.innerHTML=op("停止錄音","stop","stop","btn");
      ticker=setInterval(()=>clock.textContent="00:"+String(Math.min(maxVoiceSeconds,Math.floor((Date.now()-started)/1000))).padStart(2,"0"),200);
      limit=setTimeout(()=>{stop().catch(e=>{if(form.isConnected)status.textContent=e.message;});},maxVoiceSeconds*1000);
    } catch(e) {
      status.textContent=e.message;submit.disabled=!blob;audio.hidden=!blob;clock.textContent=blob?clock.textContent:"00:00";
    }
  }
  async function stop() {
    if(stopping)return;stopping=true;
    clearInterval(ticker);clearTimeout(limit);commands.innerHTML="";
    try {
      const recorded=await source.stop();
      if(!form.isConnected)return;
      blob=recorded;if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=URL.createObjectURL(blob);audio.src=previewUrl;audio.hidden=false;
      clock.textContent="00:"+String(Math.ceil((blob.size-44)/32000)).padStart(2,"0");
      status.textContent="錄音完成，可試聽或重錄。";submit.disabled=false;
    } finally {
      stopping=false;form.querySelector(".voice-studio").classList.remove("recording");commands.innerHTML=op(blob?"重新錄音":"開始錄音","record","mic","btn");
    }
  }
}
