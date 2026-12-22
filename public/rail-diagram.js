(function () {
  'use strict';
  const ns = 'http://www.w3.org/2000/svg';
  function svgNode(tag, attrs, text) {
    const el = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function button(text, label, onClick) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'secondary';
    el.textContent = text;
    el.setAttribute('aria-label', label);
    el.onclick = onClick;
    return el;
  }
  function render(container, section, options = {}) {
    const board = LocoRailLayout.layouts[section];
    const [left, top, width, height] = board.viewBox;
    let centerX = left + width / 2;
    let centerY = top + height / 2;
    let zoom = 1;
    let pointer = null;
    let moved = false;
    const entries = new Map();
    const controls = document.createElement('div');
    controls.className = 'railDiagramTools';
    const zoomText = document.createElement('span');
    zoomText.setAttribute('aria-live', 'polite');
    const svg = svgNode('svg', { class: 'railDiagramSvg', role: 'group', 'aria-label': 'Схема путей. ' + section });
    svg.style.setProperty('--rail-aspect', width + ' / ' + height);
    svg.append(svgNode('title', {}, section + ' · ' + board.board));
    svg.append(svgNode('desc', {}, 'Путевая схема TrainController, совмещённая с картой секции.'));
    function setView() {
      const w = width / zoom, h = height / zoom;
      centerX = Math.min(left + width - w / 2, Math.max(left + w / 2, centerX));
      centerY = Math.min(top + height - h / 2, Math.max(top + h / 2, centerY));
      svg.setAttribute('viewBox', [centerX - w / 2, centerY - h / 2, w, h].join(' '));
      svg.classList.toggle('isZoomed', zoom > 1);
      zoomText.textContent = Math.round(zoom * 100) + '%';
    }
    function changeZoom(multiplier) {
      zoom = Math.max(1, Math.min(8, zoom * multiplier));
      setView();
    }
    controls.append(button('−', 'Уменьшить схему', () => changeZoom(1 / 1.5)), zoomText,
      button('+', 'Увеличить схему', () => changeZoom(1.5)),
      button('Вся схема', 'Показать всю схему', () => { zoom = 1; setView(); }));
    for (const [stroke, d] of board.tracks) svg.append(svgNode('path', { d, stroke, class: 'railDiagramTrack' }));
    for (const label of board.labels) {
      const w = label.name.length * 7.6 + 16;
      const group = svgNode('g', { class: 'railDiagramStation' });
      group.append(svgNode('rect', { x: label.x - w / 2, y: label.y - 11, width: w, height: 22, rx: 3 }),
        svgNode('text', { x: label.x, y: label.y }, label.name));
      svg.append(group);
    }
    function activate(group, item, onClick, label) {
      group.append(svgNode('title', {}, label));
      entries.set(item.id, group);
      if (!onClick) return;
      group.setAttribute('tabindex', '0');
      group.setAttribute('role', 'button');
      group.setAttribute('aria-label', label);
      group.setAttribute('aria-pressed', 'false');
      group.classList.add('isInteractive');
      group.onclick = () => { if (!moved) onClick(item); };
      group.onkeydown = event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onClick(item);
      };
    }
    for (const block of board.blocks) {
      const x = (block.x + (block.spanX - 1) / 2) * 20;
      const y = (block.y + (block.spanY - 1) / 2) * 20;
      const vertical = block.spanY > block.spanX;
      const w = Math.max(block.spanX, block.spanY) * 20 - 4;
      const count = options.blockCounts?.get(block.id) || 0;
      const group = svgNode('g', { class: 'railDiagramBlock' + (count ? ' hasAccidents' : ''),
        transform: 'translate(' + x + ' ' + y + ')' + (vertical ? ' rotate(-90)' : '') });
      const label = block.name + (count ? ' · ' + count : '');
      const attrs = { x: 0, y: 0 };
      if (label.length * 6.7 > w - 7) Object.assign(attrs, { textLength: w - 7, lengthAdjust: 'spacingAndGlyphs' });
      group.append(svgNode('rect', { x: -w / 2, y: -8, width: w, height: 16, rx: 2 }), svgNode('text', attrs, label));
      activate(group, block, options.onBlock, count ? block.name + ': ' + count : block.name);
      svg.append(group);
    }
    for (const turnout of board.turnouts) {
      const count = options.turnoutCounts?.get(turnout.id) || 0;
      const attention = options.attention?.has(turnout.id);
      if (options.onlyProblems && !count && !attention && turnout.id !== options.turnoutId) continue;
      const group = svgNode('g', {
        class: 'railDiagramTurnout' + (count ? ' hasAccidents' : '') + (attention ? ' needsAttention' : ''),
        transform: 'translate(' + turnout.x * 20 + ' ' + turnout.y * 20 + ')',
      });
      group.append(svgNode('circle', { r: 10, class: 'railDiagramHit' }));
      if (turnout.shape === 'doubleSlip') group.append(svgNode('path', { d: 'M0,-6L6,0L0,6L-6,0Z', class: 'railDiagramSwitch' }));
      else group.append(svgNode('circle', { r: 5.4, class: 'railDiagramSwitch' }));
      if (count) {
        const scale = options.largeCounts ? Math.max(1.2, width / 1200) : 1;
        const badge = svgNode('g', { transform: 'translate(9 -10) scale(' + scale + ')' });
        badge.append(svgNode('circle', { r: Math.max(8.5, 3.9 * String(count).length + 2), class: 'railDiagramCount' }),
          svgNode('text', { x: 0, y: 0, class: 'railDiagramNumber' }, count));
        group.append(badge);
      }
      activate(group, turnout, options.onTurnout, 'Стрелка ' + turnout.name + (count ? ' · аварий ' + count : ''));
      svg.append(group);
    }
    for (const point of options.points || []) {
      const [cx, cy] = LocoRailLayout.rasterPoint(section, point.x, point.y);
      const marker = svgNode('circle', { cx, cy, r: 6, class: 'railDiagramCount' });
      marker.append(svgNode('title', {}, point.block + ': ' + point.records_count));
      svg.append(marker);
    }
    function select(blockId, turnoutId) {
      for (const [id, el] of entries) {
        const selected = id === blockId || id === turnoutId;
        el.classList.toggle('isSelected', selected);
        if (el.hasAttribute('aria-pressed')) el.setAttribute('aria-pressed', String(selected));
      }
    }
    function focus(id) {
      const item = LocoRailLayout.turnout(id) || LocoRailLayout.block(id);
      if (!item || item.section !== section) return;
      zoom = Math.max(zoom, 3);
      centerX = (item.x + ((item.spanX || 1) - 1) / 2) * 20;
      centerY = (item.y + ((item.spanY || 1) - 1) / 2) * 20;
      setView();
    }
    svg.addEventListener('pointerdown', event => {
      moved = false;
      if (zoom <= 1 || event.button !== 0) return;
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, centerX, centerY };
    });
    svg.addEventListener('pointermove', event => {
      if (!pointer || event.pointerId !== pointer.id) return;
      const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved) svg.setPointerCapture(pointer.id);
      moved = true;
      const bounds = svg.getBoundingClientRect();
      const scale = Math.max(width / zoom / bounds.width, height / zoom / bounds.height);
      centerX = pointer.centerX - dx * scale;
      centerY = pointer.centerY - dy * scale;
      setView();
    });
    for (const event of ['pointerup', 'pointercancel', 'pointerleave']) {
      svg.addEventListener(event, () => { pointer = null; });
    }
    container.className = 'railDiagram';
    container.replaceChildren(controls, svg);
    select(options.blockId, options.turnoutId);
    setView();
    return { select, focus };
  }
  window.LocoRailDiagram = { render };
})();
