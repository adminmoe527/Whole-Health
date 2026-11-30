import * as db from './db.js';
import { h, setRollover } from './util.js';
import * as todayV from './views/today.js';
import * as stackV from './views/stack.js';
import * as trainV from './views/train.js';
import * as insightsV from './views/insights.js';
import * as moreV from './views/more.js';
import * as logsV from './views/logs.js';
import * as sync from './sync.js';

const ROUTES = {
  today: [todayV.render, 'today'], stack: [stackV.render, 'stack'], train: [trainV.render, 'train'],
  program: [trainV.renderProgram, 'train'], insights: [insightsV.render, 'insights'], more: [moreV.render, 'more'],
  recovery: [logsV.renderRecovery, 'more'], nutrition: [logsV.renderNutrition, 'more'], labs: [logsV.renderLabs, 'more'],
  account: [moreV.renderAccount, 'more'], settings: [moreV.renderSettings, 'more'], import: [moreV.renderImport, 'more'], data: [moreV.renderData, 'more'], 'checkin-settings': [moreV.renderCheckinSettings, 'more'],
};
const TABS = [['today', 'Today', '☀'], ['stack', 'Stack', '💊'], ['train', 'Train', '🏋'], ['insights', 'Reports', '📈'], ['more', 'More', '☰']];

const main = document.getElementById('main');
const nav = document.getElementById('nav');
let lastRoute = null;

function render() {
  const route = location.hash.slice(1) || 'today';
  const [fn, tab] = ROUTES[route] || ROUTES.today;
  const keepScroll = route === lastRoute ? window.scrollY : 0;
  lastRoute = route;
  const page = h('div', { class: 'page' });
  try { fn(page); } catch (e) { console.error(e); page.append(h('p', { class: 'banner err' }, 'Something went wrong drawing this screen: ' + e.message)); }
  main.replaceChildren(page);
  nav.replaceChildren(...TABS.map(([k, label, icon]) =>
    h('a', { href: '#' + k, class: k === tab ? 'on' : '', 'aria-current': k === tab ? 'page' : null }, h('span', { class: 'ico', 'aria-hidden': 'true' }, icon), label)));
  window.scrollTo(0, keepScroll);
}

(async () => {
  try {
    await db.init();
    setRollover(db.settings().rolloverHour);
    await trainV.seed();
  } catch (e) {
    main.replaceChildren(h('p', { class: 'banner err' }, 'Could not open on-device storage: ' + e.message + '. Private browsing mode blocks it.'));
    return;
  }
  window.addEventListener('hashchange', render);
  window.addEventListener('wh:refresh', render);
  // data arrived from another device: tidy, then redraw unless the user is mid-entry
  const idle = () => !document.querySelector('.sheet-wrap') && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  window.addEventListener('wh:synced', async () => { setRollover(db.settings().rolloverHour); await trainV.dedupeExercises(); if (idle()) render(); });
  sync.start();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !document.querySelector('.sheet-wrap') && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) render(); });
  render();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
