// Met à jour www/lines.json depuis l'open data d'Île-de-France Mobilités : node tools/lines.mjs [fichier.json]
import { readFileSync, writeFileSync } from 'node:fs';
const URL_ = 'https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets/referentiel-des-lignes/exports/json?select=id_line,shortname_line,transportmode,transportsubmode,networkname,colourweb_hexa,textcolourweb_hexa&where=status%3D%22active%22';
const rows = process.argv[2] ? JSON.parse(readFileSync(process.argv[2])) : await (await fetch(URL_)).json();
const hex = (c, d) => (/^[0-9a-f]{6}$/i.test(c || '') ? c.toLowerCase() : d);
const mode = (r) => (r.transportmode === 'rail' ? (r.transportsubmode === 'local' ? 'rer' : 'train') : r.transportsubmode === 'expressBus' ? 'car' : ['metro', 'tram', 'bus'].includes(r.transportmode) ? r.transportmode : 'cable');
const out = {};
for (const r of rows) if (r.id_line && r.shortname_line) out[r.id_line] = [r.shortname_line, mode(r), hex(r.colourweb_hexa, '4b5563'), hex(r.textcolourweb_hexa, 'ffffff'), r.networkname || ''];
if (Object.keys(out).length < 1000) throw new Error('Référentiel incomplet, fichier non modifié');
writeFileSync(new URL('../www/lines.json', import.meta.url), JSON.stringify(out));
console.log(Object.keys(out).length, 'lignes');
