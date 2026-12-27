#!/usr/bin/env node
/**
 * Test de restauration : recrée toutes les lignes de la dernière sauvegarde dans un espace temporaire de la base,
 * compare le nombre de lignes et l'empreinte de chaque table, puis annule tout. Les vraies données ne sont pas touchées.
 * Usage : npm run backup:test
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { backupKey, decrypt, fingerprint, FOLDER, insertSql, listBackups, quote, record, sql, tableName } from './backup-lib.mjs';

const startedAt = new Date().toISOString();
const t0 = Date.now();
try {
  const file = listBackups().at(-1);
  if (!file) throw new Error('Aucune sauvegarde à tester : lancez d’abord « npm run backup ».');
  const data = decrypt(readFileSync(join(FOLDER, file)), backupKey());
  let done = 0, rows = 0;
  for (let i = 0; i < data.tables.length;) {
    // Par lots, pour rester sous la taille maximale d'une requête.
    const group = [];
    let size = 0;
    while (i < data.tables.length && (!group.length || size + data.tables[i].json.length < 2_000_000)) { size += data.tables[i].json.length; group.push(data.tables[i++]); }
    const steps = group.map((t, k) => {
      const target = `restore_test.t${k}`;
      return `create table ${target} (like ${tableName(t.name)} including identity including generated);\n${insertSql(t, target)}\n`
        + `do $chk$ declare v_rows bigint; v_md5 text; begin select count(*), ${fingerprint(target, t.columns)} into v_rows, v_md5 from ${target};\n`
        + `if v_rows <> ${t.rows} or v_md5 <> ${quote(t.md5)} then raise exception 'DIFFERENCE dans % : % lignes sur ${t.rows}', ${quote(t.name)}, v_rows; end if; end $chk$;`;
    });
    const out = await sql(`begin;\ncreate schema restore_test;\n${steps.join('\n')}\ndo $end$ begin raise exception 'RESTAURATION_OK'; end $end$;`, { raw: true });
    if (typeof out !== 'string' || !out.includes('RESTAURATION_OK')) throw new Error((String(out).match(/ERROR:[^"\\]{0,200}/) ?? ['Réponse inattendue de la base.'])[0]);
    done += group.length;
    rows += group.reduce((n, t) => n + t.rows, 0);
  }
  const seconds = Math.round((Date.now() - t0) / 1000);
  await record('restore_test', 'success', startedAt, { tables: done, rows, details: `${file} : contenu identique, ${seconds} s` });
  console.log(`✔ Restauration testée : ${done} tables et ${rows} lignes de ${file} recréées à l’identique en ${seconds} s, puis annulées.`);
} catch (e) {
  console.error(`✘ Test de restauration ÉCHOUÉ : ${e.message}`);
  await record('restore_test', 'failed', startedAt, { details: String(e.message).slice(0, 300) }).catch(() => {});
  process.exit(1);
}
