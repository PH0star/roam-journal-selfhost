import {catalog,categories,hasCoords,km} from "./model.js";

const seedTags=[
 ["海景","散步"],["歷史建築","看海"],["夜市","小吃"],["海景","攝影"],["湖畔","散步"],
 ["親子","牧場"],["單車","田園"],["海景","步道"],["散步","藝文"]
];
export const seedPlaces=catalog.map((p,i)=>({...p,address:"",tags:seedTags[i],tips:[]}));
export const statusNames={pending:"待審核",published:"已上架",merged:"已合併",returned:"退回補件"};
export const normalizePlaceText=s=>String(s??"").normalize("NFKC").toLocaleLowerCase().replaceAll("臺","台").replace(/[\s・·‧，、,。－-]+/gu,"");
export function regionOf(area){
 const first=String(area||"").trim().split(/[・·‧、,，/\s]+/u)[0];
 const match=first.match(/^(.{2,3}?)[縣市]/u);
 if(!match)return first;
 return ["新竹","嘉義"].includes(match[1])?match[0]:match[1];
}
export function possibleMatch(a,b){
 const name=normalizePlaceText(a.name),sameName=!!name&&name===normalizePlaceText(b.name);
 if(a.address&&b.address&&normalizePlaceText(a.address)===normalizePlaceText(b.address)&&sameName)return true;
 if(hasCoords(a)&&hasCoords(b))return km(a,b)<=(sameName?0.35:0.04);
 return sameName&&normalizePlaceText(regionOf(a.area))===normalizePlaceText(regionOf(b.area));
}
export function matchesQuery(place,query){
 const terms=String(query||"").trim().split(/\s+/u).map(normalizePlaceText);
 const haystack=[place.name,place.area,place.category,place.address,place.note,...(place.tags||[]),...(place.tips||[])].map(normalizePlaceText).join(" ");
 return terms.every(t=>haystack.includes(t));
}
function publicText(value,max,required=false){
 if(value==null)value="";
 if(typeof value!=="string"||value.trim().length>max||(required&&!value.trim()))throw Error("請檢查公開欄位的內容與字數");
 return value.trim();
}
function publicUrl(value,photo=false){
 const s=publicText(value,2000);
 if(!s||(photo&&catalog.some(p=>p.photo===s)))return s;
 let u;try{u=new URL(s);}catch{throw Error("請填寫完整的 HTTPS 網址");}
 if(u.protocol!=="https:"||u.username||u.password)throw Error("請使用可分享的 HTTPS 網址");
 return s;
}
export function publicFields(raw){
 if(!raw||typeof raw!=="object")throw Error("請填寫投稿內容");
 const name=publicText(raw.name,100,true),area=publicText(raw.area,140,true),note=publicText(raw.note,600,true);
 if(!categories.includes(raw.category))throw Error("請選擇景點類型");
 const stay=raw.stay;
 if(!Number.isInteger(stay)||stay<0||stay>1440)throw Error("建議停留時間須為 0 到 1440 分鐘");
 const lat=raw.lat??null,lng=raw.lng??null;
 if((lat!==null||lng!==null)&&!hasCoords({lat,lng}))throw Error("請填寫一組有效的經緯度，或將兩欄留空");
 if(!Array.isArray(raw.tags)||raw.tags.length>8)throw Error("每個景點最多可填 8 個標籤");
 const tags=[...new Set(raw.tags.map(t=>publicText(t,20,true)))];
 return {name,area,category:raw.category,note,stay,address:publicText(raw.address,200),tags,lat,lng,link:publicUrl(raw.link),photo:publicUrl(raw.photo,true)};
}
export function tripPlace(p){
 return {key:p.key,name:p.name,area:p.area,category:p.category,note:p.note,stay:p.stay,
   lat:p.lat,lng:p.lng,link:p.link,photo:p.photo};
}
