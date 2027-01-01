/* Fond de carte : données vectorielles « Plan IGN » (sans clé, toute la France), dessinées avec notre propre style, de jour comme de nuit. */
const DAY = { land: '#eef1f6', town: '#e6eaf2', works: '#e4e6ee', wood: '#cfe6d0', park: '#c2e6c4', sand: '#ece6d6', water: '#a6d2f4', waterInk: '#3b78ad', built: '#d9dfea', roof: '#dfe4ee', road: '#ffffff', edge: '#ccd4e2', main: '#fff3d6', mainEdge: '#e6d6ae', motor: '#ffe6b8', motorEdge: '#e2c48c', foot: '#ffffff', rail: '#a7b0c4', border: '#a99fce', ink: '#1b2547', soft: '#5b6785', halo: '#ffffff', route: '#ffffff' };
const NIGHT = { land: '#131a2c', town: '#172036', works: '#1a2238', wood: '#14302f', park: '#17393a', sand: '#25283a', water: '#0a2f55', waterInk: '#6fa9dd', built: '#232d49', roof: '#2a3656', road: '#33405f', edge: '#0f1526', main: '#54597a', mainEdge: '#1a2136', motor: '#7d6a4a', motorEdge: '#2a2430', foot: '#28334f', rail: '#4b5878', border: '#6a63a0', ink: '#e8edfb', soft: '#98a5c6', halo: '#101728', route: '#0b1020' };
const PHOTO = { ...NIGHT, ink: '#ffffff', soft: '#eef2ff', waterInk: '#cfe8ff', halo: '#0a1020cc', route: '#ffffff' };

const kind = ['get', 'symbo']; const has = (w) => ['in', w, ['coalesce', kind, '']]; const typo = ['coalesce', ['get', 'txt_typo'], ''];
const CLASS = ['case', has('AUTOROU'), 0, has('PRINCIPALE'), 1, has('REGIONALE'), 2, has('LOCALE'), 3, 4];
const by = (a) => ['match', CLASS, 0, a[0], 1, a[1], 2, a[2], 3, a[3], a[4]];
const width = (extra) => ['interpolate', ['exponential', 1.55], ['zoom'], 6, by([1, 0.7, 0.4, 0, 0]), 10, by([2.6, 2, 1.2, 0.7, 0.2].map((x) => x + extra * 0.6)), 14, by([7, 6.4, 5.4, 4.2, 2.6].map((x) => x + extra)), 18, by([34, 32, 28, 23, 17].map((x) => x + extra * 1.6))];
const RANKS = [1, 2, 3, 4, 5].flatMap((n) => [[`commune ${n}`, `commune ${n} capitale`, `TYPO_A_${n}`, `BAT_COMMUNE_${n}`, `BAT_COMMUNE_${n}_T`], n]);
const RANK = ['match', typo, ...RANKS, 6]; const sized = (a) => ['match', RANK, 1, a[0], 2, a[1], 3, a[2], 4, a[3], 5, a[4], a[5]];
const FONT = ['Source Sans Pro Regular']; const BOLD = ['Source Sans Pro Bold']; const SEMI = ['Source Sans Pro Semibold'];
export const EMPTY = { type: 'FeatureCollection', features: [] };

export function mapStyle({ dark, photo, relief, data }) {
  const c = photo ? PHOTO : dark ? NIGHT : DAY;
  const ign = (id, type, layer, paint, more = {}) => ({ id, type, source: 'ign', 'source-layer': layer, paint, ...more });
  const fill = (id, layer, color, filter, more = {}) => ign(id, 'fill', layer, { 'fill-color': color, 'fill-antialias': false }, { ...(filter && { filter }), ...more });
  const roads = (layer, faint) => [
    ign(`${layer}-bord`, 'line', layer, { 'line-color': by([c.motorEdge, c.mainEdge, c.edge, c.edge, c.edge]), 'line-width': width(1.6), 'line-opacity': faint ? 0.25 : 1 }, { minzoom: 9, layout: { 'line-cap': 'butt', 'line-join': 'round', 'line-sort-key': ['-', 0, CLASS] } }),
    ign(layer, 'line', layer, { 'line-color': by([c.motor, c.main, c.road, c.road, c.road]), 'line-width': width(0), 'line-opacity': faint ? 0.35 : 1 }, { layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['-', 0, CLASS] } })];
  const label = (id, layer, field, size, color, more = {}, layout = {}) => ign(id, 'symbol', layer, { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.4, 'text-halo-blur': 0.4 }, { ...more, layout: { 'text-field': ['get', field], 'text-font': FONT, 'text-size': size, 'text-max-width': 8, ...layout } });
  const tall = ['>', ['to-number', ['get', 'hauteur'], 0], 1]; const height = ['to-number', ['get', 'hauteur'], 5];
  const ground = photo ? [{ id: 'photo', type: 'raster', source: 'photo', paint: { 'raster-saturation': dark ? -0.25 : 0, 'raster-brightness-max': dark ? 0.72 : 1 } }] : [
    fill('ville', 'bati_zone_surf', ['match', kind, 'ZONE_INDUS_ACTI', c.works, c.town], null, { maxzoom: 15 }),
    fill('bois-loin', 'oro_relief', c.wood, ['==', kind, 'ZONE_BOISEE']), fill('bois', 'ocs_vegetation_surf', c.wood, ['!', has('LANDE')]), fill('sable', 'ocs_nature_sol_surf', c.sand),
    fill('parc', 'bati_zai', c.park, ['in', ['get', 'nature'], ['literal', ['Espace public Vert', 'Aire de détente', 'Parc de loisirs', 'Parc zoologique', 'Golf', 'Stade', 'Camping', 'Hippodrome']]]),
    fill('activite', 'bati_zai', c.works, ['in', ['get', 'nature'], ['literal', ['Aéroport', 'Aérodrome', 'Parking']]]),
    fill('eau', 'hydro_surf', c.water, ['!', has('MARAIS')]),
    ign('rivieres', 'line', 'hydro_reseau', { 'line-color': c.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.8, 14, 2, 18, 5] }),
    fill('sport', 'bati_surf', c.park, ['!', tall], { minzoom: 14 }),
    fill('places', 'routier_surf', c.road, null, { minzoom: 14 }),
    ...roads('routier_route_sou', true),
    ign('pieton', 'line', 'routier_chemin', { 'line-color': c.foot, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 14, 1.2, 18, 8] }, { minzoom: 14, filter: ['!', has('CYCLABLE')], layout: { 'line-cap': 'round' } }),
    ...roads('routier_route'),
    ...['ferre', 'ferre_sup'].flatMap((l) => [ign(l, 'line', l, { 'line-color': c.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 14, 1.4, 18, 3] }), ign(`${l}-t`, 'line', l, { 'line-color': c.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 4, 18, 9], 'line-dasharray': [0.25, 1.6] }, { minzoom: 14 })]),
    ...roads('routier_route_sup'),
    ign('frontieres', 'line', 'limite_lin', { 'line-color': c.border, 'line-width': ['match', kind, ['LIM_ETAT', 'LIM_ETAT_ETRANGER'], 1.6, 0.9], 'line-opacity': 0.7, 'line-dasharray': [3, 2] }, { filter: ['in', kind, ['literal', ['LIM_REGION', 'LIM_ETAT', 'LIM_ETAT_ETRANGER']]] }),
    fill('batiments', 'bati_surf', c.built, tall, { minzoom: 13.5, ...(relief && { maxzoom: 14.6 }) }),
    ...(relief ? [ign('batiments-3d', 'fill-extrusion', 'bati_surf', { 'fill-extrusion-color': ['interpolate', ['linear'], height, 0, c.built, 60, c.roof], 'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14.6, 0, 15.4, height], 'fill-extrusion-opacity': 0.82, 'fill-extrusion-vertical-gradient': true }, { minzoom: 14.6, filter: tall })] : []),
  ];
  const zoomSize = (a, b) => ['interpolate', ['linear'], ['zoom'], 13, a, 16, b];
  return {
    version: 8, glyphs: 'https://data.geopf.fr/annexes/ressources/vectorTiles/fonts/{fontstack}/{range}.pbf',
    light: { anchor: 'viewport', position: [1.3, 210, 35], intensity: dark ? 0.18 : 0.28, color: dark ? '#9db4ff' : '#ffffff' },
    sources: {
      ign: { type: 'vector', tiles: ['https://data.geopf.fr/tms/1.0.0/PLAN.IGN/{z}/{x}/{y}.pbf'], minzoom: 0, maxzoom: 17, attribution: '© IGN' },
      ...(photo && { photo: { type: 'raster', tileSize: 256, minzoom: 0, maxzoom: 19, tiles: ['https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'] } }),
      ...Object.fromEntries(['lines', 'bikes', 'stops', 'vehicles', 'followed'].map((k) => [k, { type: 'geojson', data: data[k] || EMPTY }])),
    },
    layers: [
      { id: 'fond', type: 'background', paint: { 'background-color': c.land } }, ...ground,
      { id: 'trace-bord', type: 'line', source: 'lines', filter: ['!', ['get', 'walk']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.route, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 6, 14, 10, 17, 15] } },
      { id: 'trace', type: 'line', source: 'lines', filter: ['!', ['get', 'walk']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3.5, 14, 6, 17, 9] } },
      { id: 'marche', type: 'line', source: 'lines', filter: ['get', 'walk'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': dark || photo ? '#b9c8f5' : '#3a4a80', 'line-width': 5, 'line-dasharray': [0.05, 1.8] } },
      label('rues', 'toponyme_routier_odonyme_lin', 'nom_desabrege', ['interpolate', ['linear'], ['zoom'], 15, 9.5, 18, 12], c.soft, { minzoom: 15 }, { 'symbol-placement': 'line', 'text-letter-spacing': 0.04 }),
      label('numeros', 'toponyme_routier_numero_lin', 'texte', 11, c.soft, { minzoom: 9, maxzoom: 15, filter: ['in', ['get', 'txt_typo'], ['literal', ['Autoroute', 'Nationale']]] }, { 'symbol-placement': 'line', 'symbol-spacing': 420, 'text-rotation-alignment': 'viewport', 'text-font': SEMI }),
      label('eaux', 'toponyme_hydro_ponc', 'texte', ['interpolate', ['linear'], ['zoom'], 6, 13, 16, 13], c.waterInk, {}, { 'text-font': ['Source Sans Pro Italic'] }),
      label('lieux', 'toponyme_bati_ponc', 'texte', 11, c.soft, { minzoom: 16, filter: ['!', ['in', kind, ['literal', ['STATION_METRO', 'GARE_VOYAGEURS']]]] }),
      label('villes', 'toponyme_localite_ponc', 'texte', ['interpolate', ['linear'], ['zoom'], 5, sized([15, 12, 11, 10, 9, 8]), 11, sized([25, 19, 16, 14, 12.5, 11]), 15, sized([24, 20, 18, 16, 15, 12])], ['match', RANK, [1, 2, 3, 4, 5], c.ink, c.soft], { maxzoom: 17, filter: ['!', ['any', ['in', 'pays', typo], ['in', 'continent', typo]]] }, { 'text-font': ['step', ['zoom'], ['literal', BOLD], 13.5, ['literal', SEMI]], 'symbol-sort-key': RANK }),
      { id: 'velos', type: 'symbol', source: 'bikes', minzoom: 14, filter: ['any', ['get', 'station'], ['>=', ['zoom'], 15.5]], layout: { 'icon-image': ['get', 'img'], 'icon-padding': 1, 'symbol-sort-key': ['get', 'rank'] } },
      { id: 'arrets', type: 'symbol', source: 'stops', layout: { 'icon-image': `stop|${dark || photo ? 1 : 0}`, 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'text-field': ['step', ['zoom'], '', 14, ['get', 'name']], 'text-font': BOLD, 'text-size': 12.5, 'text-anchor': 'top', 'text-offset': [0, 0.8], 'text-optional': true, 'text-max-width': 9 }, paint: { 'text-color': c.ink, 'text-halo-color': c.halo, 'text-halo-width': 1.8 } },
      ...['vehicles', 'followed'].flatMap((source) => [
        { id: `${source}-sens`, type: 'symbol', source, filter: ['has', 'dir'], layout: { 'icon-image': ['get', 'arrow'], 'icon-rotate': ['get', 'dir'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'viewport', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': source === 'followed' ? 1.25 : zoomSize(0.7, 1) }, paint: { 'icon-opacity': ['get', 'alpha'] } },
        { id: source, type: 'symbol', source, layout: { 'icon-image': ['get', 'img'], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': source === 'followed' ? 1.25 : zoomSize(0.7, 1) }, paint: { 'icon-opacity': ['get', 'alpha'] } }]),
    ],
  };
}
