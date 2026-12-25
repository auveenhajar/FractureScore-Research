// Translate the existing prepared-query interface to Postgres. All values remain bound.
// All queries run inside a transaction with a dedicated schema search path.
export function parameterize(sql) {
  let i=0;
  // The application's static SQL does not contain question marks inside quoted literals.
  return sql.replace(/\?/g,()=>'$'+(++i));
}
const numeric=new Set(['started','core_target','anticipated','coverage','repeat_target','repeat_max','repeat_floor','wash_hours','unrelated','daily','created','retired','rescue','washout_waived','washout_anchor','washout_count','corrected_at','quarantined_at','sequence','repeats','reserve','position','opened','completed','at','demo','assigned','complete','pairs','total','done','reserves','primary_done','reserve_done','planned','today','n']);
export function normalize(row) {
  return Object.fromEntries(Object.entries(row).map(([k,v])=>[k,(numeric.has(k)&&v!==null&&v!==undefined&&typeof v!=='number'&&typeof v!=='boolean')?Number(v):typeof v==='bigint'?Number(v):v]));
}
export function databaseAdapter(query) {
  class Statement {
    constructor(sql,args=[]) {this.sql=sql;this.args=args;}
    bind(...args){return new Statement(this.sql,args);}
    async execute(){return query(parameterize(this.sql),this.args);}
    async all(){const r=await this.execute();return {results:r.rows.map(normalize)};}
    async first(){return (await this.all()).results[0]??null;}
    async run(){const r=await this.execute();return {meta:{changes:r.count??0}};}
  }
  return {
    prepare:sql=>new Statement(sql),
    // The surrounding request transaction rolls back the whole operation on error.
    batch:async statements=>{const results=[];for(const s of statements)results.push(await s.run());return results;}
  };
}
