/* FICHIER GÉNÉRÉ par tools/sync_smc.js à partir de index.html : ne pas modifier à la main. */
'use strict';
function findOB(B,M){
  const n=B.length,D=2.5*M,K=2,MG=0.2,HMIN=0.25,HMAX=4.5,MAXC=20,THIN=0.3,NW=12,
    bt=j=>Math.max(B[j].open,B[j].close),bb=j=>Math.min(B[j].open,B[j].close),dir=j=>B[j].close>B[j].open?1:B[j].close<B[j].open?-1:0;
  // R[i] = range médian des 50 bougies précédentes ; fenêtre triée tenue à jour par insertion (même résultat qu'un tri complet, bien plus rapide)
  const R=new Float64Array(n),win=[],srt=[],pos=v=>{let lo=0,hi=srt.length;while(lo<hi){const m=(lo+hi)>>1;if(srt[m]<v)lo=m+1;else hi=m}return lo};
  for(let i=0;i<n;i++){const v=B[i].high-B[i].low;R[i]=srt.length?srt[srt.length>>1]:v;win.push(v);srt.splice(pos(v),0,v);if(win.length>50)srt.splice(pos(win.shift()),1)}
  const cand=[];
  for(let a=0;a<n-2;a++){
    const d=dir(a);if(!d||dir(a+1)!==-d)continue;
    const r=R[a+1];let ext=B[a].close,lim=d===1?bb(a+1):bt(a+1);
    for(let j=a+1;j<n&&j-a<=MAXC;j++){
      if(j>a+1&&(d===1?B[j].close>ext+MG*r:B[j].close<ext-MG*r)){
        let top=d===1?ext:lim,bot=d===1?lim:ext;
        if(top-bot<THIN*r){top=Math.max(top,bt(a));bot=Math.min(bot,bb(a))}
        const h=top-bot;let ex=0;
        if(h>=HMIN*r&&h<=HMAX*r)for(let k=j;k<Math.min(n,j+NW);k++){if(k>j&&(d===1?B[k].low<=bot:B[k].high>=top))break;ex=Math.max(ex,d===1?B[k].high-top:bot-B[k].low)}
        if(ex>=D*r&&ex>=K*h){cand.push({i:a,s:j,top,bot,up:d===1});break}
      }
      if(d===1){ext=Math.max(ext,bt(j));lim=Math.min(lim,bb(j))}else{ext=Math.min(ext,bb(j));lim=Math.max(lim,bt(j))}
      if(Math.abs(ext-lim)>HMAX*r)break;
    }
  }
  cand.sort((x,y)=>(y.s-y.i)-(x.s-x.i)||x.s-y.s);const out=[];
  for(const z of cand)if(!out.some(o=>o.up===z.up&&z.i<o.s&&o.i<z.s))out.push(z);
  return out.sort((x,y)=>x.i-y.i).map(z=>track(B,z,z.s+1,true)); // OB jamais affinés (Pat veut voir le % d'entrée dans la zone)
}
function track(B,z,from,keep){
  z.end=null;z.segs=[{from:z.i,top:z.top,bot:z.bot}];let top=z.top,bot=z.bot,dp=0;const h=z.top-z.bot;
  const FERME=0.7; // zone considérée finie et effacée dès qu'une mèche ou un corps y entre à plus de 70 % (demande de Pat)
  for(let j=from;j<B.length;j++){
    if(z.up){if(keep?B[j].low<z.top-FERME*h:B[j].low<=bot){z.end=j;break}if(B[j].low<z.top)dp=Math.max(dp,(z.top-B[j].low)/h);if(!keep&&B[j].low<top){top=B[j].low;z.segs.push({from:j,top,bot})}}
    else{if(keep?B[j].high>z.bot+FERME*h:B[j].high>=top){z.end=j;break}if(B[j].high>z.bot)dp=Math.max(dp,(B[j].high-z.bot)/h);if(!keep&&B[j].high>bot){bot=B[j].high;z.segs.push({from:j,top,bot})}}}
  z.depth=h>0?dp:0; // plus forte entrée d'une mèche dans la zone (0 à 1), affichée en % sur l'étiquette
  return z;
}
function findFVG(B,minF,strict){
  strict=strict!==false;const n=B.length,raw=[];
  for(let i=2;i<n;i++){
    if(B[i].low>B[i-2].high)raw.push({i:i-2,last:i,top:B[i].low,bot:B[i-2].high,up:true});
    else if(B[i-2].low>B[i].high)raw.push({i:i-2,last:i,top:B[i-2].low,bot:B[i].high,up:false})}
  const out=[];
  for(const f of raw){
    let s=0,c=0;for(let j=Math.max(0,f.i-30);j<f.i;j++){s+=B[j].high-B[j].low;c++}
    const atr=c?s/c:B[f.i].high-B[f.i].low;
    if(f.top-f.bot<minF*atr)continue;
    if(strict){const a=B[f.i],m=B[f.i+1],c=B[f.last],rs=[];for(let j=Math.max(0,f.i-50);j<f.i;j++)rs.push(B[j].high-B[j].low);rs.sort((x,y)=>x-y);
      const med=rs.length?rs[rs.length>>1]:a.high-a.low,body=Math.abs(m.close-m.open),dirOk=f.up?m.close>m.open:m.close<m.open,
        w1=f.up?a.high-Math.max(a.open,a.close):Math.min(a.open,a.close)-a.low,w3=f.up?Math.min(c.open,c.close)-c.low:c.high-Math.max(c.open,c.close);
      if(!dirOk||body<1.5*med||w1<0.05*med||w3<0.05*med)continue}
    out.push(track(B,f,f.last+1,true))} // FVG non affinées non plus (demande de Pat)
  return out;
}
function obScore(B,obs,minF,L){
  const n=B.length;if(!n||!obs.length)return obs;
  const H=[],Lw=[];for(let i=L;i<n-L;i++){let h=true,l=true; // sommets et creux confirmés (comme computeSMC)
    for(let k=1;k<=L;k++){if(B[i-k].high>=B[i].high||B[i+k].high>B[i].high)h=false;if(B[i-k].low<=B[i].low||B[i+k].low<B[i].low)l=false}
    if(h)H.push(i);if(l)Lw.push(i)}
  for(const o of obs){const s=Math.min(o.s,n-1);let e=Math.min(n-1,s+11);
    for(let k=s+1;k<=e;k++)if(o.up?B[k].low<=o.bot:B[k].high>=o.top){e=k-1;break} // fin du mouvement : retour dans la zone
    let sr=0,cr=0;for(let j=Math.max(0,o.i-30);j<o.i;j++){sr+=B[j].high-B[j].low;cr++}const atr=cr?sr/cr:B[o.i].high-B[o.i].low;
    let gap=0;for(let k=Math.max(1,o.i+1,s-1);k<=Math.min(e,n-2);k++){const g=o.up?B[k+1].low-B[k-1].high:B[k-1].low-B[k+1].high;if(g>gap)gap=g}
    const fvg=atr>0&&gap>=minF*atr,bos=(()=>{ // BOS : clôture au-delà du dernier sommet (OB+) ou creux (OB−) formé AVANT l'OB, encore intact à la cassure
      const P=o.up?H:Lw;let m=-1;for(const h of P){if(h>=o.i)break;m=h}if(m<0)return false;const lv=o.up?B[m].high:B[m].low,over=k=>o.up?B[k].close>lv:B[k].close<lv;
      for(let k=m+1;k<s;k++)if(over(k))return false;for(let k=s;k<=e;k++)if(over(k))return true;return false})();
    const pv=[];for(let j=Math.max(0,o.i-50);j<o.i;j++)if(B[j].volume>0)pv.push(B[j].volume);
    let vs=0,vc=0;for(let k=s;k<=Math.min(e,s+2);k++){vs+=B[k].volume||0;vc++}const vm=vc?vs/vc:0;
    let vr=null,vk=null;if(pv.length>=10&&vm>0){pv.sort((a,b)=>a-b);vr=vm/pv[pv.length>>1];vk=pv.filter(v=>v<vm).length/pv.length}
    const vp=vk===null?null:Math.max(0,Math.min(1,(vk-.5)/.4)),pts=(fvg?3.5:0)+(bos?3.5:0);
    o.q={n:Math.round(vp===null?pts/7*10:pts+3*vp),fvg,bos,gap:atr>0?gap/atr:0,vr,vk}}
  return obs}
module.exports = { findOB, track, findFVG, obScore };
