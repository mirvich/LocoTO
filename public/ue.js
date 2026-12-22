(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LocoUE = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const levels = {
    complexity: { simple:0, system:1/3, logic:2/3, rnd:1 },
    uncertainty: { clear:0, details:1/3, floating:2/3, unknown:1 },
    impact: { local:0, part:1/3, system:2/3, critical:1 },
    multi: { '1':0, '2':0.5, '3plus':1 },
    urgency: { planned:0, urgent:0.5, critical:1 }
  };
  const weights = { complexity:.25, uncertainty:.125, impact:.25, multi:.25, urgency:.125 };
  const defaults = { complexity:'simple', uncertainty:'clear', impact:'local', multi:'1', urgency:'planned' };
  function normalize(raw = {}) {
    return Object.fromEntries(Object.keys(defaults).map(k => [k,
      Object.prototype.hasOwnProperty.call(levels[k], raw[k]) ? String(raw[k]) : defaults[k]]));
  }
  function calculate(hours, raw) {
    const rating = normalize(raw);
    const coefficient = 1 + Object.keys(weights).reduce((sum,k) => sum + levels[k][rating[k]] * weights[k], 0);
    return { rating, coefficient, value: Math.max(0, Number(hours) || 0) / 11 * coefficient };
  }
  function today(now = new Date()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone:'Europe/Moscow', year:'numeric', month:'2-digit', day:'2-digit'
    }).formatToParts(now).map(x => [x.type,x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  }
  function validDate(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value || '') &&
      !Number.isNaN(Date.parse(value + 'T00:00:00Z')) &&
      new Date(value + 'T00:00:00Z').toISOString().slice(0,10) === value;
  }
  function monthEnd(ym) {
    const [y,m] = ym.split('-').map(Number);
    return new Date(Date.UTC(y,m,0)).toISOString().slice(0,10);
  }
  return { levels, weights, defaults, normalize, calculate, today, validDate, monthEnd };
});
