(function (factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./rail-layout-data'), require('./rail-map'));
  } else {
    window.LocoRailLayout = factory(window.LocoRailLayoutData, window.LocoRailMap);
  }
})(function (layouts, legacy) {
  'use strict';
  const sections = Object.keys(layouts);
  const blocks = new Map();
  const turnouts = new Map();
  for (const [section, board] of Object.entries(layouts)) {
    for (const block of board.blocks) blocks.set(block.id, { ...block, section });
    for (const turnout of board.turnouts) turnouts.set(turnout.id, { ...turnout, section });
  }
  function blockByName(section, name) {
    const key = legacy.blockKey(name);
    const matches = layouts[section]?.blocks.filter(block => legacy.blockKey(block.name) === key) || [];
    return matches.length === 1 ? matches[0] : null;
  }
  function rasterPoint(section, x, y) {
    const {viewBox: [left, top, width, height], raster: [rw, rh]} = layouts[section];
    return [left + Number(x) * width / rw, top + Number(y) * height / rh];
  }
  return {
    layouts, sections, blockByName, rasterPoint,
    block: id => blocks.get(id),
    turnout: id => turnouts.get(id),
  };
});
