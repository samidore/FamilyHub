// Pure three-way merge decisions for one personal save; server revisions protect concurrent writers.
export const SAVE_KEY='duel-v4-ai';
export const META_KEY='familyhub-pokemon-save-sync-v1';
export const validSave=blob=>{try{const v=JSON.parse(blob);return v&&Array.isArray(v.seed)&&v.seed.length===4&&Array.isArray(v.history)&&Array.isArray(v.teams)&&v.teams.length===2&&blob.length<=1000000}catch{return false}};
export function decideSave(local,meta,remote){
 const cloud=remote?.blob??null,rev=remote?.rev??0;
 if(local===cloud)return 'equal';
 if(!local)return cloud?'pull':'equal';
 if(!cloud)return (meta?.rev??0)===0?'push':'conflict';
 if(local===meta?.blob)return 'pull';
 if(rev===(meta?.rev??0))return 'push';
 return 'conflict';
}
