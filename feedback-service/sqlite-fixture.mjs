// Isolated D1-compatible test fixture. Never used in the packaged app/service.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
export function fixtureDb() {
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  const db={prepare(sql){
    const statement=sqlite.prepare(sql);
    function bind(...params) {
      return {
        async first(){return statement.get(...params)??null},
        async all(){return {results:statement.all(...params)}},
        async run(){const r=statement.run(...params);return {success:true,meta:{changes:r.changes}}},
      }
    }
    return {...bind(),bind};
  }};
  return {sqlite,db};
}
