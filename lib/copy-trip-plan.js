import {checkDoc,clone,newDoc} from "../public/js/model.js";

export function copyTripPlan(source,sourceMember,{name,start,nickname="",scope="plan"}){
  if(typeof name!=="string"||typeof start!=="string"||typeof nickname!=="string"||nickname.trim().length>40)
    throw Error("請確認新旅程名稱、出發日期與暱稱");
  if(!["plan","team","ledger"].includes(scope))throw Error("請重新選擇複製內容");

  const self=source.members.find(m=>m.id===sourceMember);
  const doc=newDoc(name.trim(),start,source.days,source.region,nickname.trim()||self?.name||"我");
  const owner=doc.members[0];
  const memberIds=new Map();
  if(scope!=="plan"){
    if(!self&&source.members.length>=80)throw Error("來源已有 80 位旅伴。請選「只複製規劃」，為新旅程保留建立者名額。");
    // Preserve the original ID ordering for the one-cent rounding in settle().
    const ids=source.members.map(m=>m.id).sort();
    ids.forEach((old,i)=>memberIds.set(old,"p"+String(i+1).padStart(2,"0")));
    doc.members=source.members.map(m=>{
      const id=memberIds.get(m.id);
      if(m.id===sourceMember){owner.id=id;owner.color=m.color;return owner;}
      return {id,name:m.name,color:m.color};
    });
    if(!self)doc.members.unshift(owner);
  }else if(self)memberIds.set(self.id,owner.id);

  doc.cover=source.cover;
  doc.budget={...source.budget};
  // Place and checklist IDs are local to each trip, so original links between
  // stops, favorites and associated expenses remain valid in its own document.
  function place(row){
    const copy=clone(row);
    if(copy.recommendedBy){
      const author=memberIds.get(copy.recommendedBy);
      if(author)copy.recommendedBy=author;
      else delete copy.recommendedBy;
    }
    return copy;
  }
  doc.stops=source.stops.map(place);
  doc.favorites=source.favorites.map(place);
  doc.tasks=source.tasks.map(t=>({id:t.id,title:t.title,member:memberIds.get(t.member)||owner.id,done:false}));
  if(scope==="ledger"){
    doc.expenses=source.expenses.map(e=>({...e,payer:memberIds.get(e.payer),who:e.who.map(id=>memberIds.get(id))}));
  }
  return {doc:checkDoc(doc),ownerMember:owner.id};
}
