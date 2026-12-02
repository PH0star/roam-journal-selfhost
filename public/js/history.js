export const emptyHistory=()=>({entries:[],cursor:0});
const maxEntries=50, maxChars=800000;
export const isItineraryEdit=ops=>ops.some(op=>op.k==="stops");
export function itineraryHistory(history) {
  if(!history)return emptyHistory();
  const entries=history.entries.filter(e=>isItineraryEdit(e.ops));
  const cursor=history.entries.slice(0,history.cursor).filter(e=>isItineraryEdit(e.ops)).length;
  return {entries,cursor};
}

export function historyTarget(history,direction) {
  return history.entries[direction==="undo"?history.cursor-1:history.cursor]||null;
}

export function editName(ops) {
  const stops=ops.filter(op=>op.k==="stops");
  if(stops.length) {
    if(stops.some(op=>!op.field&&op.to!==null))return "新增景點";
    if(stops.some(op=>!op.field&&op.to===null))return "移除景點";
    if(stops.some(op=>op.field==="day"||op.field==="order"))return "調整景點順序";
    if(stops.every(op=>["road","travel","mode"].includes(op.field)))return "修改路程";
    if(stops.every(op=>["stay","arrival"].includes(op.field)))return "修改景點時間";
    return "編輯景點";
  }
  return {expenses:"編輯花費",budget:"調整預算",tasks:"編輯籌備項目",members:"編輯旅伴名單",favorites:"編輯景點收藏"}[ops[0]?.k]||"編輯旅程";
}

export function advanceHistory(history,command) {
  if(command.type==="edit") {
    const {editId,label,ops}=command;
    const entries=history.entries.slice(0,history.cursor);
    entries.push({id:editId,label,ops,chars:JSON.stringify(ops).length});
    let chars=entries.reduce((n,entry)=>n+entry.chars,0);
    while(entries.length>1 && (entries.length>maxEntries || chars>maxChars))chars-=entries.shift().chars;
    return {entries,cursor:entries.length};
  }
  if(command.type!=="undo" && command.type!=="redo")return history;
  if(historyTarget(history,command.type)?.id!==command.editId)return history;
  return {entries:history.entries,cursor:history.cursor+(command.type==="undo"?-1:1)};
}

export function replayCommand(history,direction) {
  if(direction!=="undo"&&direction!=="redo")return null;
  const entry=historyTarget(history,direction);
  if(!entry)return null;
  const ops=direction==="undo"?entry.ops.slice().reverse().map(op=>({...op,from:op.to,to:op.from})):entry.ops;
  return {type:direction,editId:entry.id,label:entry.label,ops};
}
