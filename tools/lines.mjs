// Met à jour www/lines.json depuis l'open data d'Île-de-France Mobilités : node tools/lines.mjs [fichier.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { idfTable } from '../www/sync.js';
const URL_ = 'https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets/referentiel-des-lignes/exports/json?select=id_line,shortname_line,transportmode,transportsubmode,networkname,colourweb_hexa,textcolourweb_hexa&where=status%3D%22active%22';
const out = idfTable(process.argv[2] ? JSON.parse(readFileSync(process.argv[2])) : await (await fetch(URL_)).json());
writeFileSync(new URL('../www/lines.json', import.meta.url), JSON.stringify(out));
console.log(Object.keys(out).length, 'lignes');
